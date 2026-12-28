import { describe, expect, it } from 'vitest';
import { markUnreadDeliveries, projectAgentSignals } from '../src/agentSignals';
import { WORKFLOW_TOOL_ADAPTERS } from '../src/workflowTools';

describe('agent status signals', () => {
  const row = { agent_id: 'a', workspace_id: 'w', status: 'blocked', activity_state: 'held',
    reconciliation_required: false, status_source: 'durable_task', blocked_task_count: 2,
    observability_state: 'stale', last_heartbeat_at: '2026-12-18T00:00:00Z' };
  it('only accepts the new view on status and preserves defaults', () => {
    const status = WORKFLOW_TOOL_ADAPTERS.find(t => t.id === 'orgx_get_agent_status')!;
    const progress = WORKFLOW_TOOL_ADAPTERS.find(t => t.id === 'orgx_get_initiative_progress')!;
    expect(status.inputSchema.view!.parse(undefined)).toBe('overview');
    for (const view of ['overview', 'full', 'signals']) {
      expect(status.inputSchema.view!.parse(view)).toBe(view);
      expect(status.toCanonicalArgs({ view, user_id: 'outside' })).toEqual({ view });
    }
    expect(progress.inputSchema.view!.safeParse('signals').success).toBe(false);
  });
  it('keeps status and uncertainty without task, proof, context or raw message fields', () => {
    const data = { agents: [{ ...row, tasks: ['private'], artifacts: ['private'], extra: 'private',
      pending_task_count: { value: 2 } }], message: 'private', _relatedContext: { title: 'private' } };
    const result = projectAgentSignals(data, 'w');
    const { workspace_id, ...signal } = row;
    expect(result.agents).toEqual([signal]);
    expect(JSON.stringify(result)).not.toContain('private');
    expect(data.message).toBe('private');
  });
  it('does not invent zero counts, infer freshness or authorize work', () => {
    expect(projectAgentSignals({ agents: [{ agent_id: 'a', pending_task_count: -1, status: {} }] }, null)
      .agents).toEqual([{ agent_id: 'a', reconciliation_required: true }]);
    expect(projectAgentSignals({ agents: [] }, 'w').agents).toEqual([]);
  });
  it('rejects errors, malformed rows, scope drift and conflicting identities', () => {
    for (const invalid of [{}, { ok: false, agents: [] }, { error: 'denied', agents: [] },
      { agents: [null] }, { agents: [{}] }, { agents: [row, row] }, { agents: [{ ...row, workspace_id: 'bad' }] },
      { agents: [row], workspace_id: 'bad' }]) expect(() => projectAgentSignals(invalid, 'w')).toThrow();
  });
  it('says a state was not reconciled where a delivery could change it', () => {
    const agents = [
      { agent_id: 'active', status: 'running', status_source: 'durable_task', active_tasks: [{ id: 't' }], reconciliation_required: false },
      { agent_id: 'held', status: 'blocked', status_source: 'durable_task', active_tasks: [], reconciliation_required: false },
      { agent_id: 'none', status: 'idle', status_source: 'agent_record', active_tasks: [], reconciliation_required: false },
    ];
    const marked = projectAgentSignals(markUnreadDeliveries({ agents }), null).agents;
    expect(marked.map(a => [a.agent_id, a.reconciliation_required]))
      .toEqual([['active', true], ['held', false], ['none', true]]);
  });
});
