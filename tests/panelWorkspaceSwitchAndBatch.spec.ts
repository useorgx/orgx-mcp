// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountPanel, snapshot, D1, D2 } from './fixtures/panel';
import { readPanelWorkspaceChoice, savePanelWorkspaceChoice } from '../src/panelWorkspaceChoice';

type Call = { name: string; arguments: Record<string, unknown> };
type Mounted = Awaited<ReturnType<typeof mountPanel>>;
const mounted: Mounted[] = [];
afterEach(() => { mounted.splice(0).forEach(({ dom }) => dom.window.close()); vi.restoreAllMocks(); });

const OTHER = '55555555-5555-4555-8555-555555555555';
const SURFACE = { 'orgx/toolSurface': {
  contract_version: 'orgx-mcp-operations/1', profile: 'chatgpt',
  tools: ['orgx_widget_select_workspace', 'orgx_widget_decide'], widget_tools: { workspace_select: 'orgx_widget_select_workspace' },
} };
const wsId = (snapshot().workspace as { id: string }).id;
let clock = 0;
const at = () => new Date(Date.UTC(2027, 0, 1) + (clock += 1000)).toISOString();
const listed = () => snapshot({ generated_at: at(), workspaces: { status: 'ok', items: [
  { id: wsId, name: 'Acme', current: true }, { id: OTHER, name: 'Labs', current: false },
] } });

async function open(extra: Record<string, unknown> = {}) {
  const m = await mountPanel({}, {});
  mounted.push(m);
  m.app().ontoolresult({ structuredContent: snapshot(extra), _meta: { ...SURFACE, 'orgx/widgetApproval': { approval_tokens: { [D1]: 'tok-1', [D2]: 'tok-2' } } } });
  await m.flush();
  const doc = m.dom.window.document;
  const click = (sel: string) => { const el = doc.querySelector(sel) as HTMLElement | null; if (!el) throw new Error(`nothing matches ${sel}`); el.click(); };
  const settle = async () => { for (let i = 0; i < 8; i += 1) await m.flush(); };
  const wait = (ms: number) => new Promise((r) => m.dom.window.setTimeout(r, ms));
  return { ...m, doc, click, settle, wait };
}
const names = (m: Mounted, name: string) => m.calls.callServerTool.mock.calls.map((c: unknown[]) => c[0] as Call).filter((c: Call) => c.name === name);

describe('switching workspace', () => {
  async function start(answer: (nth: number) => Record<string, unknown>) {
    const p = await open();
    let reads = 0;
    p.calls.callServerTool.mockImplementation(async (c: Call) => {
      if (c.name === 'orgx_widget_select_workspace') return { structuredContent: { ok: true } };
      if (c.arguments.view === 'workspaces') return { structuredContent: listed(), _meta: SURFACE };
      if (c.arguments.view) return new Promise(() => undefined);
      reads += 1;
      return { structuredContent: answer(reads) };
    });
    p.click('[data-action="workspaces"]');
    await p.settle();
    p.click(`[data-action="switch-workspace"][data-id="${OTHER}"]`);
    return { ...p, reads: () => reads };
  }

  it('shows only the workspace being opened, then asks again when the first read is still the old one', async () => {
    const p = await start((n) => (n === 1 ? snapshot({ generated_at: at() }) : snapshot({ generated_at: at(), workspace: { id: OTHER, name: 'Labs' } })));
    expect(p.doc.querySelector('.ws-btn')!.textContent).toContain('Labs');
    expect(p.doc.querySelector('.ws-going')!.textContent).toContain('Opening Labs');
    // Nothing of the old workspace can be decided meanwhile.
    expect(p.doc.querySelector('.packet')).toBeNull();
    await p.settle();
    expect(p.reads()).toBe(1);
    expect(p.doc.querySelector('.ws-going')).not.toBeNull();
    await p.wait(700);
    await p.settle();
    expect(p.doc.querySelector('.ws-going')).toBeNull();
    expect(p.doc.querySelector('.ws-btn')!.textContent).toContain('Labs');
  }, 10000);

  it('says so after three reads that never moved, with a way back', async () => {
    const p = await start(() => snapshot({ generated_at: at() }));
    await p.settle(); await p.wait(700); await p.settle(); await p.wait(1300); await p.settle();
    expect(p.reads()).toBe(3);
    expect(p.doc.querySelector('.ws-going[role="alert"]')!.textContent).toContain('Couldn’t open Labs');
    p.click('[data-action="switch-stay"]');
    await p.settle();
    expect(p.doc.querySelector('.ws-going')).toBeNull();
    expect(p.doc.querySelector('.ws-btn')!.textContent).toContain('Acme');
    expect(p.doc.querySelector('.packet')).not.toBeNull();
  }, 10000);
});

describe('a batch', () => {
  it('reports what was saved and what was not, refreshes once, and picks the rest again', async () => {
    const p = await open();
    p.calls.callServerTool.mockImplementation(async (c: Call) => {
      if (c.name === 'orgx_widget_decide') {
        if (c.arguments.decision_id === D2) return { isError: true, structuredContent: { error: { code: 'reason_required', message: 'Say why.' } }, content: [{ type: 'text', text: 'Say why.' }] };
        return { structuredContent: { decision_id: D1, action: 'approved' } };
      }
      return new Promise(() => undefined);
    });
    p.click('[data-action="bulk-mode"]');
    p.click('[data-action="bulk-mode"]');
    p.click('[data-action="bulk-approve"]');
    await p.wait(5300); await p.settle();
    expect(names(p, 'orgx_widget_decide')).toHaveLength(2);
    const toast = p.doc.querySelector('#pn-toast-host')!;
    expect(toast.textContent).toContain('1 approved. 1 wasn’t saved and is still in your queue.');
    await p.wait(1000);
    expect(names(p, 'orgx_panel_snapshot').filter((c: Call) => !c.arguments.view)).toHaveLength(1);
    (toast.querySelector('[data-action="bulk-retry"]') as HTMLElement).click();
    await p.settle();
    expect(p.doc.querySelector('#pn-toast-host')!.textContent).toBe('');
  }, 15000);

  it('picks every decision that asks the same thing in one press, and shows what differs', async () => {
    const base = snapshot();
    const queue = (base.queue as Array<Record<string, unknown>>).map((item, i) => ({ ...item, title: `Make this a rule? ${i ? 'Ask before changing prices.' : 'Run the billing tests first.'}` }));
    const p = await open({ queue });
    p.click('[data-action="bulk-mode"]');
    const group = p.doc.querySelector('.bulk-g')!;
    expect(group.textContent).toContain('Ask before changing prices.');
    (group.querySelector('[data-action="bulk-group"]') as HTMLElement).click();
    expect(p.doc.querySelectorAll('[data-action="bulk-check"][aria-checked="true"]')).toHaveLength(2);
    expect(p.doc.querySelector('[data-action="bulk-approve"]')!.textContent).toBe('Approve 2');
    p.click('[data-action="bulk-sendback"]');
    p.click('[data-action="bulk-note-pick"]');
    expect((p.doc.querySelector('#bulk-note') as HTMLTextAreaElement).value).toBe('Not needed right now.');
    expect((p.doc.querySelector('[data-action="bulk-reject"]') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('tool marks', () => {
  it('draws each tool as itself, with a name, and never repeats a gradient id', async () => {
    const p = await open();
    const views = (p.dom.window as unknown as { OrgXPanelViews: { avatar(n: string, s?: string): string } }).OrgXPanelViews;
    p.doc.body.insertAdjacentHTML('beforeend', `<div id="t">${['Codex', 'codex-mcp-client', 'ChatGPT', 'claude-code', 'Claude', 'Cursor', 'Copilot'].map((n) => views.avatar(n)).join('')}</div>`);
    const tiles = Array.from(p.doc.querySelectorAll('#t .cl-av'));
    expect(tiles.map((t) => t.getAttribute('data-mark'))).toEqual(['codex', 'codex', 'chatgpt', 'claude', 'claude', 'cursor', null]);
    expect(tiles[0]!.getAttribute('aria-label')).toBe('Codex, a connected client');
    expect(tiles[6]!.textContent).toBe('Co');
    const ids = Array.from(p.doc.querySelectorAll('#t [id]')).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('the choice kept per person', () => {
  const store = () => {
    const values = new Map<string, unknown>();
    return { idFromName: (n: string) => n, get: (n: string) => ({
      readPanelWorkspace: async () => values.get(n) ?? null,
      writePanelWorkspace: async (c: unknown) => { values.set(n, c); },
    }) };
  };
  it('is read back by another session of the same person, and by nobody else', async () => {
    const ns = store();
    await savePanelWorkspaceChoice(ns, 'user-1', { id: OTHER, name: 'Labs' });
    expect(await readPanelWorkspaceChoice(ns, 'user-1')).toEqual({ id: OTHER, name: 'Labs' });
    expect(await readPanelWorkspaceChoice(ns, 'user-2')).toBeNull();
    expect(await readPanelWorkspaceChoice(ns, null)).toBeNull();
  });
  it('falls back quietly when the store is missing or fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await readPanelWorkspaceChoice(undefined, 'user-1')).toBeNull();
    const broken = { idFromName: (n: string) => n, get: () => ({ readPanelWorkspace: async () => { throw new Error('down'); }, writePanelWorkspace: async () => { throw new Error('down'); } }) };
    expect(await readPanelWorkspaceChoice(broken, 'user-1')).toBeNull();
    await expect(savePanelWorkspaceChoice(broken, 'user-1', { id: OTHER, name: null })).resolves.toBeUndefined();
  });
});
