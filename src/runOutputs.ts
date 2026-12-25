import { callOrgxApiJson, type GatewayDelegationClaims, type OrgxApiEnv } from './orgxApi';
import { withOptionalReadDeadline } from './optionalRead';

/**
 * What a run produced, for orgx_inspect(type: run). Inspecting a run used to
 * return only the run row and its input snapshot, so a fresh session could not
 * read another runtime's answer (continuity matrix, 2026-09-28). The app scopes
 * this to the run's requester and, for run tokens, the pinned workspace.
 */
export interface RunOutput {
  id: string;
  /** Additive canonical reference; older backends expose only the source id/url. */
  agent_run_artifact_id?: string | null;
  work_artifact_id?: string | null;
  artifact_url?: string | null;
  title: string;
  type: string | null;
  summary: string | null;
  excerpt: string | null;
  truncated: boolean;
  url: string | null;
  createdAt: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function canonicalReviewUrl(output: RunOutput): string | null {
  if (typeof output.agent_run_artifact_id !== 'string' ||
      !UUID.test(output.agent_run_artifact_id) || output.agent_run_artifact_id !== output.id ||
      typeof output.work_artifact_id !== 'string' || !UUID.test(output.work_artifact_id)) return null;
  const expected = `https://useorgx.com/artifacts/${output.work_artifact_id}`;
  return output.artifact_url === expected ? output.artifact_url : null;
}

type Identity = {
  userId: string | null;
  userEmail?: string | null;
  orgxUserId?: string | null;
} & GatewayDelegationClaims;

/** Additive: any failure leaves inspect as it was (returns null). */
export async function fetchRunOutputs(
  env: OrgxApiEnv,
  runId: string,
  identity: Identity
): Promise<RunOutput[] | null> {
  return withOptionalReadDeadline(async (signal) => {
    const response = await callOrgxApiJson(
      env,
      `/api/runs/${encodeURIComponent(runId)}/output`,
      { signal },
      identity
    );
    const payload = (await response.json()) as { data?: { outputs?: unknown } };
    const outputs = payload?.data?.outputs;
    return Array.isArray(outputs) ? (outputs as RunOutput[]) : null;
  });
}

/** A few lines an LLM reads first: each output's title and the start of its text. */
export function formatRunOutputs(outputs: readonly RunOutput[] | null | undefined, maxChars = 600): string | null {
  if (!outputs || outputs.length === 0) return null;
  const lines = ['Outputs (newest first):'];
  for (const output of outputs.slice(0, 5)) {
    const text = (output.excerpt ?? output.summary ?? '').replace(/\s+/g, ' ').trim();
    const shown = text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
    lines.push(`- ${output.title}${shown ? `: ${shown}` : ''}`);
    const reviewUrl = canonicalReviewUrl(output);
    if (reviewUrl) lines.push(`  Review artifact ${output.work_artifact_id}: ${reviewUrl}`);
  }
  return lines.join('\n');
}
