import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureWorkerPosthogEvent } from '../src/posthogTelemetry';
import { noteTokenExchange, observeTokenExchange } from '../src/tokenExchangeJourney';

vi.mock('../src/posthogTelemetry', () => ({ captureWorkerPosthogEvent: vi.fn() }));
const account = '11111111-1111-4111-8111-111111111111';
const attempt = '22222222-2222-4222-8222-222222222222';
const token = (grant = 'authorization_code') => new Request('https://mcp.useorgx.test/token', {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: `grant_type=${grant}&code=authorization-code-secret&code_verifier=verifier-secret` });
const exchange = (grantType: string, props: Record<string, unknown> = { orgxUserId: account, pairingAttemptId: attempt }) =>
  noteTokenExchange({ grantType, clientId: 'c', userId: 'u', grantId: 'g', scope: [], requestedScope: [], props } as never);
const captures = () => vi.mocked(captureWorkerPosthogEvent).mock.calls.map(([value]) => value);

beforeEach(() => vi.clearAllMocks());

describe('token exchange as a pairing step', () => {
  it('records a redeemed authorization code against the account that approved it', async () => {
    const response = await observeTokenExchange(token(), {}, undefined, async () => {
      exchange('authorization_code');
      return Response.json({ access_token: 'access-token-secret' });
    });
    expect(await response.json()).toEqual({ access_token: 'access-token-secret' });
    expect(captures()).toHaveLength(1);
    expect(captures()[0]).toMatchObject({ event: 'mcp_pairing_step', distinctId: account,
      properties: { stage: 'token_issued', pairing_attempt_id: attempt, event_outcome: 'success' } });
    expect(JSON.stringify(captures())).not.toMatch(/secret/);
  });
  it('records a refused code as a failure without inventing an account', async () => {
    const response = await observeTokenExchange(token(), {}, undefined, async () =>
      Response.json({ error: 'invalid_grant' }, { status: 400 }));
    expect(response.status).toBe(400);
    expect(captures()[0].properties).toMatchObject({ stage: 'token_failed', event_outcome: 'failure' });
    expect(captures()[0].distinctId).toMatch(/^mcp:/);
  });
  it('honours the opt-out carried on the grant', async () => {
    await observeTokenExchange(token(), {}, undefined, async () => {
      exchange('authorization_code', { orgxUserId: account, telemetryOptOut: true });
      return Response.json({});
    });
    expect(captures()[0].optOut).toBe(true);
  });
  it('leaves refreshes and every other route alone', async () => {
    const run = vi.fn(async () => { exchange('refresh_token'); return Response.json({}); });
    await observeTokenExchange(token('refresh_token'), {}, undefined, run);
    await observeTokenExchange(new Request('https://mcp.useorgx.test/mcp', { method: 'POST' }), {}, undefined, run);
    expect(run).toHaveBeenCalledTimes(2);
    expect(captures()).toHaveLength(0);
  });
  it('still returns the provider response when capture throws', async () => {
    vi.mocked(captureWorkerPosthogEvent).mockImplementationOnce(() => { throw new Error('down'); });
    const response = await observeTokenExchange(token(), {}, undefined, async () => Response.json({ ok: true }));
    expect(response.status).toBe(200);
  });
});
