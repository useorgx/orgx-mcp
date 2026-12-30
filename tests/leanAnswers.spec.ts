import { describe, expect, it } from 'vitest';
import { clientShowsCards, leanAnswer, leanToolResult } from '../src/leanAnswers';
import { getOpenAiOutputSchema } from '../src/openaiOutputSchemas';

const long = 'Assignment prompt. '.repeat(400);
const size = (value: unknown) => JSON.stringify(value).length;

function artifact(id: string) {
  return { id, title: `Artifact ${id}`, status: 'in_review', artifact_type: 'document', created_at: '2026-12-01T00:00:00Z', summary: 'One line.' };
}
function pulse() {
  return {
    initiative_id: '11111111-1111-4111-8111-111111111111', name: 'Launch', status: 'active', health_score: 42,
    progress_pct: 20, created_at: '2026-09-06T00:00:00Z', milestones: [], workstreams: [], blockers: ['Waiting on copy.'], pending_decisions: 1,
    workstream_summary: { total: 0, active: 0, paused: 0, completed: 0, blocked: 0 },
    completion_state: { all_tasks_complete: false, all_milestones_complete: false, all_workstreams_complete: false,
      has_pending_decisions: true, initiative_complete: false, stale_state_count: 0, stale_state: [] },
    lifecycle_stage: 'execution', initiative_short_id: 'INI-TEST', artifact_summary: { total: 3 }, resolved_from_name: false,
    message: 'Blocked.', next_steps: ['Review.'],
    recent_artifacts: [artifact('a'), artifact('b')],
    proof_cards: [{ ...artifact('a'), needs_review: true }, { ...artifact('c'), needs_review: true }],
    review_items: [{ ...artifact('a'), needs_review: true }, { ...artifact('c'), needs_review: true }],
    widget_state_contract: { source: 's', tool_result_mode: 'preserve', states: {}, visual: {}, constraints: {} },
  };
}

describe('lean answers', () => {
  it('shortens long text in list rows and says so, unless the caller named the field', () => {
    const data = { type: 'run', search_mode: 'typed_collection', results: [{ id: 'r1', title: 'Run', summary: long }, { id: 'r2', title: 'Run', summary: 'Short.' }] };
    const [first, second] = leanAnswer('orgx_search', { type: 'run' }, data).results as Array<Record<string, unknown>>;
    expect((first.summary as string).length).toBeLessThanOrEqual(401);
    expect(first).toMatchObject({ id: 'r1', text_shortened: true });
    expect(second).toEqual({ id: 'r2', title: 'Run', summary: 'Short.' });
    expect(leanAnswer('orgx_search', { type: 'run', fields: ['summary'] }, data)).toEqual(data);
  });

  it('says each artifact once in an overview, keeps its review mark, and still fits the published schema', () => {
    const schema = getOpenAiOutputSchema('orgx_get_initiative_progress')!;
    expect(schema.safeParse(pulse()).success).toBe(true);
    const lean = leanAnswer('orgx_get_initiative_progress', { view: 'overview' }, pulse());
    const parsed = schema.safeParse(lean);
    expect(parsed.success ? null : parsed.error.issues).toBeNull();
    const ids = [lean.recent_artifacts, lean.proof_cards, lean.review_items].flatMap((list) => ((list ?? []) as Array<{ id: string }>).map((row) => row.id));
    expect(ids.sort()).toEqual(['a', 'b', 'c']);
    expect((lean.recent_artifacts as unknown[])[0]).toMatchObject({ id: 'a', needs_review: true });
    expect(lean).toMatchObject({ blockers: ['Waiting on copy.'], pending_decisions: 1, artifact_summary: { total: 3 } });
    expect(leanAnswer('orgx_get_initiative_progress', { view: 'full' }, pulse())).toEqual(pulse());
  });

  it('drops exact copies from an inspected record but keeps the checks an agent works from', () => {
    const capsule = { capsule_id: 'c1', authoritative_decisions: [{ summary: 'Use blue.' }] };
    const work = { intent: { summary: 'Go' } };
    const checks = { acceptance: [long] };
    const lean = leanAnswer('orgx_inspect', {}, {
      type: 'task', id: 't1',
      entity: { id: 't1', title: 'Task', metadata: { checks, scoring_cache: { a: long }, autopilotPlanner: { b: long } } },
      context_pack: { context_capsule: capsule, contextCapsule: capsule, sessionActivation: { work_context: work }, sessionWorkContext: work, decision_brief: { availability: 'internal_shadow' }, frame: { blockers: ['x'] } },
    }) as Record<string, any>;
    expect(lean.entity.metadata.checks).toEqual(checks);
    expect(lean.entity.metadata.omitted_large_fields.map((row: { field: string }) => row.field)).toEqual(['scoring_cache', 'autopilotPlanner']);
    expect(lean.context_pack).toEqual({ context_capsule: capsule, sessionActivation: { work_context: work }, frame: { blockers: ['x'] } });
  });

  it('keeps a second copy when it is not actually the same', () => {
    const pack = { context_capsule: { v: 2 }, contextCapsule: { v: 1 } };
    expect((leanAnswer('orgx_inspect', {}, { type: 'initiative', context_pack: pack }) as Record<string, any>).context_pack).toEqual(pack);
  });

  it('keeps every agreement clause that has text and every quality bar rule', () => {
    const lean = leanAnswer('orgx_get_workspace_context', {}, { ok: true, data: {
      responsibilities: [{ id: 'p1', missing: ['limits'], clauses: [{ key: 'goal', label: 'Goal', text: 'Ship weekly', source: 'metadata.goal' }, { key: 'limits', label: 'Limits', text: null, source: 'x' }] }],
      quality_bars: { bars: [{ key: 'pr', kind_key: 'pr', name: 'Pull request', version: 'v1', example: null, criteria: [{ key: 'tests', name: 'tests', rule: 'Tests pass', question: null }] }] },
    } }) as Record<string, any>;
    expect(lean.data.responsibilities[0]).toEqual({ id: 'p1', missing: ['limits'], clauses: [{ label: 'Goal', text: 'Ship weekly' }] });
    expect(lean.data.quality_bars.bars[0]).toEqual({ key: 'pr', name: 'Pull request', criteria: [{ name: 'tests', rule: 'Tests pass' }] });
  });

  it('leaves button wiring out only for an app that draws no card', () => {
    const data = { decisions: [{ id: 'd1', summary: long, widget_actions: { kind: 'decision' }, review_packet: { id: 'p', gateKey: 'g', recommendation: 'Approve', consequences: ['Sends'], authority: {} } }] };
    expect(leanAnswer('orgx_list_pending_decisions', {}, data, true)).toBe(data);
    const [row] = leanAnswer('orgx_list_pending_decisions', {}, data, false).decisions as unknown[];
    expect(row).toEqual({ id: 'd1', summary: long, review_packet: { id: 'p', recommendation: 'Approve', consequences: ['Sends'] } });
    expect(['claude-code', 'claude-code/2.1', 'Claude-Code'].map(clientShowsCards)).toEqual([false, false, false]);
    expect([null, 'openai-mcp', 'claude-ai', 'codex-mcp-client'].map(clientShowsCards)).toEqual([true, true, true, true]);
  });

  it('keeps the text copy equal to the structured answer, and leaves prose and errors alone', () => {
    const data = { search_mode: 'typed_collection', results: [{ id: 'r', summary: long }] };
    const shaped = leanToolResult('orgx_search', {}, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
    expect(JSON.parse(shaped.content[0].text)).toEqual(shaped.structuredContent);
    expect(size(shaped)).toBeLessThan(size(data) / 4);
    const prose = leanToolResult('orgx_search', {}, { content: [{ type: 'text', text: 'One run.' }], structuredContent: data });
    expect(prose.content[0].text).toBe('One run.');
    const failed = { isError: true, content: [], structuredContent: data };
    expect(leanToolResult('orgx_search', {}, failed)).toBe(failed);
  });
});
