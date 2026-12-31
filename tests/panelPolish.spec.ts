// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { mountPanel, snapshot } from './fixtures/panel';

/**
 * The cold-start stage, the real OrgX mark on every avatar that stands for
 * OrgX itself, and the rail of ways in on the calm state.
 */
type Mounted = Awaited<ReturnType<typeof mountPanel>>;
const mounted: Mounted[] = [];
afterEach(() => mounted.splice(0).forEach(({ dom }) => dom.window.close()));
const doc = (m: Mounted) => m.dom.window.document;
const click = (m: Mounted, selector: string) => (doc(m).querySelector(selector) as HTMLElement).click();

function calm() {
  return snapshot({
    attention: { pending: 0, oldest_at: null, blocking: false }, queue: [], focus: null,
    proof: { last_accepted: { title: 'Release checklist v3', accepted_at: '2026-10-01T12:00:00.000Z', url: 'https://useorgx.com/a' }, completed_unaccepted: 0 },
  });
}

describe('cold start', () => {
  it('shows the mark in orbit with the caption, then the content takes its place', async () => {
    const m = await mountPanel({}, {});
    mounted.push(m);
    const stage = doc(m).querySelector('.pn-skel .pn-boot')!;
    expect(stage).not.toBeNull();
    expect(stage.querySelectorAll('.pn-boot-sat').length).toBe(4);
    expect((stage.querySelector('.pn-boot-mark img') as HTMLImageElement).getAttribute('src')).toMatch(/^data:image\/webp;base64,/);
    expect(stage.querySelector('.sk-cap')!.textContent).toBe('Reading your workspace');
    expect(doc(m).getElementById('panel')!.getAttribute('aria-busy')).toBe('true');
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    expect(doc(m).querySelector('.pn-boot')).toBeNull();
    expect(doc(m).querySelector('#pk-q')!.textContent).toBe('Ship release 4.2?');
  });
});

describe('the OrgX mark', () => {
  it('is the real mark, not a drawing, wherever an avatar stands for OrgX itself', async () => {
    const m = await mountPanel({}, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    const avatars = Array.from(doc(m).querySelectorAll('ox-avatar')) as (HTMLElement & { shadowRoot: ShadowRoot })[];
    const marks = avatars.filter((a) => a.shadowRoot?.querySelector('.a')?.getAttribute('data-kind') === 'mark');
    expect(marks.length).toBeGreaterThan(0);
    for (const a of marks) {
      const img = a.shadowRoot.querySelector('.f img.ox-mark') as HTMLImageElement;
      expect(img).not.toBeNull();
      expect(img.getAttribute('src')).toMatch(/^data:image\/webp;base64,/);
      // The kit's stylesheet hides a mark avatar's <img>; the real mark must still show.
      expect(img.style.display).toBe('block');
      expect(a.shadowRoot.querySelector('.f svg')).toBeNull();
    }
  });
});

describe('ways in when nothing needs you', () => {
  it('offers one prompt and nothing stacked under it; the prompt opens Start, where the ideas are', async () => {
    const m = await mountPanel({}, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: calm() });
    await m.flush();
    expect(doc(m).querySelector('.pn-tab[aria-selected="true"]')!.getAttribute('data-tab')).toBe('needs');
    expect(doc(m).querySelector('.cm-h')!.textContent).toBe('Nothing needs you.');
    // No starter chips, proof row or second link under the empty state.
    expect(doc(m).querySelector('.pn-calm .cm-rail')).toBeNull();
    expect(doc(m).querySelector('.proof')).toBeNull();
    expect(doc(m).querySelectorAll('.pn-calm button')).toHaveLength(1);
    click(m, '.pn-calm [data-action="start-open"]');
    await m.flush();
    expect(doc(m).querySelector('.pn-start')).not.toBeNull();
    expect(doc(m).activeElement!.id).toBe('st-text');
  });
});

describe('feel', () => {
  it('remembers where each tab was scrolled to and returns there', async () => {
    const m = await mountPanel({}, {}, (win) => {
      let y = 0;
      Object.defineProperty(win, 'scrollY', { configurable: true, get: () => y });
      (win as unknown as { scrollTo: (o: unknown, b?: number) => void }).scrollTo = (o: unknown, b?: number) => { y = typeof o === 'number' ? (b as number) : (o as { top: number }).top; };
    });
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    m.calls.callServerTool.mockResolvedValue({ structuredContent: snapshot({ work: { status: 'ok', total: 0, items: [] } }) });
    const win = m.dom.window as unknown as Window & { scrollTo: (o: { top: number }) => void };
    win.scrollTo({ top: 480 });
    click(m, '[data-tab="work"]');
    await m.flush(); await m.flush();
    expect(win.scrollY).toBe(0);
    click(m, '[data-tab="needs"]');
    await m.flush();
    expect(win.scrollY).toBe(480);
  });

  it('shows Refresh as an icon that is busy while a read is in flight', async () => {
    const m = await mountPanel({}, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    const before = doc(m).querySelector('.pn-refresh')!;
    expect(before.getAttribute('aria-label')).toBe('Refresh');
    expect(before.querySelector('svg')).not.toBeNull();
    expect(before.hasAttribute('aria-busy')).toBe(false);
    m.calls.callServerTool.mockImplementation(() => new Promise(() => {}));
    click(m, '.pn-refresh');
    await m.flush();
    expect(doc(m).querySelector('.pn-refresh')!.getAttribute('aria-busy')).toBe('true');
  });
});

describe('on a phone', () => {
  const phone = { platform: 'mobile', deviceCapabilities: { touch: true, hover: false }, safeAreaInsets: { top: 0, right: 0, bottom: 92, left: 0 } };

  it('opens who-takes-it as a sheet above the host composer, and a pick closes it and sticks', async () => {
    const m = await mountPanel(phone, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    click(m, '[data-action="pop"][data-id="start"]'); await m.flush(); click(m, '[data-action="start-pick"][data-id="chat"]');
    await m.flush();
    click(m, '[data-action="start-who"]');
    await m.flush();
    const sheet = doc(m).getElementById('pn-sheet')!;
    expect(sheet).not.toBeNull();
    expect(sheet.parentElement).toBe(doc(m).body);
    expect(sheet.querySelector('.st-menu')).not.toBeNull();
    expect(doc(m).querySelector('#panel .st-menu')).toBeNull();
    expect(sheet.style.getPropertyValue('--pn-float-bottom')).toBe('92px');
    (sheet.querySelector('.st-opt[data-id="mark"]') as HTMLElement).click();
    await m.flush();
    expect(doc(m).getElementById('pn-sheet')).toBeNull();
    expect(doc(m).querySelector('.st-who-n')!.textContent).toBe('Mark');
    expect(JSON.parse(m.dom.window.localStorage.getItem('orgx.panel.start.v1')!)).toEqual({ agent: 'mark', verb: 'delegate' });
  });

  it('the scrim closes the sheet without choosing', async () => {
    const m = await mountPanel(phone, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    click(m, '[data-action="pop"][data-id="start"]'); await m.flush(); click(m, '[data-action="start-pick"][data-id="chat"]');
    await m.flush();
    click(m, '[data-action="start-who"]');
    await m.flush();
    (doc(m).querySelector('#pn-sheet .pn-sheet-scrim') as HTMLElement).click();
    await m.flush();
    expect(doc(m).getElementById('pn-sheet')).toBeNull();
    expect(doc(m).querySelector('.st-who-n')!.textContent).toBe('OrgX picks');
  });

  it('keeps who and how when the host re-creates the widget', async () => {
    const m = await mountPanel(phone, {}, (win) => { win.localStorage.setItem('orgx.panel.start.v1', JSON.stringify({ agent: 'dana', verb: 'delegate' })); });
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    click(m, '[data-action="pop"][data-id="start"]'); await m.flush(); click(m, '[data-action="start-pick"][data-id="chat"]');
    await m.flush();
    expect(doc(m).querySelector('.st-who-n')!.textContent).toBe('Dana');
    expect(doc(m).querySelector('.st-verb[aria-checked="true"]')!.textContent).toBe('Hand to Dana');
  });
});

describe('Done when a read fails', () => {
  it('offers the work ledger in OrgX beside Try again', async () => {
    const m = await mountPanel({}, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    m.calls.callServerTool.mockRejectedValue(new Error('upstream 502'));
    click(m, '[data-tab="done"]');
    await m.flush(); await m.flush();
    const notice = doc(m).querySelector('.pn-done .notice')!;
    expect(notice).not.toBeNull();
    const acts = Array.from(notice.querySelectorAll('.text-btn')).map((b) => [b.textContent, b.getAttribute('data-action')]);
    expect(acts[0]).toEqual(['Try again', 'done-range']);
    expect(acts[1]![0]).toBe('Open the work ledger ↗');
    expect(acts[1]![1]).toBe('open');
    expect((notice.querySelector('[data-action="open"]') as HTMLElement).getAttribute('data-url')).toContain('useorgx.com');
  });
});

describe('fast by default', () => {
  it('names the workspace on every ledger read, since the ledger refuses without one', async () => {
    const m = await mountPanel({}, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    m.calls.callServerTool.mockResolvedValue({ structuredContent: { ok: true, data: { receipts: [] } } });
    click(m, '[data-tab="done"]');
    await m.flush(); await m.flush();
    const read = m.calls.callServerTool.mock.calls.map((c) => c[0]).find((c) => c.name === 'orgx_list_work_receipts');
    expect(read).toBeDefined();
    expect(read!.arguments).toMatchObject({ workspace_id: snapshot().workspace.id, limit: 50 });
    expect(read!.arguments.query).toMatch(/^since:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('starts a Done › Work range at local midnight, written as the UTC instant the ledger compares against', () => {
    const source = readFileSync(resolve(process.cwd(), 'public/widgets/shared/panel/panel-app.js'), 'utf8');
    const start = source.indexOf('    function receiptRangeQuery(range)');
    const end = source.indexOf('\n    }\n', start);
    expect(start).toBeGreaterThan(0);
    const previousTz = process.env.TZ;
    process.env.TZ = 'America/Chicago';
    try {
      // 21:30 on Nov 6 in Chicago is already Nov 7 in UTC.
      const now = new Date('2026-11-07T03:30:00.000Z').getTime();
      class FixedDate extends Date {
        constructor(...args: unknown[]) { if (args.length) super(...(args as [number])); else super(now); }
      }
      const query = runInNewContext(source.slice(start, end + 6) + '\nreceiptRangeQuery', { Date: FixedDate }) as (range: string) => string;
      expect(query('today')).toBe('since:2026-11-06T06:00:00.000Z');
      expect(query('7d')).toBe('since:2026-10-31T05:00:00.000Z');
      expect(query('30d')).toBe('since:2026-10-08T05:00:00.000Z');
    } finally {
      if (previousTz === undefined) delete process.env.TZ; else process.env.TZ = previousTz;
    }
  });

  it('warms Work and Done › Work in the background once the first snapshot is on screen', async () => {
    const m = await mountPanel({}, {}, (win) => {
      (win as unknown as { requestIdleCallback: (fn: () => void) => number }).requestIdleCallback = (fn) => { fn(); return 1; };
    });
    mounted.push(m);
    m.calls.callServerTool.mockResolvedValue({ structuredContent: snapshot({ work: { status: 'ok', total: 0, items: [] } }) });
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush(); await m.flush();
    const names = m.calls.callServerTool.mock.calls.map((c) => c[0]);
    expect(names.some((c) => c.name === 'orgx_panel_snapshot' && c.arguments.view === 'work')).toBe(true);
    expect(names.some((c) => c.name === 'orgx_list_work_receipts')).toBe(true);
    // The tab was still Needs you throughout; the warm-up never moved it.
    expect(doc(m).querySelector('.pn-tab[aria-selected="true"]')!.getAttribute('data-tab')).toBe('needs');
    // A second snapshot does not warm again.
    const before = m.calls.callServerTool.mock.calls.length;
    m.app().ontoolresult({ structuredContent: snapshot({ generated_at: '2026-10-02T12:10:00.000Z' }) });
    await m.flush(); await m.flush();
    expect(m.calls.callServerTool.mock.calls.length).toBe(before);
  });

  it('keeps the decide-here tokens when a background read carries no approval metadata', async () => {
    const m = await mountPanel({}, {}, (win) => {
      (win as unknown as { requestIdleCallback: (fn: () => void) => number }).requestIdleCallback = (fn) => { fn(); return 1; };
    });
    mounted.push(m);
    // The warm-up's answers echo a snapshot but carry no _meta, as a lesser read might.
    m.calls.callServerTool.mockResolvedValue({ structuredContent: snapshot({ generated_at: '2026-10-02T12:09:00.000Z', work: { status: 'ok', total: 0, items: [] } }) });
    m.app().ontoolresult({ structuredContent: snapshot(), _meta: { 'orgx/widgetApproval': { approval_tokens: { [snapshot().focus.id]: 'tok-1' } } } });
    await m.flush(); await m.flush(); await m.flush();
    expect(doc(m).querySelector('.pn-detail ox-footer[variant="confirms-in-orgx"]')).not.toBeNull();
  });

  it('reads a receipts range once even when a tap lands while the warm-up is in flight', async () => {
    const m = await mountPanel({}, {}, (win) => {
      (win as unknown as { requestIdleCallback: (fn: () => void) => number }).requestIdleCallback = (fn) => { fn(); return 1; };
    });
    mounted.push(m);
    m.calls.callServerTool.mockImplementation(() => new Promise(() => {}));
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    click(m, '[data-tab="done"]');
    await m.flush();
    const reads = m.calls.callServerTool.mock.calls.map((c) => c[0]).filter((c) => c.name === 'orgx_list_work_receipts');
    expect(reads.length).toBe(1);
  });
});

describe('counts say their scope', () => {
  it('labels the never-accepted count "all time", because it has no date range', () => {
    const source = readFileSync(resolve(process.cwd(), 'public/widgets/shared/panel/panel-app.js'), 'utf8');
    expect(source).toContain("' for acceptance, all time</span>'");
    expect(source).not.toContain("' for acceptance</span>'");
  });
});

describe('an ask that quotes itself', () => {
  it('reads the full line once, with its command closed, and says what approving does', async () => {
    const base = snapshot();
    const m = await mountPanel({}, {});
    mounted.push(m);
    m.app().ontoolresult({ structuredContent: snapshot({ focus: { ...base.focus, consequence_if_approved: null,
      question: 'Make this a rule for every agent? Ask before running `cat /work/scheduled-tasks/pr-verifi… You told agents this 11 times: Ask before running `cat /work/scheduled-tasks/pr-verifier/reviewed.md`. Approve and every agent is given it at session start.' } }) });
    await m.flush();
    const packet = doc(m).querySelector('.packet')!;
    expect(packet.querySelector('.q-body')!.textContent).toBe('You told agents this 11 times: Ask before running cat /work/scheduled-tasks/pr-verifier/reviewed.md.');
    expect([...packet.querySelectorAll('.q-body code')].map((c) => c.textContent)).toEqual(['cat /work/scheduled-tasks/pr-verifier/reviewed.md']);
    expect(packet.textContent).toContain('Every agent is given it at session start.');
  });
});
