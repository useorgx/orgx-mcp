/**
 * One public contract per profile (live-QA A1/A2/A6).
 *
 * For every profile this runs the real worker (OrgXMcp) over an in-memory MCP
 * transport and checks that these all describe the same surface:
 *
 *   runtime tools/list  ==  bootstrap visible_tools + widget_only_tools
 *   chatgpt tools/list  ==  CHATGPT_PUBLIC_SURFACE == chatgpt-app-submission.json
 *                           == OPENAI_OUTPUT_SCHEMAS (with matching annotations)
 *   v2 tools/list       ==  server.json (names and annotations)
 *   every outputTemplate / ui.resourceUri is a listed resource with a widget file
 *   every tool a served widget calls (callTool, live refresh) is on the profile,
 *     after runtime aliases, or is a documented exception (never on chatgpt/v2)
 *   one visibility per tool (openai/visibility agrees with ui.visibility), and
 *     every widget-called tool is widget-accessible
 *   the widget source, the widget runtime and src/widgetToolContract.ts agree
 *   every widget resource declares openai/widgetCSP + openai/widgetDomain, and
 *     ChatGPT clients get ui.domain on every profile
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { CallToolResultSchema, CreateTaskResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { JSDOM } from 'jsdom';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import serverManifest from '../server.json';
import submission from '../chatgpt-app-submission.json';
import { AUTHORIZATION_PRESETS } from '../src/authorizationPolicy';
import { createEmptyMcpActivationState } from '../src/mcpActivationTracker';
import { OPENAI_OUTPUT_SCHEMAS, getToolOutputSchema } from '../src/openaiOutputSchemas';
import { CANONICAL_OUTPUT_SCHEMAS } from '../src/openaiOutputSchemas/canonical';
import { getPublicOperationContract } from '../src/publicOperationContracts';
import { checkAuthRequirements } from '../src/authHelpers';
import { buildAgentWorkReceiptImportRequest } from '../src/agentWorkReceiptV1';
import { RECEIPT_OPERATION_OUTPUT_SCHEMAS } from '../src/receiptOperationTools';
import { OrgXApiError } from '../src/orgxApi';
import { WIDGET_RESOURCES } from '../src/toolDefinitions';
import {
  CHATGPT_PUBLIC_SURFACE,
  CLAUDE_CODE_BASE_TOOLS,
  CLAUDE_CODE_WORKFLOW_TOOLS,
  CLAUDE_DIRECTORY_SURFACE,
  TOOL_PROFILE_NAMES,
} from '../src/toolProfiles';
import { isModelVisibleToolMeta } from '../src/toolVisibility';
import {
  CHATGPT_REACHABLE_PROFILES,
  WIDGET_CALL_PROFILE_EXCEPTIONS,
  WIDGET_ONLY_TOOL_IDS,
  WIDGET_RUNTIME_TOOL_ALIASES,
  WIDGET_TOOL_CALLS,
  isWidgetOnlyTool,
  liveRefreshToolFor,
  widgetCalledTools,
} from '../src/widgetToolContract';
import {
  WIDGET_CSP_NEEDS,
  buildWidgetMeta,
  parseWidgetResourceUri,
  toSkybridgeResourceUri,
  toVersionTolerantWidgetResourceUri,
  widgetCspNeedsForUri,
} from '../src/widgetConfig';
import { createEmptyMcpSessionReentryState } from '../src/welcomeBackContext';
import { getSharedJsonSchemaValidator } from '../src/cachedJsonSchemaValidator';
import { MAX_TOOL_INPUT_ELEMENTS } from '../src/mcpInputLimits';
import { WAIT_DECISION_TOOL_ID } from '../src/decisionTaskStore';
import { PREVIEW_RUN_BOOTSTRAP_TOOL_ID, RUN_BOOTSTRAP_TOOL_ID } from '../src/runBootstrap';

const apiMocks = vi.hoisted(() => ({
  callOrgxApiJson: vi.fn(),
  callOrgxApiRaw: vi.fn(),
  fetchContextPack: vi.fn(),
  fetchContextPreparation: vi.fn(),
  captureWorkerPosthogEvent: vi.fn(),
}));

vi.mock('agents/mcp', () => ({
  McpAgent: class McpAgent {
    async getInitializeRequest() { return (this as any).ctx.storage.get('initializeRequest'); }
    async updateProps(props: unknown) {
      await (this as any).ctx.storage.put('props', props ?? {});
      (this as any).props = props;
    }
    static serve() {
      return { fetch: vi.fn(async () => new Response(null, { status: 501 })) };
    }
    static serveSSE() {
      return { fetch: vi.fn(async () => new Response(null, { status: 501 })) };
    }
  },
}));
vi.mock('../src/oauth', () => ({ OAuthState: class OAuthState {} }));
vi.mock('@sentry/cloudflare', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  wrapMcpServerWithSentry: <T>(server: T) => server,
  withSentry: <T>(_options: unknown, worker: T) => worker,
}));
vi.mock('@cloudflare/workers-oauth-provider', () => ({
  default: class OAuthProvider {
    async fetch() {
      return new Response(null, { status: 501 });
    }
  },
}));
vi.mock('../src/orgxApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/orgxApi')>();
  return {
    ...actual,
    callOrgxApiJson: apiMocks.callOrgxApiJson,
    callOrgxApiRaw: apiMocks.callOrgxApiRaw,
  };
});
vi.mock('../src/contextPack', () => ({
  fetchContextPack: apiMocks.fetchContextPack,
  fetchContextPreparation: apiMocks.fetchContextPreparation,
}));
vi.mock('../src/posthogTelemetry', () => ({
  captureWorkerPosthogEvent: apiMocks.captureWorkerPosthogEvent,
  resolveAnonymousDistinctId: () => 'surface-contract',
}));

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const INITIATIVE_ID = '22222222-2222-4222-8222-222222222222';

/** Profiles a client can connect with (full is internal-only). */
const EXTERNAL_PROFILES = TOOL_PROFILE_NAMES.filter((name) => name !== 'full');
const READ_PRESET_PROFILES = new Set(['read-only']);

type ListedTool = {
  name: string;
  title?: string;
  description?: string;
  annotations?: Record<string, unknown>;
  outputSchema?: unknown;
  inputSchema?: { properties?: Record<string, unknown>; required?: string[] };
  _meta?: Record<string, unknown>;
};

async function connectProfile(
  profile: string,
  clientName = 'surface-contract',
  grantedScopes?: readonly string[],
  staleSession?: { previousProfile: string },
  freshSse = false,
  sqlite?: DatabaseSync,
  claudeCodeWorkflows = false,
) {
  const { OrgXMcp } = await import('../src/index');
  const worker = Object.create(OrgXMcp.prototype) as Record<string, any>;
  worker.props = {
    profile,
    ...(claudeCodeWorkflows ? { claudeCodeWorkflows } : {}),
    ...(profile === 'full' ? { authSource: 'run_token' } : {}),
    userId: 'surface-contract-user',
    orgxUserId: '33333333-3333-4333-8333-333333333333',
    scope: (grantedScopes ?? (READ_PRESET_PROFILES.has(profile)
      ? AUTHORIZATION_PRESETS.read.scopes
      : AUTHORIZATION_PRESETS.operate.scopes
    )).join(' '),
    workspace_id: WORKSPACE_ID,
  };
  const stored = new Map<string, unknown>(staleSession ? [
    ['props', { ...worker.props, profile: staleSession.previousProfile }],
    ['initializeRequest', { jsonrpc: '2.0', method: 'initialize', id: 1 }],
  ] : []);
  worker.ctx = {
    id: { toString: () => `surface-${profile}` },
    storage: {
      get: vi.fn(async (key: string) => stored.get(key)),
      put: vi.fn(async (key: string, value: unknown) => { stored.set(key, value); }),
      sql: { exec: sqlite ? (query: string, ...params: SQLInputValue[]) => {
        const rows = sqlite.prepare(query).all(...params);
        return Object.assign(rows, { toArray: () => rows });
      } : vi.fn(() => []) },
    },
    waitUntil: vi.fn((promise: Promise<unknown>) => promise),
  };
  worker.env = {
    ORGX_API_URL: 'https://api.useorgx.test',
    ORGX_WEB_URL: 'https://useorgx.test',
    MCP_SERVER_URL: 'https://mcp.useorgx.test',
    MCP_JWT_SECRET: 'test-only-secret',
    OAUTH_KV: { get: vi.fn(async () => null), put: vi.fn(async () => undefined) },
  };
  worker.sessionContext = {};
  worker.sessionAuth = {};
  worker.sessionSqlInitialized = false;
  worker.mcpActivationState = createEmptyMcpActivationState();
  worker.mcpSessionReentryState = createEmptyMcpSessionReentryState();
  worker._isNewSession = false;
  worker.widgetDebugEvents = [];
  worker.toolResultGuidanceInstalled = false;
  worker.fetchEntityRecord = vi.fn(async () => ({
    id: WORKSPACE_ID,
    type: 'workspace',
    title: 'Surface contract workspace',
    workspace_id: WORKSPACE_ID,
  }));
  worker.fetchEntityCollection = vi.fn(async () => []);
  worker.getSessionId = () => `surface-${profile}`;

  if (freshSse) await worker.updateProps(worker.props);
  await worker._doInit();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client(
    { name: clientName, version: '1.0.0' },
    { jsonSchemaValidator: getSharedJsonSchemaValidator() },
  );
  await worker.server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, worker };
}

const pendingDecisionsPayload = {
  decisions: [{ id: 'decision-1', title: 'Ship it?', status: 'pending', urgency: 'high' }],
  total_pending: 1,
  summary: { critical: 0, high: 1, medium: 0, low: 0 },
  message: '1 decision needs you',
  proof: {
    last_accepted: {
      artifact_id: 'artifact-1',
      title: 'Accepted output',
      accepted_at: '2026-10-02T12:00:00.000Z',
      accepted_by: 'you',
      url: 'https://useorgx.com/artifacts/artifact-1',
    },
    completed_unaccepted: 2,
  },
  _widget_meta: { approval_tokens: { 'decision-1': 'signed-token' } },
};

beforeAll(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('offline in tests', { status: 503 }))
  );
  apiMocks.callOrgxApiRaw.mockImplementation(
    async () =>
      new Response('<!doctype html><html><body>widget</body></html>', {
        headers: { 'content-type': 'text/html' },
      })
  );
  apiMocks.callOrgxApiJson.mockImplementation(
    async (_env: unknown, path: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { tool_id?: string };
      if (path === '/api/tools/execute' && body.tool_id === 'get_pending_decisions') {
        return Response.json({ ok: true, data: structuredClone(pendingDecisionsPayload) });
      }
      const url = new URL(path, 'https://api.useorgx.test');
      if (url.pathname === '/api/entities' && url.searchParams.get('type') === 'workspace') {
        return Response.json({
          data: [{ id: WORKSPACE_ID, name: 'Surface contract workspace' }],
        });
      }
      return Response.json({ ok: true, data: {} });
    }
  );
  apiMocks.fetchContextPreparation.mockResolvedValue({
    context_pack: null,
    context_capsule: null,
    context_delivery: null,
  });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function widgetStemOf(uri: string): string {
  return parseWidgetResourceUri(uri)
    .widgetFile.replace(/\.skybridge\.html$/, '')
    .replace(/\.html$/, '');
}

function templateUrisOf(tool: ListedTool): string[] {
  const meta = tool._meta ?? {};
  const ui = meta.ui as { resourceUri?: unknown } | undefined;
  return [meta['openai/outputTemplate'], ui?.resourceUri].filter(
    (value): value is string => typeof value === 'string'
  );
}

/** The widget's HTML plus its own modules (shared/panel/*), as served. */
function widgetSource(stem: string): string {
  const html = readFileSync(resolve(root, 'public/widgets', `${stem}.html`), 'utf8');
  const modules = [...html.matchAll(/\b(?:src|href)="(shared\/panel\/[^"]+)"/g)].map((m) => m[1]!);
  return [html, ...modules.map((path) => readFileSync(resolve(root, 'public/widgets', path), 'utf8'))].join('\n');
}

/** callTool / callToolResult / callServerTool names written as literals. */
function parseWidgetToolCalls(source: string): string[] {
  const names = new Set<string>();
  const re = /\b(?:callTool|callToolResult|callServerTool|callWidgetRead|callWidgetToolResult)\(\s*['"]([a-z0-9_]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) names.add(match[1]!);
  return [...names].sort();
}

const listedByProfile = new Map<string, ListedTool[]>();
async function listProfile(profile: string): Promise<ListedTool[]> {
  const cached = listedByProfile.get(profile);
  if (cached) return cached;
  const { client } = await connectProfile(profile);
  const listed = (await client.listTools()).tools as ListedTool[];
  listedByProfile.set(profile, listed);
  return listed;
}

describe('one public contract per profile', () => {
  it('exposes task startup only to the extended OAuth profile with both write scopes', async () => {
    const normalResponse = apiMocks.callOrgxApiJson.getMockImplementation()!;
    const taskId = '44444444-4444-4444-8444-444444444444';
    const launchId = '55555555-5555-4555-8555-555555555555';
    const workstreamId = '66666666-6666-4666-8666-666666666666';
    const digest = `sha256:${'b'.repeat(64)}`;
    const launch = vi.fn(async () => Response.json({
      data: {
        launch_id: launchId, jobs: [{ status: 'dispatched' }],
        startup_context: { schema_version: 'orgx.task-startup-context/v1', snapshot: {
          scope: { workspace_id: WORKSPACE_ID, initiative_id: INITIATIVE_ID, task_id: taskId, workstream_id: workstreamId },
        } },
      },
      meta: { mode: 'execute', workspaceId: WORKSPACE_ID, dispatched: true },
    }, { status: 202 }));
    apiMocks.callOrgxApiJson.mockImplementation(async (...args) => args[1] === '/api/v1/runs/bootstrap'
      ? launch() : normalResponse(...args));
    const clients: Client[] = [];
    try {
      const extended = await connectProfile('extended');
      clients.push(extended.client);
      extended.worker.env.ORGX_INTERNAL_SECRET = 'fixture-signing-secret';
      const narrow = await connectProfile('extended', 'surface-launch-read', AUTHORIZATION_PRESETS.read.scopes);
      clients.push(narrow.client);
      const defaultProfile = await connectProfile('v2');
      clients.push(defaultProfile.client);
      const listed = (await extended.client.listTools()).tools;
      expect(listed.find((tool) => tool.name === PREVIEW_RUN_BOOTSTRAP_TOOL_ID)?.annotations).toMatchObject({ readOnlyHint: true });
      expect(listed.find((tool) => tool.name === RUN_BOOTSTRAP_TOOL_ID)?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      for (const client of [narrow.client, defaultProfile.client]) {
        const names = (await client.listTools()).tools.map((tool) => tool.name);
        expect(names).not.toContain(PREVIEW_RUN_BOOTSTRAP_TOOL_ID);
        expect(names).not.toContain(RUN_BOOTSTRAP_TOOL_ID);
      }
      const key = 'surface-start-1';
      const result = await extended.client.callTool({ name: RUN_BOOTSTRAP_TOOL_ID, arguments: {
        workspace_id: WORKSPACE_ID, initiative_id: INITIATIVE_ID, task_id: taskId,
        expected_aggregate_version: 2, launch_plan_digest: digest, cost_ceiling_cents: 200, idempotency_key: key,
      } });
      expect(result.structuredContent).toMatchObject({ data: { launch_id: launchId } });
      expect(launch).toHaveBeenCalledTimes(1);
      const call = apiMocks.callOrgxApiJson.mock.calls.find((args) => args[1] === '/api/v1/runs/bootstrap');
      expect(call?.[2]).toMatchObject({ method: 'POST', headers: { 'Idempotency-Key': key } });
      expect(call?.[3]).toMatchObject({ userId: 'surface-contract-user', allowFallback: false });
    } finally {
      apiMocks.callOrgxApiJson.mockImplementation(normalResponse);
      await Promise.all(clients.map((client) => client.close()));
    }
  });

  it('exposes decision Tasks only for eligible sessions and reads the canonical scoped decision', async () => {
    const sqlite = new DatabaseSync(':memory:');
    const decisionId = '44444444-4444-4444-8444-444444444444';
    const normalResponse = apiMocks.callOrgxApiJson.getMockImplementation()!;
    let status = 'pending';
    const readDecision = vi.fn((options: unknown) => {
      expect(options).toMatchObject({ userId: 'surface-contract-user', orgxUserId: '33333333-3333-4333-8333-333333333333' });
      return Response.json({ data: { id: decisionId, workspace_id: WORKSPACE_ID, status }, meta: { workspaceId: WORKSPACE_ID } });
    });
    apiMocks.callOrgxApiJson.mockImplementation(async (...args) => args[1] === `/api/v1/decisions/${decisionId}`
      ? readDecision(args[3]) : normalResponse(...args));
    const connections: Client[] = [];
    try {
      const extended = await connectProfile('extended', 'surface-tasks', undefined, undefined, false, sqlite);
      const ordinary = await connectProfile('v2');
      const unscoped = await connectProfile('extended', 'surface-tasks', []);
      connections.push(extended.client, ordinary.client, unscoped.client);
      expect(extended.client.getServerCapabilities()?.tasks).toHaveProperty('requests.tools.call');
      expect(ordinary.client.getServerCapabilities()?.tasks).toBeUndefined();
      expect(unscoped.client.getServerCapabilities()?.tasks).toBeUndefined();
      const result = await extended.client.request({ method: 'tools/call', params: {
        name: WAIT_DECISION_TOOL_ID, arguments: { workspace_id: WORKSPACE_ID, decision_id: decisionId },
        task: { ttl: 60_000 },
      } }, CreateTaskResultSchema);
      expect(result.task.status).toBe('input_required');
      expect(readDecision).toHaveBeenCalledTimes(1);
      expect(await extended.client.experimental.tasks.getTask(result.task.taskId)).toMatchObject({ status: 'input_required' });
      expect(readDecision).toHaveBeenCalledTimes(1);

      const tasks = extended.client.experimental.tasks;
      let wake: (() => void) | undefined;
      apiMocks.callOrgxApiRaw.mockImplementationOnce(async (_env, path, _init, auth) => {
        expect(path).toMatch(new RegExp(`^/api/v1/decisions/${decisionId}\\?stream_ms=`));
        expect(auth).toMatchObject({ accept: 'text/event-stream', userId: 'surface-contract-user' });
        const encoder = new TextEncoder();
        return new Response(new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(`event: connected\ndata: {"workspaceId":"${WORKSPACE_ID}"}\n\n`));
            wake = () => controller.enqueue(encoder.encode('id: ledger.resume\nevent: ledger_event\ndata: {}\n\n'));
          },
        }), { headers: { 'content-type': 'text/event-stream' } });
      });
      const waited = tasks.getTaskResult(result.task.taskId, CallToolResultSchema);
      await vi.waitFor(() => expect(wake).toBeTypeOf('function'));
      expect(readDecision).toHaveBeenCalledTimes(1);
      status = 'approved';
      wake!();
      expect(await waited).toMatchObject({ structuredContent: { status: 'approved' } });
      expect(await tasks.getTask(result.task.taskId)).toMatchObject({ status: 'completed' });
      expect(readDecision).toHaveBeenCalledTimes(2);
    } finally {
      await Promise.all(connections.map((client) => client.close()));
      apiMocks.callOrgxApiJson.mockImplementation(normalResponse);
      sqlite.close();
    }
  });

  it('does not request conversation tracking metadata on the directory profile', async () => {
    for (const tool of await listProfile('claude-directory')) {
      expect(tool.inputSchema?.properties, tool.name).not.toHaveProperty('_context');
    }
  });
  it.each(EXTERNAL_PROFILES)(
    '%s: bootstrap reports exactly the tools/list, split by who may call them',
    async (profile) => {
      const { client } = await connectProfile(profile);
      const listed = (await client.listTools()).tools as ListedTool[];
      const names = listed.map((tool) => tool.name).sort();
      const bootstrapTool = names.includes('orgx_bootstrap')
        ? 'orgx_bootstrap'
        : names.includes('orgx_widget_select_workspace') ? 'orgx_widget_select_workspace' : null;
      if (!bootstrapTool) return;

      const result = await client.callTool({
        name: bootstrapTool,
        arguments: { workspace_id: WORKSPACE_ID },
      });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      const payload = result.structuredContent as {
        visible_tools: string[];
        widget_only_tools: string[];
        visible_tools_count: number;
        listed_tools_count: number;
        safe_first_calls: Array<{ tool: string; args: Record<string, unknown> }>;
        recommended_workflows: Record<string, string[]>;
      };
      // Exercise the real handler through SDK JSON Schema validation, then
      // ensure the runtime schema retains every routing hint it produced.
      const validated = CANONICAL_OUTPUT_SCHEMAS.orgx_bootstrap.parse(payload);
      expect(validated.safe_first_calls).toEqual(payload.safe_first_calls);
      expect(validated.recommended_workflows).toEqual(payload.recommended_workflows);

      const modelVisible = listed
        .filter((tool) => isModelVisibleToolMeta(tool._meta))
        .map((tool) => tool.name)
        .sort();
      expect(payload.visible_tools).toEqual(modelVisible);
      expect([...payload.visible_tools, ...payload.widget_only_tools].sort()).toEqual(names);
      expect(payload.listed_tools_count).toBe(names.length);
      expect(payload.visible_tools_count).toBe(modelVisible.length);
      for (const call of payload.safe_first_calls) {
        expect(payload.visible_tools, `${profile} safe_first_calls`).toContain(call.tool);
      }
      for (const [workflow, tools] of Object.entries(payload.recommended_workflows)) {
        for (const tool of tools) {
          expect(payload.visible_tools, `${profile} ${workflow}`).toContain(tool);
        }
      }
      if (profile === 'claude-directory') {
        expect(payload.recommended_workflows.plan_feature).toContain('orgx_start_plan');
        expect(payload.recommended_workflows.execute_task).toContain('orgx_start_agent_task');
        expect(payload.recommended_workflows.human_decision_review).toEqual([
          'orgx_list_pending_decisions', 'orgx_open_decision_review',
        ]);
        expect(payload.recommended_workflows.review_and_prove_work).toContain('orgx_complete_work_with_proof');
      }
      if (profile === 'chatgpt') {
        expect(payload.safe_first_calls).toContainEqual({
          tool: 'orgx_get_operator_brief', args: { period: '30d' },
        });
        expect(payload.recommended_workflows.preserve_work_receipt).toContain('orgx_submit_work_receipt');
        const schema = getToolOutputSchema(bootstrapTool)!;
        expect(schema.safeParse({ ...payload, safe_first_calls: 'malformed' }).success).toBe(false);
        expect(schema.safeParse({ ...payload, undeclared_top_level: true }).success).toBe(false);
      }
    },
    30000
  );

  it.each(EXTERNAL_PROFILES)(
    '%s: one visibility per tool; widget-only tools are hidden from the model and widget-accessible',
    async (profile) => {
      for (const tool of await listProfile(profile)) {
        const meta = tool._meta ?? {};
        const ui = meta.ui as { visibility?: string[] } | undefined;
        const widgetOnly = isWidgetOnlyTool(tool.name);
        expect(meta['openai/visibility'], tool.name).toBe(widgetOnly ? 'private' : 'public');
        expect(ui?.visibility, tool.name).toEqual(widgetOnly ? ['app'] : ['model', 'app']);
        if (widgetOnly) expect(meta['openai/widgetAccessible'], tool.name).toBe(true);
      }
    },
    30000
  );

  it.each(EXTERNAL_PROFILES)(
    '%s: every template is a listed resource backed by a widget file',
    async (profile) => {
      const { client } = await connectProfile(profile);
      const listed = (await client.listTools()).tools as ListedTool[];
      const resources = new Set(client.getServerCapabilities()?.resources
        ? (await client.listResources()).resources.map((r) => r.uri) : []);
      for (const tool of listed) {
        for (const uri of templateUrisOf(tool)) {
          expect(resources, `${profile} ${tool.name} -> ${uri}`).toContain(uri);
          const stem = widgetStemOf(uri);
          expect(existsSync(resolve(root, 'public/widgets', `${stem}.html`)), stem).toBe(true);
          expect(WIDGET_TOOL_CALLS, `${stem} missing from WIDGET_TOOL_CALLS`).toHaveProperty(stem);
        }
      }
    },
    30000
  );

  it.each(EXTERNAL_PROFILES)(
    '%s: every tool a served widget calls is on the profile and widget-accessible',
    async (profile) => {
      const listed = await listProfile(profile);
      const byName = new Map(listed.map((tool) => [tool.name, tool]));
      const exceptions = WIDGET_CALL_PROFILE_EXCEPTIONS[profile] ?? {};
      const usedExceptions = new Set<string>();
      const missing: string[] = [];

      for (const tool of listed) {
        const stems = new Set(templateUrisOf(tool).map(widgetStemOf));
        const needed = new Set<string>();
        for (const stem of stems) widgetCalledTools(stem).forEach((name) => needed.add(name));
        if (stems.size) {
          const refresh = liveRefreshToolFor(tool.name);
          if (refresh) needed.add(refresh);
        }
        for (const name of needed) {
          const target = byName.get(name);
          if (target) {
            expect(
              target._meta?.['openai/widgetAccessible'],
              `${profile}: ${name} (called by the ${[...stems].join(',')} widget) must be widget-accessible`
            ).toBe(true);
          } else if (exceptions[name]) {
            usedExceptions.add(name);
          } else {
            missing.push(`${tool.name} -> ${[...stems].join(',')} calls ${name}`);
          }
        }
      }

      expect(missing, `${profile} serves widgets whose tools it does not list:\n${missing.join('\n')}`).toEqual([]);
      expect(
        Object.keys(exceptions).filter((name) => !usedExceptions.has(name)),
        `${profile} has stale WIDGET_CALL_PROFILE_EXCEPTIONS`
      ).toEqual([]);
    },
    30000
  );

  it('allows no widget-call exception on a ChatGPT-reachable profile', () => {
    for (const profile of CHATGPT_REACHABLE_PROFILES) {
      expect(WIDGET_CALL_PROFILE_EXCEPTIONS[profile]).toBeUndefined();
    }
  });

  it('claude-directory: every listed tool supplies the title annotation required by the directory scanner', async () => {
    const listed = await listProfile('claude-directory');
    expect(listed.map((tool) => tool.name).sort()).toEqual(
      [...CLAUDE_DIRECTORY_SURFACE].sort()
    );
    for (const tool of listed) {
      expect(tool.title?.trim(), tool.name).toBeTruthy();
      expect(tool.annotations?.title, tool.name).toBe(tool.title);
      expect(tool.description?.length, tool.name).toBeGreaterThan(0);
      expect.soft(tool.description, tool.name).not.toMatch(/NEXT:|DO NOT USE|USE WHEN:|\borgx_\w+|\bfollow (?:validated )?next_calls?\b/i);
    }
  }, 30000);

  it('claude-directory: discloses consequential actions in the tool descriptions themselves', async () => {
    const tools = await listProfile('claude-directory');
    const descriptions = new Map(tools.map(t => [t.name, t.description]));
    const update = descriptions.get('orgx_update_work');
    expect.soft(update).toMatch(/delet\w* (?:prior|previous) readings/i);
    expect.soft(update).toMatch(/delet\w* workspace rules/i);
    expect.soft(update).toMatch(/replace or delete workspace rules and unconfirmed facts.*every app connected/i);
    expect.soft(update).toMatch(/propose a block on files or commands in connected coding tools.*only after the owner approves.*deleting the rule does not lift it/i);
    expect.soft(update).toMatch(/replace unsigned task acceptance criteria/i);
    expect.soft(update).toMatch(/spending limits.*tool (permissions|access)/i);
    expect.soft(update).toMatch(/evaluation.*cost/i);
    expect.soft(descriptions.get('orgx_complete_plan')).toMatch(/confirmed operating agreement/i);
    const proof = descriptions.get('orgx_complete_work_with_proof');
    expect.soft(proof).toMatch(/send .*source excerpts.*model provider.*cost/i);
    expect.soft(proof).toMatch(/in progress.*blocked/i);
    const shared = await listProfile('chatgpt');
    const effects = (profile: ListedTool[], name: string) =>
      profile.find(t => t.name === name)?.inputSchema?.properties?.effects;
    const withoutDescriptions = (value: unknown) =>
      JSON.parse(JSON.stringify(value, (key, v) => key === 'description' ? undefined : v));
    for (const name of ['orgx_start_agent_task', 'orgx_handoff_task']) {
      expect(effects(tools, name), name).toMatchObject({
        description: expect.stringMatching(/workspace defaults/i),
        properties: { allowed: { description: expect.stringMatching(/human approvals/i) } },
      });
      expect(withoutDescriptions(effects(tools, name)), name).toEqual(withoutDescriptions(effects(shared, name)));
    }
    for (const name of ['orgx_start_agent_task', 'orgx_handoff_task', 'orgx_launch_initiative', 'orgx_resume_work', 'orgx_retry_work']) {
      const description = descriptions.get(name);
      expect.soft(description, name).toMatch(/model costs/i);
      expect.soft(description, name).toMatch(/send email.*messages/i);
      expect.soft(description, name).toMatch(/merge.*deploy.*publish packages/i);
      expect.soft(description, name).toMatch(/approval/i);
    }
  }, 30000);

  it('claude-directory: discloses work triggered by human review without changing ChatGPT callbacks', async () => {
    const claude = new Map((await listProfile('claude-directory')).map(tool => [tool.name, tool]));
    const chatgpt = new Map((await listProfile('chatgpt')).map(tool => [tool.name, tool]));
    for (const name of ['orgx_widget_approve_artifact', 'orgx_widget_request_artifact_changes', 'orgx_widget_decide']) {
      const listed = claude.get(name)!;
      const shared = chatgpt.get(name)!;
      expect(isModelVisibleToolMeta(listed._meta), name).toBe(false);
      expect(shared.description, name).toBe(getPublicOperationContract(name)?.description);
      // Claude already omits the optional ChatGPT client context.
      const { _context, ...properties } = shared.inputSchema?.properties ?? {};
      expect(listed.inputSchema, name).toEqual({ ...shared.inputSchema, properties });
      expect(listed._meta?.['mcp/securitySchemes'], name).toEqual(shared._meta?.['mcp/securitySchemes']);
      const text = listed.description;
      expect.soft(text, name).toMatch(/person.*click/i);
      expect.soft(text, name).toMatch(/model costs/i);
      expect.soft(text, name).toMatch(/documents.*pull requests/i);
      expect.soft(text, name).toMatch(/human approval.*send email.*merge code.*publish packages/i);
      if (name !== 'orgx_widget_request_artifact_changes') {
        expect.soft(text, name).toMatch(/complete the linked task.*start the next/i);
      }
      if (name !== 'orgx_widget_approve_artifact') {
        expect.soft(text, name).toMatch(/reopen the task.*rework/i);
      }
      if (name === 'orgx_widget_decide') {
        expect.soft(text).toMatch(/apply a proposed objective edit/i);
        expect.soft(text).toMatch(/approve or deny a pending action/i);
        expect.soft(text).toMatch(/resume an agent run/i);
        expect.soft(text).toMatch(/command once/i);
        expect.soft(text).toMatch(/approving a pending action lets it run.*send email.*merge code.*deploy/i);
        expect.soft(listed.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
        expect.soft(shared.annotations).toMatchObject({ destructiveHint: false, openWorldHint: false });
      }
    }
    const resume = claude.get('resume_agent_run')!.description;
    expect.soft(resume).toMatch(/restart.*agent run.*model costs.*send email.*deploy/i);
    expect.soft(claude.get('orgx_cancel_work')!.description).toMatch(/stops active agent runs.*cannot be resumed/i);
    expect.soft(claude.get('orgx_save_plan')!.description).toMatch(/overwrite/i);
  }, 30000);

  it('claude-directory: keeps all 14 MCP Apps pages and 48 tools without ChatGPT Skybridge aliases', async () => {
    const { client } = await connectProfile('claude-directory', 'claude-ai');
    try {
      const pages = WIDGET_RESOURCES.map(({ uri }) => uri).sort();
      const { resources } = await client.listResources();
      expect(resources).toHaveLength(14);
      expect(resources.map(({ uri }) => uri).sort()).toEqual(pages);
      const { resourceTemplates } = await client.listResourceTemplates();
      expect(resourceTemplates.map(({ uriTemplate }) => uriTemplate).sort()).toEqual(
        pages.map(toVersionTolerantWidgetResourceUri).sort()
      );

      const { tools } = await client.listTools();
      const chatgpt = new Map((await listProfile('chatgpt')).map((tool) => [tool.name, tool]));
      expect(tools).toHaveLength(48);
      expect(tools.filter((tool) => isModelVisibleToolMeta(tool._meta))).toHaveLength(41);
      const callbacks = tools.filter((tool) => !isModelVisibleToolMeta(tool._meta));
      expect(callbacks).toHaveLength(7);
      expect(callbacks.map(({ name }) => name).sort()).toEqual([...WIDGET_ONLY_TOOL_IDS].sort());
      for (const { name, _meta } of tools) {
        const counterpart = chatgpt.get(name);
        expect(counterpart, name).toBeDefined();
        expect(_meta, name).not.toHaveProperty('openai/outputTemplate');
        expect(JSON.stringify(_meta), name).not.toMatch(/skybridge/i);
        const ui = _meta?.ui as { resourceUri?: string } | undefined;
        const chatgptUi = counterpart?._meta?.ui as { resourceUri?: string } | undefined;
        expect(ui?.resourceUri, name).toBe(chatgptUi?.resourceUri);
        if (ui?.resourceUri) expect(pages, name).toContain(ui.resourceUri);
        if (ui?.resourceUri && isModelVisibleToolMeta(_meta)) {
          expect(counterpart?._meta?.['openai/outputTemplate'], name).toBe(toSkybridgeResourceUri(ui.resourceUri));
        }
      }
      expect(chatgpt.get('orgx_get_work_receipt')?._meta?.['openai/outputTemplate']).toContain('.skybridge.html');
    } finally {
      await client.close();
    }
  }, 30000);

  it('claude-directory: exposes the optional update session ID as a string without resolving references', async () => {
    const update = (await listProfile('claude-directory')).find(tool => tool.name === 'orgx_update_work');
    expect(update?.inputSchema?.properties).toMatchObject({
      session_id: { type: 'string', minLength: 1 },
    });
    expect(update?.inputSchema?.required ?? []).not.toContain('session_id');
  });

  it('claude-directory: a read grant follows operation scope contracts and excludes work mutations', async () => {
    const { client, worker } = await connectProfile(
      'claude-directory', 'directory-read-grant', AUTHORIZATION_PRESETS.read.scopes
    );
    try {
      const listed = (await client.listTools()).tools.map((tool) => tool.name).sort();
      expect(listed).toEqual(CLAUDE_DIRECTORY_SURFACE.filter((id) => {
        const contract = getPublicOperationContract(id);
        expect(contract, `Missing scope contract for ${id}`).toBeDefined();
        return checkAuthRequirements(contract?.securitySchemes, 'directory-read-grant', AUTHORIZATION_PRESETS.read.scopes).isAuthorized;
      }).sort());
      for (const name of [
        'orgx_create_task', 'orgx_create_initiative_hierarchy', 'orgx_update_work', 'orgx_start_plan',
        'orgx_start_agent_task', 'orgx_capture_decision', 'orgx_attach_artifact',
        'orgx_submit_work_receipt', 'orgx_complete_work_with_proof', 'orgx_cancel_work',
        'orgx_retry_work', 'orgx_resume_work', 'orgx_launch_initiative',
      ]) {
        expect(listed, `${name} must require a write grant`).not.toContain(name);
      }
    } finally {
      await Promise.allSettled([client.close(), worker.server.close()]);
    }
  }, 30000);

  it.each(['chatgpt', 'v2'])('%s: directory title annotations do not change the OpenAI review descriptors', async (profile) => {
    for (const tool of await listProfile(profile)) {
      expect(tool.annotations, tool.name).not.toHaveProperty('title');
    }
  }, 30000);

  it('chatgpt: tools/list == profile == submission manifest == output schemas', async () => {
    const listed = await listProfile('chatgpt');
    const names = listed.map((tool) => tool.name).sort();
    expect(names).toEqual([...CHATGPT_PUBLIC_SURFACE].sort());
    expect(Object.keys(submission.tools).sort()).toEqual(names);
    expect(Object.keys(OPENAI_OUTPUT_SCHEMAS).sort()).toEqual(names);
    for (const tool of listed) {
      expect(tool.outputSchema, `${tool.name} outputSchema`).toBeDefined();
      expect(
        tool.annotations,
        `${tool.name} submission annotations`
      ).toEqual(
        expect.objectContaining(
          (submission.tools as Record<string, { annotations: Record<string, boolean> }>)[
            tool.name
          ]!.annotations
        )
      );
    }
    for (const widgetOnly of WIDGET_ONLY_TOOL_IDS) {
      expect(names, `${widgetOnly} must be callable by ChatGPT widgets`).toContain(widgetOnly);
    }
  }, 30000);

  // server.json carries curated registry copy (shorter titles and
  // descriptions), so names and annotations are the contract here.
  it('v2: tools/list == server.json (names and annotations)', async () => {
    const listed = await listProfile('v2');
    const byName = new Map(listed.map((tool) => [tool.name, tool]));
    expect(listed.map((tool) => tool.name).sort()).toEqual(
      serverManifest.tools.map((tool) => tool.name).sort()
    );
    for (const published of serverManifest.tools) {
      const runtime = byName.get(published.name)!;
      expect(runtime.annotations, `${published.name} annotations`).toEqual(
        expect.objectContaining(published.annotations)
      );
    }
  }, 30000);
});

describe('widget source, runtime and contract agree', () => {
  const servedStems = [...new Set(WIDGET_RESOURCES.map((widget) => widgetStemOf(widget.uri)))].sort();

  it('lists every served widget once, with no unknown widgets', () => {
    expect(Object.keys(WIDGET_TOOL_CALLS).sort()).toEqual(servedStems);
    expect(Object.keys(WIDGET_CSP_NEEDS).sort()).toEqual(servedStems);
  });

  it.each(servedStems)('%s: WIDGET_TOOL_CALLS matches the widget source', (stem) => {
    expect(parseWidgetToolCalls(widgetSource(stem))).toEqual(
      [...(WIDGET_TOOL_CALLS[stem] ?? [])].sort()
    );
  });

  it.each(servedStems)('%s: declared CSP needs match what the widget loads', (stem) => {
    const source = widgetSource(stem);
    const connect =
      /shared\/live-store\.js|new EventSource|reportSearchWidgetEvent|\bfetch\(/.test(source);
    const cdnMedia = /https:\/\/cdn\.useorgx\.com/.test(source);
    expect(WIDGET_CSP_NEEDS[stem]).toEqual({ connect, cdnMedia });
  });

  it('the widget runtime rewrites exactly the contract aliases', () => {
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
    dom.window.eval(
      readFileSync(resolve(root, 'public/widgets/shared/widget-runtime.js'), 'utf8')
    );
    const runtime = (dom.window as unknown as {
      OrgXWidgetRuntime: { TOOL_ALIASES: Record<string, { tool: string; args: object }> };
    }).OrgXWidgetRuntime;
    expect(JSON.parse(JSON.stringify(runtime.TOOL_ALIASES))).toEqual(
      JSON.parse(JSON.stringify(WIDGET_RUNTIME_TOOL_ALIASES))
    );
  });

  it('every widget-only tool is called by some widget', () => {
    const called = new Set(Object.keys(WIDGET_TOOL_CALLS).flatMap(widgetCalledTools));
    for (const tool of WIDGET_ONLY_TOOL_IDS) expect(called, tool).toContain(tool);
  });

  it('every widget file in public/widgets is either served or a known standalone page', () => {
    const files = readdirSync(resolve(root, 'public/widgets'))
      .filter((file) => file.endsWith('.html'))
      .map((file) => file.replace(/\.html$/, ''));
    const standalone = new Set(['index', 'scaffold-streaming']);
    expect(files.filter((stem) => !servedStems.includes(stem) && !standalone.has(stem))).toEqual([]);
  });
});

describe('tool validation complexity budget', () => {
  it('rejects oversized nested input before schema validation or handler execution', async () => {
    const { client, worker } = await connectProfile('v2');
    const validate = vi.fn(() => true);
    const handler = vi.fn(async () => ({ content: [{ type: 'text', text: 'accepted' }] }));
    worker.server.registerTool('input-budget-probe', {
      inputSchema: { payload: z.unknown().refine(validate) },
    }, handler);
    try {
      const oversized = Array.from({ length: MAX_TOOL_INPUT_ELEMENTS / 2 }, () => ({ value: 1 }));
      const result = await client.callTool({ name: 'input-budget-probe', arguments: { payload: oversized } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain(`maximum of ${MAX_TOOL_INPUT_ELEMENTS} elements`);
      expect(validate).not.toHaveBeenCalled();
      expect(handler).not.toHaveBeenCalled();

      const normal = await client.callTool({ name: 'input-budget-probe', arguments: { payload: [{ value: 1 }] } });
      expect(normal.isError).not.toBe(true);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(validate).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
    }
  });
});

describe('widget resources declare CSP and domain (A6)', () => {
  const origin = 'https://mcp.useorgx.com';
  function useProductionAssets(worker: Record<string, any>) {
    worker.env.MCP_SERVER_URL = origin;
    const binding = vi.fn(async (request: Request) => {
      const path = new URL(request.url).pathname;
      return new Response(readFileSync(resolve(root, 'public', path.slice(1)), 'utf8'));
    });
    worker.env.ASSETS = { fetch: binding };
    return binding;
  }

  it.each([
    ['chatgpt', 'current', 'text/html;profile=mcp-app'],
    ['chatgpt', 'old', 'text/html;profile=mcp-app'],
    ['chatgpt', 'current', 'text/html+skybridge'],
    ['chatgpt', 'old', 'text/html+skybridge'],
    ['v2', 'old', 'text/html+skybridge'],
  ])('%s: ChatGPT reads each %s %s URI in one cold binding fetch per page', async (profile, version, mimeType) => {
    const { client, worker } = await connectProfile(profile, profile === 'chatgpt' ? 'surface-contract' : 'openai-mcp');
    const binding = useProductionAssets(worker);
    vi.mocked(fetch).mockClear();
    apiMocks.callOrgxApiRaw.mockClear();
    try {
      for (const widget of WIDGET_RESOURCES) {
        const { widgetFile } = parseWidgetResourceUri(widget.uri);
        const template = mimeType === 'text/html+skybridge' ? toSkybridgeResourceUri(widget.uri) : widget.uri;
        const uri = version === 'current' ? template : template.replace(/\?v=.*/, '?v=old-build');
        binding.mockClear();
        const { contents } = await client.readResource({ uri });
        const content = contents[0] as { uri: string; mimeType: string; text: string; _meta: Record<string, any> };
        expect(binding.mock.calls.map(([request]) => request.url), uri).toEqual([
          `${origin}/widgets/inline/documents/${widgetFile}.json`,
        ]);
        expect(content.uri).toBe(uri);
        expect(content.mimeType).toBe(mimeType);
        expect(content._meta.ui.domain).toBe(origin);
        expect(content.text.includes('data-inline-asset="shared/widget-runtime.js"'), uri).toBe(true);
        expect(/<script\b[^>]*\bsrc\s*=|<link\b[^>]*\brel=["']stylesheet["']/i.test(content.text), uri).toBe(false);
      }
      expect(fetch).not.toHaveBeenCalled();
      expect(apiMocks.callOrgxApiRaw).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it('keeps the external Skybridge template for a non-ChatGPT host', async () => {
    const { client, worker } = await connectProfile('v2', 'claude-ai');
    const binding = useProductionAssets(worker);
    try {
      const { uri } = WIDGET_RESOURCES[0];
      const { contents } = await client.readResource({ uri: toSkybridgeResourceUri(uri) });
      expect(binding.mock.calls.map(([request]) => request.url)).toEqual([uri.replace('ui://widget/', `${origin}/widgets/`)]);
      expect(contents[0].text).toContain(`${origin}/widgets/shared/widget-runtime.js`);
    } finally {
      await client.close();
    }
  });

  it('serves identical compact Claude pages for current, stale and unversioned links', async () => {
    const { client, worker } = await connectProfile('claude-directory', 'claude-ai');
    const binding = useProductionAssets(worker);
    try {
      let bytes = 0;
      for (const { uri } of WIDGET_RESOURCES) {
        const { widgetFile } = parseWidgetResourceUri(uri);
        const { contents } = await client.readResource({ uri });
        const content = contents[0] as { text: string; _meta: Record<string, any> };
        expect(content._meta.ui.csp.resourceDomains).toContain(origin);
        expect(content.text, widgetFile).toContain(`${origin}/widgets/inline/shared/mcp-apps-sdk.umd.js?v=`);
        expect(content.text, widgetFile).not.toContain('data-inline-asset=');
        bytes += Buffer.byteLength(content.text);
        const bare = uri.split('?')[0];
        for (const alias of [bare, bare + '?v=old']) {
          const read = await client.readResource({ uri: alias });
          expect(read.contents[0].uri).toBe(alias);
          expect(read.contents[0].mimeType).toBe('text/html;profile=mcp-app');
          expect(read.contents[0].text === content.text, alias).toBe(true);
        }
      }
      expect(bytes).toBeLessThan(2_000_000);
      expect(binding).toHaveBeenCalledTimes(14);
      expect(binding.mock.calls.every(([request]) => request.url.includes('/inline/documents/claude/'))).toBe(true);
      await expect(client.readResource({ uri: 'ui://widget/unknown.html' })).rejects.toThrow(/not found/i);
    } finally {
      await client.close();
    }
  });

  it('uses shared Claude files on a prebuilt document miss', async () => {
    const { client, worker } = await connectProfile('claude-directory', 'claude-ai');
    const binding = useProductionAssets(worker);
    binding.mockResolvedValueOnce(new Response(null, { status: 404 }));
    try {
      const { uri } = WIDGET_RESOURCES[0];
      const fallback = await client.readResource({ uri });
      expect(fallback.contents[0].text).toContain(`${origin}/widgets/inline/shared/mcp-apps-sdk.umd.js?v=`);
      expect(binding).toHaveBeenCalledTimes(2);
    } finally {
      await client.close();
    }
  });

  it.each(['standard', 'skybridge'])('assembles a self-contained %s panel on preview without a public fetch', async (format) => {
    const { client, worker } = await connectProfile('v2', 'openai-mcp');
    const publicFetch = vi.mocked(fetch);
    publicFetch.mockClear();
    const binding = vi.fn(async (request: Request) => {
      const pathname = new URL(request.url).pathname;
      return new Response(readFileSync(resolve(root, 'public', pathname.slice(1)), 'utf8'));
    });
    worker.env.ASSETS = { fetch: binding };
    try {
      const panel = WIDGET_RESOURCES.find((resource) => resource.name === 'orgx-panel-widget')!;
      const uri = format === 'skybridge' ? toSkybridgeResourceUri(panel.uri) : panel.uri;
      const response = await client.readResource({ uri });
      const content = response.contents[0] as { text: string; _meta?: Record<string, any> };
      expect(content.text).toContain('data-inline-asset="shared/widget-runtime.js"');
      expect(content.text).toContain('data-inline-asset="shared/mcp-apps-sdk.umd.js"');
      expect(content.text).not.toMatch(/<script[^>]+src="[^"]*\/shared\//);
      expect(content._meta?.ui?.domain).toBe('https://mcp.useorgx.test');
      expect(binding.mock.calls.length).toBeGreaterThan(10);
      expect(publicFetch).not.toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });

  it('returns the existing widget error document when an asset binding stalls', async () => {
    const { client, worker } = await connectProfile('v2', 'openai-mcp');
    worker.env.ASSETS = { fetch: vi.fn(() => new Promise(() => {})) };
    vi.useFakeTimers();
    try {
      const result = worker.buildWidgetResourceResponse(
        WIDGET_RESOURCES[0].uri,
        'OrgX widget',
        'text/html;profile=mcp-app',
        { 'openai/widgetDomain': 'https://mcp.useorgx.test' }
      );
      await vi.advanceTimersByTimeAsync(5_000);
      const response = await result;
      expect(response.contents[0].text).toContain('id="fallback-alert"');
      expect(response.contents[0]._meta['openai/widgetDomain']).toBe('https://mcp.useorgx.test');
    } finally {
      vi.useRealTimers();
      await client.close();
    }
  });

  async function readAll(profile: string, clientName: string) {
    const { client } = await connectProfile(profile, clientName);
    const resources = (await client.listResources()).resources.filter((r) =>
      r.uri.startsWith('ui://widget/')
    );
    expect(resources.length).toBeGreaterThan(0);
    const reads = [];
    for (const resource of resources) {
      const read = await client.readResource({ uri: resource.uri });
      reads.push({ uri: resource.uri, listMeta: resource._meta, meta: read.contents[0]?._meta as Record<string, any> });
    }
    return reads;
  }

  it.each([
    ['chatgpt', 'openai-mcp', true],
    ['v2', 'openai-mcp', true],
    ['v2', 'claude-ai', false],
    ['claude-directory', 'claude-ai', false],
  ] as const)(
    '%s profile, %s client: every widget declares only what it needs (ui.domain: %s)',
    async (profile, clientName, expectDomain) => {
      for (const { uri, meta, listMeta } of await readAll(profile, clientName)) {
        const needs = WIDGET_CSP_NEEDS[widgetStemOf(uri)]!;
        expect(meta, uri).toBeDefined();
        expect(listMeta?.['openai/widgetCSP'], `${uri} list _meta`).toBeDefined();
        expect(meta['openai/widgetDomain'], uri).toBe('https://mcp.useorgx.test');
        const csp = meta['openai/widgetCSP'];
        expect(csp.connect_domains, uri).toEqual(needs.connect ? ['https://mcp.useorgx.test'] : []);
        expect(csp.resource_domains, uri).toEqual(
          needs.cdnMedia
            ? ['https://mcp.useorgx.test', 'https://mcp.useorgx.com', 'https://cdn.useorgx.com']
            : ['https://mcp.useorgx.test', 'https://mcp.useorgx.com']
        );
        for (const list of [csp.connect_domains, csp.resource_domains, csp.redirect_domains]) {
          expect(list, uri).not.toContain('*');
          expect(list, uri).not.toContain('https://api.useorgx.test');
        }
        if (meta.ui) {
          expect(meta.ui.csp.connectDomains, uri).toEqual(csp.connect_domains);
          expect(meta.ui.csp.resourceDomains, uri).toEqual(csp.resource_domains);
        }
        if (expectDomain) {
          expect(meta.ui?.domain, uri).toBe('https://mcp.useorgx.test');
        } else {
          expect(meta.ui?.domain, uri).toBeUndefined();
        }
      }
    },
    60000
  );
});

describe('every absolute URL a widget ships is inside its declared CSP (A6)', () => {
  // Namespaces and comments, never fetched or opened.
  const NOT_REQUESTED = new Set([
    'http://www.w3.org',
    'https://www.w3.org',
    'http://json-schema.org',
    'https://json-schema.org',
    'https://developers.openai.com',
  ]);
  const LOADED = /\.(?:png|webp|jpe?g|gif|svg|ico|avif|woff2?|ttf|otf|mp4|webm|mov|css|js)(?:[?#]|$)|\/widgets\/shared\//i;

  /** The widget plus every shared file it pulls in (what the host inlines). */
  function shippedSources(stem: string): Array<[string, string]> {
    const html = widgetSource(stem);
    const sources: Array<[string, string]> = [[`${stem}.html`, html]];
    const re = /(?:src|href)=["'](?:\.\/)?(shared\/[^"'?#]+)["']/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html))) {
      const path = resolve(root, 'public/widgets', match[1]!);
      if (existsSync(path)) sources.push([match[1]!, readFileSync(path, 'utf8')]);
    }
    return sources;
  }

  const servedStems = [...new Set(WIDGET_RESOURCES.map((widget) => widgetStemOf(widget.uri)))].sort();

  it.each(servedStems)('%s', (stem) => {
    const widget = WIDGET_RESOURCES.find((entry) => widgetStemOf(entry.uri) === stem)!;
    const csp = buildWidgetMeta(
      { MCP_SERVER_URL: 'https://mcp.useorgx.com', ORGX_WEB_URL: 'https://useorgx.com' },
      widgetCspNeedsForUri(widget.uri)
    )['openai/widgetCSP'];
    const outside: string[] = [];
    for (const [file, text] of shippedSources(stem)) {
      for (const url of text.match(/https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s"'`<>)\\]*)?/gi) ?? []) {
        const origin = new URL(url).origin;
        if (NOT_REQUESTED.has(origin)) continue;
        // A bare origin is an allowlist entry (loads or links): either list.
        const bareOrigin = url.replace(/\/$/, '') === origin;
        const allowed = bareOrigin
          ? [...csp.resource_domains, ...csp.redirect_domains]
          : LOADED.test(url)
            ? csp.resource_domains
            : csp.redirect_domains;
        if (!allowed.includes(origin)) outside.push(`${file}: ${url}`);
      }
    }
    expect(outside, `${stem} references origins outside its CSP`).toEqual([]);
  });
});

describe('decision results through the declared output schemas (A3, A4)', () => {
  it.each([
    ['orgx_decide', { action: 'list_pending' }],
    ['approve_agent_work', { action: 'list' }],
  ] as const)(
    '%s returns pending decisions with proof that pass its output schema',
    async (name, args) => {
      const { client } = await connectProfile('legacy');
      await client.listTools(); // the client validates against the listed schemas
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        total_pending: 1,
        proof: pendingDecisionsPayload.proof,
      });
      expect(result.structuredContent).not.toHaveProperty('_widget_meta');
      // Approval tokens reach the widget only (result _meta), never the model.
      expect(result._meta?.['orgx/widgetApproval']).toEqual({
        approval_tokens: { 'decision-1': 'signed-token' },
      });
      const schema = getToolOutputSchema(name)!;
      expect(schema.safeParse(result.structuredContent).success).toBe(true);
    },
    30000
  );

  it('get_pending_decisions (legacy, full profile) accepts the same proof', async () => {
    const { client } = await connectProfile('full');
    await client.listTools();
    const result = await client.callTool({ name: 'get_pending_decisions', arguments: {} });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ proof: pendingDecisionsPayload.proof });
  }, 30000);

  it.each([
    ['orgx_decide', 'approve', {}],
    ['orgx_decide', 'reject', { reason: 'Needs another pass' }],
    ['approve_agent_work', 'approve', {}],
    ['approve_agent_work', 'reject', { reason: 'Needs another pass' }],
  ] as const)(
    '%s action=%s answers needs_human as a normal result and never settles',
    async (name, action, extra) => {
      const { client } = await connectProfile('legacy');
      await client.listTools();
      apiMocks.callOrgxApiJson.mockClear();
      const result = await client.callTool({
        name,
        arguments: { action, decision_id: 'decision-1', ...extra },
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        status: 'needs_human',
        decision_id: 'decision-1',
        requested_action: action,
        review_url: 'https://useorgx.com/decisions/decision-1',
        authority_kind: 'human_session',
      });
      const text = (result.content as Array<{ text?: string }>)
        .map((item) => item.text ?? '')
        .join('\n');
      expect(text).toContain('https://useorgx.com/decisions/decision-1');
      expect(text).toMatch(/Not settled/);
      // Nothing was sent upstream: MCP never approves or rejects.
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
      expect(getToolOutputSchema(name)!.safeParse(result.structuredContent).success).toBe(true);
    },
    30000
  );
});

describe('argument aliases reach the real handler (A5)', () => {
  it('orgx_recommend initiative_id is forwarded as the initiative scope', async () => {
    const { client } = await connectProfile('legacy');
    apiMocks.callOrgxApiJson.mockClear();
    await client.callTool({ name: 'orgx_recommend', arguments: { initiative_id: INITIATIVE_ID } });
    const bodies = apiMocks.callOrgxApiJson.mock.calls.map(([, , init]) =>
      String((init as RequestInit | undefined)?.body ?? '')
    );
    expect(bodies.some((body) => body.includes(INITIATIVE_ID) && body.includes('"entity_type":"initiative"'))).toBe(true);
  }, 30000);

  it('orgx_bootstrap initiativeId binds the initiative', async () => {
    const { client, worker } = await connectProfile('legacy');
    worker.fetchEntityRecord = vi.fn(async () => ({
      id: INITIATIVE_ID,
      type: 'initiative',
      workspace_id: WORKSPACE_ID,
    }));
    const result = await client.callTool({
      name: 'orgx_bootstrap',
      arguments: { initiativeId: INITIATIVE_ID },
    });
    expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ initiative: { id: INITIATIVE_ID } });
  }, 30000);
});

describe('next-action capability assessment opt-in', () => {
  const calls = [
    { profile: 'legacy', name: 'recommend_next_action' },
    { profile: 'legacy', name: 'orgx_recommend' },
    { profile: 'v2', name: 'orgx_get_next_actions' },
    { profile: 'chatgpt', name: 'orgx_get_next_actions' },
  ];
  it.each(calls.flatMap((call) => [undefined, false, true].map((optIn) => ({ ...call, optIn }))))(
    '$profile $name forwards capability suggestions=$optIn without changing identity or caller input',
    async ({ profile, name, optIn }) => {
      const priorImplementation = apiMocks.callOrgxApiJson.getMockImplementation()!;
      const provenance = optIn === true
        ? { enabled: true, plan: 'pro', reason: null, assessment_status: 'assessed', suggestions: [] }
        : { enabled: null, plan: null, reason: 'not_requested', assessment_status: 'not_requested', suggestions: [] };
      apiMocks.callOrgxApiJson.mockImplementation(async (...args) => {
        const [, path, init] = args;
        const body = JSON.parse(String((init as RequestInit | undefined)?.body ?? '{}'));
        if (path === '/api/tools/execute' && body.tool_id === 'recommend_next_action') {
          const recommendation = {
            id: 'scoring-recommendation', key: '77777777-7777-4777-8777-777777777777',
            entityType: 'workstream', label: 'Review the queued task', ready: false,
            metadata: { nextTaskId: '88888888-8888-4888-8888-888888888888', dispatchAuthorized: false },
          };
          return Response.json({ ok: true, data: {
            entity_type: 'workspace', entity_id: WORKSPACE_ID, canonical_only: false,
            recommendations: [recommendation], next_action: recommendation, capability_gap_detector: provenance,
          } });
        }
        return priorImplementation(...args);
      });
      const { client } = await connectProfile(profile);
      try {
        apiMocks.callOrgxApiJson.mockClear();
        const input = Object.freeze({ workspace_id: WORKSPACE_ID,
          ...(optIn !== undefined ? { include_capability_suggestions: optIn } : {}) });
        const result = await client.callTool({ name, arguments: input });
        expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
        const upstream = apiMocks.callOrgxApiJson.mock.calls.find(([, path, init]) =>
          path === '/api/tools/execute' && JSON.parse(String((init as RequestInit | undefined)?.body ?? '{}')).tool_id === 'recommend_next_action')!;
        const body = JSON.parse(String((upstream[2] as RequestInit).body));
        expect(body.args).toMatchObject({ workspace_id: WORKSPACE_ID, include_capability_suggestions: optIn === true });
        expect(body.args).not.toHaveProperty('mode');
        expect(body.user_id).toBe('33333333-3333-4333-8333-333333333333');
        expect(upstream[3]).toMatchObject({ userId: 'surface-contract-user' });
        expect(result.structuredContent).toMatchObject({ capability_gap_detector: provenance });
        expect(result.structuredContent).toMatchObject({
          next_action: { ready: false, metadata: { dispatchAuthorized: false } },
          next_call: { tool: 'orgx_inspect', args: { type: 'task', id: '88888888-8888-4888-8888-888888888888' } },
        });
        expect(input).toEqual({ workspace_id: WORKSPACE_ID,
          ...(optIn !== undefined ? { include_capability_suggestions: optIn } : {}) });
      } finally {
        await client.close();
        apiMocks.callOrgxApiJson.mockImplementation(priorImplementation);
      }
    }, 30000
  );

  it('preserves the direct canonical task projection option', async () => {
    const { client } = await connectProfile('legacy');
    try {
      apiMocks.callOrgxApiJson.mockClear();
      await client.callTool({ name: 'recommend_next_action', arguments: { canonical_only: true, include_capability_suggestions: true } });
      const calls = apiMocks.callOrgxApiJson.mock.calls.map(([, , init]) => JSON.parse(String((init as RequestInit | undefined)?.body ?? '{}')));
      expect(calls).toContainEqual(expect.objectContaining({ tool_id: 'recommend_next_action', args: expect.objectContaining({
        canonical_only: true, include_capability_suggestions: true,
      }) }));
    } finally { await client.close(); }
  }, 30000);
});

describe('explicit operations through the live MCP registry', () => {
  function portableReceipt() {
    const { body } = buildAgentWorkReceiptImportRequest({ receipt_type: 'proof', summary: 'Login test passed', evidence: { links: ['https://example.com/test'] }, verification_status: 'passed' }, { workspaceId: WORKSPACE_ID, receiptId: 'portable-receipt', issuedAt: '2026-10-08T12:00:00.000Z' });
    return { ...body.receipt, schema_version: 'agent-work-receipt/v0.2', intent: { ...(body.receipt.intent as object), criteria: [{ id: 'login', text: 'Login works' }] }, outcome: { ...(body.receipt.outcome as object), criteria_results: [{ criterion_id: 'login', status: 'met', evidence_ids: ['evidence-1'] }] }, provenance: [{ path: '/outcome/status', basis: 'declared', confidence: 0.8 }] };
  }

  it('lists separate receipt operations and hides both legacy routers and human capability inputs', async () => {
    const tools = await listProfile('chatgpt');
    for (const id of Object.keys(RECEIPT_OPERATION_OUTPUT_SCHEMAS)) {
      const tool = tools.find((item) => item.name === id);
      expect(tool, id).toBeDefined();
      expect(tool?.outputSchema, id).toBeDefined();
      expect(tool?.inputSchema?.properties, id).not.toHaveProperty('action');
      expect(tool?.inputSchema?.properties, id).not.toHaveProperty('approval_token');
    }
    for (const id of ['orgx_act', 'orgx_write', 'orgx_plan', 'orgx_spawn', 'orgx_decide', 'manage_lifecycle', 'approve_agent_work']) expect(tools.map((item) => item.name)).not.toContain(id);
  });

  it('new pending-decision list preserves evidence and delivers approval tokens only to widget metadata', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    try {
      await client.listTools();
      const result = await client.callTool({ name: 'orgx_list_pending_decisions', arguments: {} });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ proof: pendingDecisionsPayload.proof });
      expect(result._meta?.['orgx/widgetApproval']).toEqual({ approval_tokens: { 'decision-1': 'signed-token' } });
      expect(JSON.stringify(result.content)).not.toContain('signed-token');
      expect(JSON.stringify(result.structuredContent)).not.toContain('signed-token');
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('imports the complete v0.2 document through the canonical receipt admission with no legacy write', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    apiMocks.callOrgxApiJson.mockClear();
    apiMocks.callOrgxApiJson.mockImplementation(async (_env: unknown, path: string) => {
      if (path === '/api/v1/agent-work-receipts') return Response.json({ ok: true, receipt_id: 'ledger-receipt', external_receipt_id: 'portable-receipt', schema_version: 'agent-work-receipt/v0.2', idempotent: false });
      return Response.json({ ok: true, data: {} });
    });
    try {
      await client.listTools();
      const receipt = portableReceipt();
      const result = await client.callTool({ name: 'orgx_submit_work_receipt', arguments: { workspace_id: WORKSPACE_ID, receipt, idempotency_key: 'portable-retry' } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      const calls = apiMocks.callOrgxApiJson.mock.calls;
      expect(calls).toHaveLength(1);
      expect(calls[0]?.[1]).toBe('/api/v1/agent-work-receipts');
      expect(JSON.parse(String(calls[0]?.[2]?.body))).toEqual({ workspace_id: WORKSPACE_ID, receipt, idempotency_key: 'portable-retry' });
      expect(result.structuredContent).toMatchObject({ effects: { work_status_changed: false, authoritative_verification_changed: false, human_acceptance_changed: false } });
      expect(RECEIPT_OPERATION_OUTPUT_SCHEMAS.orgx_submit_work_receipt.safeParse(result.structuredContent).success).toBe(true);
    } finally { apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('never downgrades foreign-workspace or invalid-receipt rejection into a legacy write', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    apiMocks.callOrgxApiJson.mockClear();
    apiMocks.callOrgxApiJson.mockRejectedValue(new OrgXApiError('Workspace access denied', 'test foreign workspace', 403));
    try {
      const result = await client.callTool({ name: 'orgx_submit_work_receipt', arguments: { workspace_id: '99999999-9999-4999-8999-999999999999', receipt: portableReceipt(), idempotency_key: 'foreign-retry' } });
      expect(result.isError).toBe(true);
      // A typed forbidden remedy never suggests another route around the denial.
      const error = (result.structuredContent as { error: Record<string, any> }).error;
      expect(error.code).toBe('forbidden');
      expect(error.details).toMatchObject({ retryable: false, suggested_next_calls: [], diagnostic: { code: 'forbidden' } });
      expect(apiMocks.callOrgxApiJson).toHaveBeenCalledOnce();
      expect(apiMocks.callOrgxApiJson.mock.calls[0]?.[1]).toBe('/api/v1/agent-work-receipts');
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('allows anonymous document validation without importing or changing work', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    worker.props = { profile: 'chatgpt', scope: '' };
    worker.sessionAuth = {}; worker.sessionContext = {};
    apiMocks.callOrgxApiJson.mockClear();
    apiMocks.callOrgxApiJson.mockResolvedValue(Response.json({ ok: true, valid: true, persistence: { stored: false, import_requires_authentication: true } }));
    try {
      const receipt = portableReceipt();
      const result = await client.callTool({ name: 'orgx_validate_work_receipt', arguments: { receipt } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ valid: true, persistence: { stored: false } });
      expect(apiMocks.callOrgxApiJson).toHaveBeenCalledOnce();
      expect(apiMocks.callOrgxApiJson.mock.calls[0]?.[1]).toBe('/api/v1/agent-work-receipts/validate');
      expect(JSON.parse(String(apiMocks.callOrgxApiJson.mock.calls[0]?.[2]?.body))).toEqual(receipt);
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('receipt reads keep the human capability out of model content and preserve separate producer and human verdicts', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    apiMocks.callOrgxApiJson.mockResolvedValue(Response.json({ ok: true, data: { receipt_id: 'ledger-receipt', receipt: portableReceipt(), receipt_assessment: { evidence_status: 'recorded', verification_status: 'producer_reported', acceptance_status: 'human_reviewed', outcome_status: 'failed' }, human_judgment: { outcome_status: 'failed', actor_id: 'human', decided_at: '2026-10-08T13:00:00Z' }, _widget_meta: { receipt_approval_tokens: { 'portable-receipt': 'receipt-secret-token' }, token_ttl_seconds: 900 } } }));
    try {
      await client.listTools();
      const result = await client.callTool({ name: 'orgx_get_work_receipt', arguments: { workspace_id: WORKSPACE_ID, receipt_id: 'portable-receipt' } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ producer_claims: { outcome_status: 'succeeded' }, human_judgment: { outcome_status: 'failed' } });
      expect(result._meta?.['orgx/widgetApproval']).toMatchObject({ receipt_approval_tokens: { 'portable-receipt': 'receipt-secret-token' } });
      expect(JSON.stringify(result.content)).not.toContain('receipt-secret-token');
      expect(JSON.stringify(result.structuredContent)).not.toContain('receipt-secret-token');
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('rejects workflow-status changes through a content update before any backend call', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    apiMocks.callOrgxApiJson.mockClear();
    try {
      const result = await client.callTool({ name: 'orgx_update_work', arguments: { type: 'task', id: INITIATIVE_ID, fields: { status: 'completed' } } });
      expect(result.isError).toBe(true);
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it.each([['chatgpt', 'task', true], ['chatgpt', 'initiative', false], ['claude-code', 'task', false]] as const)(
    'on %s a saved %s update names the finish step: %s', async (profile, type, named) => {
      const { client, worker } = await connectProfile(profile);
      const original = apiMocks.callOrgxApiJson.getMockImplementation();
      apiMocks.callOrgxApiJson.mockReset();
      apiMocks.callOrgxApiJson.mockImplementation(async () => Response.json({ type, data: { id: INITIATIVE_ID, title: 'Match the totals', status: 'todo' } }));
      try {
        const result = await client.callTool({ name: 'orgx_update_work', arguments: { type, id: INITIATIVE_ID, workspace_id: WORKSPACE_ID, fields: { summary: 'Notes' }, idempotency_key: 'notes:1' } });
        expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
        const finish = { tool: 'orgx_complete_work_with_proof', args: { type: 'task', id: INITIATIVE_ID } };
        if (named) expect(result.structuredContent).toMatchObject({ finish_with: finish });
        else expect(JSON.stringify([result.content, result.structuredContent])).not.toContain('orgx_complete_work_with_proof');
      } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
    }, 30000);

  it('attaches an output through the existing OAuth operation without completing or accepting it', async () => {
    const { client, worker } = await connectProfile('claude-code');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    const artifactId = '09d480e6-2b5e-4bb9-a374-6bbbc2b3b2d7';
    apiMocks.callOrgxApiJson.mockReset();
    apiMocks.callOrgxApiJson.mockResolvedValue(Response.json({ data: { artifact: { id: artifactId }, duplicate: false, review_url: `/artifacts/${artifactId}`, accepted: false, completed: false } }));
    try {
      const result = await client.callTool({ name: 'orgx_update_work', arguments: {
        type: 'task', id: INITIATIVE_ID, workspace_id: WORKSPACE_ID, idempotency_key: 'output:once:v1',
        artifact: { name: 'Client plan', artifact_type: 'product.report', location: { external_url: 'https://example.com/plan.pdf' }, output_front_door: { answer: 'Confirm the launch date.' } },
      } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ id: artifactId, type: 'artifact', data: { accepted: false, completed: false } });
      expect(apiMocks.callOrgxApiJson).toHaveBeenCalledOnce();
      const [, path, init, actor] = apiMocks.callOrgxApiJson.mock.calls[0]!;
      expect(path).toBe('/api/v1/workflows/attach-output');
      expect(init?.headers).toEqual({ 'Idempotency-Key': 'output:once:v1' });
      expect(JSON.parse(String(init?.body))).toMatchObject({ type: 'task', id: INITIATIVE_ID, workspace_id: WORKSPACE_ID });
      expect(JSON.parse(String(init?.body))).not.toHaveProperty('operation');
      expect(actor).toMatchObject({ userId: 'surface-contract-user', allowFallback: false });
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('edits a quality bar draft over the existing authorized operation and leaves publication to the person', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    apiMocks.callOrgxApiJson.mockReset();
    apiMocks.callOrgxApiJson.mockResolvedValue(Response.json({ data: { draft: { id: INITIATIVE_ID, kindKey: 'marketing.content_pack', status: 'open' }, created: false, publish: 'person_only', review_path: '/settings/quality/marketing.content_pack?tighten=criteria', retry_contract: 'profile_work_update_v1', idempotency_key: 'quality:edit:v1', idempotent_replay: false } }));
    try {
      const result = await client.callTool({ name: 'orgx_update_work', arguments: { type: 'quality_bar', id: 'marketing.content_pack', fields: { patches: [{ part: 'line', value: 85 }] }, workspace_id: WORKSPACE_ID, idempotency_key: 'quality:edit:v1' } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ type: 'quality_bar', data: { status: 'open', publish: 'person_only' } });
      expect(apiMocks.callOrgxApiJson).toHaveBeenCalledOnce();
      const [, path, init, actor] = apiMocks.callOrgxApiJson.mock.calls[0]!;
      expect(path).toBe('/api/v1/quality-bars/drafts');
      expect(JSON.parse(String(init?.body))).toEqual({ kind_key: 'marketing.content_pack', patches: [{ part: 'line', value: 85 }], workspace_id: WORKSPACE_ID, retry_contract: 'profile_work_update_v1', idempotency_key: 'quality:edit:v1' });
      expect(init?.headers).toEqual({ 'Idempotency-Key': 'quality:edit:v1' });
      expect(actor).toMatchObject({ userId: 'surface-contract-user', allowFallback: false });
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it.each(['chatgpt', 'claude-directory'])('on %s a rule that forbids something comes back with one full link to sign, and a list that is too broad with the reason', async (profile) => {
    const { client, worker } = await connectProfile(profile);
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    const rule = { statement: 'Never drop the customers table.', stops: { commands: ['drop table customers'] } };
    const save = (stops: unknown) => client.callTool({ name: 'orgx_update_work', arguments: { type: 'workspace', id: WORKSPACE_ID, fields: { rules: [{ ...rule, stops }] }, idempotency_key: 'workspace:rule:v1' } });
    apiMocks.callOrgxApiJson.mockReset();
    apiMocks.callOrgxApiJson.mockResolvedValue(Response.json({ data: { workspace: { id: WORKSPACE_ID, name: 'Surface contract workspace', description: null },
      rules: { saved: [{ key: 'said_1', statement: rule.statement, about: null, block: { status: 'needs_you', stops: rule.stops, approve_path: `/decisions/${INITIATIVE_ID}` } }], removed: [], not_found: [] },
      retry_contract: 'profile_work_update_v1', idempotency_key: 'workspace:rule:v1', idempotent_replay: false } }));
    try {
      const refused = await save({ commands: ['git'] });
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused.content)).toContain('Too broad. Use at least two words of the command, such as drop table customers. at fields.rules[0].stops.commands[0]');
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();

      const result = await save(rule.stops);
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      const [, path, init] = apiMocks.callOrgxApiJson.mock.calls[0]!;
      expect(path).toBe('/api/v1/workspaces/profile');
      expect(JSON.parse(String(init?.body))).toMatchObject({ rules: [rule], workspace_id: WORKSPACE_ID });
      const { message } = result.structuredContent as { message: string };
      expect(message).toContain('nothing is stopped until they approve it');
      expect(message.endsWith(` https://useorgx.test/decisions/${INITIATIVE_ID}`), message).toBe(true);
      expect(JSON.stringify(result.content)).toContain(`https://useorgx.test/decisions/${INITIATIVE_ID}`);
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it.each([
    ['existing Operate', false, AUTHORIZATION_PRESETS.operate.scopes, CLAUDE_CODE_BASE_TOOLS],
    ['fresh Read', true, AUTHORIZATION_PRESETS.read.scopes, [
      ...CLAUDE_CODE_BASE_TOOLS.filter(id => id !== 'orgx_update_work'),
      'orgx_validate_initiative_plan', 'orgx_check_execution_readiness', 'orgx_estimate_agent_task',
    ]],
    ['fresh Operate', true, AUTHORIZATION_PRESETS.operate.scopes, [
      ...CLAUDE_CODE_BASE_TOOLS, ...CLAUDE_CODE_WORKFLOW_TOOLS,
    ]],
  ] as const)('Claude Code %s exposes only consented tools and binds the grant to the session', async (_name, fresh, scopes, expected) => {
    const { client, worker } = await connectProfile('claude-code', 'plugin', scopes, undefined, false, undefined, fresh);
    try {
      const listed = (await client.listTools()).tools;
      expect(listed.map(t => t.name).sort()).toEqual([...expected].sort());
      for (const tool of listed) expect(tool._meta?.['openai/outputTemplate']).toBeUndefined();
      const start = listed.find(t => t.name === 'orgx_start_agent_task');
      if (start) {
        expect(start.inputSchema.required).toEqual(expect.arrayContaining(['task_id', 'idempotency_key', 'max_cost_usd', 'effects']));
        expect(start.inputSchema.properties).not.toHaveProperty('autonomous');
      }
      await worker.updateProps(worker.props);
      await expect(worker.getSessionToolContract({ ...worker.props, claudeCodeWorkflows: !fresh }))
        .rejects.toThrow('different authenticated grant');
      await expect(worker.updateProps({ ...worker.props, claudeCodeWorkflows: !fresh }))
        .rejects.toThrow('different authenticated grant');
      apiMocks.callOrgxApiJson.mockClear();
      const denied = await client.callTool({
        name: 'orgx_start_agent_task',
        arguments: { task_id: INITIATIVE_ID, idempotency_key: 'test:denied:1', effects: { allowed: [] },
          ...(start ? {} : { max_cost_usd: 1 }) },
      });
      expect(denied.isError).toBe(true);
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('routes the six new Claude Code operations through MCP with the approved budget and effects', async () => {
    const { client, worker } = await connectProfile('claude-code', 'plugin', AUTHORIZATION_PRESETS.operate.scopes, undefined, false, undefined, true);
    // Use the SDK and actual adapter dispatch. Stop before any real work or paid run.
    const execute = vi.spyOn(worker, 'executeContractTool').mockImplementation(async (id, args) => ({
      content: [{ type: 'text', text: 'fixture' }],
      structuredContent: id === 'orgx_decide' ? { id: INITIATIVE_ID, type: 'decision' } : {
        _v2_tool: 'orgx_spawn', _action: args.action,
        routed_tool: args.action === 'estimate' ? 'classify_task_model' : 'spawn_agent_task',
      },
    }));
    const plan = { initiative: { title: 'Launch' }, workstreams: [{ name: 'Design', milestones: [
      { title: 'Review', tasks: [{ title: 'Check proof' }] },
    ] }] };
    const task = { task_id: INITIATIVE_ID };
    const start = { ...task, idempotency_key: 'start:fixture', max_cost_usd: 0.5, effects: { allowed: [] } };
    const cases: Record<string, Record<string, unknown>> = {
      orgx_validate_initiative_plan: { plan },
      orgx_create_initiative_hierarchy: { plan, idempotency_key: 'save:fixture' },
      orgx_capture_decision: { decision: 'Review before launch', idempotency_key: 'decision:fixture' },
      orgx_check_execution_readiness: {},
      orgx_estimate_agent_task: { task },
      orgx_start_agent_task: start,
    };
    const original = apiMocks.callOrgxApiJson.getMockImplementation()!;
    const meta = { apiVersion: '1', workspaceId: WORKSPACE_ID };
    apiMocks.callOrgxApiJson.mockClear().mockImplementation(async (env, path, init) => {
      if (path === '/api/v1/workflows/validate-initiative-plan') {
        return Response.json({ meta, data: { valid: true, plan_digest: 'sha256:' + 'a'.repeat(64) } });
      }
      if (path === '/api/v1/workflows/scaffold-initiative') {
        return Response.json({ meta, data: {
          initiativeId: INITIATIVE_ID, initiative: plan.initiative, receiptId: 'receipt', eventId: 'event',
          aggregateVersion: 1, eventHash: 'fixture', duplicate: false,
          created: { workstreams: 1, milestones: 1, tasks: 1, dependency_edges: 0, agents_assigned: 0 },
        } });
      }
      return original(env, path, init);
    });
    try {
      expect(Object.keys(cases).sort()).toEqual([...CLAUDE_CODE_WORKFLOW_TOOLS].sort());
      for (const [name, args] of Object.entries(cases)) {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, name + JSON.stringify(result.content)).not.toBe(true);
      }
      expect(apiMocks.callOrgxApiJson.mock.calls.map(([, path]) => path)).toEqual(expect.arrayContaining([
        '/api/v1/workflows/validate-initiative-plan', '/api/v1/workflows/scaffold-initiative',
        expect.stringContaining('/api/client/credentials/status'),
      ]));
      expect(execute.mock.calls.map(([id, args]) => [id, args])).toEqual([
        ['orgx_decide', expect.objectContaining({ action: 'remember', decision: 'Review before launch' })],
        ['orgx_spawn', expect.objectContaining({ action: 'estimate', ...task })],
        ['orgx_spawn', expect.objectContaining({ action: 'spawn', ...start })],
      ]);
      const overreach = await client.callTool({ name: 'orgx_start_agent_task', arguments: { ...start, autonomous: true } });
      expect(overreach.isError).toBe(true);
      expect(execute).toHaveBeenCalledTimes(3);
    } finally {
      apiMocks.callOrgxApiJson.mockReset().mockImplementation(original);
      execute.mockRestore();
      await Promise.allSettled([client.close(), worker.server.close()]);
    }
  }, 30000);

  it('refuses profile writes through a read-only OAuth grant before any backend call', async () => {
    const { client, worker } = await connectProfile('claude-code', 'read-only-client', AUTHORIZATION_PRESETS.read.scopes);
    apiMocks.callOrgxApiJson.mockClear();
    try {
      const result = await client.callTool({ name: 'orgx_update_work', arguments: { type: 'workspace', id: WORKSPACE_ID, fields: { name: 'Unapproved' }, idempotency_key: 'workspace:denied:v1' } });
      expect(result.isError).toBe(true);
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('keeps output attachment unavailable to a read-only OAuth grant on the Claude Code profile', async () => {
    const { client, worker } = await connectProfile('claude-code', 'read-only-client', AUTHORIZATION_PRESETS.read.scopes);
    apiMocks.callOrgxApiJson.mockClear();
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name)).not.toContain('orgx_update_work');
      const result = await client.callTool({ name: 'orgx_update_work', arguments: { type: 'task', id: INITIATIVE_ID, artifact: { name: 'Output' }, idempotency_key: 'unauthorized-output' } });
      expect(result.isError).toBe(true);
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('cannot turn the create-task operation into launch or update by adding hidden router arguments', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const execute = vi.spyOn(worker, 'executeContractTool').mockResolvedValue({ isError: true, content: [{ type: 'text', text: 'Fixture stopped after operation routing.' }] });
    try {
      await client.callTool({ name: 'orgx_create_task', arguments: { title: 'Login regression', workstream_id: INITIATIVE_ID, idempotency_key: 'create-task-once', action: 'launch', operation: 'update', type: 'initiative', status: 'completed', user_id: 'forged-person' } });
      expect(execute).toHaveBeenCalledOnce();
      const [name, args] = execute.mock.calls[0]!;
      expect(name).toBe('orgx_write');
      expect(args).toMatchObject({ operation: 'create', type: 'task', title: 'Login regression' });
      expect(args).not.toHaveProperty('action');
      expect(args).not.toHaveProperty('status');
      expect(args).not.toHaveProperty('user_id');
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('validates the actual receipt collection and review-queue projections including bounds and counts', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    apiMocks.callOrgxApiJson.mockImplementation(async (_env: unknown, path: string) => Response.json({ ok: true, data: path.includes('/review?') ? { total: 0, items: [], criteria_proposals: [], queue_limit: 200, queue_truncated: false, window_days: 120 } : { total: 0, results: [], receipts: 0, workstreams: 0, window_days: 120, query: { text: '', filters: {} }, _widget_meta: { receipt_approval_tokens: {}, token_ttl_seconds: 900 } } }));
    try {
      await client.listTools();
      for (const name of ['orgx_list_work_receipts', 'orgx_get_receipt_review_queue']) {
        const result = await client.callTool({ name, arguments: { workspace_id: WORKSPACE_ID } });
        expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
        expect(result.structuredContent).toMatchObject({ total: 0, window_days: 120 });
      }
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);
});

describe('core proof and artifact operations through MCP output contracts', () => {
  it('opens an explicit artifact from the core review route and keeps its capability hidden', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    apiMocks.callOrgxApiJson.mockClear();
    apiMocks.callOrgxApiJson.mockImplementation(async () => Response.json({ data: {
      artifact: { id: INITIATIVE_ID, name: 'Reviewed deliverable', status: 'in_review', version: 2 },
      reviewContract: null, reviewContractSource: 'entity_fallback', available_actions: [{ id: 'request_changes' }],
      _widget_meta: { approval_tokens: { [INITIATIVE_ID]: 'artifact-hidden-capability' } },
    }, meta: { apiVersion: '1', workspaceId: WORKSPACE_ID } }));
    try {
      await client.listTools();
      const result = await client.callTool({ name: 'orgx_open_artifact_review', arguments: { artifact_id: INITIATIVE_ID, workspace_id: WORKSPACE_ID } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(apiMocks.callOrgxApiJson).toHaveBeenCalledOnce();
      expect(apiMocks.callOrgxApiJson.mock.calls[0]?.[1]).toContain(`/api/v1/workflows/artifact-review/${INITIATIVE_ID}?`);
      expect(result.structuredContent).toMatchObject({ available_actions: [{ id: 'request_changes' }] });
      expect(JSON.stringify(result.structuredContent)).not.toContain('artifact-hidden-capability');
      expect(JSON.stringify(result.content)).not.toContain('artifact-hidden-capability');
      expect(result._meta?.['orgx/widgetApproval']).toEqual({ approval_tokens: { [INITIATIVE_ID]: 'artifact-hidden-capability' } });
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('preserves a core task completion failure and recorded proof instead of losing the partial result', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    const original = apiMocks.callOrgxApiJson.getMockImplementation();
    apiMocks.callOrgxApiJson.mockClear();
    const payload = { data: { completed: false, state: 'failed', proof_attached: true, artifact: { id: 'proof' }, verification: null, completion: null, error: { code: 'conflict', message: 'Task changed after proof attached' } }, meta: { apiVersion: '1', workspaceId: WORKSPACE_ID } };
    apiMocks.callOrgxApiJson.mockImplementation(async () => Response.json(payload));
    try {
      await client.listTools();
      const result = await client.callTool({ name: 'orgx_complete_work_with_proof', arguments: { type: 'task', id: INITIATIVE_ID, workspace_id: WORKSPACE_ID, idempotency_key: 'complete-proof-once', artifact: { artifact_type: 'document', external_url: 'https://example.com/proof' } } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      expect(result.structuredContent).toEqual(payload);
      expect(apiMocks.callOrgxApiJson).toHaveBeenCalledOnce();
      expect(apiMocks.callOrgxApiJson.mock.calls[0]?.[1]).toBe('/api/v1/workflows/complete-with-proof');
      expect(apiMocks.callOrgxApiJson.mock.calls[0]?.[2]?.headers).toMatchObject({ 'Idempotency-Key': 'complete-proof-once' });
    } finally { apiMocks.callOrgxApiJson.mockReset(); apiMocks.callOrgxApiJson.mockImplementation(original!); await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);
});


describe('current session wire contracts', () => {
  it('initializes a fresh SSE session with a bound grant and no persisted initializeRequest', async () => {
    const { client, worker } = await connectProfile('chatgpt', 'fresh-sse', undefined, undefined, true);
    try {
      expect(await worker.ctx.storage.get('initializeRequest')).toBeUndefined();
      expect(await worker.getSessionToolContract(worker.props))
        .toEqual({ profile: 'chatgpt', contract_version: 'orgx-mcp-operations/1', transport_initialized: false });
      expect((await client.listTools()).tools.map((tool) => tool.name).sort())
        .toEqual([...CHATGPT_PUBLIC_SURFACE].sort());
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);

  it('rejects a pre-operation ChatGPT session so the host refreshes discovery', async () => {
    await expect(connectProfile('chatgpt', 'cached-chatgpt', undefined, { previousProfile: 'chatgpt' }))
      .rejects.toThrow('Reconnect without a session ID');
  }, 30000);

  it('binds a current profile and rejects identity or explicit selector changes', async () => {
    const { client, worker } = await connectProfile('chatgpt');
    try {
      await worker.updateProps(worker.props);
      await worker.ctx.storage.put('initializeRequest', { jsonrpc: '2.0', method: 'initialize', id: 1 });
      expect(await worker.getSessionToolContract(worker.props))
        .toEqual({ profile: 'chatgpt', contract_version: 'orgx-mcp-operations/1', transport_initialized: true });
      expect(await worker.getSessionToolContract({ ...worker.props, scope: worker.props.scope.split(' ').reverse().join(' '), email: 'refreshed@example.test' }))
        .toEqual({ profile: 'chatgpt', contract_version: 'orgx-mcp-operations/1', transport_initialized: true });
      await expect(worker.getSessionToolContract({ ...worker.props, scope: 'initiatives:read' }))
        .rejects.toThrow('different authenticated grant');
      await worker.updateProps({ ...worker.props, profile: 'v2', toolProfileExplicit: false });
      expect(worker.props.profile).toBe('chatgpt');
      await expect(worker.updateProps({ ...worker.props, profile: 'extended', toolProfileExplicit: true }))
        .rejects.toThrow('Reconnect');
      await expect(worker.updateProps({ ...worker.props, userId: 'other-actor' }))
        .rejects.toThrow('another authenticated identity');
      await expect(worker.getSessionToolContract({ ...worker.props, userId: 'other-actor' }))
        .rejects.toThrow('another authenticated identity');
      // Native SSE keeps actor props without persisting initializeRequest.
      // Its session must remain bound despite that missing SDK marker.
      await worker.ctx.storage.put('initializeRequest', undefined);
      expect(await worker.getSessionToolContract(worker.props))
        .toEqual({ profile: 'chatgpt', contract_version: 'orgx-mcp-operations/1', transport_initialized: false });
      await expect(worker.getSessionToolContract({ ...worker.props, userId: 'other-actor' }))
        .rejects.toThrow('another authenticated identity');
      await expect(worker.getSessionToolContract({ ...worker.props, scope: 'initiatives:read' }))
        .rejects.toThrow('different authenticated grant');
      expect((await client.listTools()).tools.map((tool) => tool.name).sort())
        .toEqual([...CHATGPT_PUBLIC_SURFACE].sort());
    } finally { await Promise.allSettled([client.close(), worker.server.close()]); }
  }, 30000);
});


it.each(['commander', 'executor', 'full'])('%s preserves the runtime completion concurrency contract', async (profile) => {
  const { client } = await connectProfile(profile);
  const tool = (await client.listTools()).tools.find((entry) => entry.name === 'orgx_complete_work')!;
  expect(tool).toBeDefined();
  expect(tool.inputSchema.properties).toHaveProperty('task_id');
  expect(tool.inputSchema.properties).toHaveProperty('expected_updated_at');
  expect(tool.inputSchema.properties).toHaveProperty('expected_aggregate_version');
  expect(tool.inputSchema.properties).toHaveProperty('version_token');
  expect(tool.inputSchema.properties).not.toHaveProperty('type');
  expect(tool.inputSchema.required).toContain('task_id');
  expect(tool.inputSchema.required).not.toContain('expected_updated_at');
  expect(tool.inputSchema.required).not.toContain('expected_aggregate_version');
  expect(tool.inputSchema.required).not.toContain('version_token');
  expect(tool.description).toContain('server-issued version_token');
  expect(tool.description).toContain('expected_updated_at and expected_aggregate_version');
}, 30000);


it('requires internal runs with pre-operation sessions to reconnect too', async () => {
  await expect(connectProfile('full', 'cached-internal-run', undefined, { previousProfile: 'full' }))
    .rejects.toThrow('Reconnect without a session ID');
}, 30000);
