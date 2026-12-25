import type { CreateTaskOptions, TaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/interfaces.js';
import { ErrorCode, McpError, type Request, type RequestId, type Result, type Task } from '@modelcontextprotocol/sdk/types.js';
import { DECISION_WAKE_LEASE_MS, type DecisionWake } from './decisionTaskWake';

export const WAIT_DECISION_TOOL_ID = 'orgx_wait_decision';
const TASK_TTL_MS = 60 * 60_000;
const POLL_INTERVAL_MS = 15_000;
const MIN_TASK_TTL_MS = 2 * POLL_INTERVAL_MS;
const PAGE_SIZE = 20;
const SESSION_LIMIT = 64;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const PENDING = new Set(['pending', 'in_review']);
const SETTLED = new Set(['approved', 'declined', 'rejected', 'superseded', 'cancelled', 'expired', 'resolved', 'auto_resolved']);

export type DecisionTaskScope = { sessionId: string; userId: string; workspaceId: string };
export type DecisionTaskObservation = { id: string; workspace_id: string; status: string };
type TaskRow = {
  task_id: string; decision_id: string; status: Task['status']; message: string | null;
  result: string | null; ttl: number; created_at: number; updated_at: number; expires_at: number;
};
type ResultWait = { consumers: number; interrupt: AbortController; result: Promise<Result> };

export function readDecisionTaskObservation(value: unknown, decisionId: string, workspaceId: string): DecisionTaskObservation {
  const payload = value as { data?: Partial<DecisionTaskObservation>; meta?: { workspaceId?: unknown } } | null;
  const data = payload?.data;
  if (data?.id !== decisionId || data.workspace_id !== workspaceId || payload?.meta?.workspaceId !== workspaceId ||
      typeof data.status !== 'string' || (!PENDING.has(data.status) && !SETTLED.has(data.status))) {
    throw new McpError(ErrorCode.InvalidParams, 'Decision is unavailable in this workspace');
  }
  return { id: decisionId, workspace_id: workspaceId, status: data.status };
}

function taskFromRow(row: TaskRow): Task {
  return {
    taskId: row.task_id,
    status: row.status,
    ...(row.message ? { statusMessage: row.message } : {}),
    ttl: row.ttl,
    createdAt: new Date(row.created_at).toISOString(),
    lastUpdatedAt: new Date(row.updated_at).toISOString(),
    pollInterval: POLL_INTERVAL_MS,
  };
}

const taskUnavailable = () => new McpError(ErrorCode.InvalidParams, 'Approval wait is unavailable');
const cancelledRequest = () => new McpError(ErrorCode.InvalidRequest, 'Request cancelled');

function sameScope(expected: DecisionTaskScope, current: DecisionTaskScope | null) {
  return current?.sessionId === expected.sessionId && current.userId === expected.userId && current.workspaceId === expected.workspaceId;
}

function pause(ms: number, signal: AbortSignal) {
  if (ms <= 0 || signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export class DecisionTaskStore implements TaskStore {
  private readonly pendingReads = new Map<string, Promise<void>>();
  private readonly resultWaits = new Map<string, ResultWait>();

  constructor(
    private readonly sql: Pick<SqlStorage, 'exec'>,
    private readonly scopeForRequest: () => DecisionTaskScope | null,
    private readonly readDecision: (id: string, workspaceId: string) => Promise<DecisionTaskObservation>,
    private readonly now = Date.now,
    private readonly decisionWake?: DecisionWake,
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS orgx_decision_waits (
      task_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id TEXT NOT NULL, workspace_id TEXT NOT NULL,
      decision_id TEXT NOT NULL, status TEXT NOT NULL, message TEXT, result TEXT, ttl INTEGER NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, refresh_after INTEGER NOT NULL
    )`);
    sql.exec('CREATE INDEX IF NOT EXISTS orgx_decision_waits_expiry ON orgx_decision_waits(expires_at)');
    sql.exec('CREATE INDEX IF NOT EXISTS orgx_decision_waits_scope ON orgx_decision_waits(session_id, user_id, workspace_id, task_id)');
  }

  private scope(sessionId?: string) {
    const scope = this.scopeForRequest();
    return scope && (sessionId === undefined || sessionId === scope.sessionId) ? scope : null;
  }

  private lookup(taskId: string, scope: DecisionTaskScope): TaskRow | undefined {
    return this.sql.exec<TaskRow>(`SELECT task_id, decision_id, status, message, result, ttl, created_at, updated_at, expires_at
      FROM orgx_decision_waits WHERE task_id = ? AND session_id = ? AND user_id = ? AND workspace_id = ? AND expires_at > ?`,
      taskId, scope.sessionId, scope.userId, scope.workspaceId, this.now()).toArray()[0];
  }

  async createTask(options: CreateTaskOptions, _requestId: RequestId, request: Request, sessionId?: string): Promise<Task> {
    const scope = this.scope(sessionId);
    const input = request.params?.arguments as Record<string, unknown> | undefined;
    const id = input?.decision_id;
    if (!scope || request.method !== 'tools/call' || request.params?.name !== WAIT_DECISION_TOOL_ID ||
        typeof id !== 'string' || !UUID.test(id) || input?.workspace_id !== scope.workspaceId) throw taskUnavailable();

    const decisionId = id.toLowerCase();
    const decision = await this.readDecision(decisionId, scope.workspaceId);
    if (!sameScope(scope, this.scope(sessionId)) || decision.id !== decisionId || decision.workspace_id !== scope.workspaceId) throw taskUnavailable();

    const now = this.now();
    const requested = options.ttl ?? TASK_TTL_MS;
    const ttl = Number.isSafeInteger(requested) ? Math.max(MIN_TASK_TTL_MS, Math.min(requested, TASK_TTL_MS)) : TASK_TTL_MS;
    const taskId = crypto.randomUUID();
    const settled = SETTLED.has(decision.status);
    const result = settled ? JSON.stringify(decisionResult(decision)) : null;
    this.sql.exec('DELETE FROM orgx_decision_waits WHERE expires_at <= ?', now);
    const rows = this.sql.exec<TaskRow>(`INSERT INTO orgx_decision_waits
      (task_id, session_id, user_id, workspace_id, decision_id, status, result, ttl, created_at, updated_at, expires_at, refresh_after)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (SELECT count(*) FROM orgx_decision_waits WHERE session_id = ?) < ?
      RETURNING task_id, decision_id, status, message, result, ttl, created_at, updated_at, expires_at`,
      taskId, scope.sessionId, scope.userId, scope.workspaceId, decision.id, settled ? 'completed' : 'input_required',
      result, ttl, now, now, now + ttl, now + POLL_INTERVAL_MS, scope.sessionId, SESSION_LIMIT).toArray();
    if (!rows[0]) throw new McpError(ErrorCode.InvalidParams, 'This session has too many approval waits');
    return taskFromRow(rows[0]);
  }

  async getTask(taskId: string, sessionId?: string): Promise<Task | null> {
    const scope = this.scope(sessionId);
    const row = scope && this.lookup(taskId, scope);
    if (!scope || !row) return null;
    if (row.status !== 'input_required') return taskFromRow(row);
    await this.refresh(row, scope);
    const latest = sameScope(scope, this.scope(sessionId)) && this.lookup(taskId, scope);
    return latest ? taskFromRow(latest) : null;
  }

  private async refresh(row: TaskRow, scope: DecisionTaskScope, hinted = false) {
    const taskId = row.task_id;
    const pending = this.pendingReads.get(taskId);
    if (pending) return hinted ? pending : undefined;
    const now = this.now();
    // Reserve the next read before I/O so simultaneous status/result requests
    // and warm restarts share one upstream decision lookup per interval.
    const reserved = this.sql.exec<{ task_id: string }>(`UPDATE orgx_decision_waits SET refresh_after = ?
      WHERE task_id = ? AND session_id = ? AND user_id = ? AND workspace_id = ?
      AND status = 'input_required' AND (refresh_after <= ? OR ? = 1) AND expires_at > ? RETURNING task_id`,
      now + POLL_INTERVAL_MS, taskId, scope.sessionId, scope.userId, scope.workspaceId, now, hinted ? 1 : 0, now).toArray();
    if (!reserved.length) return;

    const read = (async () => {
      const decision = await this.readDecision(row.decision_id, scope.workspaceId);
      if (!sameScope(scope, this.scope()) || decision.id !== row.decision_id || decision.workspace_id !== scope.workspaceId) throw taskUnavailable();
      if (SETTLED.has(decision.status)) this.finish(taskId, scope, 'completed', null, decisionResult(decision));
    })();
    this.pendingReads.set(taskId, read);
    try { await read; } finally { this.pendingReads.delete(taskId); }
  }

  /** Hold an active result request on a decision event stream, with bounded reconciliation. */
  async waitForTaskResult(taskId: string, signal: AbortSignal, sessionId?: string): Promise<Result> {
    if (signal.aborted) throw cancelledRequest();
    const scope = this.scope(sessionId);
    if (!scope || !this.lookup(taskId, scope)) throw taskUnavailable();
    let wait = this.resultWaits.get(taskId);
    if (!wait || wait.interrupt.signal.aborted) {
      const interrupt = new AbortController();
      wait = { consumers: 0, interrupt, result: this.readResultUntilSettled(taskId, scope, interrupt.signal) };
      this.resultWaits.set(taskId, wait);
    }

    wait.consumers += 1;
    let cancel = () => {};
    const disconnected = new Promise<never>((_, reject) => {
      cancel = () => reject(cancelledRequest());
      signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      const result = await Promise.race([wait.result, disconnected]);
      if (!sameScope(scope, this.scope(sessionId))) throw taskUnavailable();
      return result;
    } finally {
      signal.removeEventListener('abort', cancel);
      if (--wait.consumers === 0 && this.resultWaits.get(taskId) === wait) {
        this.resultWaits.delete(taskId);
        wait.interrupt.abort();
      }
    }
  }

  private async readResultUntilSettled(taskId: string, scope: DecisionTaskScope, signal: AbortSignal): Promise<Result> {
    let cursor: string | undefined;
    let watch = this.decisionWake;
    while (sameScope(scope, this.scope())) {
      const row = this.lookup(taskId, scope);
      if (!row) throw taskUnavailable();
      if (row.result) return JSON.parse(row.result) as Result;
      if (signal.aborted) throw cancelledRequest();
      const remaining = row.expires_at - this.now();
      if (remaining <= 0) continue;
      const started = this.now();
      let hinted = false;
      if (watch) {
        const lease = AbortSignal.any([signal, AbortSignal.timeout(Math.min(remaining, DECISION_WAKE_LEASE_MS + 5_000))]);
        try {
          const wake = await watch(row.decision_id, scope.workspaceId, cursor, lease);
          cursor = wake.cursor ?? cursor;
          hinted = wake.changed;
        } catch {
          // Older or unavailable upstreams keep the existing status-read path.
          watch = undefined;
        }
      }
      if (!hinted) await pause(Math.min(POLL_INTERVAL_MS, remaining) - (this.now() - started), signal);
      if (signal.aborted || !sameScope(scope, this.scope())) continue;
      await this.refresh(row, scope, hinted);
    }
    throw taskUnavailable();
  }

  private finish(taskId: string, scope: DecisionTaskScope, status: 'completed' | 'failed' | 'cancelled', message: string | null, result: Result) {
    const now = this.now();
    const changed = this.sql.exec<{ task_id: string }>(`UPDATE orgx_decision_waits SET status = ?, message = ?, result = ?,
      updated_at = ?, expires_at = ? + ttl
      WHERE task_id = ? AND session_id = ? AND user_id = ? AND workspace_id = ?
      AND status = 'input_required' AND expires_at > ? RETURNING task_id`,
      status, message, JSON.stringify(result), now, now, taskId, scope.sessionId, scope.userId, scope.workspaceId, now).toArray().length > 0;
    if (changed) this.resultWaits.get(taskId)?.interrupt.abort();
    return changed;
  }

  async storeTaskResult(taskId: string, status: 'completed' | 'failed', result: Result, sessionId?: string): Promise<void> {
    const scope = this.scope(sessionId);
    if (!scope || !this.finish(taskId, scope, status, null, result)) throw taskUnavailable();
  }

  async getTaskResult(taskId: string, sessionId?: string): Promise<Result> {
    const scope = this.scope(sessionId);
    const row = scope && this.lookup(taskId, scope);
    if (!row?.result) throw taskUnavailable();
    return JSON.parse(row.result) as Result;
  }

  async updateTaskStatus(taskId: string, status: Task['status'], _message?: string, sessionId?: string): Promise<void> {
    const scope = this.scope(sessionId);
    const message = 'Approval wait cancelled';
    if (!scope || status !== 'cancelled' || !this.finish(taskId, scope, status, message, {
      content: [{ type: 'text', text: message }], isError: true,
    })) throw taskUnavailable();
  }

  async listTasks(cursor?: string, sessionId?: string) {
    const scope = this.scope(sessionId);
    if (!scope || (cursor !== undefined && !UUID.test(cursor))) throw taskUnavailable();
    const rows = this.sql.exec<TaskRow>(`SELECT task_id, decision_id, status, message, result, ttl, created_at, updated_at, expires_at
      FROM orgx_decision_waits WHERE session_id = ? AND user_id = ? AND workspace_id = ? AND expires_at > ? AND task_id > ?
      ORDER BY task_id LIMIT ?`, scope.sessionId, scope.userId, scope.workspaceId, this.now(), cursor ?? '', PAGE_SIZE + 1).toArray();
    const tasks = rows.slice(0, PAGE_SIZE).map(taskFromRow);
    return { tasks, ...(rows.length > PAGE_SIZE ? { nextCursor: tasks[PAGE_SIZE - 1].taskId } : {}) };
  }
}

function decisionResult(decision: DecisionTaskObservation): Result {
  return {
    content: [{ type: 'text', text: `Decision ${decision.status}` }],
    structuredContent: { ...decision },
  };
}
