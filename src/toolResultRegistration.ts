import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  normalizeObjectSchema,
  type AnyObjectSchema,
} from '@modelcontextprotocol/sdk/server/zod-compat.js';
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { directoryDescription, directoryAnnotations, directoryInputSchema } from './claudeDirectoryToolMetadata';
import { CLAUDE_DIRECTORY_ADAPTER_IDS } from './claudeDirectoryTools';
import { getToolOutputSchema } from './openaiOutputSchemas';
import { sanitizeToolResultGuidance } from './toolGuidance';
import { prepareSearchResult, type SearchDeliveryObservation } from './searchResultDelivery';
import { withConsistentToolVisibility } from './toolVisibility';
import { getWorkflowToolContract } from './workflowTools';
import { buildWidgetToolSurface } from './widgetToolSurface';

const EMPTY_OBJECT_JSON_SCHEMA = { type: 'object', properties: {} } as const;
const NORMALIZED_SCHEMA_CACHE = new WeakMap<object, AnyObjectSchema | null>();
const INPUT_JSON_SCHEMA_CACHE = new WeakMap<object, Record<string, unknown>>();
const OUTPUT_JSON_SCHEMA_CACHE = new WeakMap<object, Record<string, unknown>>();

function normalizeSchemaCached(schema: unknown): AnyObjectSchema | undefined {
  if (!schema || typeof schema !== 'object') return undefined;
  const cached = NORMALIZED_SCHEMA_CACHE.get(schema);
  if (cached !== undefined) return cached ?? undefined;
  const normalized = normalizeObjectSchema(schema as Parameters<typeof normalizeObjectSchema>[0]);
  NORMALIZED_SCHEMA_CACHE.set(schema, normalized ?? null);
  return normalized;
}

function cachedJsonSchema(
  schema: unknown,
  strategy: 'input' | 'output'
): Record<string, unknown> | undefined {
  const obj = normalizeSchemaCached(schema);
  if (!obj) return undefined;
  const cache = strategy === 'input' ? INPUT_JSON_SCHEMA_CACHE : OUTPUT_JSON_SCHEMA_CACHE;
  const cached = cache.get(obj);
  if (cached) return cached;
  const converted = toJsonSchemaCompat(obj, {
    strictUnions: true,
    pipeStrategy: strategy,
  });
  cache.set(obj, converted);
  return converted;
}

interface RegisteredToolEntry {
  enabled: boolean;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: Record<string, unknown>;
  execution?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

function installCachedListToolsHandler(mcpServer: McpServer) {
  const internal = mcpServer as unknown as {
    _registeredTools?: Record<string, RegisteredToolEntry>;
  };
  if (!internal._registeredTools) return;
  mcpServer.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: Object.entries(internal._registeredTools ?? {})
      .filter(([, tool]) => tool.enabled)
      .map(([name, tool]) => {
        const toolDefinition: Record<string, unknown> = {
          name,
          title: tool.title,
          description: tool.description,
          inputSchema:
            cachedJsonSchema(tool.inputSchema, 'input') ?? EMPTY_OBJECT_JSON_SCHEMA,
          annotations: tool.annotations,
          execution: tool.execution,
          _meta: tool._meta,
        };
        if (tool.outputSchema) {
          const outputSchema = cachedJsonSchema(tool.outputSchema, 'output');
          if (outputSchema) {
            toolDefinition.outputSchema = outputSchema;
          }
        }
        return toolDefinition;
      }),
  }));
}

function directoryToolMeta(name: string, meta: Record<string, unknown> | undefined, standardOnly: boolean) {
  if (standardOnly) {
    const next = { ...meta };
    delete next['openai/outputTemplate'];
    return next;
  }
  if (name !== 'review_artifact') return meta;
  // This profile returns the review envelope without an interactive widget:
  // its shared widget calls broad mutation routers that Claude does not list.
  const next = { ...meta };
  delete next['openai/outputTemplate'];
  delete next['ui/resourceUri'];
  if (next.ui && typeof next.ui === 'object') {
    next.ui = { ...(next.ui as Record<string, unknown>) };
    delete (next.ui as Record<string, unknown>).resourceUri;
  }
  return next;
}

function withoutWidgetPresentation(meta: Record<string, unknown> | undefined) {
  const next = { ...meta };
  delete next['openai/outputTemplate'];
  delete next['ui/resourceUri'];
  delete next['openai/widgetAccessible'];
  if (next.ui && typeof next.ui === 'object') {
    next.ui = { ...(next.ui as Record<string, unknown>) };
    delete (next.ui as Record<string, unknown>).resourceUri;
  }
  return next;
}

/**
 * Apply profile-aware guidance filtering to subsequently registered tools.
 *
 * Every registration also gets the one visibility rule from
 * ./toolVisibility (model-visible unless widget-only). Tool configuration and
 * result envelopes are otherwise preserved verbatim, except that directory
 * submissions can opt into narrow descriptions and mirroring the existing
 * title in annotations.title.
 * In particular, this wrapper never invents an outputSchema: it attaches one
 * only for a tool with a verified contract in the reviewed ChatGPT registry or
 * the v2 registry (see ./openaiOutputSchemas/v2.ts). An explicit schema on a
 * registration always wins so local and future tools retain their own contract.
 */
export function installToolResultGuidanceWrapper(
  mcpServer: McpServer,
  allowedTools: ReadonlySet<string> | null,
  onSearchResult?: (toolId: string, observation: SearchDeliveryObservation) => void,
  searchContext?: () => Promise<{ meta: Record<string, unknown> } | null>,
  includeDirectoryMetadata = false,
  profile?: string,
  legacyDirectoryContracts = false,
  shapeResult: <T>(toolId: string, args: Record<string, unknown>, result: T) => T = (_toolId, _args, result) => result
) {
  const server = mcpServer as unknown as {
    registerTool: (
      name: string,
      config: Record<string, unknown>,
      handler: (...args: unknown[]) => unknown
    ) => unknown;
  };
  const original = server.registerTool.bind(server);
  const registeredTools = new Set<string>();
  let listToolsCached = false;
  let cachedToolSurface: ReturnType<typeof buildWidgetToolSurface> | null = null;

  const getToolSurface = () => {
    if (!cachedToolSurface) {
      cachedToolSurface = buildWidgetToolSurface(
        profile ?? 'v2',
        registeredTools,
        allowedTools
      );
    }
    return cachedToolSurface;
  };

  server.registerTool = ((
    name: string,
    config: Record<string, unknown>,
    handler: (...args: unknown[]) => unknown
  ) => {
    // Retained directory adapters return their original flat router outputs.
    // Some IDs also name new operations with different envelopes. The old
    // registrations never advertised output schemas, so do not infer the new
    // operation's schema for them. Explicit registration schemas still win.
    const registeredSchema = (legacyDirectoryContracts || profile === 'claude-directory-legacy') && CLAUDE_DIRECTORY_ADAPTER_IDS.includes(name)
      ? undefined : getToolOutputSchema(name);
    // One visibility rule for every registration path (src/toolVisibility.ts).
    const currentDirectory = includeDirectoryMetadata && profile === 'claude-directory' && !legacyDirectoryContracts;
    const inputSchema = currentDirectory ? directoryInputSchema(name, config.inputSchema) : config.inputSchema;
    const normalizedInputSchema =
      inputSchema !== undefined
        ? normalizeSchemaCached(inputSchema) ?? inputSchema
        : undefined;
    const rawOutputSchema =
      registeredSchema && config.outputSchema === undefined
        ? registeredSchema
        : config.outputSchema;
    const normalizedOutputSchema =
      rawOutputSchema !== undefined
        ? normalizeSchemaCached(rawOutputSchema) ?? rawOutputSchema
        : undefined;
    const nextConfig: Record<string, unknown> = {
      ...config,
      ...(normalizedInputSchema !== undefined ? { inputSchema: normalizedInputSchema } : {}),
      ...(normalizedOutputSchema !== undefined ? { outputSchema: normalizedOutputSchema } : {}),
      ...(includeDirectoryMetadata && typeof config.description === 'string'
        ? { description: directoryDescription(name, config.description, Boolean(getWorkflowToolContract(name)), currentDirectory) }
        : {}),
      ...(includeDirectoryMetadata && typeof config.title === 'string' && config.title.trim()
        ? { annotations: { title: config.title, ...(config.annotations as Record<string, unknown> | undefined), ...(currentDirectory ? directoryAnnotations(name) : {}) } }
        : {}),
      _meta: withConsistentToolVisibility(
        name,
        profile === 'claude-code-legacy' || profile === 'claude-code'
          ? withoutWidgetPresentation(config._meta as Record<string, unknown> | undefined)
          : includeDirectoryMetadata
          ? directoryToolMeta(name, config._meta as Record<string, unknown> | undefined, profile === 'claude-directory')
          : config._meta as Record<string, unknown> | undefined
      ),
    };
    const wrappedHandler = async (...args: unknown[]) => {
      const input = args[0] && typeof args[0] === 'object' ? args[0] as Record<string, unknown> : {};
      const prepared = prepareSearchResult(name, sanitizeToolResultGuidance(
        shapeResult(name, input, (await handler(...args)) as
          | { structuredContent?: unknown }
          | null
          | undefined),
        allowedTools,
        profile ?? includeDirectoryMetadata
      ), (observation) => onSearchResult?.(name, observation),
      input);
      const result = prepared && typeof prepared === 'object' ? {
        ...prepared,
        _meta: {
          ...(prepared as { _meta?: Record<string, unknown> })._meta,
          'orgx/toolSurface': getToolSurface(),
        },
      } : prepared;
      if (!result || !searchContext || !['orgx_search', 'query_org_memory'].includes(name)) return result;
      try {
        const context = await searchContext();
        if (!context) return result;
        return {
          ...result,
          _meta: { ...(result as { _meta?: Record<string, unknown> })._meta, 'orgx/widgetDiagnostics': context.meta },
        };
      } catch {
        // Monitoring cannot turn a healthy search into a failed request.
        return result;
      }
    };
    const tool = original(name, nextConfig, wrappedHandler);
    if (!listToolsCached) {
      listToolsCached = true;
      installCachedListToolsHandler(mcpServer);
    }
    if (!registeredTools.has(name)) {
      registeredTools.add(name);
      cachedToolSurface = null;
    }
    return tool;
  }) as typeof server.registerTool;
}
