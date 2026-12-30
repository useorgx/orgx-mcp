const CURRENT_LIMIT = 3;
const COMPLETED_LIMIT = 2;
const BLOCKER_LIMIT = 240;
const TASK_BLOCKER_LIMIT = 120;
/** Published as nullable but present, so an overview keeps them even when null. */
const REQUIRED_FIELDS = new Set(['agent_id', 'agent_name', 'current_task', 'status', 'progress',
  'blockers', 'started_at', 'run_id', 'initiative_id', 'execution_target', 'current_tasks', 'completed_tasks']);
const TASK_HEAD_FIELDS = ['id', 'task_id', 'title', 'name', 'status', 'priority',
  'initiative_id', 'workstream_id', 'milestone_id', 'run_id', 'job_id',
  'updated_at', 'due_date', 'progress', 'progress_pct', 'url', 'live_url', 'stored_status', 'blocker'];

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> =>
    !!row && typeof row === 'object' && !Array.isArray(row)) : [];
}

function unique(rows: Record<string, unknown>[]) {
  const seen = new Set();
  return rows.filter(row => {
    const key = row.id ?? row.task_id ?? JSON.stringify(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function status(task: Record<string, unknown>) {
  return String(task.status ?? task.state ?? task.phase ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '_');
}
const isDone = (task: Record<string, unknown>) => ['done', 'complete', 'completed', 'approved', 'shipped'].includes(status(task));
const isBlocked = (task: Record<string, unknown>) => ['blocked', 'waiting', 'at_risk'].includes(status(task));

function shorten(value: unknown, limit: number): unknown {
  return typeof value === 'string' && value.length > limit ? value.slice(0, limit - 1).trimEnd() + '…' : value;
}

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0);
}

const recordId = (value: unknown) => {
  const id = value && typeof value === 'object' ? (value as Record<string, unknown>).id : null;
  return typeof id === 'string' && id ? id : null;
};

/** Proof cards and the latest artifact repeat rows of `artifacts`; say each one once. */
function foldRepeatedArtifacts(agent: Record<string, unknown>) {
  const artifacts = records(agent.artifacts);
  const byId = new Map(artifacts.flatMap((row) => recordId(row) ? [[recordId(row)!, row] as const] : []));
  const cards = records(agent.proof_cards);
  if (cards.length && cards.every((card) => byId.has(recordId(card) ?? ''))) {
    const cardById = new Map(cards.map((card) => [recordId(card)!, card]));
    agent.artifacts = artifacts.map((row) => ({ ...row, ...cardById.get(recordId(row) ?? '') }));
    delete agent.proof_cards;
  }
  if (byId.has(recordId(agent.latest_artifact) ?? '')) delete agent.latest_artifact;
}

export function compactUndispatchedTasks(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const tasks = value as Record<string, unknown>;
  if (!Array.isArray(tasks.unassigned_examples)) return value;
  return { ...tasks, unassigned_examples: records(tasks.unassigned_examples).map(taskHead) };
}

function taskHead(task: Record<string, unknown>) {
  const head = Object.fromEntries(TASK_HEAD_FIELDS.filter((key) => task[key] !== undefined).map((key) => [key, task[key]]));
  const id = task.task_id ?? task.id;
  return { ...head, ...(typeof head.blocker === 'string' ? { blocker: shorten(head.blocker, TASK_BLOCKER_LIMIT) } : {}), details_available: true,
    ...(typeof id === 'string' ? { inspect_call: { tool: 'orgx_inspect', args: { type: 'task', id } } } : {}) };
}

/** Overview is an index. Preserve observed counts and explicit full-read access. */
export function compactAgentWorkload(agent: Record<string, unknown>) {
  const all = unique([...records(agent.current_tasks), ...records(agent.active_tasks), ...records(agent.tasks)]);
  const current = all.filter(task => !isDone(task));
  const completed = unique([...records(agent.completed_tasks), ...all.filter(isDone)]);
  const next = { ...agent };
  // Merge aliases before dropping them; they may contain additional records.
  delete next.tasks;
  delete next.active_tasks;
  for (const [field, rows, limit] of [
    ['current_tasks', current, CURRENT_LIMIT], ['completed_tasks', completed, COMPLETED_LIMIT],
  ] as const) {
    next[field] = rows.slice(0, limit).map(taskHead);
  }
  if (agent.expert_practice && typeof agent.expert_practice === 'object') {
    // The practice text is the same on every read. Name it; the full readout has it.
    const practice = agent.expert_practice as Record<string, unknown>;
    next.expert_practice = { ...Object.fromEntries(['id', 'version', 'name', 'title']
      .filter((key) => !isEmpty(practice[key])).map((key) => [key, practice[key]])), details_available: true };
  }
  // Repeated continuation instructions live in the full readout. Artifact
  // facts, review intent, identity and links above remain in the overview.
  delete next.proof_handoff;
  if (Array.isArray(agent.blockers)) next.blockers = agent.blockers.map((blocker) => shorten(blocker, BLOCKER_LIMIT));
  foldRepeatedArtifacts(next);
  for (const [key, value] of Object.entries(next)) {
    if (!REQUIRED_FIELDS.has(key) && isEmpty(value)) delete next[key];
  }
  next.workload_preview = {
    scope: 'returned_records',
    current: { observed_count: current.length, shown_count: Math.min(current.length, CURRENT_LIMIT) },
    completed: { observed_count: completed.length, shown_count: Math.min(completed.length, COMPLETED_LIMIT) },
    blocked: { observed_count: current.filter(isBlocked).length },
  };
  return next;
}
