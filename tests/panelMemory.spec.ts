// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { D1, D2, WS, mountPanel, snapshot } from './fixtures/panel';

const KEY = 'orgx.panel.place.v1';
const APPROVAL = { 'orgx/widgetApproval': { approval_tokens: { [D1]: 'secret-token-1', [D2]: 'secret-token-2' } } };
type Mounted = Awaited<ReturnType<typeof mountPanel>>;

/** The next frame of the same browser tab: a new document over the old sessionStorage. */
async function open(stored?: string | null, over: Record<string, unknown> = {}) {
  const m = await mountPanel({}, {}, (win) => {
    win.localStorage.setItem('orgx.panel.tour.v1', 'done');
    if (stored) win.sessionStorage.setItem(KEY, stored);
  });
  m.app().ontoolresult({ structuredContent: snapshot(over), _meta: APPROVAL });
  await m.flush();
  await m.flush();
  return m;
}
const doc = (m: Mounted) => m.dom.window.document;
const click = async (m: Mounted, selector: string) => { (doc(m).querySelector(selector) as HTMLElement).click(); await m.flush(); await m.flush(); };
function leave(m: Mounted) {
  m.dom.window.dispatchEvent(new m.dom.window.Event('pagehide'));
  const kept = m.dom.window.sessionStorage.getItem(KEY);
  m.dom.window.close();
  return kept;
}
const stored = (over: Record<string, unknown> = {}) => JSON.stringify({
  at: Date.now(), workspace: WS, focus: D1, place: { tab: 'outputs' }, words: { backDrafts: { [D1]: 'Wait for the backup' } },
  versions: { [D1]: 'v1' }, scroll: {}, composer: { id: D1, own: false }, start: '', goal: null, ...over,
});

describe('the panel remembers where you were', () => {
  it('comes back to the open tab after the host re-creates the frame', async () => {
    const first = await open();
    await click(first, '[data-tab="outputs"]');
    const kept = leave(first);
    const again = await open(kept);
    try { expect(doc(again).querySelector('#pn-view')?.getAttribute('aria-labelledby')).toBe('pn-tab-outputs'); } finally { again.dom.window.close(); }
  });

  it('never keeps an approval token', async () => {
    const m = await open();
    await click(m, '[data-tab="work"]');
    const kept = leave(m);
    expect(kept).toBeTruthy();
    expect(kept).not.toContain('secret-token');
  });

  it('gives back an unsent note, and keeps it through a tab change', async () => {
    const m = await open(stored({ place: { tab: 'needs' } }));
    const note = () => (doc(m).querySelector(`textarea[data-reason="${D1}"]`) as HTMLTextAreaElement | null)?.value;
    try {
      expect(note()).toBe('Wait for the backup');
      await click(m, '[data-tab="work"]');
      await click(m, '[data-tab="needs"]');
      await click(m, '.pn-detail [data-action="sendback"]');
      expect(note()).toBe('Wait for the backup');
    } finally { m.dom.window.close(); }
  });

  it('drops words written about an older version of the decision', async () => {
    const m = await open(stored({ place: { tab: 'needs' }, versions: { [D1]: 'v0' } }));
    try { expect(doc(m).querySelector(`textarea[data-reason="${D1}"]`)).toBeNull(); } finally { m.dom.window.close(); }
  });

  it.each([
    ['another workspace', stored({ workspace: 'other' })],
    ['an old visit', stored({ at: Date.now() - 24 * 60 * 60 * 1000 })],
    ['a broken store', '{"at":'],
    ['a store of the wrong shape', stored({ place: { tab: 7, workExpanded: 'x', workFilter: null } })],
  ])('opens on Needs you for %s', async (_name, text) => {
    const m = await open(text);
    try { expect(doc(m).querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-tab')).toBe('needs'); } finally { m.dom.window.close(); }
  });

  it('lets a decision the chat asked for win over the tab left open', async () => {
    const m = await open(stored(), { selection: { requested_id: D1, status: 'selected' } });
    try { expect(doc(m).querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-tab')).toBe('needs'); } finally { m.dom.window.close(); }
  });

  it('keeps the place when the host rebuilds a frame that was opened on a decision', async () => {
    const m = await open(stored({ asked: D1 }), { selection: { requested_id: D1, status: 'selected' } });
    try { expect(doc(m).querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-tab')).toBe('outputs'); } finally { m.dom.window.close(); }
  });

  it('steps to the next decision from the top of the page', async () => {
    const m = await open();
    try {
      expect(doc(m).querySelector('.pn-step-n')?.textContent).toBe('1 of 2');
      expect((doc(m).querySelector('[data-action="step"][data-value="prev"]') as HTMLButtonElement).disabled).toBe(true);
      await click(m, '[data-action="step"][data-value="next"]');
      expect(m.calls.callServerTool.mock.calls.some((c: any[]) => c[0]?.arguments?.focus?.id === D2)).toBe(true);
    } finally { m.dom.window.close(); }
  });
});
