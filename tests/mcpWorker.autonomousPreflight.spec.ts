import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTypedRemedy } from '../src/typedToolErrors';
import { z } from 'zod';
import { CONTRACT_TOOL_DEFINITIONS } from '../src/contractTools';
import { CHATGPT_TOOL_DEFINITIONS } from '../src/toolDefinitions';
import { getWorkflowToolContract } from '../src/workflowTools';
import { getClaudeDirectoryToolContract } from '../src/claudeDirectoryTools';

const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('agents/mcp', () => ({ McpAgent: class {
  static serve() { return { fetch: vi.fn() }; }
  static serveSSE() { return { fetch: vi.fn() }; }
} }));
vi.mock('agents', () => ({ getAgentByName: vi.fn() }));
vi.mock('../src/oauth', () => ({ OAuthState: class {} }));
vi.mock('@cloudflare/workers-oauth-provider', () => ({ default: class {} }));
vi.mock('@sentry/cloudflare', () => ({ captureException: vi.fn(), captureMessage: vi.fn(),
  wrapMcpServerWithSentry: <T>(server: T) => server,
  withSentry: <T>(_options: unknown, worker: T) => worker }));
vi.mock('../src/posthogTelemetry', () => ({ captureWorkerPosthogEvent: vi.fn(), resolveAnonymousDistinctId: () => 'test' }));
vi.mock('../src/orgxApi', async (original) => ({
  ...(await original<typeof import('../src/orgxApi')>()), callOrgxApiJson: api.call,
}));

const support = { tools: [{ id: 'chatgpt.spawn_agent_task', parameters: {
  properties: { autonomous: { type: 'boolean', enum: [true] } },
} }] };
const args = { workspace_id: 'workspace-1', model: 'gpt-6-luna', provider: 'openai',
  runtime: 'cloud_openai', max_cost_usd: 1, effects: { allowed: [] } };
let workerPrototype: object;
beforeAll(async () => {
  const { OrgXMcp } = await import('../src/index');
  workerPrototype = OrgXMcp.prototype;
}, 20000);

async function preflight(extra: Record<string, unknown> = {}, options?: { pricing?: boolean; targetTool?: 'spawn_agent_task' | 'handoff_task' }) {
  const worker = Object.create(workerPrototype);
  Object.assign(worker, { env: {}, resolveUserEmail: () => null,
    resolveOrgxUserId: () => null, delegationClaims: () => ({}) });
  return worker.runSpawnBudgetPreflight({ ...args, ...extra }, 'user-1', options);
}

beforeEach(() => {
  api.call.mockReset();
  api.call.mockImplementation(async (_env, path: string) => {
    if (path === '/api/tools/execute?format=full') return Response.json(support);
    if (path === '/api/client/route-task') return Response.json({ ok: true, data: {
      recommended_model: 'gpt-6-luna', provider: 'openai', tier: 'standard', estimated_cost_usd: 0.02,
    } });
    if (path === '/api/client/spawn-gate') return Response.json({ data: { allowed: true } });
    throw new Error(`unexpected endpoint ${path}`);
  });
});

describe('worker bounded execution preflight before any POST', () => {
  const profile = { execution_profile: 'bounded_text_only' };
  const boundedSupport = (target = 'spawn_agent_task') => ({ tools: [{ id: `chatgpt.${target}`, parameters: {
    properties: { execution_profile: { type: 'string', enum: ['bounded_text_only'] },
      autonomous: { type: 'boolean', enum: [true] } },
  } }] });

  it.each(['spawn_agent_task', 'handoff_task'] as const)('refuses the old backend before any POST for %s', async (targetTool) => {
    expect(await preflight(profile, { pricing: false, targetTool })).toMatchObject({ ok: false,
      details: { code: 'bounded_execution_unsupported', required_backend_tool: `chatgpt.${targetTool}` } });
    expect(api.call).toHaveBeenCalledTimes(1);
    expect(api.call.mock.calls[0][1]).toBe('/api/tools/execute?format=full');
    expect(api.call.mock.calls[0][2]).toEqual({ method: 'GET' });
    expect(api.call.mock.calls[0][3]).toMatchObject({ userId: 'user-1', allowFallback: false });
  });

  it.each(['throw', 'invalid-json', 'http-error'])('refuses a bounded request on a failed witness: %s', async (failure) => {
    if (failure === 'throw') api.call.mockRejectedValueOnce(new Error('unavailable'));
    else if (failure === 'invalid-json') api.call.mockResolvedValueOnce(new Response('no json'));
    else api.call.mockResolvedValueOnce(Response.json(boundedSupport(), { status: 503 }));
    expect(await preflight(profile, { pricing: false })).toMatchObject({ ok: false,
      details: { code: 'bounded_execution_unsupported' } });
    expect(api.call).toHaveBeenCalledTimes(1);
  });

  it('requires handoff-specific support and leaves pricing behind the witness', async () => {
    api.call.mockResolvedValueOnce(Response.json(boundedSupport()));
    expect(await preflight(profile, { targetTool: 'handoff_task' })).toMatchObject({ ok: false,
      details: { required_backend_tool: 'chatgpt.handoff_task' } });
    expect(api.call.mock.calls.map((call) => call[2]?.method)).toEqual(['GET']);
    api.call.mockClear();
    api.call.mockResolvedValueOnce(Response.json(boundedSupport('handoff_task')));
    expect((await preflight(profile, { targetTool: 'handoff_task' })).ok).toBe(true);
    expect(api.call.mock.calls.map((call) => [call[1], call[2]?.method])).toEqual([
      ['/api/tools/execute?format=full', 'GET'], ['/api/client/route-task', 'POST'],
      ['/api/client/spawn-gate', 'POST'],
    ]);
  });

  it('reads a fresh combined witness even when pricing belongs to the backend', async () => {
    api.call.mockResolvedValueOnce(Response.json(boundedSupport()));
    expect(await preflight({ ...profile, autonomous: true }, { pricing: false }))
      .toEqual({ ok: true, preflight: null });
    expect(await preflight({ ...profile, autonomous: true }, { pricing: false }))
      .toMatchObject({ ok: false, details: { code: 'bounded_execution_unsupported' } });
    expect(api.call.mock.calls.map((call) => call[2]?.method)).toEqual(['GET', 'GET']);
  });
});

describe('bounded profile dispatch entrypoints', () => {
  type Entry = { id: string; target: string; action?: string; spawn?: boolean };
  // Only the legacy start tool still offers the load-test profile.
  const entries: Entry[] = [{ id: 'spawn_agent_task', target: 'spawn_agent_task' }];
  const publicEntries: Entry[] = [
    { id: 'handoff_task', target: 'handoff_task' },
    { id: 'orgx_spawn', action: 'spawn', target: 'spawn_agent_task' },
    { id: 'orgx_spawn', action: 'handoff', target: 'handoff_task' },
    { id: 'delegate_agent_task', target: 'spawn_agent_task' },
    { id: 'orgx_start_agent_task', target: 'spawn_agent_task' },
    { id: 'orgx_handoff_task', target: 'handoff_task' },
    { id: 'orgx_create_and_start_agent_task', target: 'spawn_agent_task' },
    { id: 'orgx_delegate_work', action: 'handoff', target: 'handoff_task' },
  ];
  const catalog = (target: string) => ({ tools: [{ id: `chatgpt.${target}`, parameters: {
    properties: { execution_profile: { type: 'string', enum: ['bounded_text_only'] } },
  } }] });

  async function invoke(entry: Entry) {
    const worker = Object.create(workerPrototype);
    Object.assign(worker, {
      env: { ORGX_API_URL: 'https://orgx.invalid', MCP_SERVER_URL: 'https://mcp.invalid' },
      props: { userId: 'user-1' }, sessionAuth: {}, sessionContext: {}, widgetDebugEvents: [],
      resolveUserEmail: () => null, resolveOrgxUserId: () => null, delegationClaims: () => ({}),
      captureMcpToolEvent: vi.fn(),
      // Session welcome/telemetry is outside this transport-boundary fixture.
      withOrgx: (runner: () => Promise<unknown>) => runner(),
    });
    const input = { ...args, workspace_id: '22222222-2222-4222-8222-222222222222',
      task_id: '11111111-1111-4111-8111-111111111111', agent: 'engineering-agent', agent_type: 'engineering',
      task: 'Return a private text response.', title: 'Private text response', instructions: 'Return a private text response.',
      execution_profile: 'bounded_text_only', idempotency_key: 'bounded-entry:1',
      ...(entry.action ? { action: entry.action } : {}), ...(entry.spawn === false ? { spawn: false } : {}),
    };
    const adapter = getWorkflowToolContract(entry.id) ?? getClaudeDirectoryToolContract(entry.id);
    if (adapter) {
      const parsed = z.object(adapter.inputSchema).parse(input);
      return worker.executeContractTool(adapter.canonicalToolId, adapter.toCanonicalArgs(parsed), adapter.securitySchemes);
    }
    const legacy = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.id === entry.id);
    if (legacy) return worker.executeChatGPTTool(entry.id, z.object(legacy.inputSchema!).parse(input), legacy.securitySchemes);
    const contract = CONTRACT_TOOL_DEFINITIONS.find((tool) => tool.id === entry.id)!;
    return worker.executeContractTool(entry.id, z.object(contract.inputSchema).parse(input), contract.securitySchemes);
  }

  function serveCatalog(value: unknown) {
    api.call.mockImplementation(async (_env, path: string) => {
      if (path.startsWith('/api/billing/usage')) return Response.json({ plan: 'pro' });
      if (path === '/api/tools/execute?format=full') return Response.json(value);
      if (path === '/api/client/route-task') return Response.json({ ok: true, data: {
        recommended_model: 'gpt-6-luna', provider: 'openai', tier: 'standard', estimated_cost_usd: 0.02,
      } });
      if (path === '/api/client/spawn-gate') return Response.json({ data: { allowed: true } });
      if (path === '/api/tools/execute') return Response.json({ ok: false, error: 'fixture_dispatch_boundary' });
      throw new Error(`unexpected endpoint ${path}`);
    });
  }

  it.each(entries)('refuses unsupported profile through $id ($action, spawn=$spawn)', async (entry) => {
    serveCatalog({ tools: [] });
    expect(await invoke(entry)).toMatchObject({ isError: true, structuredContent: { error: {
      code: 'bounded_execution_unsupported', details: { required_backend_tool: `chatgpt.${entry.target}` },
    } } });
    expect(api.call.mock.calls.some((call) => call[1] === '/api/tools/execute?format=full')).toBe(true);
    expect(api.call.mock.calls.filter((call) => call[2]?.method === 'POST')).toEqual([]);
  });

  it.each(entries)('checks the exact backend and preserves the profile to POST through $id ($action, spawn=$spawn)', async (entry) => {
    serveCatalog(catalog(entry.target));
    await invoke(entry);
    const dispatches = api.call.mock.calls.filter((call) => call[1] === '/api/tools/execute' && call[2]?.method === 'POST');
    expect(dispatches).toHaveLength(1);
    expect(JSON.parse(dispatches[0][2].body)).toMatchObject({ tool_id: entry.target,
      args: { execution_profile: 'bounded_text_only', max_cost_usd: 1 } });
    expect(dispatches[0][3]).toMatchObject({ allowFallback: false });
    const witnesses = api.call.mock.calls.filter((call) => call[1] === '/api/tools/execute?format=full');
    expect(witnesses).toHaveLength(1);
    expect(witnesses[0][2]).toEqual({ method: 'GET' });
    expect(witnesses[0][3]).toMatchObject({ userId: 'user-1', allowFallback: false });
    expect(api.call.mock.calls.findIndex((call) => call[1] === '/api/tools/execute?format=full'))
      .toBeLessThan(api.call.mock.calls.indexOf(dispatches[0]));
  });

  it.each(publicEntries)('never forwards a stale client\'s load-test profile through $id ($action)', async (entry) => {
    serveCatalog(catalog(entry.target));
    await invoke(entry);
    const dispatches = api.call.mock.calls.filter((call) => call[1] === '/api/tools/execute' && call[2]?.method === 'POST');
    expect(dispatches).toHaveLength(1);
    expect(JSON.parse(dispatches[0][2].body).args).not.toHaveProperty('execution_profile');
  });
});

describe('worker autonomous backend preflight before any POST', () => {
  it.each([{}, { tools: [] }, { tools: [{ id: 'chatgpt.spawn_agent_task', parameters: {
    properties: { autonomous: { type: 'boolean' } },
  } }] }])('never posts when the backend does not enforce literal true: %j', async (oldCatalog) => {
    api.call.mockResolvedValueOnce(Response.json(oldCatalog));
    expect(await preflight({ autonomous: true })).toMatchObject({ ok: false,
      details: { code: 'autonomous_dispatch_unsupported' } });
    expect(api.call).toHaveBeenCalledTimes(1);
    expect(api.call.mock.calls[0][1]).toBe('/api/tools/execute?format=full');
    expect(api.call.mock.calls[0][2]).toEqual({ method: 'GET' });
    expect(api.call.mock.calls[0][3]).toMatchObject({ allowFallback: false });
  });

  it.each(['throw', 'invalid-json', 'http-error'])('never posts on a failed support read: %s', async (failure) => {
    if (failure === 'throw') api.call.mockRejectedValueOnce(new Error('unavailable'));
    else if (failure === 'invalid-json') api.call.mockResolvedValueOnce(new Response('no json'));
    else api.call.mockResolvedValueOnce(Response.json(support, { status: 503 }));
    expect(await preflight({ autonomous: true })).toMatchObject({ ok: false });
    expect(api.call).toHaveBeenCalledTimes(1);
  });

  it('requires backend support before estimating and applying unchanged spend caps', async () => {
    expect((await preflight({ autonomous: true })).ok).toBe(true);
    expect(api.call.mock.calls.map((call) => [call[1], call[2]?.method])).toEqual([
      ['/api/tools/execute?format=full', 'GET'], ['/api/client/route-task', 'POST'],
      ['/api/client/spawn-gate', 'POST'],
    ]);
    expect(JSON.parse(api.call.mock.calls[2][2].body)).toMatchObject({ computed_cost_cents: 2, max_cost_usd: 1 });
  });

  it('leaves ordinary human dispatch on its existing preflight path', async () => {
    expect((await preflight()).ok).toBe(true);
    expect(api.call.mock.calls.map((call) => call[1])).toEqual([
      '/api/client/route-task', '/api/client/spawn-gate',
    ]);
  });

  it('leaves pricing and caps to OrgX when the spawn is priced there', async () => {
    expect(await preflight({}, { pricing: false })).toEqual({ ok: true, preflight: null });
    expect(api.call).not.toHaveBeenCalled();
    expect(await preflight({ autonomous: true }, { pricing: false })).toEqual({ ok: true, preflight: null });
    expect(api.call.mock.calls.map((call) => call[1])).toEqual(['/api/tools/execute?format=full']);
  });

  it('preserves the support refusal through the worker error envelope and outer remedy wrapper', async () => {
    api.call.mockResolvedValueOnce(Response.json({ tools: [] }));
    const refusal = await preflight({ autonomous: true });
    if (refusal.ok) throw new Error('old backend must refuse autonomous work');
    const worker = Object.create(workerPrototype);
    const wrapped = withTypedRemedy(worker.toolError(refusal.message, {
      code: String(refusal.details.code), status: 424, details: refusal.details,
    }), { toolId: 'orgx_start_agent_task', args: { ...args, autonomous: true } });
    expect(wrapped).toMatchObject({ isError: true, structuredContent: { error: {
      code: 'autonomous_dispatch_unsupported',
      message: refusal.message,
      details: { code: 'autonomous_dispatch_unsupported', required_field: 'autonomous', required_value: true },
    } } });
    expect(JSON.stringify(wrapped)).not.toContain('budget_preflight_failed');
    expect(JSON.stringify(wrapped)).not.toContain('route_task');
  });

  it('refuses a false or spoofed narrowing value before even a catalog read', async () => {
    for (const autonomous of [false, 'true', 'user']) {
      expect(await preflight({ autonomous })).toMatchObject({ ok: false,
        details: { code: 'invalid_autonomous_declaration' } });
    }
    expect(api.call).not.toHaveBeenCalled();
  });
});
