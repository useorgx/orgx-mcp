import { afterEach, describe, expect, it, vi } from 'vitest';
import { callRunBootstrap } from '../src/runBootstrap';

const env = {
  ORGX_API_URL: 'https://api.example.test',
  ORGX_API_FALLBACK_URL: 'https://fallback.example.test',
  ORGX_SERVICE_KEY: 'oxk-fixture',
  ORGX_INTERNAL_SECRET: 'fixture-gateway-signing-secret',
};
const actor = { userId: 'fixture-owner' };
const scope = {
  workspace_id: '11111111-1111-4111-8111-111111111111',
  initiative_id: '22222222-2222-4222-8222-222222222222',
  task_id: '33333333-3333-4333-8333-333333333333',
  workstream_id: '44444444-4444-4444-8444-444444444444',
};
const key = 'bootstrap-fixture-9';
const input = { ...scope, expected_aggregate_version: 9, idempotency_key: key };
const digest = `sha256:${'a'.repeat(64)}`;
const confirmed = { ...input, cost_ceiling_cents: 500, launch_plan_digest: digest, max_context_tokens: 3000 };
const ready = {
  data: { launch_plan_digest: digest, dispatchable: false, expected_aggregate_version: 9, block_reasons: [{ code: 'dependencies' }] },
  meta: { mode: 'preview', dispatched: false, workspaceId: scope.workspace_id },
};
const dispatched = {
  data: {
    launch_id: '55555555-5555-4555-8555-555555555555',
    jobs: [{ status: 'dispatched' }],
    reservation_receipt_ids: ['test-receipt'],
    startup_context: { schema_version: 'orgx.task-startup-context/v1', snapshot: { scope, tasks: [{ id: scope.task_id }] } },
  },
  meta: { mode: 'execute', dispatched: true, workspaceId: scope.workspace_id },
};

afterEach(() => vi.unstubAllGlobals());

describe('task startup API transport', () => {
  it('sends one signed read-only preview with an exact task scope', async () => {
    const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
      expect(String(url)).toBe('https://api.example.test/api/v1/launches');
      const headers = new Headers(init.headers);
      const token = headers.get('X-Orgx-Actor-Token');
      expect(token).toBeTruthy();
      expect(JSON.parse(Buffer.from(token!.split('.')[0]!, 'base64url').toString())).toMatchObject({ sub: actor.userId });
      expect(headers.get('Idempotency-Key')).toBe(key);
      expect(JSON.parse(String(init.body))).toEqual({
        workspace_id: scope.workspace_id, initiative_id: scope.initiative_id, expected_aggregate_version: 9,
        scope: { task_id: scope.task_id, workstream_id: scope.workstream_id }, mode: 'preview', max_parallel_agents: 1,
      });
      return Response.json(ready);
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await callRunBootstrap(env, actor, false, { ...input, mode: 'execute', user_id: 'untrusted' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.structuredContent).toEqual(ready);
  });

  it('requires confirmation and signed actor configuration before dispatch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect((await callRunBootstrap(env, actor, true, input)).structuredContent).toMatchObject({ error: { code: 'invalid_bootstrap_input' } });
    const misconfigured = { ...env, ORGX_INTERNAL_SECRET: '' };
    expect((await callRunBootstrap(misconfigured, actor, true, confirmed)).structuredContent).toMatchObject({ error: { code: 'bootstrap_actor_unavailable' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves all startup evidence and never calls a different path', async () => {
    const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
      expect(String(url)).toBe('https://api.example.test/api/v1/runs/bootstrap');
      const { idempotency_key, ...body } = confirmed;
      expect(new Headers(init.headers).get('Idempotency-Key')).toBe(idempotency_key);
      expect(JSON.parse(String(init.body))).toEqual(body);
      return Response.json(dispatched, { status: 202 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const result = await callRunBootstrap(env, actor, true, { ...confirmed, free_tier_data_consent: true, hosted_spend_mode: 'provider_billed' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.structuredContent).toEqual(dispatched);
  });

  it('preserves a rate limit and flags an already-recorded request for reconciliation', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { code: 'rate_limited', message: 'Rate limited' } }, { status: 429, headers: { 'Retry-After': '12' } }))
      .mockResolvedValueOnce(Response.json({ error: { code: 'launch_already_recorded', message: 'Already recorded', details: { launch_id: dispatched.data.launch_id } } }, { status: 409 }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await callRunBootstrap(env, actor, true, confirmed)).structuredContent).toMatchObject({
      error: { code: 'rate_limited', status: 429, details: { retry_after_seconds: 12 } },
    });
    expect((await callRunBootstrap(env, actor, true, confirmed)).structuredContent).toMatchObject({
      error: { code: 'launch_already_recorded', status: 409, details: { outcome: 'indeterminate', idempotency_key: key, launch_id: dispatched.data.launch_id } },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns an indeterminate result on response loss or mismatched context without fallback', async () => {
    const wrongScope = { ...scope, task_id: scope.workstream_id };
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('connection reset'))
      .mockResolvedValueOnce(Response.json({
        ...dispatched, data: { ...dispatched.data, startup_context: { ...dispatched.data.startup_context, snapshot: { scope: wrongScope } } },
      }, { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await callRunBootstrap(env, actor, true, confirmed);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: 'launch_dispatch_unconfirmed', details: { outcome: 'indeterminate', idempotency_key: key } },
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
