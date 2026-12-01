import { describe, expect, it, vi } from 'vitest';

import { handleMcpRequest, SESSIONLESS_BOOTSTRAP_CLIENT } from '../src/mcpTransport';

const missingSession = () => Response.json({
  jsonrpc: '2.0', id: null,
  error: { code: -32000, message: 'Bad Request: Mcp-Session-Id header is required' },
}, { status: 400 });

function agentLike() {
  const seen: Array<{ method: string; session: string | null; body: any }> = [];
  const handler = {
    fetch: vi.fn(async (request: Request) => {
      const body = await request.json();
      const session = request.headers.get('mcp-session-id');
      seen.push({ method: body.method, session, body });
      if (body.method === 'initialize') {
        return Response.json({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } }, { headers: { 'mcp-session-id': 'opened-1' } });
      }
      if (!session) return missingSession();
      if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
      return Response.json({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'ok' }] } });
    }),
  };
  return { handler, seen };
}

const toolCall = (headers: Record<string, string> = {}) => new Request('http://localhost/mcp', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'orgx_inspect', arguments: {} } }),
});

describe('session-less tool calls', () => {
  it('opens a session for the authenticated caller and replays the call on it', async () => {
    const { handler, seen } = agentLike();
    const ctx = { waitUntil: vi.fn(), props: {} } as any;
    const response = await handleMcpRequest(toolCall({ 'mcp-protocol-version': '2025-03-26' }), {}, ctx, handler,
      async () => ({ userId: 'owner', scope: 'initiatives:read' }));
    expect(response.status).toBe(200);
    expect(response.headers.get('mcp-session-id')).toBe('opened-1');
    expect(await response.json()).toMatchObject({ id: 7, result: { content: [{ text: 'ok' }] } });
    expect(seen.map((s) => [s.method, s.session])).toEqual([
      ['tools/call', null],
      ['initialize', null],
      ['notifications/initialized', 'opened-1'],
      ['tools/call', 'opened-1'],
    ]);
    expect(seen[1].body.params).toMatchObject({ protocolVersion: '2025-03-26', clientInfo: SESSIONLESS_BOOTSTRAP_CLIENT });
    expect(ctx.props).toMatchObject({ userId: 'owner' });
  });

  it('leaves the refusal in place when a session cannot be opened', async () => {
    const handler = { fetch: vi.fn(async () => missingSession()) };
    const response = await handleMcpRequest(toolCall(), {}, { waitUntil: vi.fn(), props: {} } as any, handler,
      async () => ({ userId: 'owner', scope: 'initiatives:read' }));
    expect(response.status).toBe(400);
    expect(handler.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not touch calls that already carry a session or other 400s', async () => {
    const handler = { fetch: vi.fn(async () => Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'Invalid params' } }, { status: 400 })) };
    const plain = await handleMcpRequest(toolCall(), {}, { waitUntil: vi.fn(), props: {} } as any, handler,
      async () => ({ userId: 'owner', scope: 'initiatives:read' }));
    expect(plain.status).toBe(400);
    expect(handler.fetch).toHaveBeenCalledTimes(1);
  });
});
