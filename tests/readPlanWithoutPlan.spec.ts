import { describe, expect, it } from 'vitest';
import { WORKFLOW_OUTPUT_SCHEMAS, getWorkflowToolContract } from '../src/workflowTools';

const meta = { apiVersion: '1', workspaceId: '22222222-2222-4222-8222-222222222221' };

describe('orgx_read_plan on an account with no plan', () => {
  it('asks the API without inventing a workspace or a session', () => {
    expect(getWorkflowToolContract('orgx_read_plan')!.backendRequest!({})).toEqual({
      method: 'GET', path: '/api/v1/workflows/read-plan',
    });
  });

  it('accepts "no plan yet" as an answer', () => {
    const data = { status: 'none', current_plan: null, next_action: 'Start one with orgx_start_plan.' };
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_read_plan.safeParse({ data, meta }).success).toBe(true);
    // A save always returns the plan it saved.
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_save_plan.safeParse({ data, meta }).success).toBe(false);
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_read_plan.safeParse({ data: { status: 'none' }, meta }).success).toBe(false);
  });
});
