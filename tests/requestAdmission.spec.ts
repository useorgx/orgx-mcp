import { describe, expect, it, vi } from 'vitest';
import { handleMcpRequest } from '../src/mcpTransport';
import { createRequestAdmission, type RequestAdmission } from '../src/requestAdmission';
import { withRequestToolProfile } from '../src/requestToolProfile';

const auth = async () => ({ userId: 'owner', scope: 'initiatives:read' });
const allowed = { allowed: true, source: 'memory', tier: 'free', headers: {} } as const;
const call = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: {
  name: 'orgx_search', arguments: { query: 'bench' },
} });
const request = (body: unknown = call(1), session = '') => new Request('https://mcp.test/mcp', {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'content-type': 'application/json', ...(session ? { 'mcp-session-id': session } : {}) },
});
function context() {
  const pending: Promise<unknown>[] = [];
  return { ctx: { waitUntil(p: Promise<unknown>) { pending.push(p); } } as any, pending };
}

describe('external MCP request accounting', () => {
  it('charges one check per message even with a shared context and internal bootstrap', async () => {
    const check = vi.fn(async () => allowed);
    const { ctx } = context();
    const handler = withRequestToolProfile({
      async fetch(req: Request, _env: unknown, _ctx: unknown, admission?: RequestAdmission) {
        if (!(await admission!(check)).allowed) return new Response(null, { status: 429 });
        const rpc = await req.json() as { method: string; id: string | number };
        if (rpc.method === 'initialize') return Response.json({
          jsonrpc: '2.0', id: rpc.id, result: { protocolVersion: '2025-06-18' },
        }, { headers: { 'mcp-session-id': 'fresh' } });
        if (rpc.method === 'notifications/initialized') return new Response(null, { status: 202 });
        if (!req.headers.has('mcp-session-id')) return Response.json({
          jsonrpc: '2.0', id: null,
          error: { code: -32000, message: 'Bad Request: Mcp-Session-Id header is required' },
        }, { status: 400 });
        return Response.json({ jsonrpc: '2.0', id: rpc.id, result: {} });
      },
    });
    const [one, two] = await Promise.all([
      handleMcpRequest(request(), {}, ctx, handler, auth),
      handleMcpRequest(request(), {}, ctx, handler, auth, createRequestAdmission(check())),
    ]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(check).toHaveBeenCalledTimes(2);
    const denied = createRequestAdmission(Promise.resolve({ ...allowed, allowed: false }));
    const response = await handleMcpRequest(request(), {}, ctx, handler, auth, denied);
    expect(response.status).toBe(429);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('retains a rejected decision and never retries admission on failure', async () => {
    const check = vi.fn(async () => { throw Error('unavailable'); });
    const admission = createRequestAdmission();
    await expect(admission(check)).rejects.toThrow('unavailable');
    await expect(admission(check)).rejects.toThrow('unavailable');
    expect(check).toHaveBeenCalledOnce();
  });

  it('reads handshake identity once per batch without sharing it across messages', async () => {
    const get = vi.fn(async () => ({ name: 'test' }));
    const { ctx, pending } = context();
    const handler = { fetch: async () => Response.json([1, 2, 3].map(id => ({ jsonrpc: '2.0', id, result: {} }))) };
    for (const id of ['a', 'b']) {
      await handleMcpRequest(request([call(1), call(2), call(3)], id),
        { OAUTH_KV: { get, put: vi.fn() } }, ctx, handler, auth);
      await Promise.all(pending.splice(0));
    }
    expect(get).toHaveBeenCalledTimes(2);
  });
});
