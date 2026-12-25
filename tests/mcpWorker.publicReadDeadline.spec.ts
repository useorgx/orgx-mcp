import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock('agents/mcp', () => ({ McpAgent: class {
  static serve() { return { fetch: vi.fn() }; }
  static serveSSE() { return { fetch: vi.fn() }; }
} }));
vi.mock('../src/oauth', () => ({ OAuthState: class {} }));
vi.mock('@sentry/cloudflare', () => ({
  wrapMcpServerWithSentry: <T>(server: T) => server,
  withSentry: <T>(_options: unknown, worker: T) => worker,
}));
vi.mock('@cloudflare/workers-oauth-provider', () => ({ default: class {} }));
vi.mock('../src/orgxApi', async (original) => ({
  ...await original<typeof import('../src/orgxApi')>(),
  callOrgxApiJson: api.json,
}));

import { OrgXMcp } from '../src/index';

function workerFixture() {
  const worker = Object.create(OrgXMcp.prototype) as any;
  worker.env = { ORGX_API_URL: 'https://primary.example.test' };
  worker.resolveUserId = () => 'authenticated-user';
  worker.resolveUserEmail = () => 'reader@example.test';
  worker.resolveOrgxUserId = () => 'internal-user';
  worker.delegationClaims = () => ({ workspaceId: 'signed-workspace', runId: 'signed-run', scopes: ['orgx_get_workspace_context'] });
  return worker;
}

describe('public operation read transport', () => {
  beforeEach(() => {
    api.json.mockReset().mockImplementation(async () => Response.json({ data: { workspace: { id: 'signed-workspace' } } }));
  });

  it('caps reads while retaining signed actor/run scope and the original request signal', async () => {
    const worker = workerFixture();
    const controller = new AbortController();

    await worker.requestPublicOperation('/api/v1/workflows/workspace-context', { signal: controller.signal });

    expect(api.json).toHaveBeenCalledWith(worker.env, '/api/v1/workflows/workspace-context', { signal: controller.signal }, {
      userId: 'authenticated-user', userEmail: 'reader@example.test', orgxUserId: 'internal-user',
      workspaceId: 'signed-workspace', runId: 'signed-run', scopes: ['orgx_get_workspace_context'], timeoutMs: 10_000,
    });
  });

  it('keeps the existing write budget and explicit no-fallback policy', async () => {
    const worker = workerFixture();

    await worker.requestPublicOperation('/api/v1/workflows/save-plan', { method: 'POST', body: '{}' }, { allowFallback: false });

    expect(api.json.mock.calls[0][3]).toMatchObject({ allowFallback: false });
    expect(api.json.mock.calls[0][3]).not.toHaveProperty('timeoutMs');
  });

  it('forwards the SDK cancellation signal through the registered context operation', async () => {
    const worker = workerFixture();
    const handlers = new Map<string, (...args: any[]) => Promise<unknown>>();
    worker.server = { registerTool: (name: string, _config: unknown, handler: (...args: any[]) => Promise<unknown>) => handlers.set(name, handler) };
    worker.usesLegacyDirectoryContracts = () => false;
    worker.withClientContext = (schema: unknown) => schema;
    worker.buildAuthRequiredResponse = () => null;
    worker.withOrgx = (runner: () => unknown) => runner();
    worker.registerPublicOperations(new Set(['orgx_get_workspace_context']), new Map());
    const controller = new AbortController();

    await handlers.get('orgx_get_workspace_context')!({}, { signal: controller.signal });

    expect(api.json.mock.calls[0][2].signal).toBe(controller.signal);
    expect(api.json.mock.calls[0][3].timeoutMs).toBe(10_000);
  });

  it('adds a dispatch preview to the readiness answer in one read with the signed-in grant', async () => {
    const worker = workerFixture();
    worker.delegationClaims = () => ({});
    worker.resolveGrantedOAuthScopes = () => ['initiatives:read', 'agents:read'];
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    worker.server = { registerTool: (name: string, _config: unknown, handler: (...args: any[]) => Promise<any>) => handlers.set(name, handler) };
    worker.usesLegacyDirectoryContracts = () => false;
    worker.withClientContext = (schema: unknown) => schema;
    worker.buildAuthRequiredResponse = () => null;
    worker.withOrgx = (runner: () => unknown) => runner();
    const readiness = vi.fn(async (_args: unknown) => ({ content: [{ type: 'text', text: 'ready' }], structuredContent: { can_execute: true } }));
    worker.registerPublicOperations(new Set(['orgx_check_execution_readiness']),
      new Map([['check_execution_readiness', { handler: readiness }]]));
    const target = { initiative_id: '11111111-1111-4111-8111-111111111111', workstream_id: '22222222-2222-4222-8222-222222222222' };
    const preview = { dispatch_status: 'dispatchable', block_reasons: [], requires_confirmation: false, remediation: [],
      recommended_execution_target: 'e2b', eligible_workers: [] };
    api.json.mockResolvedValueOnce(Response.json({ ok: true, data: preview }));

    const result = await handlers.get('orgx_check_execution_readiness')!({ target }, {});

    expect(readiness.mock.calls[0][0]).toEqual({});
    expect(result.structuredContent).toEqual({ can_execute: true, dispatch_preview: preview });
    expect(api.json).toHaveBeenCalledExactlyOnceWith(worker.env, '/api/v1/dispatch/preflight',
      { method: 'POST', body: JSON.stringify(target), signal: undefined },
      expect.objectContaining({ scopes: ['initiatives:read', 'agents:read'], timeoutMs: 10_000, allowFallback: false }));
  });
});

it('limits onboarding in both response channels even against a full-context API and leaves the default intact', async () => {
  const worker = workerFixture();
  const handlers = new Map<string, (...args: any[]) => Promise<any>>();
  worker.server = { registerTool: (name: string, _config: unknown, handler: (...args: any[]) => Promise<unknown>) => handlers.set(name, handler) };
  worker.usesLegacyDirectoryContracts = () => false;
  worker.withClientContext = (schema: unknown) => schema;
  worker.buildAuthRequiredResponse = () => null;
  worker.withOrgx = (runner: () => unknown) => runner();
  worker.registerPublicOperations(new Set(['orgx_get_workspace_context']), new Map());
  const read = handlers.get('orgx_get_workspace_context')!;
  const full = { data: { workspace: { id: 'ws' }, goals: ['sensitive'], quality_bars: ['sensitive'] }, meta: { apiVersion: '1', workspaceId: 'ws' } };
  api.json.mockReset().mockImplementation(async () => Response.json(full));
  const result = await read({ projection: 'onboarding' }, {});
  expect(api.json.mock.calls[0][1]).toBe('/api/v1/workflows/workspace-context');
  expect(api.json.mock.calls[0][2].headers).toEqual({ 'X-OrgX-Context-Projection': 'onboarding' });
  expect(JSON.stringify(result)).not.toContain('sensitive');
  expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
  expect(result.structuredContent.data.projection).toBe('onboarding');
  expect((await read({}, {})).structuredContent).toEqual(full);
  expect(api.json.mock.calls[1][2].headers).toBeUndefined();
  expect((await read({ projection: 'onboarding', bars: 'all' }, {})).isError).toBe(true);
  expect(api.json).toHaveBeenCalledTimes(2);
});

it('skips overview suggestions but preserves the reconciliation window', async () => {
  const worker = workerFixture();
  const data = { initiative_id: 'current', progress_pct: 73 };
  const input = { toolId: 'get_initiative_pulse', args: { view: 'overview' }, userId: 'reader', data, message: 'Current' };
  const signals: AbortSignal[] = [];
  api.json.mockImplementation((_env, _url, init) => {
    signals.push(init.signal);
    return new Promise(() => {});
  });
  worker.fetchEntityCollection = ({ signal }: { signal: AbortSignal }) => {
    signals.push(signal);
    return new Promise(() => {});
  };
  vi.useFakeTimers();
  try {
    const pending = Promise.all([
      worker.maybeEnrichWithRelatedContext(input),
      worker.maybeEnrichWithArtifactProof(input),
    ]);
    expect(signals).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(signals.map(signal => signal.aborted)).toEqual([false]);
    await vi.advanceTimersByTimeAsync(3800);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    await expect(pending).resolves.toEqual([{ data, message: 'Current' }, data]);
  } finally {
    api.json.mockReset();
    vi.useRealTimers();
  }
});

it('uses only the scoped workspace list on signed interactive receipt reads', async () => {
  const worker = workerFixture();
  worker.env.ORGX_INTERNAL_SECRET = 'test';
  worker.delegationClaims = () => ({});
  worker.fetchClientBootstrapWorkspace = vi.fn(async () => null);
  worker.fetchEntityCollection = vi.fn(async () => [{ id: 'first' }, { id: 'second' }]);
  expect(await worker.inferSessionWorkspace('reader', true)).toBeNull();
  expect(worker.fetchClientBootstrapWorkspace).not.toHaveBeenCalled();
  await worker.inferSessionWorkspace('reader');
  expect(worker.fetchClientBootstrapWorkspace).toHaveBeenCalledOnce();
});
