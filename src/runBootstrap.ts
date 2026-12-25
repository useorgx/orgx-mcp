import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { toolError } from './authHelpers';
import { idempotencyKeySchema } from './idempotencyKeySchema';
import { callOrgxApiJson, OrgXApiError, type OrgxApiEnv } from './orgxApi';

export const PREVIEW_RUN_BOOTSTRAP_TOOL_ID = 'orgx_preview_run_bootstrap';
export const RUN_BOOTSTRAP_TOOL_ID = 'orgx_bootstrap_run';

const uuid = z.string().guid();
// A fresh schema per field: sharing one instance makes the tool listing emit $ref pointers between fields.
const scopeId = () => z.string().guid().transform((value) => value.toLowerCase());
const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const positiveCents = z.number().int().positive().safe();

const scopeFields = {
  workspace_id: scopeId().describe('Canonical workspace UUID'),
  initiative_id: scopeId().describe('Initiative UUID containing the task'),
  task_id: scopeId().describe('UUID of the one existing task to start'),
  workstream_id: scopeId().optional().describe('Optional additional parent workstream constraint'),
  expected_aggregate_version: z.number().int().nonnegative().safe().describe('Current initiative aggregate version'),
  model_tier: z.enum(['standard', 'balanced', 'precision', 'local']).optional().describe('Model tier from the reviewed plan'),
  autonomy_ceiling: z.enum(['manual', 'gated', 'autopilot']).optional().describe('Optional lower autonomy ceiling'),
  hosted_coding_model: z.string().min(1).max(120).optional().describe('Hosted model selection under the standard spend cap'),
  idempotency_key: idempotencyKeySchema.regex(/^[\x20-\x7e]+$/).describe('Stable key for this request. Reuse the exact execution key and input when reconciling a lost reply.'),
};

const PreviewInput = z.object({ ...scopeFields, cost_ceiling_cents: positiveCents.optional().describe('Optional spend ceiling for plan validation, in US cents') });
const ExecuteInput = z.object({
  ...scopeFields,
  launch_plan_digest: digest.describe('Exact digest from the reviewed task preview'),
  cost_ceiling_cents: positiveCents.describe('Explicit approved spend ceiling in US cents'),
  cached_prefix_sha: digest.optional().describe('Content hash of the cached context prefix'),
  max_context_tokens: z.number().int().min(1).max(8192).optional().describe('Maximum startup context tokens'),
  reader_tokenizer: z.enum(['o200k_base', 'cl100k_base']).optional().describe('Tokenizer for the startup context budget'),
});

export const runBootstrapPreviewShape = PreviewInput.shape;
export const runBootstrapShape = ExecuteInput.shape;

export function isRunBootstrapTool(toolId: string): boolean {
  return toolId === PREVIEW_RUN_BOOTSTRAP_TOOL_ID || toolId === RUN_BOOTSTRAP_TOOL_ID;
}

const PreviewResult = z.object({
  data: z.object({ dispatchable: z.boolean(), launch_plan_digest: digest, expected_aggregate_version: z.number() }).passthrough(),
  meta: z.object({ mode: z.literal('preview'), dispatched: z.literal(false), workspaceId: uuid }).passthrough(),
}).passthrough();

const ExecuteResult = z.object({
  data: z.object({
    launch_id: uuid,
    jobs: z.array(z.object({ status: z.string() }).passthrough()).refine((jobs) => jobs.some((job) => job.status === 'dispatched')),
    startup_context: z.object({
      schema_version: z.literal('orgx.task-startup-context/v1'),
      snapshot: z.object({ scope: z.object({ workspace_id: uuid, initiative_id: uuid, task_id: uuid, workstream_id: uuid }) }),
    }),
  }).passthrough(),
  meta: z.object({ mode: z.literal('execute'), dispatched: z.literal(true), workspaceId: uuid }).passthrough(),
}).passthrough();

type BootstrapActor = { userId: string; userEmail?: string | null; orgxUserId?: string | null };
const UNCONFIRMED_CODES = new Set(['launch_dispatch_unconfirmed', 'launch_already_recorded']);

export async function callRunBootstrap(
  env: OrgxApiEnv, actor: BootstrapActor, execute: boolean, args: unknown, signal?: AbortSignal
): Promise<CallToolResult> {
  const parsed = (execute ? ExecuteInput : PreviewInput).safeParse(args);
  if (!parsed.success) {
    return toolError('Provide the required task startup inputs.', {
      code: 'invalid_bootstrap_input', status: 400,
      details: { fields: [...new Set(parsed.error.issues.map((issue) => issue.path.join('.')))] },
    });
  }
  if (!env.ORGX_INTERNAL_SECRET?.trim()) {
    return toolError('This OrgX connection cannot sign a task startup request.', { code: 'bootstrap_actor_unavailable', status: 503 });
  }

  const { idempotency_key: key, ...confirmed } = parsed.data;
  const { task_id, workstream_id, ...plan } = confirmed;
  const body = execute ? confirmed : { ...plan, mode: 'preview', scope: { task_id, workstream_id }, max_parallel_agents: 1 };
  const indeterminate = () => toolError('OrgX could not confirm task startup. Reconcile the existing request before starting more work.', {
    code: 'launch_dispatch_unconfirmed',
    details: { outcome: 'indeterminate', idempotency_key: key },
  });

  try {
    const response = await callOrgxApiJson(env, execute ? '/api/v1/runs/bootstrap' : '/api/v1/launches', {
      method: 'POST', body: JSON.stringify(body), headers: { 'Idempotency-Key': key }, signal,
    }, { ...actor, allowFallback: false });
    const raw = await response.json() as Record<string, unknown>;
    if (execute) {
      const result = ExecuteResult.safeParse(raw);
      const scope = result.data?.data.startup_context.snapshot.scope;
      if (response.status !== 202 || result.data?.meta.workspaceId !== plan.workspace_id || scope?.workspace_id !== plan.workspace_id ||
          scope.initiative_id !== plan.initiative_id || scope.task_id !== task_id || (workstream_id && scope.workstream_id !== workstream_id)) {
        return indeterminate();
      }
    } else {
      const result = PreviewResult.safeParse(raw);
      if (response.status !== 200 || result.data?.meta.workspaceId !== plan.workspace_id ||
          result.data.data.expected_aggregate_version !== plan.expected_aggregate_version) {
        return toolError('OrgX returned an unrecognized task preview.', { code: 'bootstrap_response_unrecognized' });
      }
    }
    return { content: [{ type: 'text', text: JSON.stringify(raw) }], structuredContent: raw };
  } catch (error) {
    if (error instanceof OrgXApiError && error.backendCode && error.statusCode !== undefined) {
      const code = error.backendCode;
      const unknownOutcome = execute && (error.statusCode >= 500 || UNCONFIRMED_CODES.has(code));
      return toolError(error.message, {
        code, status: error.statusCode,
        details: {
          ...error.backendDetails,
          ...(error.retryAfterSeconds !== undefined ? { retry_after_seconds: error.retryAfterSeconds } : {}),
          ...(unknownOutcome ? { outcome: 'indeterminate', idempotency_key: key } : {}),
        },
      });
    }
    return execute ? indeterminate() : toolError('OrgX could not confirm the preview.', { code: 'bootstrap_unreachable' });
  }
}
