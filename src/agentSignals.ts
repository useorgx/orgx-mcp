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
