import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { CANONICAL_OUTPUT_SCHEMAS } from '../src/openaiOutputSchemas/canonical';
import { fetchRunOutputs, formatRunOutputs, type RunOutput } from '../src/runOutputs';
import { OPTIONAL_READ_TIMEOUT_MS } from '../src/optionalRead';
import { installToolResultGuidanceWrapper } from '../src/toolResultRegistration';

const env = {
  ORGX_API_URL: 'https://api.example.test',
  ORGX_SERVICE_KEY: 'oxk-test-service-key',
  ORGX_API_TIMEOUT_MS: '200',
};

const answer: RunOutput = {
  id: 'a1',
  title: 'Continuity answer',
  type: 'document',
  summary: 'Found the decision',
  excerpt: 'CODENAME=amber-1234',
  truncated: false,
  url: null,
  createdAt: '2026-09-28T04:07:20Z',
};

const SOURCE_ID = '11111111-1111-4111-8111-111111111111';
const WORK_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const REVIEW_URL = `https://useorgx.com/artifacts/${WORK_ID}`;
const linkedAnswer = {
  ...answer, id: SOURCE_ID, agent_run_artifact_id: SOURCE_ID,
  work_artifact_id: WORK_ID, artifact_url: REVIEW_URL,
  review_hint: `Use work_artifact_id ${WORK_ID} to inspect or review this artifact: ${REVIEW_URL}`,
  url: 'https://assets.example.test/source-output.txt',
};

describe('run outputs for orgx_inspect', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('reads the run output endpoint for the caller', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true, data: { outputs: [answer] } }));
    vi.stubGlobal('fetch', fetchMock);
    const outputs = await fetchRunOutputs(env, 'run-1', { userId: 'user-1', runId: 'run-9', workspaceId: 'ws-1' });
    expect(outputs).toEqual([answer]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new URL(url).pathname).toBe('/api/runs/run-1/output');
    expect(init?.method ?? 'GET').toBe('GET');
  });

  it('never fails inspect: errors and odd payloads return null', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'nope' }, { status: 404 })));
    expect(await fetchRunOutputs(env, 'run-1', { userId: 'user-1' })).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ok: true, data: {} })));
    expect(await fetchRunOutputs(env, 'run-1', { userId: 'user-1' })).toBeNull();
  });

  it('returns the run inspection when optional output retrieval stalls', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const pending = fetchRunOutputs({ ...env, ORGX_API_TIMEOUT_MS: '60000' }, 'run-1', { userId: 'user-1' });
    await vi.advanceTimersByTimeAsync(OPTIONAL_READ_TIMEOUT_MS);
    await expect(pending).resolves.toBeNull();
    expect(fetchMock.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('puts the answer in the text an LLM reads', () => {
    expect(formatRunOutputs([answer])).toBe('Outputs (newest first):\n- Continuity answer: CODENAME=amber-1234');
    expect(formatRunOutputs([])).toBeNull();
  });

  it('is part of the published orgx_inspect schema', () => {
    const payload = { _v2_tool: 'orgx_inspect', type: 'run', id: 'run-1', entity: { id: 'run-1' }, outputs: [answer] };
    expect(() => CANONICAL_OUTPUT_SCHEMAS.orgx_inspect.parse(payload)).not.toThrow();
  });

  it('shows the confirmed canonical review reference separately from the source output', () => {
    expect(formatRunOutputs([linkedAnswer])).toBe(
      `Outputs (newest first):\n- Continuity answer: CODENAME=amber-1234\n  Review artifact ${WORK_ID}: ${REVIEW_URL}`
    );
    expect(linkedAnswer.id).toBe(SOURCE_ID);
    expect(linkedAnswer.url).toBe('https://assets.example.test/source-output.txt');
  });

  it.each([
    { label: 'missing canonical ID', fields: { work_artifact_id: undefined } },
    { label: 'null canonical ID', fields: { work_artifact_id: null } },
    { label: 'invalid canonical ID', fields: { work_artifact_id: '../not-an-artifact' } },
    { label: 'missing canonical URL', fields: { artifact_url: null } },
    { label: 'different canonical URL identity', fields: { artifact_url: `https://useorgx.com/artifacts/${OTHER_ID}` } },
    { label: 'untrusted host', fields: { artifact_url: `https://other.example.test/artifacts/${WORK_ID}` } },
    { label: 'untrusted scheme', fields: { artifact_url: `http://useorgx.com/artifacts/${WORK_ID}` } },
    { label: 'query-bearing URL', fields: { artifact_url: `${REVIEW_URL}?redirect=https://other.example.test` } },
    { label: 'fragment-bearing URL', fields: { artifact_url: `${REVIEW_URL}#unverified` } },
    { label: 'missing source ID', fields: { agent_run_artifact_id: undefined } },
    { label: 'different source ID', fields: { agent_run_artifact_id: OTHER_ID } },
    { label: 'invalid source identity', fields: { id: 'not-a-source-id', agent_run_artifact_id: 'not-a-source-id' } },
  ])('does not invent a review link for $label', ({ fields }) => {
    expect(formatRunOutputs([{ ...linkedAnswer, ...fields }])).toBe(formatRunOutputs([answer]));
  });

  it('does not promote a legacy asset URL or metadata claim into a canonical review link', () => {
    const legacy = { ...answer, id: SOURCE_ID, url: REVIEW_URL,
      metadata: { work_artifact_id: WORK_ID, artifact_url: REVIEW_URL },
      review_hint: `Review ${REVIEW_URL}` };
    expect(formatRunOutputs([legacy])).toBe(formatRunOutputs([answer]));
  });

  it('retains additive references through the real read transport and registered MCP output contract', async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true, data: { outputs: [linkedAnswer] } }));
    vi.stubGlobal('fetch', fetchMock);
    const server = new McpServer({ name: 'run-output-handoff', version: '1' });
    installToolResultGuidanceWrapper(server, null, undefined, undefined, false, 'v2');
    server.registerTool('orgx_inspect', { inputSchema: {} }, async () => {
      const outputs = await fetchRunOutputs(env, 'run-1', { userId: 'user-1', workspaceId: 'ws-1' });
      return {
        content: [{ type: 'text' as const, text: formatRunOutputs(outputs)! }],
        structuredContent: { _v2_tool: 'orgx_inspect', type: 'run', id: 'run-1', outputs },
      };
    });
    const client = new Client({ name: 'run-output-handoff-test', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      await client.listTools();
      const result = await client.callTool({ name: 'orgx_inspect', arguments: {} });
      expect(result.structuredContent).toMatchObject({ outputs: [linkedAnswer] });
      expect(JSON.stringify(result.content)).toContain(REVIEW_URL);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });
});
