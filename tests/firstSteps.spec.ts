import { beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => vi.fn());
vi.mock('../src/oauthJourney', () => ({ captureOAuthJourney: captured }));
import { captureFirstStep } from '../src/firstSteps';

let next = 0;
const attempt = () => `00000000-0000-4000-8000-${String(++next).padStart(12, '0')}`;
function setup(kept: string | null = null) {
  const work: Promise<unknown>[] = [];
  const kv = { get: vi.fn(async () => kept), put: vi.fn(async () => undefined) };
  return { kv, env: { OAUTH_KV: kv as unknown as KVNamespace }, ctx: { waitUntil: (one: Promise<unknown>) => work.push(one) }, done: () => Promise.all(work) };
}

describe('captureFirstStep', () => {
  beforeEach(() => { captured.mockReset(); });

  it('records a stage once per connection, with the pairing id', async () => {
    const { env, ctx, kv, done } = setup();
    const identity = { pairingAttemptId: attempt() };
    captureFirstStep({ env, ctx, stage: 'first_tool_call', identity });
    captureFirstStep({ env, ctx, stage: 'first_tool_call', identity });
    await done();
    expect(captured).toHaveBeenCalledTimes(1);
    expect(captured.mock.calls[0][0]).toMatchObject({ stage: 'first_tool_call', identity });
    expect(kv.put).toHaveBeenCalledTimes(1);
  });

  it('stays silent when an earlier server already recorded it', async () => {
    const { env, ctx, done } = setup('1');
    captureFirstStep({ env, ctx, stage: 'tools_listed', identity: { pairingAttemptId: attempt() } });
    await done();
    expect(captured).not.toHaveBeenCalled();
  });

  it('respects opting out and connections that never paired', async () => {
    const { env, ctx, kv, done } = setup();
    captureFirstStep({ env, ctx, stage: 'tools_listed', identity: { pairingAttemptId: attempt(), telemetryOptOut: true } });
    captureFirstStep({ env, ctx, stage: 'tools_listed', identity: {} });
    await done();
    expect(kv.get).not.toHaveBeenCalled();
    expect(captured).not.toHaveBeenCalled();
  });

  it('never throws when storage is down, and tries again later', async () => {
    const { env, ctx, kv, done } = setup();
    kv.get.mockRejectedValueOnce(new Error('down'));
    const identity = { pairingAttemptId: attempt() };
    captureFirstStep({ env, ctx, stage: 'first_checked_result', identity });
    await done();
    captureFirstStep({ env, ctx, stage: 'first_checked_result', identity });
    await done();
    expect(captured).toHaveBeenCalledTimes(1);
  });
});
