import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTHORIZATION_PRESETS } from '../src/authorizationPolicy';
import { getSharedJsonSchemaValidator } from '../src/cachedJsonSchemaValidator';
import { createEmptyMcpActivationState } from '../src/mcpActivationTracker';
import { createEmptyMcpSessionReentryState } from '../src/welcomeBackContext';

vi.mock('agents/mcp', () => ({
  McpAgent: class {
    async getInitializeRequest() { return undefined; }
    async updateProps(props: unknown) { Object.assign(this, { props }); }
    static serve() { return { fetch: vi.fn() }; }
    static serveSSE() { return { fetch: vi.fn() }; }
  },
}));
vi.mock('agents', () => ({ getAgentByName: vi.fn() }));
vi.mock('../src/oauth', () => ({ OAuthState: class {} }));
vi.mock('@cloudflare/workers-oauth-provider', () => ({ default: class {} }));
vi.mock('@sentry/cloudflare', () => ({
  captureException: vi.fn(), captureMessage: vi.fn(),
  wrapMcpServerWithSentry: <T>(server: T) => server,
  withSentry: <T>(_options: unknown, worker: T) => worker,
}));
vi.mock('../src/posthogTelemetry', () => ({
  captureWorkerPosthogEvent: vi.fn(), resolveAnonymousDistinctId: () => 'spawn-recovery-fixture',
}));

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const WORKSPACE_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_KEY = 'test:spawn-recovery:one-intended-dispatch';
const PRIVATE_NOTE = 'private-instructions-must-not-be-recovery-context';
const SERVICE_KEY = 'oxk-synthetic-spawn-recovery-service-key';
const OPERATE_SCOPE = AUTHORIZATION_PRESETS.operate.scopes.join(' ');
const input = {
  task_id: TASK_ID, workspace_id: WORKSPACE_ID, idempotency_key: REQUEST_KEY,
  agent: 'engineering-agent', instructions: PRIVATE_NOTE,
  provider: 'openai', runtime: 'cloud_openai', max_cost_usd: 1,
  effects: { allowed: [] },
};

let worker: Record<string, any>;
let client: Client;
let upstreamFetch: ReturnType<typeof vi.fn>;
let failurePhase: 'headers' | 'body';

beforeAll(async () => {
  upstreamFetch = vi.fn();
  vi.stubGlobal('fetch', upstreamFetch);
  const { OrgXMcp } = await import('../src/index');
  worker = Object.create(OrgXMcp.prototype);
  Object.assign(worker, {
    props: {
      profile: 'v2', userId: 'user_spawn_recovery_fixture',
      orgxUserId: '33333333-3333-4333-8333-333333333333',
      email: 'spawn-recovery@example.test', scope: OPERATE_SCOPE,
      workspace_id: WORKSPACE_ID,
    },
    ctx: {
      id: { toString: () => 'spawn-recovery-fixture' },
      storage: {
        get: vi.fn(async () => undefined), put: vi.fn(async () => undefined),
        sql: { exec: vi.fn(() => []) },
      },
      waitUntil: vi.fn((promise: Promise<unknown>) => promise),
    },
    env: {
      ORGX_API_URL: 'https://primary.example.test',
      ORGX_API_FALLBACK_URL: 'https://fallback.example.test',
      ORGX_SERVICE_KEY: SERVICE_KEY,
      ORGX_INTERNAL_SECRET: 'synthetic-spawn-recovery-signing-key',
      ORGX_API_TIMEOUT_MS: '30', ORGX_API_PRIMARY_TIMEOUT_MS: '5',
      MCP_SERVER_URL: 'https://mcp.example.test', MCP_JWT_SECRET: 'synthetic-test-only-secret',
      OAUTH_KV: { get: vi.fn(async () => null), put: vi.fn(async () => undefined) },
    },
    sessionContext: {}, sessionAuth: {}, sessionSqlInitialized: false,
    mcpActivationState: createEmptyMcpActivationState(),
    mcpSessionReentryState: createEmptyMcpSessionReentryState(),
    _isNewSession: false, widgetDebugEvents: [], toolResultGuidanceInstalled: false,
  });
  await worker._doInit();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'spawn-recovery-fixture', version: '1.0.0' }, {
    jsonSchemaValidator: getSharedJsonSchemaValidator(),
  });
  await worker.server.connect(serverTransport);
  await client.connect(clientTransport);
}, 30000);

beforeEach(() => {
  failurePhase = 'headers';
  worker.props.scope = OPERATE_SCOPE;
  worker.env.ORGX_API_FALLBACK_URL = 'https://fallback.example.test';
  upstreamFetch.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    if (path === '/api/internal/mcp/tool-invocations') return Response.json({ ok: true });
    if (path === '/api/billing/usage') return Response.json({ plan: 'pro' });
    const dispatch = path === '/api/tools/execute' && init?.method === 'POST';
    const entityUpdate = path === '/api/entities' && init?.method === 'PATCH';
    if (!dispatch && !entityUpdate) {
      throw new Error(`Unexpected test transport request: ${path}`);
    }
    if (failurePhase === 'body') return new Response(new ReadableStream({ start() {} }));
    return new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  });
});

afterAll(async () => {
  if (client) await client.close();
  if (worker?.server) await worker.server.close();
  vi.unstubAllGlobals();
});

function dispatches() {
  return upstreamFetch.mock.calls.filter(([url, init]) =>
    new URL(String(url)).pathname === '/api/tools/execute' && init?.method === 'POST');
}

describe('named spawn timeout recovery', () => {
  it.each(['headers', 'body'] as const)('preserves the exact task and correlation key after a %s timeout without another dispatch', async (phase) => {
    failurePhase = phase;
    const result = await client.callTool({ name: 'orgx_start_agent_task', arguments: input });
    const suggested = [{ tool: 'orgx_inspect', args: { type: 'task', id: TASK_ID } }];
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: {
      code: 'outcome_unknown', details: {
        diagnostic: { code: 'outcome_unknown', safe_to_retry: false, suggested_next_calls: suggested },
        retryable: false, suggested_next_calls: suggested,
      },
    } });
    const serialized = JSON.stringify(result);
    expect(serialized).toContain(REQUEST_KEY);
    expect(serialized).toContain('Do not repeat the dispatch');
    for (const value of [PRIVATE_NOTE, SERVICE_KEY, 'synthetic-spawn-recovery-signing-key']) {
      expect(serialized).not.toContain(value);
    }
    const diagnostic = (result.structuredContent as {
      error: { details: { diagnostic: { suggested_next_calls: unknown } } };
    }).error.details.diagnostic;
    expect(diagnostic.suggested_next_calls).toEqual(suggested);
    expect(JSON.stringify(diagnostic)).not.toContain('operation_id');
    expect(JSON.stringify(diagnostic)).not.toContain('at most once');
    expect(dispatches()).toHaveLength(1);
    const [url, init] = dispatches()[0]!;
    expect(new URL(String(url)).host).toBe('primary.example.test');
    expect(JSON.parse(String(init.body))).toMatchObject({ tool_id: 'spawn_agent_task', args: {
      task_id: TASK_ID, workspace_id: WORKSPACE_ID, idempotency_key: REQUEST_KEY,
    } });
    expect(upstreamFetch.mock.calls.some(([url]) => new URL(String(url)).host === 'fallback.example.test')).toBe(false);
  });

  it('leaves unrelated keyed contract-write recovery behavior unchanged', async () => {
    worker.env.ORGX_API_FALLBACK_URL = undefined;
    const result = await client.callTool({ name: 'orgx_update_work', arguments: {
      type: 'task', id: TASK_ID, fields: { title: 'Synthetic updated title' },
      workspace_id: WORKSPACE_ID, idempotency_key: REQUEST_KEY,
    } });
    expect(result.structuredContent).toMatchObject({ error: {
      code: 'outcome_unknown', details: {
        diagnostic: { safe_to_retry: false, suggested_next_calls: [] },
        retryable: false, suggested_next_calls: [],
      },
    } });
    const diagnostic = (result.structuredContent as {
      error: { details: { diagnostic: unknown } };
    }).error.details.diagnostic;
    expect(JSON.stringify(diagnostic)).not.toContain(REQUEST_KEY);
    expect(dispatches()).toEqual([]);
    const updates = upstreamFetch.mock.calls.filter(([url, init]) =>
      new URL(String(url)).pathname === '/api/entities' && init?.method === 'PATCH');
    expect(updates).toHaveLength(1);
    expect(new Headers(updates[0]![1].headers).get('Idempotency-Key')).toBe(REQUEST_KEY);
  });

  it('asks for a queued answer and passes it on as queued, never as running', async () => {
    upstreamFetch.mockImplementation(async (url: string) => {
      const path = new URL(String(url)).pathname;
      if (path === '/api/billing/usage') return Response.json({ plan: 'pro' });
      if (path !== '/api/tools/execute') return Response.json({ ok: true });
      return Response.json({ ok: true, data: {
        task_id: TASK_ID, run_id: 'run-queued', job_id: 'job-queued', status: 'queued',
        message: 'Eli has the task. The work is queued and has not started yet.',
        delegation_contract: 'durable_delegation_queued_v1',
        dispatch_receipt: { dispatch: 'cloud_enqueued', jobStatus: 'queued', eventIds: ['run_abc'], capture: { state: 'captured' } },
      } });
    });
    const result = await client.callTool({ name: 'orgx_start_agent_task', arguments: input });
    expect(result.isError, JSON.stringify(result)).not.toBe(true);
    expect(JSON.parse(String(dispatches()[0]![1].body))).toMatchObject({ accepts_queued_delegation: true });
    expect(result.structuredContent).toMatchObject({ run_id: 'run-queued', status: 'queued' });
    const serialized = JSON.stringify(result);
    expect(serialized).toContain('has not started yet');
    expect(serialized).not.toMatch(/"running"|cloud_enqueued|durable_delegation/);
  });

  it('retains the missing-key refusal before dispatch', async () => {
    const { idempotency_key: _omitted, ...withoutKey } = input;
    const result = await client.callTool({ name: 'orgx_start_agent_task', arguments: withoutKey });
    expect(result.structuredContent).toMatchObject({ error: { code: 'idempotency_key_required' } });
    expect(dispatches()).toEqual([]);
  });

  it('retains scope authorization before dispatch and does not offer a recovery bypass', async () => {
    worker.props.scope = AUTHORIZATION_PRESETS.read.scopes.join(' ');
    const result = await client.callTool({ name: 'orgx_start_agent_task', arguments: input });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ error: { code: 'insufficient_scope' } });
    expect(JSON.stringify(result)).not.toContain('outcome_unknown');
    expect(dispatches()).toEqual([]);
  });
});
