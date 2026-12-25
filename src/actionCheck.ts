import { z } from 'zod';

export const revision = z.string().regex(/^[0-9a-fA-F]{40}$/).describe('Full Git commit SHA for the OrgX production release.');
export const actionId = z.string().uuid().describe('Existing OrgX action UUID in this workspace.');

export const actionCheckInput = {
  workspace_id: z.string().uuid().describe('Authorized OrgX workspace UUID.'),
  target: z.union([
    z.object({ revision }).strict(),
    z.object({ action_id: actionId }).strict(),
  ]).describe('Provide exactly one target. Use revision for OrgX release status or action_id for an existing action.'),
};

/** Only identifiers cross this boundary. Evidence and authority come from OrgX. */
export function actionCheckRequest(args: Record<string, unknown>) {
  const { workspace_id, target } = z.object(actionCheckInput).parse(args);
  return {
    method: 'POST' as const,
    path: '/api/v1/actions/check',
    body: 'revision' in target
      ? { workspace_id, action: 'release.mark_live', revision: target.revision.toLowerCase() }
      : { workspace_id, action: 'inspect', action_id: target.action_id.toLowerCase() },
  };
}

export const actionCheckOutput = z.object({
  action: z.string().min(1),
  authority: z.enum(['allow', 'deny', 'require_approval']),
  evidence: z.enum(['pass', 'mismatch', 'missing', 'failed', 'not_checked']),
  next: z.enum(['proceed', 'deny', 'revise', 'ask']),
  reasons: z.array(z.string()),
  standard: z.string().min(1),
  performed: z.literal(false),
  revision: revision.optional(),
  serving_revision: revision.nullable().optional(),
  checked_at: z.string().datetime({ offset: true }),
  rules: z.array(z.string()),
  action_id: actionId.optional(),
});

/** Never forward a mismatched, malformed or side-effecting response as a successful check. */
export function projectActionCheck(request: Record<string, unknown>, response: unknown) {
  const parsed = actionCheckOutput.safeParse(response);
  if (!parsed.success) return null;
  const answer = parsed.data;
  if (request.action === 'release.mark_live') {
    if (answer.action !== request.action || answer.revision !== request.revision) return null;
  } else if (request.action !== 'inspect' || !request.action_id || request.action_id !== answer.action_id) {
    return null;
  }
  if (answer.action === 'release.mark_live' && answer.evidence === 'pass'
    && (!answer.revision || answer.revision !== answer.serving_revision)) return null;
  if (answer.next === 'proceed' && (answer.authority !== 'allow' || answer.evidence !== 'pass')) return null;
  return answer;
}
