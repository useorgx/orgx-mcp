import { WIDGET_OUTPUT_SCHEMAS } from './openaiOutputSchemas/widgets';

/** The API may add diagnostics before this worker advertises them to clients. */
export function projectExecutionReadiness(data: Record<string, unknown>): Record<string, unknown> {
  const { shape } = WIDGET_OUTPUT_SCHEMAS.check_execution_readiness;
  return Object.fromEntries(Object.entries(data).filter(([key]) => Object.hasOwn(shape, key)));
}

/**
 * Leads with whether OrgX can run an agent for this person and what to do if
 * not. `ready` reports evidence and stays false until a run is admitted, so on
 * its own it reads as "stuck" to a client that is waiting for it to turn true.
 */
export function summarizeExecutionReadiness(data: Record<string, unknown>): string {
  const details = JSON.stringify(data, null, 2);
  const start = data.agent_start as { allowed?: unknown; message?: unknown } | undefined;
  if (typeof start?.message !== 'string') return details;
  const lead = start.allowed === true ? 'OrgX can run an agent here.' : 'OrgX cannot run an agent here yet.';
  return `${lead} ${start.message}\n\n${details}`;
}

/** The answer a readiness check gave, as two labels. The sentence itself is never reported. */
export function readinessAnswer(data: Record<string, unknown>): { agent_start_allowed: boolean; agent_start_reason?: string } | null {
  const start = data.agent_start as { allowed?: unknown; reason?: unknown } | undefined;
  if (typeof start?.allowed !== 'boolean') return null;
  return { agent_start_allowed: start.allowed, ...(typeof start.reason === 'string' ? { agent_start_reason: start.reason } : {}) };
}
