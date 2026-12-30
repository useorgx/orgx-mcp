/**
 * Durable delegation response contract.
 *
 * Delegation is successful only when the canonical release returns distinct
 * durable task/run/job IDs and evidence that a worker claimed the job, or that
 * the queue accepted it. The API gives the queued answer only when asked, and
 * names it with its own contract, so a queued job is never read as running.
 */
import {
  ACCEPTS_QUEUED_DELEGATION_FIELD,
  DURABLE_DELEGATION_CONTRACT,
  QUEUED_DELEGATION_CONTRACT,
  readClaimedDelegationEvidence,
  readQueuedDelegationEvidence,
  type ClaimedDelegationEvidence,
  type QueuedDispatchReceipt,
} from './generated/durableDelegation';
export { DURABLE_DELEGATION_CONTRACT, QUEUED_DELEGATION_CONTRACT } from './generated/durableDelegation';

/** Request fields that ask for an answer as soon as the job is safely queued. */
export function queuedStartFields(toolId: string, args: Record<string, unknown>): Record<string, true> {
  const starts = toolId === 'spawn_agent_task' || (toolId === 'handoff_task' && args.spawn !== false);
  return starts ? { [ACCEPTS_QUEUED_DELEGATION_FIELD]: true } : {};
}

export type DurableDelegationContractResult =
  | ({ ok: true } & ClaimedDelegationEvidence)
  | ({ ok: true } & Omit<ClaimedDelegationEvidence, 'dispatchReceipt'> & { dispatchReceipt: QueuedDispatchReceipt })
  | { ok: true; reassigned: true; taskId: string; agentId: string }
  | {
      ok: false;
      message: string;
    };

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readNonEmptyString(
  record: Record<string, unknown>,
  key: string
): string | null {
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

/**
 * Validate spawn/handoff before MCP reports success. A missing or stale
 * contract is rejected without fallback because replay could duplicate paid work.
 */
export function validateDurableDelegationResponse(
  payload: unknown,
  reassignment?: { taskId: string }
): DurableDelegationContractResult {
  const envelope = asRecord(payload);
  const data = asRecord(envelope?.data) ?? envelope;
  if (!data) {
    return {
      ok: false,
      message:
        'Delegation was not confirmed by the canonical OrgX release. No durable delegation receipt was returned.',
    };
  }

  if (reassignment) {
    const taskId = readNonEmptyString(data, 'task_id');
    const agentId = readNonEmptyString(data, 'agent_id');
    if (taskId === reassignment.taskId && agentId && !data.run_id && !data.job_id) {
      return { ok: true, reassigned: true, taskId, agentId };
    }
    return { ok: false, message: 'Task reassignment was not confirmed for the requested task.' };
  }

  const contract = readNonEmptyString(data, 'delegation_contract');
  if (contract !== DURABLE_DELEGATION_CONTRACT && contract !== QUEUED_DELEGATION_CONTRACT) {
    return {
      ok: false,
      message:
        'Delegation was not confirmed by the canonical OrgX release. The upstream response did not provide the claimed-dispatch contract.',
    };
  }

  const result = contract === QUEUED_DELEGATION_CONTRACT
    ? readQueuedDelegationEvidence(data)
    : readClaimedDelegationEvidence(data);
  if (!result.ok) {
    const messages = {
      missing_ids: 'Delegation was not confirmed by the canonical OrgX release. Its durable run or job receipt is missing.',
      synthetic_ids: 'Delegation was rejected because the upstream returned a synthetic execution identifier instead of durable receipts.',
      unclaimed: 'Delegation was not confirmed because the durable job was not claimed for execution.',
      unqueued: 'Delegation was not confirmed because the queue did not accept the job.',
    };
    return { ok: false, message: messages[result.reason] };
  }
  return { ok: true, ...result.evidence };
}
