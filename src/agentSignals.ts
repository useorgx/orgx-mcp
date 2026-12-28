/** The signals view returns states and counts, never artifacts. */
export function agentSignalsOnly(toolId: string, args: Record<string, unknown>): boolean {
  return toolId === 'get_agent_status' && args.view === 'signals';
}

/** Signals skip the artifact reads. Where a delivered artifact could change the
 * state (work still marked active, or an agent with no task at all), say that it
 * was not reconciled instead of reporting a state we did not check.
 */
export function markUnreadDeliveries(data: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(data.agents)) return data;
  return { ...data, agents: data.agents.map((agent: unknown) => {
    if (!agent || typeof agent !== 'object' || Array.isArray(agent)) return agent;
    const row = agent as Record<string, unknown>;
    const active = Array.isArray(row.active_tasks) && row.active_tasks.length > 0;
    return active || row.status_source !== 'durable_task' ? { ...row, reconciliation_required: true } : row;
  }) };
}

/** A small, advisory projection of the already authorized and reconciled status.
 * Keep the selection explicit. New task fields and artifact bodies stay out.
 */
export function projectAgentSignals(data: Record<string, unknown>, workspace: unknown) {
  if (!Array.isArray(data.agents) || data.ok === false || data.error || data.agents.length > 4096)
    throw new Error('Invalid agent status result');
  const ids = new Set<string>();
  let scope: string | undefined;
  const bind = (value: unknown) => {
    if (value == null) return;
    if (typeof value !== 'string' || !value.trim() || value.length > 128 || (scope && scope !== value))
      throw new Error('Agent status scope mismatch');
    scope = value;
  };
  bind(workspace);
  bind(data.workspace_id);
  const agents = data.agents.map((item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid agent row');
    const row = item as Record<string, unknown>;
    bind(row.workspace_id);
    const id = row.agent_id;
    if (typeof id !== 'string' || !id.trim() || id.length > 128 || ids.has(id))
      throw new Error('Ambiguous agent identity');
    ids.add(id);
    const out: Record<string, string | boolean | number> = { agent_id: id,
      reconciliation_required: row.reconciliation_required !== false };
    for (const key of ['status','activity_state','observability_state','status_source','last_heartbeat_at']) {
      const v = row[key];
      if (typeof v === 'string' && v.length <= 128 && v.trim()) out[key] = v;
    }
    for (const key of ['blocked_task_count','pending_task_count']) {
      const v = row[key];
      if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) out[key] = v;
    }
    return out;
  });
  return { agents, message: `Status signals for ${agents.length} agents. Advisory only. Use overview for evidence.` };
}
