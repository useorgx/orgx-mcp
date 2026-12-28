import { describe, expect, it } from 'vitest';
import { boundErrorMessage, readMcpCallRecord, readToolErrorCode } from '../src/mcpCallRecord';

const TASK = '040f64a8-95fb-4abe-9ee2-e605af41e709';
const INITIATIVE = '11111111-2222-4333-8444-555555555555';
const reply = (structuredContent: unknown, extra = {}) => ({ jsonrpc: '2.0', id: 1, result: { structuredContent, ...extra } });

describe('MCP call record', () => {
  it('names the record behind a bare id', () => {
    const { metadata } = readMcpCallRecord({ toolName: 'orgx_update_work', isError: false,
      args: { type: 'task', id: TASK, fields: { description: 'private plan' } }, response: reply({ ok: true, type: 'task', id: TASK }) });
    expect(metadata).toEqual({ touched: [`task:${TASK}`] });
  });

  it('keeps an untyped id rather than guessing its type', () => {
    expect(readMcpCallRecord({ toolName: 'orgx_update_work', isError: false, args: { id: TASK } }).metadata.touched)
      .toEqual([`record:${TASK}`]);
  });

  it('lists what a change created and nothing the caller already named', () => {
    const { metadata } = readMcpCallRecord({ toolName: 'orgx_create_task', isError: false, args: { initiative_id: INITIATIVE, title: 'secret title' },
      response: reply({ task: { id: TASK, title: 'secret title' }, initiative_id: INITIATIVE }) });
    expect(metadata).toEqual({ touched: [`initiative:${INITIATIVE}`], created: [`task:${TASK}`] });
    expect(JSON.stringify(metadata)).not.toContain('secret');
  });

  it('keeps only ids and codes for lookups', () => {
    const base = { toolName: 'orgx_inspect', args: { type: 'task', id: TASK } };
    expect(readMcpCallRecord({ ...base, isError: false, response: reply({ initiative: { id: INITIATIVE } }) }).metadata)
      .toEqual({ touched: [`task:${TASK}`] });
    expect(readMcpCallRecord({ ...base, isError: true, response: reply({ error: { status: 404, message: 'Nothing called Private plan' } }) }).metadata)
      .toEqual({ touched: [`task:${TASK}`], error_status: 404 });
  });

  it('keeps the reason a change failed, without quoted values', () => {
    const { metadata } = readMcpCallRecord({ toolName: 'orgx_start_agent_task', args: {}, isError: true,
      response: reply({ error: { code: 'plan_restricted', status: 402, message: 'Your plan cannot start "Build the secret bot".' } }) });
    expect(metadata).toEqual({ error_status: 402, error_message: 'Your plan cannot start [value].' });
  });

  it('removes key-shaped strings, addresses and links from messages', () => {
    const message = boundErrorMessage(`Bearer abc.def for a@b.co at https://x.y/z?k=1 used sk-proj-abcdefghij1234567890zz, can't save ${TASK}`)!;
    expect(message).toBe(`[removed] for [removed] at [link] used [removed], can't save ${TASK}`);
    expect(boundErrorMessage('x '.repeat(400))!.length).toBe(300);
  });

  it('groups calls by the conversation the host names', () => {
    const base = { toolName: 'orgx_update_work', args: {}, isError: false };
    expect(readMcpCallRecord({ ...base, requestMeta: { 'openai/session': 'v1/abc' } }).conversationId).toBe('v1/abc');
    for (const value of [{ session_id: 's-1', workspaces: { '/Users/x': {} } }, '{"session_id":"s-1"}']) {
      const record = readMcpCallRecord({ ...base, requestMeta: { 'x-codex-turn-metadata': value } });
      expect(record).toEqual({ conversationId: 's-1', model: undefined, metadata: {} });
    }
    expect(readMcpCallRecord({ ...base, requestMeta: { 'x-codex-turn-metadata': '{bad' } }).conversationId).toBeUndefined();
  });

  it('records a model only when the agent names one', () => {
    const base = { toolName: 'orgx_start_agent_task', args: { model: 'the-model-to-start' }, isError: false };
    expect(readMcpCallRecord(base).model).toBeUndefined();
    expect(readMcpCallRecord({ ...base, context: { client: { name: 'codex', model: 'gpt-5.2' } } }).model).toBe('gpt-5.2');
  });

  it('reads the specific failure code', () => {
    expect(readToolErrorCode({ structuredContent: { error: { code: 'plan_restricted' } } })).toBe('plan_restricted');
    expect(readToolErrorCode({ structuredContent: { error: 'Something with spaces' } })).toBeNull();
  });
});
