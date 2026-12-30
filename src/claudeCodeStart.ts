import { z } from 'zod';
import { DISPATCH_EFFECT_NAMES } from './dispatchContract';

const actions = z.array(z.enum(DISPATCH_EFFECT_NAMES));
const effects = z.strictObject({
  allowed: actions.describe('External actions the user agreed to by name. Send [] if none. Workspace permissions and required approvals still apply.'),
  approval_required: actions.optional().describe('Additional actions that must wait for a person to approve them.'),
}).refine(
  scope => !scope.approval_required?.some(action => scope.allowed.includes(action)),
  { message: 'An action cannot be both allowed and waiting for approval.' },
);

// Accept only the fields used to start a reviewed task. A strict object
// rejects overrides (including autonomous) instead of silently dropping them.
export function claudeCodeStartInput(shape: Record<string, z.ZodType>) {
  return z.strictObject({
    task_id: shape.task_id,
    workspace_id: shape.workspace_id,
    idempotency_key: shape.idempotency_key,
    ...(shape._context ? { _context: shape._context } : {}),
    max_cost_usd: z.number().finite().positive().describe('Positive USD spending limit the user confirmed for this task.'),
    effects,
  });
}
