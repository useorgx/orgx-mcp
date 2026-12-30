import { describe, expect, it } from 'vitest';
import { compactAgentReadout } from '../src/widgetArtifactProof';

describe('bounded agent overview', () => {
  it('merges nonidentical task aliases and preserves hidden blocked tasks and idle scope', () => {
    const current = [{id:'a',status:'running'}, {id:'b',status:'running'}, {id:'c',status:'running'}];
    const overview = compactAgentReadout({ agents: [{ current_tasks: current, active_tasks: [],
      tasks: [...current, {id:'d',status:'blocked'}, {id:'e',status:'done'}], completed_tasks: [{id:'e',status:'done'}] }] }, {include_idle:true});
    expect(overview.agents[0].workload_preview).toEqual({scope:'returned_records',
      current:{observed_count:4,shown_count:3},completed:{observed_count:1,shown_count:1},blocked:{observed_count:1}});
    expect(overview.readout.details_call.args).toEqual({view:'full',include_idle:true});
    expect(overview.agents[0].current_tasks).toHaveLength(3);
    expect(overview.agents[0].completed_tasks).toHaveLength(1);
  });
  it('keeps counts, status and full-read access while bounding repeated task prose', () => {
    const tasks = Array.from({ length: 30 }, (_, i) => ({ id: `task-${i}`, task_id: `task-${i}`,
      title: `Observed task ${i}`, status: 'in_progress', description: 'private source prose '.repeat(1000),
      metadata: { source: 'full task body' } }));
    const agents = Array.from({ length: 7 }, (_, i) => ({ agent_id: `agent-${i}`, status: 'blocked',
      current_tasks: tasks, active_tasks: tasks, tasks, completed_tasks: tasks,
      artifacts: Array.from({ length: 6 }, (_, j) => ({ id: `artifact-${j}`, title: `Proof ${j}`, content: 'full body'.repeat(1000) })),
      expert_practice: { id: 'practice-v1', version: 'v1', outcome: 'Checks the evidence', tool_alpha: tasks },
      proof_handoff: { primary_prompt: 'Continue from the observed proof',
        surface_prompts: [{ surface: 'Claude', prompt: 'Follow the primary prompt in Claude.' }] },
    }));
    const data = { agents, summary: { total: 7, blocked: 7, completed: 30 } };
    const overview = compactAgentReadout(data, { workspace_id: 'workspace-fixture' });
    expect(overview.summary).toEqual(data.summary);
    expect(overview.readout.details_call).toEqual({ tool: 'orgx_get_agent_status', args: { workspace_id: 'workspace-fixture', view: 'full' } });
    expect(overview.agents[0]).toMatchObject({ status: 'blocked', workload_preview: {
      current: { observed_count: 30, shown_count: 3 }, completed: { observed_count: 30, shown_count: 2 },
    } });
    const first = overview.agents[0] as Record<string, unknown>;
    expect(first.current_tasks).toHaveLength(3);
    expect(first.completed_tasks).toHaveLength(2);
    expect(first.artifacts).toHaveLength(6);
    expect(first).not.toHaveProperty('active_tasks');
    expect(first).not.toHaveProperty('tasks');
    expect(first.current_tasks).toContainEqual(expect.objectContaining({ task_id: 'task-0',
      inspect_call: { tool: 'orgx_inspect', args: { type: 'task', id: 'task-0' } } }));
    expect(JSON.stringify(overview)).not.toContain('private source prose');
    expect(JSON.stringify(overview).length).toBeLessThan(25_000);
    expect(data.agents[0]?.current_tasks).toBe(tasks);
    expect(data.agents[0]?.expert_practice.tool_alpha).toBe(tasks);
    expect(data.agents[0]?.artifacts).toHaveLength(6);
  });

  it('says a blocker and an artifact once and drops empty fields without hiding required ones', () => {
    const blocker = 'Waiting on the owner to connect the repository. '.repeat(40);
    const artifact = { id: 'artifact-1', title: 'Report', status: 'draft' };
    const overview = compactAgentReadout({
      agents: [
        { agent_id: 'a', agent_name: 'Eli', status: 'blocked', current_task: 'Ship', progress: null, started_at: null,
          run_id: null, initiative_id: null, execution_target: 'unknown', blockers: [blocker],
          current_tasks: [{ id: 't', task_id: 't', title: 'Ship', status: 'blocked', blocker }],
          artifacts: [artifact], proof_cards: [{ ...artifact, needs_review: true }], latest_artifact: artifact },
        { agent_id: 'b', agent_name: 'Dana', status: 'idle', current_task: null, progress: null, started_at: null,
          run_id: null, initiative_id: null, execution_target: 'unknown', blockers: [], job_id: null, stale_reason: null,
          artifacts: [], proof_cards: [], completed_count: 0,
          expert_practice: { id: 'practice-v1', version: 'v1', outcome: 'The same long paragraph.' } },
      ],
      undispatched_tasks: { total: 1, unassigned_examples: [{ task_id: 'u', title: 'Loose', status: 'todo',
        priority: null, initiative_id: null, workstream_id: null, milestone_id: null, updated_at: null, blocker: null,
        description: 'long body '.repeat(200) }] },
    }) as Record<string, any>;
    const [eli, dana] = overview.agents;
    expect(eli.blockers[0].length).toBeLessThanOrEqual(240);
    expect(eli.current_tasks[0].blocker.length).toBeLessThanOrEqual(120);
    expect(eli.artifacts).toEqual([expect.objectContaining({ id: 'artifact-1', needs_review: true })]);
    expect(eli).not.toHaveProperty('proof_cards');
    expect(eli).not.toHaveProperty('latest_artifact');
    expect(dana).toMatchObject({ current_task: null, progress: null, run_id: null, blockers: [], completed_count: 0 });
    for (const field of ['job_id', 'stale_reason', 'artifacts']) expect(dana).not.toHaveProperty(field);
    expect(dana.expert_practice).toEqual({ id: 'practice-v1', version: 'v1', details_available: true });
    expect(overview.undispatched_tasks.unassigned_examples[0]).toMatchObject({ task_id: 'u', blocker: null });
    expect(JSON.stringify(overview)).not.toContain('long body');
  });
  it('keeps proof cards that are not in the artifact list', () => {
    const { agents } = compactAgentReadout({ agents: [{ agent_id: 'a', artifacts: [{ id: 'x' }], proof_cards: [{ id: 'y' }] }] });
    expect(agents[0].proof_cards).toHaveLength(1);
  });
});
