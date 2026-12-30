import { describe, expect, it } from 'vitest';
import { compactInspectedRun } from '../src/runInspection';

describe('inspected run', () => {
  it('names the large inputs a run was started with instead of repeating them', () => {
    const run = { id: 'run-1', status: 'failed', metadata: {
      failureReason: 'connection_missing', log: 'y'.repeat(9_000), route: { model: 'gpt' },
      contextSnapshot: { text: 'x'.repeat(50_000) },
    } };
    const compact = compactInspectedRun(run) as { metadata: Record<string, unknown> };
    expect(compact).toMatchObject({ id: 'run-1', status: 'failed', metadata: {
      failureReason: 'connection_missing', route: { model: 'gpt' },
      omitted_large_fields: [{ field: 'contextSnapshot', chars: expect.any(Number) }],
    } });
    expect(compact.metadata).not.toHaveProperty('contextSnapshot');
    // Text stays: it is often the error a reader came for.
    expect(compact.metadata.log).toHaveLength(9_000);
    expect(run.metadata.contextSnapshot.text).toHaveLength(50_000);
  });
  it('returns small runs unchanged', () => {
    const run = { id: 'run-2', metadata: { route: 'cloud' } };
    expect(compactInspectedRun(run)).toBe(run);
  });
});
