// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { mountPanel, snapshot } from './fixtures/panel';

it('opens a warming tab immediately, shows a scoped escape and reuses the read', async () => {
  const m = await mountPanel({}, {}, win => {
    Object.assign(win, { requestIdleCallback: (fn: () => void) => { fn(); return 1; } });
  });
  const win = m.dom.window;
  const doc = win.document;
  try {
    const timer = vi.spyOn(win, 'setTimeout');
    m.calls.callServerTool.mockImplementation(() => new Promise(() => {}));
    m.app().ontoolresult({ structuredContent: snapshot() });
    await m.flush();
    const click = (tab: string) => (doc.querySelector('[data-tab="' + tab + '"]') as HTMLElement).click();
    const workReads = () => m.calls.callServerTool.mock.calls.filter(([call]) => call.arguments?.view === 'work');
    expect(workReads()).toHaveLength(1);
    for (const [fn, delay] of timer.mock.calls) if (delay === 3500 && typeof fn === 'function') fn();
    expect(doc.querySelector('[data-slow-read]')).toBeNull();
    click('work');
    await m.flush();
    expect(doc.querySelector('#pn-view')?.getAttribute('aria-labelledby')).toBe('pn-tab-work');
    expect(doc.querySelector('[data-slow-read]')?.textContent).toContain('Still loading work');
    expect(doc.querySelector('[data-slow-read] [data-action="open"]')).toBeTruthy();
    expect(workReads()).toHaveLength(1);
    click('needs');
    await m.flush();
    expect(doc.querySelector('[data-slow-read]')).toBeNull();
  } finally { win.close(); }
});
