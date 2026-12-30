import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const id = '6ba7b810-f459-4550-9010-cd47004996b9';
const payloads = {
  'agent-status': (title: string) => ({ agents: [{ agent_name: 'Eli', role: 'Engineering',
    status: 'running', current_task: title, tasks: [{ id, title, status: 'in_progress' }] }] }),
  decisions: (title: string) => ({ decisions: [{ id, summary: title, urgency: 'high', status: 'pending' }] }),
  'initiative-pulse': (title: string) => ({ initiative_id: id, name: title, status: 'planning',
    lifecycle_stage: 'planning', workstreams: [], milestones: [], tasks: [] }),
  'scaffolded-initiative': (title: string) => ({ initiative: { id, title, status: 'planning' },
    hierarchy: { initiative: { id, title }, workstreams: [{ id: 'ws1', title: 'Design', milestones: [] }] } }),
  'task-spawned': (title: string) => ({ task_id: id, agent_name: 'Eli', title, status: 'queued', workspace_name: 'QA' }),
  'search-results': (title: string) => ({ type: 'task', query: 'launch', results: [{ id, type: 'task', title }] }),
  'morning-brief': (title: string) => ({ summary: title, priorities: [{ title, priority: 'high' }] }),
};
type Widget = keyof typeof payloads;
const widgets = Object.keys(payloads) as Widget[];

let dom: JSDOM;
function mount(widget: Widget, toolOutput: unknown) {
  const read = (file: string) => readFileSync('public/widgets/' + file, 'utf8');
  dom = new JSDOM(read(widget + '.html'), {
    url: 'https://widget.test/' + widget + '.html', runScripts: 'outside-only', pretendToBeVisual: true,
  });
  const { window } = dom;
  const openai = { toolInput: {}, toolOutput, setWidgetHeight: vi.fn(), callTool: vi.fn() };
  Object.assign(window, { openai });
  // Exercise the shipped ChatGPT bridge and actual card scripts without a network or SDK.
  for (const script of window.document.querySelectorAll('script')) {
    const src = script.getAttribute('src');
    if (!src) window.eval(script.textContent!);
    else if (/^shared\/(widget-runtime|widget-state|agent-identity|orgx-icons|disclosure|expectations|saved-memory)\.js$/.test(src)) {
      window.eval(read(src));
    }
  }
  const content = window.document.getElementById('content')!;
  function deliver(result: unknown) {
    openai.toolOutput = result;
    window.dispatchEvent(new window.CustomEvent('openai:set_globals', {
      detail: { globals: { toolOutput: result } },
    }));
  }
  return { content, deliver, openai };
}

describe('widget startup with host results', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { dom?.window.close(); vi.useRealTimers(); });

  it.each(widgets)('%s commits ready data before timers and keeps the newest snapshot', async (name) => {
    const first = { ...payloads[name]('Initial launch'), updated_at: '2026-01-02T00:00:00Z' };
    const latest = { ...payloads[name]('Revised launch'), updated_at: '2026-01-02T00:01:00Z' };
    const { content, deliver, openai } = mount(name, first);
    await Promise.resolve();
    expect(content.textContent).toContain('Initial launch');
    await vi.advanceTimersByTimeAsync(60);
    deliver(latest);
    deliver(first); // Stale replay after a newer host notification.
    await vi.advanceTimersByTimeAsync(600);
    expect(content.textContent).toContain('Revised launch');
    expect(content.textContent).not.toContain('Initial launch');
    expect(openai.callTool).not.toHaveBeenCalled();
  });

  it.each(widgets)('%s keeps the loading state while the host has only sent input', async (name) => {
    const { content, deliver } = mount(name, null);
    await vi.advanceTimersByTimeAsync(600);
    expect(content.querySelector('[aria-busy="true"], ox-footer[state="loading"], .search-skeleton')).not.toBeNull();
    deliver(payloads[name]('Ready launch'));
    await Promise.resolve();
    expect(content.textContent).toContain('Ready launch');
  });

  it('distinguishes an empty queue from a failed result, then recovers', async () => {
    const { content, deliver } = mount('decisions', { decisions: [] });
    await Promise.resolve();
    expect(content.textContent).toContain('All caught up');
    deliver({ ok: false, error: 'Queue unavailable' });
    expect(dom.window.document.querySelector('#orgx-tool-error')).not.toBeNull();
    expect(content.closest('[hidden]')).not.toBeNull();
    deliver(payloads.decisions('Recovered launch'));
    await vi.advanceTimersByTimeAsync(600);
    expect(content.closest('[hidden]')).toBeNull();
    expect(content.textContent).toContain('Recovered launch');
    expect(dom.window.document.querySelector('#orgx-tool-error')).toBeNull();
  });
});
