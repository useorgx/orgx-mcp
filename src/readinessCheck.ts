import { z } from 'zod';
import { actionCheckOutput, actionCheckRequest, actionId, projectActionCheck, revision } from './actionCheck';

const uuid = () => z.string().uuid();

/**
 * What a readiness check can look at beyond the workspace itself. Each shape is
 * strict, so a caller cannot mix targets or claim an answer in the question.
 */
export const readinessTargetInput = z.union([
  z.object({ revision }).strict(),
  z.object({ action_id: actionId }).strict(),
  z.object({
    initiative_id: uuid().describe('Initiative UUID.'),
    workstream_id: uuid().describe('Workstream UUID.'),
    task_id: uuid().optional().describe('Task UUID. Omit for a workstream-level preview.'),
    domain: z.string().trim().min(1).max(64).optional().describe('Specialist domain fallback when the work has no assignment.'),
    launch_mode: z.enum(['autopilot', 'manual']).optional().describe('Defaults to autopilot.'),
  }).strict(),
]);

export type ReadinessTarget = z.infer<typeof readinessTargetInput>;

export const dispatchPreviewOutput = z.object({
  dispatch_status: z.enum(['dispatchable', 'blocked']),
  block_reasons: z.array(z.object({
    code: z.string(), message: z.string(), severity: z.string(), overrideable: z.boolean(),
  }).passthrough()),
  requires_confirmation: z.boolean(),
  remediation: z.array(z.object({
    rule_id: z.string(), action: z.string(),
    task_ids: z.array(z.string()).optional(), review_url: z.string().optional(),
  }).passthrough()),
  recommended_execution_target: z.string().nullable(),
  eligible_workers: z.array(z.unknown()),
}).passthrough();

export const readinessTargetOutput = {
  action_check: actionCheckOutput.optional(),
  dispatch_preview: dispatchPreviewOutput.optional(),
};

export const isDispatchTarget = (target: unknown): boolean =>
  !!target && typeof target === 'object' && 'initiative_id' in target;

type Request = (path: string, init: RequestInit, options: { allowFallback: false; timeoutMs: number; forwardReadScopes?: boolean }) => Promise<Record<string, unknown>>;

export type ReadinessTargetResult =
  | { ok: true; fields: Record<string, unknown> }
  | { ok: false; code: string; message: string; status: number };

/** Reads OrgX's answer for one target. Never dispatches, approves or executes. */
export async function checkReadinessTarget(
  input: { target: unknown; workspaceId?: string | null; signal?: AbortSignal },
  request: Request
): Promise<ReadinessTargetResult> {
  const parsed = readinessTargetInput.safeParse(input.target);
  if (!parsed.success) {
    return { ok: false, code: 'invalid_input', status: 400,
      message: 'Give one target: revision, action_id, or initiative_id with workstream_id.' };
  }
  const options = { allowFallback: false, timeoutMs: 10_000 } as const;
  if ('initiative_id' in parsed.data) {
    const raw = await request('/api/v1/dispatch/preflight', {
      method: 'POST', body: JSON.stringify(parsed.data), signal: input.signal,
    }, { ...options, forwardReadScopes: true });
    const preview = dispatchPreviewOutput.safeParse(raw.data);
    return preview.success
      ? { ok: true, fields: { dispatch_preview: preview.data } }
      : { ok: false, code: 'invalid_dispatch_preview_response', status: 502,
          message: 'OrgX could not verify the dispatch preview. Do not dispatch on it.' };
  }
  if (!input.workspaceId) {
    return { ok: false, code: 'workspace_required', status: 400, message: 'Supply workspace_id to check a release or an action.' };
  }
  const check = actionCheckRequest({ workspace_id: input.workspaceId, target: parsed.data });
  const raw = await request(check.path, { method: check.method, body: JSON.stringify(check.body), signal: input.signal }, options);
  const answer = projectActionCheck(check.body, raw);
  return answer
    ? { ok: true, fields: { action_check: answer } }
    : { ok: false, code: 'invalid_action_check_response', status: 502,
        message: 'OrgX could not verify the action check response. Do not proceed.' };
}
