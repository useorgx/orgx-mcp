import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleMcpRequest } from '../src/mcpTransport';

const TASK = '040f64a8-95fb-4abe-9ee2-e605af41e709';

async function call(options: { url?: string; headers?: Record<string, string>; env?: Record<string, string> } = {}) {
  const sent = { ledger: undefined as any, posthog: '' };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes('/api/internal/mcp/tool-invocations')) sent.ledger = JSON.parse(String(init?.body));
    else sent.posthog += String(init?.body ?? '');
    return Response.json({ ok: true, status: 1 });
  }));
  const pending: Promise<unknown>[] = [];
  const ctx = { props: {}, waitUntil: (promise: Promise<unknown>) => { pending.push(promise); }, passThroughOnException() {} };
  await handleMcpRequest(
    new Request(options.url ?? 'http://localhost/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', ...options.headers },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: {
        name: 'orgx_update_work', arguments: { type: 'task', id: TASK, fields: { description: 'my private strategy' } },
        _meta: { 'openai/session': 'conversation-9' },
      } }),
    }),
    { ORGX_API_URL: 'https://useorgx.test', ORGX_SERVICE_KEY: 'oxk-service-test', POSTHOG_KEY: 'phc_real', ...options.env } as any,
    ctx as any,
    { fetch: async () => Response.json({ jsonrpc: '2.0', id: 7, result: { isError: true, structuredContent: {
      error: { code: 'invalid_input', status: 400, message: 'Cannot save "my private strategy" now.' } } } }) } as any,
    vi.fn(async () => ({ userId: 'user-123' }))
  );
  for (let i = 0; i < pending.length; i += 1) await pending[i];
  return sent;
}

describe('call record at the transport', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('tells the ledger what was touched and why it failed, and PostHog neither', async () => {
    const { ledger, posthog } = await call();
    expect(ledger).toMatchObject({ error_code: 'invalid_input', conversation_id: 'conversation-9',
      metadata: { touched: [`task:${TASK}`], error_status: 400, error_message: 'Cannot save [value] now.' } });
    expect(JSON.stringify(ledger)).not.toContain('private strategy');
    expect(posthog).toContain('mcp_tool_invocation');
    for (const text of [TASK, 'conversation-9', 'Cannot save', 'private strategy']) expect(posthog).not.toContain(text);
  });

  it('sends cleaned contents only when keeping them is on, and never to PostHog', async () => {
    expect((await call({ env: { MCP_KEEP_REQUEST_CONTENT: 'off' } })).ledger).not.toHaveProperty('request_content');
    const { ledger, posthog } = await call({ env: { MCP_KEEP_REQUEST_CONTENT: 'changes' } });
    expect(ledger.request_content.request).toContain('my private strategy');
    expect(posthog).not.toContain('private strategy');
    for (const options of [{ headers: { dnt: '1' } }, { url: 'http://localhost/mcp?profile=claude-directory' }]) {
      const sent = await call({ ...options, env: { MCP_KEEP_REQUEST_CONTENT: 'changes' } });
      expect(sent.ledger).not.toHaveProperty('request_content');
    }
  });

  it.each([
    ['an opted-out connection', { headers: { dnt: '1' } }],
    ['the directory profile', { url: 'http://localhost/mcp?profile=claude-directory' }],
  ])('adds nothing for %s', async (_label, options) => {
    const { ledger } = await call(options);
    expect(ledger.conversation_id).toBeUndefined();
    for (const key of ['touched', 'created', 'error_status', 'error_message']) expect(ledger.metadata).not.toHaveProperty(key);
  });
});
