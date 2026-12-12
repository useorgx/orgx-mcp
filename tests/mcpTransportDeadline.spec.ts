import { afterEach, expect, it, vi } from 'vitest';
import { handleMcpRequest } from '../src/mcpTransport';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([false, true])('ends telemetry independently of the client stream, early result %s', async (early) => {
  vi.useFakeTimers();
  const records: any[] = [];
  const pending: Promise<unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    records.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true });
  }));
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; } });
  const request = new Request('https://mcp.test/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'orgx_search', arguments: { query: 'reliability' } } }),
  });
  const response = await handleMcpRequest(request,
    { ORGX_API_URL: 'https://api.test', ORGX_SERVICE_KEY: 'oxk-test-key' },
    { props: {}, waitUntil(promise: Promise<unknown>) { pending.push(promise); } } as any,
    { fetch: async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }) },
    async () => ({ userId: 'test-user' }));
  let finished = false;
  const drained = Promise.allSettled(pending).then(() => { finished = true; });
  try {
    if (early) {
      controller.enqueue(new TextEncoder().encode(': keepalive\n\n'));
      await vi.advanceTimersByTimeAsync(12);
      controller.enqueue(new TextEncoder().encode('data: {"jsonrpc":"2.0","id":1,"result":{"content":[]}}\n\n'));
    }
    await vi.advanceTimersByTimeAsync(30_001);
    expect(finished).toBe(true);
    expect(records).toHaveLength(1);
    const metadata = records[0].metadata;
    expect(metadata).toMatchObject({ response_read_error: true, mcp_response_observed: early });
    expect(metadata).not.toHaveProperty('connection_ms');
    if (early) expect(metadata).toMatchObject({ first_response_byte_ms: 0, first_result_ms: 12 });
    else expect(metadata).not.toHaveProperty('first_result_ms');
  } finally {
    // The observer's deadline must not close or discard the client's branch.
    controller.enqueue(new TextEncoder().encode('data: {"jsonrpc":"2.0","id":1,"result":{"content":[]}}\n\n'));
    controller.close();
    expect(await response.text()).toContain('"id":1');
    await drained;
  }
});

it.each(['matched', 'wrong-type', 'DNT'])('scopes new durations to a matching opted-in call (%s)', async (mode) => {
  const records: any[] = [];
  const pending: Promise<unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    records.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true });
  }));
  const request = new Request('https://mcp.test/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', dnt: mode === 'DNT' ? '1' : '0' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'orgx_search', arguments: {} } }),
  });
  const result = { content: [], _meta: { 'orgx/performance': {
    api_upstream_wall_ms: 3, first_result_ms: 999999, connection_ms: 999999, cpu_ms: 999999,
  } } };
  const data = [
    { jsonrpc: '2.0', method: 'notifications/progress', params: { message: 'private-progress' } },
    { jsonrpc: '2.0', id: mode === 'wrong-type' ? '1' : 1, result },
  ].map((frame) => 'data: ' + JSON.stringify(frame) + '\n\n').join('');
  const response = await handleMcpRequest(request,
    { ORGX_API_URL: 'https://api.test', ORGX_SERVICE_KEY: 'oxk-test-key' },
    { props: {}, waitUntil(promise: Promise<unknown>) { pending.push(promise); } } as any,
    { fetch: async () => new Response(data, { headers: { 'content-type': 'text/event-stream' } }) },
    async () => ({ userId: 'test-user' }));
  expect(await response.text()).toBe(data);
  await Promise.allSettled(pending);
  expect(records).toHaveLength(1);
  const { metadata } = records[0];
  expect(JSON.stringify(metadata)).not.toContain('private-progress');
  expect(JSON.stringify(metadata)).not.toContain('999999');
  expect(metadata).not.toHaveProperty('cpu_ms');
  if (mode === 'matched') {
    expect(metadata).toMatchObject({ api_upstream_wall_ms: 3, first_result_ms: expect.any(Number) });
    expect(metadata.connection_ms).toBeGreaterThanOrEqual(metadata.first_result_ms);
  } else {
    expect(metadata).not.toHaveProperty('api_upstream_wall_ms');
    expect(metadata).not.toHaveProperty('first_result_ms');
  }
  if (mode === 'DNT') expect(metadata).not.toHaveProperty('connection_ms');
});
