// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { normalizeAgentDispatchPayload } from '../src/agentDispatchPayload';
import { buildEntityCard } from '../src/entityCard';
import { mountWidget, readSharedScript } from './fixtures/live';

const RULES = 'Produce the actual research deliverable privately as a reviewable response for the existing task. ';
const BRIEF = RULES + 'No outbound messages, purchases or bookings. Always return partial evidence and explicit gaps. '.repeat(8) + 'LAST WORDS OF THE BRIEF.';
const TASK = 'Compare two ferry timetables';
const ID = '4d74d715-88e7-4d84-a940-c8cb5b425b87';

interface Disclosure {
  headline(value: unknown, max?: number): string;
  lead(value: unknown, max?: number): string;
  full(value: unknown): string;
  hasMore(value: unknown, shown: unknown): boolean;
}
const kit = () => (window as unknown as { OrgXDisclosure: Disclosure }).OrgXDisclosure;

describe('short line first, the rest one tap down', () => {
  beforeEach(() => {
    window.eval(readSharedScript('disclosure.js'));
  });

  it('turns a prompt into a name and drops system lead-ins and cut-off stubs', () => {
    expect(kit().headline('Sage: ' + RULES + 'Yo', 120)).toBe(RULES.trim().replace(/\.$/, ''));
    expect(kit().headline('MCP delegation: ship it')).toBe('Ship it');
    expect(kit().headline(BRIEF, 60).length).toBeLessThanOrEqual(60);
    expect(kit().headline('Mark: up the invoice')).toBe('Up the invoice');
    expect(kit().headline('Marketing: plan the launch')).toBe('Marketing: plan the launch');
  });

  it('keeps every word of the full text and escapes markup', () => {
    const html = kit().full('## Goal\n- one <b>\n- two\n\n' + BRIEF);
    expect(html).toContain('<h4>Goal</h4><ul><li>one &lt;b&gt;</li><li>two</li></ul>');
    expect(html).toContain('LAST WORDS OF THE BRIEF.');
    expect(html.match(/<p>/g)!.length).toBeGreaterThan(1);
  });

  it('leaves web addresses out of the short line only', () => {
    expect(kit().lead('Replay works across six archives. See https://example.com/repo')).not.toContain('http');
    expect(kit().full('See https://example.com/repo')).toContain('https://example.com/repo');
  });

  it('names a started task after the task and keeps its brief behind Details', async () => {
    mountWidget('task-spawned', { payload: { _action: 'spawn', task_title: TASK, task_summary: BRIEF, agent_name: 'Eli', run_id: 'run-1', status: 'queued' } });
    await vi.waitFor(() => expect(document.querySelector('.pk-q')).not.toBeNull());
    expect(document.querySelector('.pk-q')!.textContent).toBe(TASK);
    const button = document.querySelector<HTMLButtonElement>('[data-ox-more]')!;
    const panel = document.getElementById(button.getAttribute('aria-controls')!)!;
    expect(panel.hidden).toBe(true);
    expect(panel.textContent).toContain('LAST WORDS OF THE BRIEF.');
    button.click();
    expect(panel.hidden).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('keeps the blocker in sight on an inspected record and drops unknown facts', async () => {
    const card = buildEntityCard({ type: 'initiative', id: ID, entity: { title: 'Ferry study', status: 'active', description: BRIEF }, contextPack: { blockers: [{ title: 'x' }] } });
    expect(card.facts).toContainEqual({ label: 'Task completion', value: 'Not provided' });
    mountWidget('entity-card', { payload: { type: 'initiative', id: ID, card } });
    await vi.waitFor(() => expect(document.querySelector('.ec-title')).not.toBeNull());
    expect(document.querySelector('.ec-concern')!.textContent).toBe('1 open blocker');
    expect(document.querySelector('.ec-concern')!.closest('[hidden]')).toBeNull();
    expect(document.body.textContent).not.toContain('Not provided');
    expect(document.querySelector('.ec-summary')!.textContent!.length).toBeLessThanOrEqual(150);
  });
});

describe('names come from the task, not the prompt', () => {
  it('reads the task and goal out of a run assignment', () => {
    const card = buildEntityCard({
      type: 'run', id: ID,
      entity: {
        title: 'Sage: ' + RULES + 'Yo', status: 'completed',
        description: `## Your Assignment\n\n**Goal:** ${RULES}\n\nContext: more\n**Mode:** execute\n\n## Your Hierarchy Binding\n- **Task:** \`${ID}\` — ${TASK}\n\n## Your Workflow\n1. Review`,
      },
    });
    expect(card.title).toBe(TASK);
    expect(card.summary).toBe(RULES.trim());
  });

  it('leaves an ordinary description alone', () => {
    const card = buildEntityCard({ type: 'run', id: ID, entity: { title: 'Nightly', status: 'done', description: '**Goal:** keep it' } });
    expect(card).toMatchObject({ title: 'Nightly', summary: '**Goal:** keep it' });
  });

  it('looks up the task name even when the workspace is already known', async () => {
    const lookupEntity = vi.fn(async (type: string) => (type === 'task' ? { title: TASK, workspace_id: 'other' } : null));
    const out = await normalizeAgentDispatchPayload({
      toolId: 'spawn_agent_task', args: {}, data: { task_id: ID, workspace_id: 'w-1', workspace_name: 'W', task_summary: BRIEF }, lookupEntity,
    });
    expect(out).toMatchObject({ task_title: TASK, workspace_id: 'w-1' });
  });
});
