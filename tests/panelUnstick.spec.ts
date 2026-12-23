// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';

import { mountPanel, snapshot } from './fixtures/panel';

type Mounted = Awaited<ReturnType<typeof mountPanel>>;
type Call = { name: string; arguments: Record<string, unknown> };
const mounted: Mounted[] = [];
afterEach(() => mounted.splice(0).forEach(({ dom }) => dom.window.close()));
const doc = (m: Mounted) => m.dom.window.document;
const $ = (m: Mounted, s: string) => doc(m).querySelector(s) as HTMLElement | null;
const press = async (m: Mounted, act: string) => { $(m, `[data-action="work-act"][data-act="${act}"]`)!.click(); await m.flush(); await m.flush(); };
const TASK = '7af01a51-49b1-47d8-98b9-91a198debca9';

async function openTask(extra: Record<string, unknown>, answer: (call: Call) => unknown, id = TASK) {
  const m = await mountPanel({}, {});
  mounted.push(m);
  m.app().ontoolresult({ structuredContent: snapshot(), _meta: {} });
  await m.flush();
  const work = { status: 'ok', total: 1, items: [{ id, agent: 'Eli', domain: 'Engineering', title: 'Verify the ledger', url: `https://useorgx.com/tasks/${id}`, ...extra }] };
  m.calls.callServerTool.mockImplementation(async (call: Call) => /_work$/.test(call.name) ? answer(call) : { structuredContent: snapshot({ work }) });
  $(m, '[data-tab="work"]')!.click();
  await m.flush(); await m.flush();
  $(m, `[data-action="work-select"][data-id="${id}"]`)!.click();
  await m.flush();
  return m;
}
const acts = (m: Mounted) => Array.from(doc(m).querySelectorAll('[data-action="work-act"]')).map((b) => b.getAttribute('data-act'));
const sent = (m: Mounted) => m.calls.callServerTool.mock.calls.map(([c]: [Call]) => c).filter((c: Call) => /_work$/.test(c.name));
const STALLED = { state: 'running', stale: true, updated_at: '2026-10-02T00:00:00.000Z' };
const ok = () => ({ structuredContent: { ok: true } });

describe('Work: getting a stuck task moving', () => {
  it('tries a stalled task again with one press, and says it started', async () => {
    const m = await openTask(STALLED, ok);
    expect(acts(m)).toEqual(['retry', 'cancel']);
    // A silent agent has no next step for a note to land on.
    expect($(m, '.steer-hint')!.textContent).toContain('Goes with the next run');
    await press(m, 'retry');
    expect(sent(m)).toEqual([expect.objectContaining({ name: 'orgx_retry_work', arguments: { level: 'task', id: TASK, idempotency_key: expect.stringContaining(`widget:retry:${TASK}:`) } })]);
    expect($(m, '.fix-note')!.textContent).toContain('started a new attempt');
  });

  it('shows OrgX’s own reasons when it refuses, in words', async () => {
    const m = await openTask({ state: 'blocked' }, () => ({ isError: true, structuredContent: { ok: false, error: 'Dispatch was blocked: Credits are used up for this workspace; pending_decision_gate' } }));
    await press(m, 'retry');
    expect(Array.from(doc(m).querySelectorAll('.fix-why li')).map((l) => l.textContent)).toEqual(['Credits are used up for this workspace', 'Pending decision gate']);
    expect(acts(m)).toEqual(['retry', 'cancel']);
  });

  it('asks before stopping, says what stopping does, and offers the way back', async () => {
    const m = await openTask({ state: 'running' }, ok);
    expect(acts(m)).toEqual(['cancel']);
    await press(m, 'cancel');
    expect(sent(m)).toHaveLength(0);
    expect($(m, '.fix-note')!.textContent).toContain('goes on hold');
    expect(doc(m).activeElement!.getAttribute('data-act')).toBe('keep');
    await press(m, 'keep');
    expect(sent(m)).toHaveLength(0);
    await press(m, 'cancel'); await press(m, 'cancel');
    expect(sent(m).map((c: Call) => c.name)).toEqual(['orgx_cancel_work']);
    expect($(m, '.fix-note')!.textContent).toContain('It is not marked done');
    await press(m, 'resume');
    expect(sent(m).map((c: Call) => c.name)).toEqual(['orgx_cancel_work', 'orgx_resume_work']);
  });

  it('reuses the key after a lost connection, so pressing again cannot act twice', async () => {
    let n = 0;
    const m = await openTask(STALLED, () => { n += 1; if (n === 1) throw new Error('Failed to fetch'); return ok(); });
    await press(m, 'retry');
    expect($(m, '.fix-why')!.textContent).toContain('will not run twice');
    await press(m, 'retry');
    const [first, second] = sent(m);
    expect(second!.arguments.idempotency_key).toBe(first!.arguments.idempotency_key);
  });

  it('hands the request to the chat when the host will not let the panel call it', async () => {
    const m = await openTask(STALLED, () => { throw new Error('Unknown tool: orgx_retry_work'); });
    await press(m, 'retry');
    const text = m.calls.sendMessage.mock.calls[0]![0].content[0].text as string;
    expect(text).toContain('Try this OrgX task again');
    expect(text).toContain(TASK);
    expect($(m, '.fix-note')!.textContent).toContain('Asked in the chat');
  });

  it('offers nothing it cannot do: no task id, or work that is only queued', async () => {
    expect(acts(await openTask(STALLED, ok, 'agent:eli'))).toEqual([]);
    expect(acts(await openTask({ state: 'queued' }, ok))).toEqual([]);
  });
});
