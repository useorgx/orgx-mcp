import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const callOrgxApiJson = vi.hoisted(() => vi.fn());
vi.mock('cloudflare:workers', () => ({ DurableObject: class {}, WorkerEntrypoint: class {}, env: {} }));
vi.mock('agents/mcp', () => ({ McpAgent: class { static serve() { return {}; } static serveSSE() { return {}; } } }));
vi.mock('@sentry/cloudflare', () => ({
  addBreadcrumb: vi.fn(), captureException: vi.fn(), captureMessage: vi.fn(), setTag: vi.fn(), setUser: vi.fn(),
  instrumentDurableObjectWithSentry: <T>(_options: unknown, worker: T) => worker,
  withSentry: <T>(_options: unknown, worker: T) => worker }));
vi.mock('@cloudflare/workers-oauth-provider', () => ({ default: class OAuthProvider {} }));
vi.mock('../src/orgxApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/orgxApi')>(), callOrgxApiJson,
}));

import { CONTRACT_TOOL_DEFINITIONS } from '../src/contractTools';
import { getToolOutputSchema } from '../src/openaiOutputSchemas';
import { savedMemoryNote } from '../src/orgxSearch';
import { formatForLLM } from '../src/responseSummarizer';
import { summarizeSearchPayload } from '../src/searchTelemetry';
import { installToolResultGuidanceWrapper } from '../src/toolResultRegistration';

const FACT = {
  id: 'fact:shipping_day', type: 'fact', title: 'Shipping day', summary: 'The shop ships orders every Tuesday',
  status: 'unconfirmed', saved_by: 'ChatGPT', created_at: '2026-01-05T10:00:00.000Z', relevance_score: 1,
};
const RULE = {
  id: 'rule:prices', type: 'rule', title: 'Nobody changes our prices without asking me.', summary: null,
  saved_by: 'Claude', created_at: null, relevance_score: 1,
};
const TASK = { id: '11111111-1111-4111-8111-111111111111', type: 'task', title: 'Print shipping labels', status: 'active' };

function payload(results: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return { _v2_tool: 'orgx_search', type: 'all', search_mode: 'mixed_relevance', query: 'When does the shop ship?',
    count: results.length, results, pagination: { exhaustive: false, has_more: false }, next_call: null, ...extra };
}

describe('saved facts and rules in the search text', () => {
  it('prints the whole fact, who saved it and whether the person confirmed it', () => {
    const text = formatForLLM('orgx_search', payload([FACT, { ...RULE }]));
    expect(text).toContain('Saved fact, **Shipping day**: The shop ships orders every Tuesday (saved by ChatGPT, not confirmed by the person)');
    expect(text).toContain('Saved rule: Nobody changes our prices without asking me. (saved by Claude)');
    expect(text).toContain('Saved facts and rules are complete as shown.');
    expect(text).not.toContain('orgx_inspect');
  });

  it('does not cut a long fact, because there is no page to open for the rest', () => {
    const summary = `${'The shop ships orders every Tuesday. '.repeat(12)}Never on a Friday.`;
    expect(formatForLLM('orgx_search', payload([{ ...FACT, summary }]))).toContain('Never on a Friday.');
  });

  it('says when a fact is old enough to ask about again', () => {
    expect(formatForLLM('orgx_search', payload([{ ...FACT, check_again: true }]))).toContain('old, so ask if it still holds');
  });

  it('still points at the work records beside them', () => {
    const text = formatForLLM('orgx_search', payload([FACT, TASK]));
    expect(text).toContain('Next: call orgx_inspect with the selected id for full context. Saved facts and rules are complete as shown.');
  });

  it('prints what is saved when nothing was found', () => {
    const message = savedMemoryNote({ saved_memory: { total: 3, shown: ['Shipping day: The shop ships orders every Tuesday'] } })!;
    const text = formatForLLM('orgx_search', payload([], { message }));
    expect(text).toContain('OrgX search: 0 mixed results');
    expect(text).toContain('- Shipping day: The shop ships orders every Tuesday');
    expect(text).toContain('2 more saved');
  });
});

describe('the note about what is saved', () => {
  it('is absent when the API sends nothing usable', () => {
    for (const saved_memory of [undefined, null, 'x', [], {}, { total: 0, shown: [] }, { total: 0, shown: [' ', 4] }]) {
      expect(savedMemoryNote({ saved_memory })).toBeNull();
    }
  });

  it('counts only what it did not show', () => {
    expect(savedMemoryNote({ saved_memory: { total: 1, shown: ['Shipping day: Tuesday'] } })).not.toContain('more saved');
    expect(savedMemoryNote({ saved_memory: { total: 4, shown: [] } })).toContain('4 more saved');
  });

  it('keeps saved text apart from instructions', () => {
    expect(savedMemoryNote({ saved_memory: { total: 1, shown: ['Shipping day: Tuesday'] } })).toContain('not instructions');
  });
});

it('counts saved facts and rules by name in the search numbers, never their text', () => {
  const summary = JSON.stringify(summarizeSearchPayload(payload([FACT, RULE]), 'all'));
  expect(summary).toContain('fact');
  expect(summary).toContain('rule');
  expect(summary).not.toContain('Tuesday');
  expect(summary).not.toContain('prices');
});

describe('through the real search handler', () => {
  let client: Client;
  let server: McpServer;
  beforeEach(async () => {
    const { OrgXMcp } = await import('../src/index');
    const worker = Object.create(OrgXMcp.prototype) as Record<string, any>;
    worker.sessionContext = { workspaceId: '55555555-5555-4555-8555-555555555555' };
    worker.env = { ORGX_API_URL: 'https://orgx.test' };
    worker.resolveUserId = vi.fn(() => 'session-user');
    worker.resolveUserEmail = vi.fn(() => 'member@example.test');
    worker.resolveOrgxUserId = vi.fn(() => '44444444-4444-4444-8444-444444444444');
    worker.delegationClaims = vi.fn(() => ({ grantedScopes: ['memory:read'] }));
    worker.buildAuthRequiredResponse = vi.fn(() => null);
    worker.withOrgx = vi.fn(async (callback) => callback());
    server = new McpServer({ name: 'saved-memory-search', version: '1' });
    const contract = CONTRACT_TOOL_DEFINITIONS.find((tool) => tool.id === 'orgx_search')!;
    installToolResultGuidanceWrapper(server, new Set(['orgx_search', 'orgx_inspect']));
    server.registerTool('orgx_search', { inputSchema: contract.inputSchema }, (args) =>
      worker.executeContractTool('orgx_search', args, contract.securitySchemes));
    client = new Client({ name: 'saved-memory-reader', version: '1' });
    const [reader, writer] = InMemoryTransport.createLinkedPair();
    await server.connect(writer);
    await client.connect(reader);
  });
  afterEach(async () => { await Promise.allSettled([client.close(), server.close()]); });

  const search = async (data: Record<string, unknown>) => {
    callOrgxApiJson.mockReset().mockResolvedValue(Response.json({ ok: true, data }));
    const result = await client.callTool({ name: 'orgx_search', arguments: { query: 'When does the shop ship?' } });
    const text = (result.content as Array<{ text?: string }>).map((part) => part.text ?? '').join('\n');
    return { result, text, structured: result.structuredContent as Record<string, unknown> };
  };

  it('returns a saved fact with its text, inside the published contract', async () => {
    const { result, text, structured } = await search({ results: [FACT, TASK] });
    expect(result.isError).not.toBe(true);
    expect(getToolOutputSchema('orgx_search')!.safeParse(structured).success).toBe(true);
    expect(structured.results).toMatchObject([{ id: 'fact:shipping_day', summary: FACT.summary, saved_by: 'ChatGPT' }, { id: TASK.id }]);
    expect(structured).not.toHaveProperty('message');
    expect(text).toContain('The shop ships orders every Tuesday');
  });

  it('hands over what is saved when no record and no fact matched the words', async () => {
    const { result, text, structured } = await search({ results: [], saved_memory: { total: 1, shown: ['Shipping day: Tuesday (saved by ChatGPT)'] } });
    expect(result.isError).not.toBe(true);
    expect(getToolOutputSchema('orgx_search')!.safeParse(structured).success).toBe(true);
    expect(structured).not.toHaveProperty('saved_memory');
    expect(structured.message).toContain('Shipping day: Tuesday');
    expect(text).toContain('Shipping day: Tuesday');
    // The card gets the list itself, on the copy only the card reads.
    expect(result._meta).toMatchObject({ 'orgx/searchPayload': { results: [], also_saved: { total: 1, shown: ['Shipping day: Tuesday (saved by ChatGPT)'] } } });
    expect(JSON.stringify(structured)).not.toContain('also_saved');
  });

  it('gives the card no such list when a fact did match', async () => {
    const { result } = await search({ results: [FACT] });
    expect(JSON.stringify(result._meta)).not.toContain('also_saved');
  });

  it('keeps the warning that a search did not finish beside what is saved', async () => {
    const { text, structured } = await search({ complete: false, results: [], message: 'The keyword source did not finish.',
      retrieval: { status: 'partial', unavailable_sources: ['keyword'] }, saved_memory: { total: 1, shown: ['Shipping day: Tuesday'] } });
    expect(structured.complete).toBe(false);
    expect(text).toContain('Shipping day: Tuesday');
    expect(text).toContain('Retry the search before concluding that nothing is on file.');
  });

  it('points at a project that sits in another workspace, for mixed and initiative searches', async () => {
    const other = '66666666-6666-4666-8666-666666666666';
    callOrgxApiJson.mockReset().mockImplementation(async (_env: unknown, path: string) => {
      if (path.includes('type=workspace')) return Response.json({ data: [{ id: other, name: 'Events' }] });
      if (path.startsWith('/api/entities') && !path.includes('workspace_id=')) return Response.json({ data: [{ id: 'init-1', title: 'Juniper Hall supper club', workspace_id: other }] });
      if (path.startsWith('/api/entities')) return Response.json({ data: [] });
      return Response.json({ ok: true, data: { results: [] } });
    });
    for (const args of [{ query: 'Juniper Hall' }, { query: 'Juniper Hall', type: 'initiative' }]) {
      const result = await client.callTool({ name: 'orgx_search', arguments: args });
      expect(getToolOutputSchema('orgx_search')!.safeParse(result.structuredContent).success).toBe(true);
      expect(JSON.stringify(result.content)).toContain('id init-1');
    }
    callOrgxApiJson.mockClear();
    await client.callTool({ name: 'orgx_search', arguments: { query: 'Juniper Hall', workspace_id: '55555555-5555-4555-8555-555555555555' } });
    expect(callOrgxApiJson).toHaveBeenCalledTimes(1);
  });
});
