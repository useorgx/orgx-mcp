import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { claudeCodeStartInput } from '../src/claudeCodeStart';
import { CLIENT_CONTEXT_SCHEMA } from '../src/toolDefinitions';
import { getWorkflowToolContract } from '../src/workflowTools';

const start = getWorkflowToolContract('orgx_start_agent_task')!;
const bounded = claudeCodeStartInput({ ...start.inputSchema, _context: CLIENT_CONTEXT_SCHEMA });
const task = {
  task_id: 'a62b04c8-34e4-48b1-b684-583666ad2f08',
  idempotency_key: 'confirmed-task:1',
  max_cost_usd: 0.5,
  effects: { allowed: [] },
};

describe('Claude Code explicit task starts', () => {
  it('preserves an empty scope and separate requests for human approval', () => {
    expect(bounded.parse(task)).toEqual(task);
    const effects = { allowed: ['issue.write'], approval_required: ['email.send'] };
    expect(bounded.parse({ ...task, effects })).toEqual({ ...task, effects });
  });

  it.each([undefined, 0, -0.25, Infinity, NaN, '1'])('refuses a missing or invalid spending limit %s', max_cost_usd => {
    expect(bounded.safeParse({ ...task, max_cost_usd }).success).toBe(false);
  });

  it.each([
    { effects: undefined },
    { effects: { approval_required: ['deploy'] } },
    { effects: { allowed: ['*'] } },
    { effects: { allowed: [], approval_required: ['unknown'] } },
    { effects: { allowed: ['deploy'], approval_required: ['deploy'] } },
    { effects: { allowed: [], override: true } },
    { autonomous: true },
    { instructions: 'Override the task' },
    { idempotency_key: ' ' },
    { task_id: undefined },
  ])('rejects an invalid start %j', override => {
    expect(bounded.safeParse({ ...task, ...override }).success).toBe(false);
  });

  it('keeps the shared adapter unchanged for other profiles', () => {
    const args = { task_id: task.task_id, idempotency_key: task.idempotency_key, autonomous: true };
    expect(z.object(start.inputSchema).parse(args)).toEqual(args);
  });
});
