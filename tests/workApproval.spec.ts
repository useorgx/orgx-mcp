import { describe, expect, it, vi } from 'vitest';

import { withApproval } from '../src/workApproval';

const ID = '5b1c9e2a-4f3d-4a8b-9e61-2c7d0a9f4b13';
const report = (extra: Record<string, unknown> = {}) => ({
  data: { state: 'blocked', completed: false, proof_attached: true, artifact: { artifact: { id: ID } }, ...extra },
  meta: { apiVersion: '1', workspaceId: 'w1' },
});
const review = (actions: string[], token: string | null = 'tok') => ({
  data: { artifact: { id: ID, version: 2 }, available_actions: actions.map((id) => ({ id })), ...(token ? { _widget_meta: { approval_tokens: { [ID]: token } } } : {}) },
});

describe('approving finished work from its card', () => {
  it('offers it when OrgX allows it, with the token outside what the model reads', async () => {
    const read = vi.fn().mockResolvedValue(review(['approve', 'request_changes']));
    const result = await withApproval(report(), read);
    expect(read).toHaveBeenCalledWith(`/api/v1/workflows/artifact-review/${ID}?widget_meta=1&workspace_id=w1`);
    expect(result.data).toMatchObject({ approval: { artifact_id: ID, version: 2 } });
    expect(result._widget_meta).toEqual({ approval_tokens: { [ID]: 'tok' } });
    expect(JSON.stringify(result.data)).not.toContain('tok');
  });

  it('leaves the report as it was when OrgX does not allow it or cannot say', async () => {
    const raw = report();
    expect(await withApproval(raw, async () => review(['request_changes']))).toBe(raw);
    expect(await withApproval(raw, async () => review(['approve'], null))).toBe(raw);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await withApproval(raw, async () => { throw new Error('down'); })).toBe(raw);
  });

  it('returns the report without the button when the read hangs', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const raw = report();
      const pending = withApproval(raw, () => new Promise(() => {}));
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await pending).toBe(raw);
    } finally { vi.useRealTimers(); }
  });

  it('does not ask about work that is done, failing a check, or has nothing recorded', async () => {
    const read = vi.fn();
    for (const extra of [{ state: 'completed' }, { work_check: { state: 'held' } }, { artifact: null }]) await withApproval(report(extra), read);
    expect(read).not.toHaveBeenCalled();
  });
});
