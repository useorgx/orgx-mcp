import { afterEach, describe, expect, it, vi } from 'vitest';
import { recoverSessionlessMcpRequest, SESSIONLESS_BOOTSTRAP_TIMEOUT_MS } from '../src/sessionlessMcpBootstrap';

const refusal = (code = -32000, id: number | null = null) => Response.json({ jsonrpc: '2.0', id, error: { code, message: 'Bad Request: Mcp-Session-Id header is required' } }, { status: 400 });
const request = (headers: Record<string, string> = {}) => new Request('https://mcp.test/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'orgx_search', arguments: {} } }) });
const initialized = () => Response.json({ jsonrpc: '2.0', id: 'orgx-sessionless-bootstrap', result: { protocolVersion: '2025-06-18' } }, { headers: { 'mcp-session-id': 'opened' } });

afterEach(() => vi.useRealTimers());

describe('bounded sessionless bootstrap', () => {
  it('consumes the SSE initialize result, uses the negotiated protocol and dispatches once', async () => {
    let cancelled = false;
    const methods: string[] = [];
    const fetchSession = vi.fn(async (next: Request) => {
      const body = await next.json() as { method: string };
      methods.push(body.method);
      if (body.method === 'initialize') return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode('event: message\ndata: {"jsonrpc":"2.0","id":"orgx-sessionless-bootstrap","result":{"protocolVersion":"2025-06-18"}}\n\n')); },
        cancel() { cancelled = true; },
      }), { headers: { 'mcp-session-id': 'opened', 'content-type': 'text/event-stream' } });
      expect(next.headers.get('mcp-session-id')).toBe('opened');
      expect(next.headers.get('mcp-protocol-version')).toBe('2025-06-18');
      return body.method === 'notifications/initialized' ? new Response(null, { status: 202 }) : Response.json({ result: 'ok' });
    });
    const result = await recoverSessionlessMcpRequest(request(), refusal(), fetchSession);
    expect(result.status).toBe(200);
    expect(result.headers.get('mcp-session-id')).toBe('opened');
    expect(methods).toEqual(['initialize', 'notifications/initialized', 'tools/call']);
    expect(cancelled).toBe(true);
  });

  it('bounds a stalled initialization and never dispatches the tool', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const fetchSession = vi.fn((next: Request) => { signal = next.signal; return new Promise<Response>(() => {}); });
    const original = refusal();
    const pending = recoverSessionlessMcpRequest(request(), original, fetchSession);
    await vi.waitFor(() => expect(fetchSession).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(SESSIONLESS_BOOTSTRAP_TIMEOUT_MS);
    expect(await pending).toBe(original);
    expect(signal?.aborted).toBe(true);
    expect(fetchSession).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('retains the original refusal when initialization throws or the acknowledgement fails', async () => {
    const original = refusal();
    expect(await recoverSessionlessMcpRequest(request(), original, async () => { throw new Error('offline'); })).toBe(original);
    const fetchSession = vi.fn(async () => initialized());
    fetchSession.mockResolvedValueOnce(initialized()).mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await recoverSessionlessMcpRequest(request(), refusal(), fetchSession)).toHaveProperty('status', 400);
    expect(fetchSession).toHaveBeenCalledTimes(2);
  });

  it('does not replay a tool error quoting the refusal or replace an existing session', async () => {
    const fetchSession = vi.fn();
    for (const original of [refusal(-32602), refusal(-32000, 7)]) {
      expect(await recoverSessionlessMcpRequest(request(), original, fetchSession)).toBe(original);
    }
    const original = refusal();
    expect(await recoverSessionlessMcpRequest(request({ 'mcp-session-id': 'existing' }), original, fetchSession)).toBe(original);
    expect(fetchSession).not.toHaveBeenCalled();
  });

  it('preserves an execution failure after the handshake rather than claiming no dispatch', async () => {
    const fetchSession = vi.fn(async () => { throw new Error('execution failed'); });
    fetchSession.mockResolvedValueOnce(initialized()).mockResolvedValueOnce(new Response(null, { status: 202 }));
    await expect(recoverSessionlessMcpRequest(request(), refusal(), fetchSession)).rejects.toThrow('execution failed');
    expect(fetchSession).toHaveBeenCalledTimes(3);
  });
});
