import { afterEach, describe, expect, it, vi } from 'vitest';

import { nextStepsFor, withNumberStep } from '../src/nextTask';
import { describeNumberStep, executeNumberUpdate, saveFirstNumber } from '../src/outcomeNumber';
import { getWorkflowToolContract } from '../src/workflowTools';

const ID = '11111111-1111-4111-8111-111111111111';
const number = { measure: 'Replies per 100 emails', read_from: 'Weekly outreach report', unit: 'replies', goal: 8, before: { value: 3, at: '2026-12-01T00:00:00Z', key: 'k' }, latest: null };
const update = (fields: unknown, extra: Record<string, unknown> = {}) => ({ type: 'initiative', id: ID, fields, idempotency_key: 'example:number:1', ...extra });
const acknowledges = (value: unknown, change: number | null = null) => vi.fn(async () => ({ data: { initiative_id: ID, number: value, change }, meta: { apiVersion: '1' } }));

afterEach(() => vi.restoreAllMocks());

describe("an initiative's number", () => {
  it('says what to do next, how, and where to save it, without the internal retry key', () => {
    expect(describeNumberStep({ number: null, change: null, ask: 'name' }, ID)).toMatchObject({ ask: 'name', how: expect.stringContaining('once'), save_with: { tool: 'orgx_update_work', args: { type: 'initiative', id: ID } } });
    const again = describeNumberStep({ number, change: null, ask: 'read_again' }, ID);
    expect(again).toMatchObject({ measure: number.measure, before: { value: 3 }, how: expect.stringContaining('Read this number again') });
    expect(JSON.stringify(again)).not.toContain('"key"');
    const done = describeNumberStep({ number: { ...number, latest: { value: 7, at: '2026-12-22T00:00:00Z' } }, change: 4, ask: null }, ID);
    expect(done).toMatchObject({ change: 4, ask: null });
    expect(done).not.toHaveProperty('save_with');
  });

  it('says nothing for an older OrgX, a settled initiative or a malformed answer', () => {
    for (const value of [undefined, null, 'x', { number: null, change: null, ask: null }, { number: { measure: 'x' }, ask: 'name' }, { number, ask: 'delete' }])
      expect(describeNumberStep(value, ID)).toBeNull();
  });

  it('comes with the first task, and stays when OrgX is running that task itself', async () => {
    const read = vi.fn(async (path: string) => path.startsWith('/api/v1/work/next') ? { data: { id: 't1', title: 'T', initiative_id: ID }, number: { number, change: null, ask: null } } : { data: { agent_start: { allowed: true } } });
    expect(Object.keys(await nextStepsFor({ read, initiativeId: ID, workspaceId: 'w1' }))).toEqual(['next_task', 'number']);
    expect(Object.keys(await nextStepsFor({ read, initiativeId: ID, workspaceId: 'w1', launching: true }))).toEqual(['number']);
  });

  it('asks for the second reading only when the last task is finished', async () => {
    const read = vi.fn(async () => ({ data: null, number: { number, change: null, ask: 'read_again' } }));
    const finished = { data: { completed: true, card: { initiative: { id: ID } } }, meta: { workspaceId: 'w1' } };
    expect((await withNumberStep(finished, read)).data).toMatchObject({ number: { ask: 'read_again' } });
    for (const data of [{ ...finished.data, completed: false }, { ...finished.data, next_task: { id: 't2' } }, { completed: true }]) {
      read.mockClear();
      const raw = { ...finished, data };
      expect(await withNumberStep(raw, read)).toBe(raw);
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('saves a reading once and reports the difference without claiming a cause', async () => {
    const request = acknowledges({ ...number, latest: { value: 7, at: '2026-12-22T00:00:00Z' } }, 4);
    const result = await executeNumberUpdate(update({ number: { reading: 7 } }, { workspace_id: ID }), request);
    expect(request).toHaveBeenCalledWith('/api/v1/work/number', { method: 'POST', headers: { 'Idempotency-Key': 'example:number:1' }, body: JSON.stringify({ workspace_id: ID, initiative_id: ID, number: { reading: 7 } }) });
    expect(result).toMatchObject({ ok: true, message: 'Replies per 100 emails: 3 replies before, 7 replies now. It moved by 4 replies.' });
    expect(JSON.stringify(result.data)).not.toContain('"key"');
  });

  it('accepts a number only on an initiative and only on its own', () => {
    const tool = getWorkflowToolContract('orgx_update_work')!;
    expect(tool.toCanonicalArgs(update({ number: { reading: 7 } }))).toMatchObject({ type: 'initiative', fields: { number: { reading: 7 } } });
    for (const args of [update({ number: { reading: 7 } }, { type: 'task' }), update({ number: { reading: 7 }, title: 'Both' }), update({ number: {} }), update({ number: { replace: true } }), update({ number: { reading: 'seven' } })])
      expect(() => tool.toCanonicalArgs(args)).toThrow();
  });

  it('keeps the number out of the hierarchy body, and reports one that did not save', async () => {
    const tool = getWorkflowToolContract('orgx_create_initiative_hierarchy')!;
    expect(tool.backendRequest!({ plan: {}, number: { measure: 'x' }, idempotency_key: 'example:1' }).body).not.toHaveProperty('number');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const input = { initiativeId: ID, number: { measure: 'Replies' }, key: 'example:1:number' };
    expect(await saveFirstNumber(acknowledges(number), input)).toBeNull();
    expect(await saveFirstNumber(async () => { throw new Error('404'); }, input)).toBe('The initiative was made, but its number was not saved: 404');
  });
});
