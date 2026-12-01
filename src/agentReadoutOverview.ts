const CURRENT_LIMIT = 3;
const COMPLETED_LIMIT = 2;
const TASK_HEAD_FIELDS = ['id', 'task_id', 'title', 'name', 'status', 'priority',
  'initiative_id', 'workstream_id', 'milestone_id', 'run_id', 'job_id',
  'updated_at', 'due_date', 'progress', 'progress_pct', 'url', 'live_url', 'stored_status', 'blocker'];

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((row): row is Record<string, unknown> =>
    !!row && typeof row === 'object' && !Array.isArray(row)) : [];
}

function taskHead(task: Record<string, unknown>) {
  const head = Object.fromEntries(TASK_HEAD_FIELDS.filter((key) => task[key] !== undefined).map((key) => [key, task[key]]));
  const id = task.task_id ?? task.id;
  return { ...head, details_available: true,
    ...(typeof id === 'string' ? { inspect_call: { tool: 'orgx_inspect', args: { type: 'task', id } } } : {}) };
}

/** Overview is an index. Preserve observed counts and explicit full-read access. */
export function compactAgentWorkload(agent: Record<string, unknown>) {
  const current = records(agent.current_tasks ?? agent.active_tasks ?? agent.tasks);
  const completed = records(agent.completed_tasks);
  const next = { ...agent };
  // These aliases repeat the same task records. Full reads retain them.
  delete next.tasks;
  delete next.active_tasks;
  for (const [field, rows, limit] of [
    ['current_tasks', current, CURRENT_LIMIT], ['completed_tasks', completed, COMPLETED_LIMIT],
  ] as const) {
    next[field] = rows.slice(0, limit).map(taskHead);
  }
  if (agent.expert_practice && typeof agent.expert_practice === 'object') {
    const practice = { ...agent.expert_practice as Record<string, unknown> };
    delete practice.tool_alpha;
    next.expert_practice = { ...practice, details_available: true };
  }
  // Repeated continuation instructions live in the full readout. Artifact
  // facts, review intent, identity and links above remain in the overview.
  delete next.proof_handoff;
  next.workload_preview = {
    scope: 'returned_records',
    current: { observed_count: current.length, shown_count: Math.min(current.length, CURRENT_LIMIT) },
    completed: { observed_count: completed.length, shown_count: Math.min(completed.length, COMPLETED_LIMIT) },
  };
  return next;
}
