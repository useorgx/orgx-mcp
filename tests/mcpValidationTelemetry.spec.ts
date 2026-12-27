import { afterEach, expect, it, vi } from 'vitest';
import { handleMcpRequest } from '../src/mcpTransport';
import { refusedArgumentIssues, summarizeValidationIssues } from '../src/mcpValidationTelemetry';
afterEach(() => { vi.unstubAllGlobals(); });
it('exports bounded declared validation codes in the actual canonical invocation batch', async () => {
  const payloads: Array<{ batch: Array<{ properties: Record<string, unknown> }> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => {
    payloads.push(JSON.parse(String(init?.body))); return Response.json({ status: 1 });
  }));
  const pending: Promise<unknown>[] = [];
  const ctx = { props: {}, waitUntil: (p: Promise<unknown>) => pending.push(p) };
  const raw = { jsonrpc: '2.0', id: 1, result: { isError: true, structuredContent: { ok: false, error: { code: 'invalid_input', details: { issues: [
    { code: 'invalid_type', path: ['private-customer-field'], message: 'private-customer-value' },
    { code: 'too_small', received: 'private-customer-value' },
  ] } } } } };
  const response = await handleMcpRequest(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'orgx_search', arguments: { query: 'offline-fixture' } } }) }),
    { POSTHOG_KEY: 'phc_offline_fixture' }, ctx, { fetch: async () => Response.json(raw) },
    async () => ({ userId: 'user_fixture', orgxUserId: '11111111-1111-4111-8111-111111111111', scope: 'mcp:all' }));
  expect(await response.json()).toEqual(raw);
  while (pending.length) await Promise.allSettled(pending.splice(0));
  expect(payloads).toHaveLength(1);
  expect(payloads[0].batch[0].properties).toMatchObject({ status: 'error', validation_issue_count: 2,
    validation_issue_codes: ['invalid_type', 'too_small'], validation_issues_truncated: false });
  expect(JSON.stringify(payloads)).not.toContain('private-customer');
});
it('does not invent details from raw prose and bounds structured issue inspection', () => {
  expect(summarizeValidationIssues('private-message')).toEqual({});
  const summary = summarizeValidationIssues(Array.from({ length: 100 }, () => ({ code: 'private-path' })));
  expect(summary).toEqual({ validationIssueCount: 20, validationIssueCodes: [], validationIssuesTruncated: true });
});

it('keeps mixed-batch validation facts on their matched failure only', async () => {
  const payloads: Array<{ batch: Array<{ properties: Record<string, unknown> }> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => { payloads.push(JSON.parse(String(init?.body))); return Response.json({ status: 1 }); }));
  const pending: Promise<unknown>[] = [];
  const ctx = { props: {}, waitUntil: (p: Promise<unknown>) => pending.push(p) };
  const raw = [
    { jsonrpc: '2.0', id: 1, error: { code: -32602, data: { code: 'invalid_input', issues: [{ code: 'invalid_type', path: ['private-sentinel'] }] } } },
    { jsonrpc: '2.0', id: 2, result: { structuredContent: { ok: true } } },
    { jsonrpc: '2.0', id: 3, result: { isError: true, structuredContent: { ok: false, error: { code: 'scope_required' } } } },
  ];
  const request = new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([1, 2, 3].map(id => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'orgx_search', arguments: { query: 'offline-fixture' } } }))) });
  const response = await handleMcpRequest(request, { POSTHOG_KEY: 'phc_fixture' }, ctx, { fetch: async () => Response.json(raw) }, async () => ({ userId: 'user_fixture', orgxUserId: '11111111-1111-4111-8111-111111111111', scope: 'mcp:all' }));
  expect(await response.json()).toEqual(raw);
  while (pending.length) await Promise.allSettled(pending.splice(0));
  const facts = payloads.map(p => p.batch[0].properties);
  expect(facts).toHaveLength(3);
  expect(facts[0]).toMatchObject({ status: 'error', validation_issue_count: 1, validation_issue_codes: ['invalid_type'] });
  expect(facts[1]).toMatchObject({ status: 'success' }); expect(facts[2]).toMatchObject({ status: 'error', error_code: 'scope_required' });
  for (const sibling of facts.slice(1)) {
    for (const field of ['validation_issue_count', 'validation_issue_codes', 'validation_issues_truncated']) expect(sibling).not.toHaveProperty(field);
  }
  expect(JSON.stringify(payloads)).not.toContain('private-sentinel');
});

const recorded = async (raw: unknown) => {
  const payloads: Array<{ batch: Array<{ properties: Record<string, unknown> }> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: RequestInit) => { payloads.push(JSON.parse(String(init?.body))); return Response.json({ status: 1 }); }));
  const pending: Promise<unknown>[] = [];
  await handleMcpRequest(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'orgx_validate_work_receipt', arguments: { receipt: {} } } }) }),
    { POSTHOG_KEY: 'phc_fixture' }, { props: {}, waitUntil: (p: Promise<unknown>) => pending.push(p) }, { fetch: async () => Response.json(raw) },
    async () => ({ userId: 'user_fixture', orgxUserId: '11111111-1111-4111-8111-111111111111', scope: 'mcp:all' }));
  while (pending.length) await Promise.allSettled(pending.splice(0));
  expect(JSON.stringify(payloads)).not.toContain('private');
  return payloads[0].batch[0].properties;
};

it('records which receipt rule was missed when the check itself refuses the document', async () => {
  const facts = await recorded({ jsonrpc: '2.0', id: 1, result: { isError: true, structuredContent: { ok: false, valid: false, error: { code: 'invalid_agent_work_receipt' }, issues: [
    { path: '/metadata/private-name', code: 'semantic.terminal_action_timestamp', message: 'private-message' },
  ] } } });
  expect(facts).toMatchObject({ status: 'error', validation_issue_count: 1, validation_issue_codes: ['semantic.terminal_action_timestamp'] });
});

it('records the kind of rule missed when arguments are refused before the tool runs', async () => {
  const facts = await recorded({ jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text:
    'MCP error -32602: Input validation error: Invalid arguments for tool orgx_validate_work_receipt: Invalid input: expected string, received undefined at receipt.private-field\nUnrecognized key: "private-key" at receipt\nprivate wording' }] } });
  expect(facts).toMatchObject({ status: 'error', error_code: 'invalid_input', validation_issue_count: 3,
    validation_issue_codes: ['invalid_type', 'unrecognized_keys', 'custom'] });
  expect(refusedArgumentIssues([{ type: 'text', text: 'Invalid input: expected string' }])).toBeUndefined();
});
