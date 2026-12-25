import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  getOpenAiOutputSchema,
  getToolOutputSchema,
  OPENAI_OUTPUT_SCHEMAS,
} from '../src/openaiOutputSchemas';
import { CHATGPT_PUBLIC_SURFACE } from '../src/toolProfiles';
import { toolCallSchema } from '../src/openaiOutputSchemas/shared';
import { installToolResultGuidanceWrapper } from '../src/toolResultRegistration';
import {
  buildScaffoldOutputVariants,
  COMMON_STRUCTURED_TOOL_ERROR,
  ORGX_ACT_OUTPUT_VARIANTS,
  ORGX_DECIDE_OUTPUT_VARIANTS,
  ORGX_PLAN_OUTPUT_VARIANTS,
  ORGX_SPAWN_DURABLE_OUTPUT,
} from './fixtures/openaiOutputSchemaVariants';
import { findBooleanAdditionalProperties } from './fixtures/outputSchemaPortability';

const SCAFFOLD_OUTPUT_KEYS = `
  ok error_kind error resolution_hint request_id identity_warning billing_url pricing_url usage missing
  suggested_next_calls mode response_mode summary initiative_id live_url idempotency_key contract_warnings
  summary_stats dependency_edges coordination_dependency entity_plan_preview entity_plan_count
  entity_plan_preview_count first_agent_work next_task external_sync benchmark_metrics hierarchy created_preview
  created_preview_count created_count failed_preview failed_preview_count failed_count ref_map ref_map_count
  ref_map_truncated scaffold_stream_url scaffold_session_id agent_assignment credential_status launch streams
  billing_usage scaffold_usage fallback_agent_dispatch expectations result_contract tool_hints estimated_time_seconds
  estimated_cost client_activation live tool_id error_type
`
  .trim()
  .split(/\s+/);

async function connect(server: McpServer) {
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({
    name: 'orgx-openai-output-schema-client',
    version: '1.0.0',
  });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

function findUnportableSchemaPositions(
  value: unknown,
  path = '$'
): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  const matches: string[] = [];
  if (Array.isArray(record.type)) matches.push(`${path}.type`);
  if (
    Object.keys(record).length === 0 ||
    (Object.keys(record).every((key) =>
      ['title', 'description', 'default', 'examples', '$comment'].includes(key)
    ))
  ) {
    matches.push(path);
  }
  if (
    typeof record.$ref === 'string' &&
    record.$ref !== '' &&
    !record.$ref.startsWith('#')
  ) {
    matches.push(`${path}.$ref`);
  }
  for (const [key, child] of Object.entries(record)) {
    if (key === 'additionalProperties' && typeof child === 'boolean') continue;
    if (typeof child === 'boolean') matches.push(`${path}.${key}`);
    else if (Array.isArray(child)) {
      child.forEach((item, index) => {
        matches.push(
          ...findUnportableSchemaPositions(item, `${path}.${key}[${index}]`)
        );
      });
    } else {
      matches.push(...findUnportableSchemaPositions(child, `${path}.${key}`));
    }
  }
  return matches;
}

describe('OpenAI public tool output schemas', () => {
  it.each(['args', 'arguments'])('retains the operator brief period in %s routing hints', (argumentKey) => {
    const call = { tool: 'orgx_get_operator_brief', [argumentKey]: { period: '30d' } };
    expect(toolCallSchema.parse(call)).toEqual(call);
  });

  it('retains a verified alias output contract when its target leaves the public operation catalog', async () => {
    expect(getOpenAiOutputSchema('get_initiative_pulse')).toBeUndefined();
    expect(getToolOutputSchema('track_project_progress')).toBe(getToolOutputSchema('get_initiative_pulse'));
    const server = new McpServer({ name: 'legacy-alias-output', version: '1' });
    installToolResultGuidanceWrapper(server, null, undefined, undefined, false, 'legacy');
    const output = { initiative_id: 'initiative', name: 'Migration', status: 'active', health_score: 95, progress_pct: 50 };
    server.registerTool('track_project_progress', { inputSchema: {} }, async () => ({ content: [], structuredContent: output }));
    const client = await connect(server);
    try {
      const listed = await client.listTools();
      expect(listed.tools[0].outputSchema?.properties).toHaveProperty('initiative_id');
      expect((await client.callTool({ name: 'track_project_progress', arguments: {} })).structuredContent).toEqual(output);
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('keeps retained directory responses flat without borrowing current operation envelopes', async () => {
    const outputs = {
      orgx_start_plan: { session_id: 'plan', feature_name: 'Migration', current_plan: '# Plan' },
      orgx_read_plan: { session_id: 'plan', current_plan: '# Plan', plan_version: 2 },
      orgx_complete_plan: { session_id: 'plan', status: 'completed', plan_content: '# Accepted' },
      orgx_record_plan_edit: { session_id: 'plan', edit_summary: 'Reviewed', plan_version: 3 },
      orgx_list_pending_decisions: { pending: [], workspace_id: 'workspace' },
      orgx_open_decision_review: { decision_id: 'decision', requires_human_approval: true, review_url: 'https://useorgx.test/review' },
    };
    for (const [profile, legacyDirectoryContracts] of [
      ['claude-directory-legacy', false], ['claude-directory', false], ['full', false], ['full', true],
    ] as const) {
      const server = new McpServer({ name: `directory-output-${profile}`, version: '1' });
      installToolResultGuidanceWrapper(server, null, undefined, undefined, true, profile, legacyDirectoryContracts);
      for (const [name, output] of Object.entries(outputs)) {
        server.registerTool(name, { inputSchema: {} }, async () => ({ content: [], structuredContent: output }));
      }
      // An explicitly verified adapter schema must never be discarded.
      server.registerTool('orgx_improve_plan', { inputSchema: {}, outputSchema: z.object({ preserved: z.boolean() }) }, async () => ({ content: [], structuredContent: { preserved: true } }));
      const client = await connect(server);
      try {
        const listed = await client.listTools();
        for (const [name, output] of Object.entries(outputs)) {
          const tool = listed.tools.find((tool) => tool.name === name)!;
          if (profile === 'claude-directory-legacy' || legacyDirectoryContracts) {
            expect(tool.outputSchema, name).toBeUndefined();
            expect((await client.callTool({ name, arguments: {} })).structuredContent, name).toEqual(output);
          } else {
            expect(tool.outputSchema, name).toBeDefined();
          }
        }
        expect(listed.tools.find((tool) => tool.name === 'orgx_improve_plan')?.outputSchema?.properties).toHaveProperty('preserved');
      } finally {
        await Promise.allSettled([client.close(), server.close()]);
      }
    }
  });

  it('covers exactly the 48 operation and widget contracts', () => {
    expect(Object.keys(OPENAI_OUTPUT_SCHEMAS)).toEqual([
      ...CHATGPT_PUBLIC_SURFACE,
    ]);
    expect(Object.keys(OPENAI_OUTPUT_SCHEMAS)).toHaveLength(48);
    expect(getOpenAiOutputSchema('not_a_public_tool')).toBeUndefined();
  });

  it('advertises a non-empty, closed top-level schema for every public tool', async () => {
    const server = new McpServer({
      name: 'orgx-openai-schema-discovery',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);

    for (const name of CHATGPT_PUBLIC_SURFACE) {
      server.registerTool(
        name,
        { description: `${name} schema probe`, inputSchema: {} },
        async () => ({
          content: [{ type: 'text' as const, text: 'expected error' }],
          isError: true,
        })
      );
    }

    const client = await connect(server);
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).toEqual([
        ...CHATGPT_PUBLIC_SURFACE,
      ]);

      for (const tool of listed.tools) {
        expect(tool.outputSchema, tool.name).toMatchObject({
          type: 'object',
          additionalProperties: false,
        });
        expect(
          Object.keys(tool.outputSchema?.properties ?? {}),
          `${tool.name} must expose named output properties`
        ).not.toHaveLength(0);
        expect(
          findBooleanAdditionalProperties(tool.outputSchema),
          `${tool.name} must not use additionalProperties: true`
        ).toEqual([]);
      }

      // Compatibility output contracts remain callable on the explicit legacy profile.
      server.registerTool('scaffold_initiative', { inputSchema: {} }, async () => ({ content: [], isError: true }));
      const compatibilityListed = await client.listTools();
      const scaffold = compatibilityListed.tools.find(
        (tool) => tool.name === 'scaffold_initiative'
      );
      const scaffoldOutput = scaffold?.outputSchema as
        | {
            additionalProperties?: boolean;
            properties?: Record<string, unknown>;
          }
        | undefined;
      expect(scaffoldOutput?.additionalProperties).toBe(false);
      expect(Object.keys(scaffoldOutput?.properties ?? {})).toEqual(
        SCAFFOLD_OUTPUT_KEYS
      );
      expect(scaffoldOutput?.properties?.ok).toEqual({ type: 'boolean' });
      expect(scaffoldOutput?.properties?.mode).toEqual({
        type: 'string',
        enum: ['draft', 'scaffold', 'launch'],
      });
      expect(scaffoldOutput?.properties?.dependency_edges).toEqual({});

      const compactNestedProperties = {
        orgx_get_agent_status: 'agents',
        orgx_get_initiative_progress: 'workstreams',
        orgx_get_operator_brief: 'chronicle',
        orgx_check_execution_readiness: 'providers',
        orgx_get_workspace_context: 'data',
        orgx_inspect: 'entity',
        orgx_search: 'results',
        orgx_get_next_actions: 'recommendations',
        orgx_list_pending_decisions: 'decisions',
        orgx_widget_select_workspace: 'safe_first_calls',
      } as const;
      for (const [toolName, propertyName] of Object.entries(
        compactNestedProperties
      )) {
        const tool = listed.tools.find((candidate) => candidate.name === toolName);
        const output = tool?.outputSchema as
          | { properties?: Record<string, unknown> }
          | undefined;
        expect(output?.properties?.[propertyName], toolName).toBeDefined();
        expect(output?.properties?.[propertyName], toolName).not.toEqual({});
        expect(
          findUnportableSchemaPositions(tool?.outputSchema),
          `${toolName} must avoid the Inspector portability constructs`
        ).toEqual([]);
      }
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('validates representative success, empty, and inline error-compatible outputs', () => {
    expect(
      getToolOutputSchema('manage_lifecycle')!.safeParse({
        ok: true,
        action: 'pause',
        level: 'initiative',
        id: 'initiative-1',
        affected: {
          nodes: 3,
          runsPaused: 1,
          runsCancelled: 0,
          redispatched: 0,
        },
        message: 'Initiative paused.',
      }).success
    ).toBe(true);

    expect(
      getToolOutputSchema('review_artifact')!.safeParse({ artifact: null })
        .success
    ).toBe(true);

    expect(
      getToolOutputSchema('scaffold_initiative')!.safeParse({
        ok: false,
        error_kind: 'scaffold_initiative_failed',
        error: 'Workspace context could not be resolved.',
        resolution_hint: 'Pass workspace_id and retry.',
      }).success
    ).toBe(true);
  });

  const variantCases = [
    ['orgx_act', ORGX_ACT_OUTPUT_VARIANTS],
    ['orgx_plan', ORGX_PLAN_OUTPUT_VARIANTS],
    ['orgx_decide', ORGX_DECIDE_OUTPUT_VARIANTS],
    ['scaffold_initiative', buildScaffoldOutputVariants()],
  ] as const;

  for (const [tool, outputs] of variantCases) {
    it(`accepts every audited ${tool} result variant`, () => {
      for (const output of outputs) {
        expect(
          getToolOutputSchema(tool)!.safeParse(output).success,
          JSON.stringify(output)
        ).toBe(true);
      }
    });
  }

  it('accepts the common structured error envelope for every variant-heavy tool', () => {
    for (const tool of [
      'orgx_act',
      'orgx_plan',
      'orgx_decide',
      'scaffold_initiative',
    ] as const) {
      expect(
        getToolOutputSchema(tool)!.safeParse(COMMON_STRUCTURED_TOOL_ERROR)
          .success,
        tool
      ).toBe(true);
    }
  });

  it('lets MCP isError envelopes bypass success-schema validation', async () => {
    const server = new McpServer({
      name: 'orgx-openai-error-envelope',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'orgx_search',
      { description: 'Error envelope probe', inputSchema: {} },
      async () => ({
        content: [{ type: 'text' as const, text: 'Authentication required.' }],
        structuredContent: {
          error: {
            code: 'authentication_required',
            status: 401,
            message: 'Authentication required.',
            details: {
              required_scopes: ['initiatives:read'],
              required_scope_alternatives: [['initiatives:read']],
              missing_scope_alternatives: [['initiatives:read']],
              granted_scopes: [],
              grant_source_known: true,
              retryable: false,
            },
          },
        },
        isError: true,
      })
    );

    const client = await connect(server);
    try {
      const result = await client.callTool({
        name: 'orgx_search',
        arguments: {},
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: 'authentication_required', status: 401 },
      });
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('validates real orgx_plan value shapes through an MCP call', async () => {
    const server = new McpServer({
      name: 'orgx-plan-output-values',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'orgx_plan',
      {
        description: 'Plan value-shape probe',
        inputSchema: {
          variant: z.enum(['improve', 'edit', 'complete', 'resume']),
        },
      },
      async ({ variant }) => {
        const variantIndex = {
          improve: 3,
          edit: 4,
          complete: 5,
          resume: 6,
        }[variant];
        return {
          content: [{ type: 'text' as const, text: variant }],
          structuredContent: ORGX_PLAN_OUTPUT_VARIANTS[variantIndex],
        };
      }
    );

    const client = await connect(server);
    try {
      for (const variant of [
        'improve',
        'edit',
        'complete',
        'resume',
      ] as const) {
        const result = await client.callTool({
          name: 'orgx_plan',
          arguments: { variant },
        });
        expect(result.isError, variant).not.toBe(true);
        expect(result.structuredContent, variant).toEqual(
          ORGX_PLAN_OUTPUT_VARIANTS[
            { improve: 3, edit: 4, complete: 5, resume: 6 }[variant]
          ]
        );
      }
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('preserves newer nested API metadata behind a portable advertised schema', async () => {
    const server = new McpServer({
      name: 'orgx-agent-forward-compatible-output',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'get_agent_status',
      { description: 'Forward-compatible agent output probe', inputSchema: {} },
      async () => ({
        content: [{ type: 'text' as const, text: 'Agent status loaded.' }],
        structuredContent: {
          agents: [
            {
              agent_id: 'agent-1',
              agent_name: 'Eli',
              current_task: null,
              status: 'idle',
              progress: null,
              blockers: [],
              started_at: null,
              run_id: null,
              initiative_id: null,
              execution_target: 'cloud',
              api_only_state: 'warming',
            },
          ],
          summary: { total: 1, api_only_count: 1 },
          stalled_agents: [],
          message: 'One agent found.',
        },
      })
    );

    const client = await connect(server);
    try {
      const result = await client.callTool({
        name: 'get_agent_status',
        arguments: {},
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        agents: [{ agent_id: 'agent-1', agent_name: 'Eli' }],
        summary: { total: 1 },
      });
      expect(result.structuredContent).toHaveProperty(
        'agents.0.api_only_state',
        'warming'
      );
      expect(result.structuredContent).toHaveProperty(
        'summary.api_only_count',
        1
      );
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('keeps full runtime validation behind the portable JSON advertisement', async () => {
    const server = new McpServer({
      name: 'orgx-agent-portable-runtime-validation',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'get_agent_status',
      { description: 'Agent output validation probe', inputSchema: {} },
      async () => ({
        content: [{ type: 'text' as const, text: 'Malformed agent status.' }],
        structuredContent: {
          agents: 'not-an-array',
          summary: {},
          stalled_agents: [],
          message: 'Malformed.',
        },
      })
    );

    const client = await connect(server);
    try {
      const result = await client.callTool({
        name: 'get_agent_status',
        arguments: {},
      });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'text' }),
        ])
      );
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('declares and preserves the orgx_spawn estimate aliases returned by the API', async () => {
    const server = new McpServer({
      name: 'orgx-spawn-forward-compatible-output',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'orgx_spawn',
      { description: 'Forward-compatible spawn estimate probe', inputSchema: {} },
      async () => ({
        content: [{ type: 'text' as const, text: 'Estimate ready.' }],
        structuredContent: {
          _v2_tool: 'orgx_spawn' as const,
          _action: 'estimate' as const,
          routed_tool: 'classify_task_model' as const,
          estimate_only: true,
          reason: 'Matched standard engineering work.',
          estimatedTokens: 2400,
        },
      })
    );

    const client = await connect(server);
    try {
      const result = await client.callTool({
        name: 'orgx_spawn',
        arguments: {},
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual({
        _v2_tool: 'orgx_spawn',
        _action: 'estimate',
        routed_tool: 'classify_task_model',
        estimate_only: true,
        reason: 'Matched standard engineering work.',
        estimatedTokens: 2400,
      });
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('validates a durable orgx_spawn delegation receipt through an MCP call', async () => {
    const server = new McpServer({
      name: 'orgx-spawn-durable-output',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'orgx_spawn',
      { description: 'Durable delegation probe', inputSchema: {} },
      async () => ({
        content: [{ type: 'text' as const, text: 'Delegation accepted.' }],
        structuredContent: ORGX_SPAWN_DURABLE_OUTPUT,
      })
    );

    const client = await connect(server);
    try {
      const result = await client.callTool({
        name: 'orgx_spawn',
        arguments: {},
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        delegation_contract: 'durable_delegation_v2',
        job_id: 'job-789',
        dispatch_receipt: {
          dispatch: 'cloud_claimed',
          jobStatus: 'running',
          publishId: 'inngest-event-1',
        },
      });
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('keeps full scaffold validation behind the compact advertised schema', async () => {
    const server = new McpServer({
      name: 'orgx-scaffold-compact-output',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'scaffold_initiative',
      {
        description: 'Compact output validation probe',
        inputSchema: {
          variant: z.enum(['valid', 'malformed_nested', 'unexpected_root']),
        },
      },
      async ({ variant }) => {
        const valid = {
          ok: false,
          error_kind: 'billing_scaffold_limit_reached',
          usage: {
            scaffoldsUsed: 1,
            scaffoldsIncluded: 1,
            hasScaffolds: false,
          },
        };
        const structuredContent =
          variant === 'valid'
            ? valid
            : variant === 'malformed_nested'
            ? {
                ...valid,
                usage: { ...valid.usage, scaffoldsUsed: 'not-a-number' },
              }
            : { ...valid, unexpected: true };
        return {
          content: [{ type: 'text' as const, text: variant }],
          structuredContent,
        };
      }
    );

    const client = await connect(server);
    try {
      const valid = await client.callTool({
        name: 'scaffold_initiative',
        arguments: { variant: 'valid' },
      });
      expect(valid.isError).not.toBe(true);
      expect(valid.structuredContent).toEqual({
        ok: false,
        error_kind: 'billing_scaffold_limit_reached',
        usage: {
          scaffoldsUsed: 1,
          scaffoldsIncluded: 1,
          hasScaffolds: false,
        },
      });

      for (const variant of [
        'malformed_nested',
        'unexpected_root',
      ] as const) {
        const invalid = await client.callTool({
          name: 'scaffold_initiative',
          arguments: { variant },
        });
        expect(invalid.isError, variant).toBe(true);
        expect(invalid.content, variant).toEqual([
          expect.objectContaining({
            type: 'text',
            text: expect.stringContaining('Output validation error'),
          }),
        ]);
      }
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });

  it('rejects malformed search output at the delivery boundary with a useful error', async () => {
    const server = new McpServer({
      name: 'orgx-openai-malformed-output',
      version: '1.0.0',
    });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool(
      'orgx_search',
      { description: 'Malformed result probe', inputSchema: {} },
      async () => ({
        content: [{ type: 'text' as const, text: 'malformed' }],
        structuredContent: { unexpected: true },
      })
    );

    const client = await connect(server);
    try {
      const result = await client.callTool({
        name: 'orgx_search',
        arguments: {},
      });
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({ ok: false, error: { code: 'invalid_search_response' } });
      expect(result.content).toEqual([
        expect.objectContaining({
          type: 'text',
          text: expect.stringContaining('incomplete search response'),
        }),
      ]);
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });
});
