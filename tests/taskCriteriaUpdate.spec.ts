import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { buildEntityUpdateRequest } from '../src/entityUpdateRequest';
import { getWorkflowToolContract } from '../src/workflowTools';

const ID = '11111111-1111-4111-8111-111111111111';
const tool = getWorkflowToolContract('orgx_update_work')!;
const args = (type: string, metadata: Record<string, unknown>) =>
  tool.toCanonicalArgs(z.object(tool.inputSchema).strict().parse({ type, id: ID, idempotency_key: 'criteria:v1', fields: { metadata } }));
const LIST = ['Every price matches the pricing page.', 'The page loads on a phone.'];

describe('replacing what done means through update work', () => {
  it('sends the whole list as task metadata, where OrgX reads it', () => {
    const canonical = args('task', { acceptance_criteria: LIST });
    const request = buildEntityUpdateRequest({ type: 'task', id: ID, fields: canonical.fields as Record<string, unknown>, idempotencyKey: 'criteria:v1' });
    expect(JSON.parse(String(request.init.body))).toEqual({ type: 'task', id: ID, metadata: { acceptance_criteria: LIST } });
  });

  it('applies to tasks only', () => {
    for (const type of ['initiative', 'workstream', 'milestone'])
      expect(() => args(type, { acceptance_criteria: LIST })).toThrow('type task only');
  });

  it('refuses an empty list, a line too long to check and any claim about who wrote it', () => {
    for (const metadata of [
      { acceptance_criteria: [] },
      { acceptance_criteria: ['x'.repeat(241)] },
      { acceptance_criteria: LIST, acceptance_criteria_source: 'signed' },
      { aim: { state: 'signed' } },
    ]) expect(() => args('task', metadata)).toThrow();
  });
});
