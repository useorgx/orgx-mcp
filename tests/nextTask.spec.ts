import { afterEach, describe, expect, it, vi } from 'vitest';

import { firstTaskFor, withNextTask } from '../src/nextTask';

const task = { id: 't1', title: 'Match the totals', description: null, initiative_id: 'i1', workstream: 'Payouts', checks: ['Totals match the export'] };
const reads = (next: unknown, allowed?: boolean) =>
  vi.fn(async (path: string) => path.startsWith('/api/v1/work/next') ? { data: next } : { data: allowed === undefined ? {} : { agent_start: { allowed } } });
const first = (read: (path: string) => Promise<Record<string, unknown>>, launching = false) =>
  firstTaskFor({ read, initiativeId: 'i1', workspaceId: 'w1', launching });

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('naming the next task', () => {
  it('says what it is, what it is checked for and how to finish it', async () => {
    const read = reads(task);
    expect(await first(read)).toMatchObject({ ...task, finish_with: { tool: 'orgx_complete_work_with_proof', args: { type: 'task', id: 't1' } } });
    expect(read).toHaveBeenCalledWith('/api/v1/work/next?workspace_id=w1&initiative_id=i1');
  });

  it('stays out of the way of a run OrgX is starting, or may be starting', async () => {
    expect(await first(reads(task, true), true)).toBeNull();
    expect(await first(reads(task), true)).toBeNull();
    expect(await first(reads(task, false), true)).toMatchObject({ id: 't1', do_in_chat: true });
  });

  it('names none when OrgX has none, answers badly, fails or hangs', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await first(reads(null))).toBeNull();
    expect(await first(reads({ id: 't1' }))).toBeNull();
    expect(await first(async () => { throw new Error('404'); })).toBeNull();
    vi.useFakeTimers();
    const hung = first(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await hung).toBeNull();
  });

  it('describes the one a finished task came back with, and drops a malformed one', () => {
    expect(withNextTask({ data: { completed: true, next_task: task } }).data).toMatchObject({ completed: true, next_task: { id: 't1', how: expect.any(String) } });
    expect(withNextTask({ data: { completed: true, next_task: 'x' } }).data).toEqual({ completed: true });
    const raw = { data: { completed: false } };
    expect(withNextTask(raw)).toBe(raw);
  });
});
