// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { D1, D2, mountPanel, snapshot } from './fixtures/panel';

type Panel = Awaited<ReturnType<typeof mountPanel>>;
const focusOn = (id: string, question: string) => ({ ...(snapshot() as any).focus, id, question });
const picked = (id: string) => ({ requested_id: id, status: 'selected' });
const tokens = (map: Record<string, string>) => ({ 'orgx/widgetApproval': { approval_tokens: map } });
const question = (m: Panel) => m.dom.window.document.querySelector('#pk-q')?.textContent;
const settle = async (m: Panel) => { for (let i = 0; i < 4; i += 1) await m.flush(); };

/** Opens on D1, taps D2, and only then lets the background read that left with D1 answer. */
async function tapDuringBackgroundRead(late: Record<string, unknown>) {
  let answer: (value: unknown) => void = () => {};
  const m = await mountPanel({}, {}, (win) => win.localStorage.setItem('orgx.panel.tour.v1', 'done'));
  m.calls.callServerTool.mockImplementation(((call: { arguments?: { view?: string; focus?: { id: string } } }) => {
    if (call.arguments?.view === 'work') return new Promise((done) => { answer = done; });
    return Promise.resolve({
      structuredContent: snapshot({ generated_at: '2026-10-02T12:05:00.000Z', focus: focusOn(D2, 'Rotate keys?'), selection: picked(D2) }),
      _meta: tokens({ [D1]: 'one', [D2]: 'two' }),
    });
  }) as never);
  m.app().ontoolresult({ structuredContent: snapshot({ selection: picked(D1) }), _meta: tokens({ [D1]: 'one', [D2]: 'two' }) });
  await settle(m);
  (m.dom.window.document.querySelector('[data-tab="work"]') as HTMLElement).click();
  await settle(m);
  (m.dom.window.document.querySelector('[data-tab="needs"]') as HTMLElement).click();
  await settle(m);
  (m.dom.window.document.querySelector(`[data-action="select"][data-id="${D2}"]`) as HTMLElement).click();
  await settle(m);
  expect(question(m)).toContain('Rotate keys?');
  answer({
    structuredContent: snapshot({ generated_at: '2026-10-02T12:06:00.000Z', selection: picked(D1), work: { status: 'ok', items: [], total: 0 }, ...late }),
    _meta: tokens({ [D1]: 'one', [D2]: 'newer' }),
  });
  await settle(m);
  return m;
}
const approve = (m: Panel) => m.dom.window.document.querySelector('.pn-detail ox-footer[primary-label="Approve"]');

describe('a decision the person opened stays open', () => {
  it('when a read that left earlier answers for the one before it', async () => {
    const m = await tapDuringBackgroundRead({});
    try {
      expect(question(m)).toContain('Rotate keys?');
      expect(approve(m)).not.toBeNull();
    } finally { m.dom.window.close(); }
  });

  it('but cannot be approved on screen once OrgX has a newer version of it', async () => {
    const queue = (snapshot() as any).queue.map((row: { id: string }) => (row.id === D2 ? { ...row, version: 'v2' } : row));
    const m = await tapDuringBackgroundRead({ queue });
    try {
      expect(question(m)).toContain('Rotate keys?');
      expect(approve(m)).toBeNull();
    } finally { m.dom.window.close(); }
  });

  it('and gives way when it is no longer waiting', async () => {
    const queue = (snapshot() as any).queue.filter((row: { id: string }) => row.id !== D2);
    const m = await tapDuringBackgroundRead({ queue });
    try { expect(question(m)).toContain('Ship release 4.2?'); } finally { m.dom.window.close(); }
  });
});
