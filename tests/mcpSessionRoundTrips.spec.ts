import { describe, expect, it, vi } from 'vitest';
import { noteInitializedSession, sessionTripFor, withFewerSessionTrips } from '../src/mcpSessionRoundTrips';
import { selectSessionToolContract } from '../src/sessionToolContract';
import { resolveRequestSessionToolContract } from '../src/requestSessionToolContract';

const SET_NAME = 'http://dummy-example.cloudflare.com/cdn-cgi/partyserver/set-name/';
const post = (headers: Record<string, string> = {}) => new Request('https://mcp.test/mcp', { method: 'POST', headers });

function session() {
  const log: string[] = [];
  const requests: Request[] = [];
  return {
    log, requests,
    stub: {
      fetch: vi.fn(async (request: Request) => { requests.push(request); log.push(new URL(request.url).pathname); return new Response('ok'); }),
      getInitializeRequest: vi.fn(async () => { log.push('getInitialize'); return undefined; }),
      setInitializeRequest: vi.fn(async (_value: unknown) => { log.push('setInitialize'); }),
      updateProps: vi.fn(async (value: string) => value),
    },
  };
}

describe('session round trips', () => {
  it('trusts only the session proven on this same request', () => {
    const ctx = {};
    expect(sessionTripFor(post(), ctx)).toBe('new');
    expect(sessionTripFor(post({ 'mcp-session-id': 's1' }), ctx)).toBe('unknown');
    noteInitializedSession(ctx, 's1');
    expect(sessionTripFor(post({ 'mcp-session-id': 's1' }), ctx)).toBe('existing');
    expect(sessionTripFor(post({ 'mcp-session-id': 's2' }), ctx)).toBe('unknown');
    expect(sessionTripFor(post({ 'mcp-session-id': 's1' }), {})).toBe('unknown');
    expect(sessionTripFor(new Request('https://mcp.test/mcp', { headers: { 'mcp-session-id': 's1' } }), ctx)).toBe('unknown');
  });

  it('sends one request to a proven session, carrying our identity and not the caller\'s', async () => {
    const { stub, requests, log } = session();
    const fast = withFewerSessionTrips(stub, 'existing');
    await fast.fetch(new Request(SET_NAME, { headers: { 'x-partykit-room': 'room-1', 'x-partykit-props': '{"userId":"u1"}' } }));
    expect(await fast.getInitializeRequest()).toBeTruthy();
    await fast.fetch(new Request('https://mcp.test/mcp', { headers: { 'x-partykit-props': '{"userId":"evil"}', 'x-partykit-room': 'evil', upgrade: 'websocket' } }));
    expect(log).toEqual(['/mcp']);
    expect(requests[0].headers.get('x-partykit-room')).toBe('room-1');
    expect(requests[0].headers.get('x-partykit-props')).toBe('{"userId":"u1"}');
  });

  it('drops a caller\'s identity headers even when ours are absent', async () => {
    const { stub, requests } = session();
    await withFewerSessionTrips(stub, 'existing').fetch(new Request('https://mcp.test/mcp', { headers: { 'x-partykit-props': '{"userId":"evil"}' } }));
    expect(requests[0].headers.has('x-partykit-props')).toBe(false);
  });

  it('starts a new session under its identity first, then stores the handshake with the message', async () => {
    const { stub, log } = session();
    const fast = withFewerSessionTrips(stub, 'new');
    await fast.fetch(new Request(SET_NAME));
    expect(await fast.getInitializeRequest()).toBeUndefined();
    await fast.setInitializeRequest({ method: 'initialize' });
    expect(log).toEqual([new URL(SET_NAME).pathname]);
    await fast.fetch(new Request('https://mcp.test/mcp'));
    expect(log).toEqual([new URL(SET_NAME).pathname, 'setInitialize', '/mcp']);
  });

  it('changes nothing for an unproven session and passes other methods through', async () => {
    const { stub } = session();
    expect(withFewerSessionTrips(stub, 'unknown')).toBe(stub);
    expect(await withFewerSessionTrips(stub, 'existing').updateProps('x')).toBe('x');
  });

  it('reports a session as ready only when the object holds the handshake', async () => {
    const contract = selectSessionToolContract({ initialized: false, requestedProfile: 'v2' });
    const request = post({ 'mcp-session-id': 's1' });
    const namespace = (stored: Record<string, unknown>) => ({ MCP_OBJECT: {
      idFromName: (name: string) => name,
      get: () => ({ getSessionToolContract: async () => ({ ...contract, ...stored }) }),
    } });
    for (const [stored, times] of [[{ transport_initialized: true }, 1], [{ transport_initialized: false }, 0], [{}, 0]] as const) {
      const ready = vi.fn();
      await resolveRequestSessionToolContract(request, namespace(stored), { userId: 'u1' }, undefined, ready);
      expect(ready).toHaveBeenCalledTimes(times);
    }
  });
});
