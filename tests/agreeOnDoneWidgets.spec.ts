import { readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DECISION = '5b1c9e2a-4f3d-4a8b-9e61-2c7d0a9f4b13';
const INITIATIVE = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

/** A scaffold_initiative result as the worker returns it, with the bar in `expectations`. */
function scaffoldResult(expectations: Record<string, unknown> | null, launch: Record<string, unknown> = { attempted: false, ok: false }) {
  return {
    mode: 'scaffold',
    initiative_id: INITIATIVE,
    hierarchy: {
      initiative: { id: INITIATIVE, title: 'Launch the new pricing page', status: 'scaffolded' },
      workstreams: [
        { id: 'w1', ref: 'ws-1', title: 'Build the page', agent_name: 'Eli', milestones: [{ id: 'm1', title: 'Page', tasks: [{ id: 't1', ref: 'task-1-1-1', title: 'Ship it' }] }] },
        { id: 'w2', ref: 'ws-2', title: 'Launch post', agent_name: 'Mark', milestones: [{ id: 'm2', title: 'Post', tasks: [{ id: 't2', title: 'Write it' }] }] },
      ],
    },
    agent_assignment: { assignments: [
      { workstream_id: 'w1', agent_id: 'engineering-agent', agent_name: 'Eli', domain: 'engineering' },
      { workstream_id: 'w2', agent_id: 'marketing-agent', agent_name: 'Mark', domain: 'marketing' },
    ] },
    launch,
    ...(expectations ? { expectations } : {}),
  };
}
const checks = [
  { scope: 'workstream', scope_id: 'w1', statement: 'Every PR is reviewed by a person', verify: 'manual', source: 'rule', owner_agent: 'engineering-agent' },
  { scope: 'task', scope_id: 'task-1-1-1', statement: 'Checkout e2e passes', verify: 'command', source: 'artifact_type', owner_agent: 'engineering-agent' },
  { scope: 'workstream', scope_id: 'ws-2', statement: 'Ends with one clear call to action', verify: 'manual', source: 'learned', source_label: 'your call on the launch post', owner_agent: 'marketing-agent' },
  { scope: 'initiative', statement: 'No outbound email without approval', verify: 'manual', source: 'rule' },
];
const set = (status: string, extra: Record<string, unknown> = {}) => ({ status, decision_id: DECISION, checks, ...extra });

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true }); });
afterAll(async () => { await browser?.close(); });

async function openWidget(path: string, host: { toolOutput?: unknown; meta?: unknown; launchError?: string } = {}, width = 375): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(5_000);
  await page.route('**/*', (route) => route.abort());
  await page.route('https://mcp.useorgx.test/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.includes('..')) return route.abort();
    try {
      const body = readFileSync('public' + pathname);
      const contentType = pathname.endsWith('.js') ? 'application/javascript' : pathname.endsWith('.css') ? 'text/css' : 'text/html';
      await route.fulfill({ body, contentType });
    } catch { await route.fulfill({ status: 404, body: '' }); }
  });
  await page.addInitScript((h) => {
    const w = window as unknown as Record<string, unknown> & { calls: unknown[] };
    w.calls = [];
    if (!h.toolOutput) return;
    w.openai = {
      toolOutput: h.toolOutput,
      toolResponseMetadata: h.meta || null,
      setWidgetHeight() {},
      async callTool(tool: string, args: Record<string, unknown>) {
        w.calls.push({ tool, args });
        if (tool === 'orgx_launch_initiative' && h.launchError) throw new Error(h.launchError);
        return { structuredContent: { ok: true } };
      },
    };
  }, host);
  await page.goto('https://mcp.useorgx.test/widgets/' + path, { waitUntil: 'domcontentloaded' });
  return page;
}
const footer = (page: Page) => page.locator('#scaffoldFooter');
const press = (page: Page) => page.evaluate(() => document.getElementById('scaffoldFooter')!.dispatchEvent(new CustomEvent('ox-primary')));
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

describe('scaffold widget: Done means', () => {
  it('drafted (can agree here): Agree and launch settles the decision with its single-use token', async () => {
    const page = await openWidget('scaffolded-initiative.html', {
      toolOutput: scaffoldResult(set('drafted'), { attempted: true, ok: false, held_for_agreement: true, decision_id: DECISION }),
      meta: { 'orgx/widgetApproval': { approval_tokens: { [DECISION]: 'single-use-token' } } },
    });
    try {
      await page.locator('.dm[data-state="can_agree"]').waitFor();
      expect(await footer(page).getAttribute('primary-label')).toBe('Agree and launch');
      expect(await footer(page).getAttribute('heading')).toBe('Agree on what done means');
      // Done means keeps the makeup and the initiative-wide checks; each workstream row carries its own.
      expect(await page.locator('.dm .xp-lg').allTextContents()).toEqual(['2rules', '1kind of work', '1learned']);
      expect(await page.locator('.dm .xp-gh .xp-gn').allTextContents()).toEqual(['Across the initiative']);
      expect(await page.locator('.dm .xp-look.is-calm .xp-h').textContent()).toContain('Nothing new');
      expect(await page.locator('.ws .ws-checks').allTextContents()).toEqual(['2 checks', '1 check']);
      await page.locator('.node-toggle').first().click();
      // Task checks fold under their workstream.
      expect(await page.locator('.ws').first().locator('.ws-done .xp-rt').allTextContents()).toEqual(['Every PR is reviewed by a person', 'Checkout e2e passes']);
      expect(await noOverflow(page)).toBe(true);
      await press(page);
      await page.locator('.dm[data-state="agreed"]').waitFor();
      const calls = await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls);
      expect(calls).toEqual([{ tool: 'orgx_widget_decide', args: { decision_id: DECISION, action: 'approve', kind: 'decision', approval_token: 'single-use-token' } }]);
      expect(await footer(page).getAttribute('heading')).toBe('Agreed · launching');
    } finally { await page.close(); }
  });

  it('waiting: without a token it points to Needs you and never launches from here', async () => {
    const page = await openWidget('scaffolded-initiative.html', {
      toolOutput: scaffoldResult(set('drafted'), { attempted: true, ok: false, held_for_agreement: true, decision_id: DECISION }),
    });
    try {
      await page.locator('.dm[data-state="waiting"]').waitFor();
      expect(await footer(page).getAttribute('heading')).toBe('Waiting for you in Needs you');
      expect(await footer(page).getAttribute('primary-label')).toBeNull();
      expect(await page.locator('[data-open-live-view]').getAttribute('data-href')).toContain(DECISION);
    } finally { await page.close(); }
  });

  it('drafted before launch: Hold to launch, and a held launch turns into waiting', async () => {
    const page = await openWidget('scaffolded-initiative.html', {
      toolOutput: scaffoldResult(set('drafted', { decision_id: null })),
      launchError: `Launch is waiting for you to agree on what done means (decision ${DECISION}).`,
    });
    try {
      await page.locator('.dm[data-state="drafted"]').waitFor();
      expect(await footer(page).getAttribute('primary-label')).toBe('Hold to launch');
      expect(await footer(page).getAttribute('detail')).toBe('you agree on what done means next');
      await press(page);
      await page.locator('.dm[data-state="waiting"]').waitFor();
      expect(await footer(page).getAttribute('state')).toBe('waiting');
      expect(await page.locator('[data-open-live-view]').getAttribute('data-href')).toContain(DECISION);
    } finally { await page.close(); }
  });

  it('agreed: the bar folds to one line with its date', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: scaffoldResult(set('agreed', { agreed_at: '2026-10-08T15:20:00.000Z' })) });
    try {
      await page.locator('.dm[data-state="agreed"]').waitFor();
      expect(await page.locator('.dm-state').textContent()).toMatch(/^agreed \w+ \d+$/);
      expect(await page.locator('#dm-body').isHidden()).toBe(true);
      expect(await page.locator('[data-dm-toggle]').textContent()).toBe('Show 4');
      expect(await footer(page).getAttribute('primary-label')).toBe('Hold to launch');
    } finally { await page.close(); }
  });

  it('sent back: says OrgX is redrafting it and offers nothing to press', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: scaffoldResult(set('sent_back')) });
    try {
      await page.locator('.dm[data-state="sent_back"]').waitFor();
      expect(await footer(page).getAttribute('heading')).toBe('Sent back');
      expect(await footer(page).getAttribute('primary-label')).toBeNull();
    } finally { await page.close(); }
  });

  it('no bar: the card is unchanged', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: scaffoldResult(null) });
    try {
      await footer(page).waitFor();
      await page.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Ready to launch');
      expect(await page.locator('.dm').count()).toBe(0);
      expect(await footer(page).getAttribute('detail')).toContain('checks green');
    } finally { await page.close(); }
  });
});

describe('initiative card: finished work, checked', () => {
  const found = (id: string, statement: string, origin: string, status: string, extra = {}) => ({ id, statement, origin, status, detail: null, work_says: null, source_says: null, source_label: null, ...extra });
  const reported = (checks: unknown[], extra: Record<string, unknown> = {}) => {
    const { hierarchy, agent_assignment } = scaffoldResult(null);
    return { data: { completed: false, proof_attached: true, state: 'blocked', artifact: { artifact: { id: INITIATIVE, name: 'Report' } },
      work_check: { state: 'held', checks, fixed: [] },
      card: { initiative: hierarchy.initiative, task_id: 't1', hierarchy: { workstreams: hierarchy.workstreams }, agent_assignment, streams: { items: [] } }, ...extra }, meta: { apiVersion: '1', workspaceId: null } };
  };
  const mismatch = found('c1', 'Every number and claim matches your sheet', 'source', 'failed', { detail: '100 to 131 is 31%.', work_says: 'grew <b>40%</b>', source_says: '100, then 131', source_label: 'your sheet' });
  const passed = found('c2', 'Never mentions ad spend', 'rule', 'passed');

  it('shows both sides of a mismatch, never says done, and asks the chat to fix it', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: reported([mismatch, passed]) });
    try {
      await page.locator('[data-work-check][data-quality-state="held"]').waitFor();
      expect(await page.locator('.qv-facts dd').allTextContents()).toEqual(['“grew <b>40%</b>”', '“100, then 131”']);
      expect(await page.locator('[data-qv-toggle]').textContent()).toBe('1 other passed');
      expect(await page.locator('.ws-found').allTextContents()).toEqual(['1 thing to fix']);
      expect(await footer(page).getAttribute('heading')).toBe('Not done yet');
      expect(await noOverflow(page)).toBe(true);
      await page.evaluate(() => { const w = window as unknown as { openai: Record<string, unknown>; sent: string[] }; w.sent = []; w.openai.sendFollowUpMessage = (m: { prompt: string }) => { w.sent.push(m.prompt); }; });
      await press(page);
      await page.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Asked your chat to fix it');
      expect(await page.evaluate(() => (window as unknown as { sent: string[] }).sent)).toEqual([expect.stringContaining('100 to 131 is 31%.')]);
      expect(await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([]);
    } finally { await page.close(); }
  });

  it('never counts an unchecked item as passed', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: reported([{ ...mismatch, status: 'not_checked' }, passed]) });
    try {
      await page.locator('[data-work-check][data-quality-state="incomplete"]').waitFor();
      expect(await page.locator('.qv-title').textContent()).toBe('1 of 2 checks pass');
      expect(await footer(page).getAttribute('heading')).toBe('Needs a review');
    } finally { await page.close(); }
  });

  const allClear = { work_check: { state: 'clear', checks: [passed], fixed: [] }, approval: { artifact_id: INITIATIVE, version: 3 } };
  const token = { 'orgx/widgetApproval': { approval_tokens: { [INITIATIVE]: 'work-token' } } };
  const answer = (page: Page, reply: unknown) => page.evaluate((r) => {
    const w = window as unknown as { openai: Record<string, unknown>; calls: unknown[] };
    w.openai.callTool = async (tool: string, args: unknown) => { w.calls.push({ tool, args }); return r; };
  }, reply);

  it('approves finished work with its own token, once, and says so only when OrgX confirms', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: reported([], allClear), meta: token });
    try {
      await footer(page).waitFor();
      expect(await footer(page).getAttribute('primary-label')).toBe('Approve');
      await answer(page, { structuredContent: { ok: true, artifact: { id: INITIATIVE, status: 'in_review' } } });
      await press(page);
      await page.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Not approved yet');
      await answer(page, { structuredContent: { ok: true, artifact: { id: INITIATIVE, status: 'approved' } } });
      await press(page);
      await page.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Approved');
      await press(page);
      const call = { tool: 'orgx_widget_approve_artifact', args: { artifact_id: INITIATIVE, approval_token: 'work-token', expected_version: 3 } };
      expect(await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([call, call]);
      expect(await noOverflow(page)).toBe(true);
    } finally { await page.close(); }
  });

  it('hands over to OrgX when the work changed, and never offers Approve without a token or on failing work', async () => {
    const stale = await openWidget('scaffolded-initiative.html', { toolOutput: reported([], { ...allClear, card: undefined }), meta: token });
    const noToken = await openWidget('scaffolded-initiative.html', { toolOutput: reported([], allClear) });
    const failing = await openWidget('scaffolded-initiative.html', { toolOutput: reported([mismatch], { approval: allClear.approval }), meta: token });
    try {
      await footer(stale).waitFor();
      await answer(stale, { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: { code: 'stale_artifact_review', message: 'changed' } }) }] });
      await press(stale);
      await stale.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Approve it in OrgX');
      expect(await stale.locator('[data-open-live-view]').getAttribute('data-href')).toBe('https://useorgx.com/artifacts/' + INITIATIVE);
      await footer(noToken).waitFor();
      expect(await footer(noToken).getAttribute('heading')).toBe('Needs a review');
      await footer(failing).waitFor();
      expect(await footer(failing).getAttribute('primary-label')).toBe('Fix it');
      await press(failing);
      expect(await failing.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([]);
    } finally { await Promise.all([stale, noToken, failing].map((page) => page.close())); }
  });

  it('opens the finished work through the host', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: reported([], allClear), meta: token });
    try {
      await footer(page).waitFor();
      await page.evaluate(() => { const w = window as unknown as { openai: Record<string, unknown>; opened: unknown[] }; w.opened = []; w.openai.openExternal = (target: unknown) => { w.opened.push(target); }; });
      await page.locator('[data-open-live-view]').click();
      expect(await page.evaluate(() => (window as unknown as { opened: unknown[] }).opened)).toEqual([{ href: 'https://useorgx.com/artifacts/' + INITIATIVE }]);
    } finally { await page.close(); }
  });

  const next = { id: 't2', title: 'Send the <b>report</b>', description: null, initiative_id: INITIATIVE, workstream: null, checks: ['Goes to finance'], how: '', finish_with: {} };
  const catchChat = (page: Page) => page.evaluate(() => { const w = window as unknown as { openai: Record<string, unknown>; sent: string[] }; w.sent = []; w.openai.sendFollowUpMessage = (m: { prompt: string }) => { w.sent.push(m.prompt); }; });
  const sent = (page: Page) => page.evaluate(() => (window as unknown as { sent: string[] }).sent);

  it('hands a finished task on to the next one, in the chat and nowhere else', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: reported([passed], { completed: true, state: 'completed', work_check: { state: 'clear', checks: [passed], fixed: [] }, next_task: next }) });
    try {
      await footer(page).waitFor();
      expect(await page.locator('.kind').textContent()).toBe('Task done');
      expect(await footer(page).getAttribute('detail')).toBe('Next: Send the <b>report</b>');
      expect(await footer(page).getAttribute('primary-label')).toBe('Start next task');
      expect(await noOverflow(page)).toBe(true);
      await catchChat(page);
      await press(page);
      await page.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Asked your chat to start it');
      expect(await sent(page)).toEqual([expect.stringMatching(/Send the <b>report<\/b>.*t2[\s\S]*- Goes to finance/)]);
      expect(await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([]);
    } finally { await page.close(); }
  });

  it('a new initiative offers its first task only where this chat is the one to do it', async () => {
    const mine = await openWidget('scaffolded-initiative.html', { toolOutput: { ...scaffoldResult(null), next_task: { ...next, do_in_chat: true } } });
    const orgx = await openWidget('scaffolded-initiative.html', { toolOutput: { ...scaffoldResult(null), next_task: next } });
    try {
      await footer(mine).waitFor();
      await mine.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('primary-label') === 'Start first task');
      await catchChat(mine);
      await press(mine);
      await mine.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Asked your chat to start it');
      expect(await mine.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([]);
      await footer(orgx).waitFor();
      await orgx.waitForFunction(() => document.getElementById('scaffoldFooter')!.getAttribute('heading') === 'Ready to launch');
    } finally { await Promise.all([mine, orgx].map((page) => page.close())); }
  });

  it('says what a report without checks or an initiative came to', async () => {
    const page = await openWidget('scaffolded-initiative.html', { toolOutput: reported([], { completed: true, state: 'completed', work_check: undefined, card: undefined }) });
    try {
      await page.locator('.pk-q').waitFor();
      expect(await page.locator('.kind').textContent()).toBe('Task done');
      expect(await page.locator('#content').textContent()).not.toContain('Nothing scaffolded yet');
    } finally { await page.close(); }
  });
});

describe('decisions widget: an Agree on done decision', () => {
  it('shows the bar, says Agree, and is never swept into Approve all', async () => {
    const page = await openWidget('decisions.html?state=agree');
    try {
      await page.locator('.dq-bar').waitFor();
      expect(await page.locator('.dq-bar .xp-gh .xp-gn').allTextContents()).toEqual(['Eli', 'Mark', 'Across the initiative']);
      expect(await page.locator('.dq-bar .xp-look[data-xp-view=""] .xp-rt').allTextContents()).toEqual(['Each plan lists the features in the approved launch brief (new)', 'Lighthouse performance is 90 or higher']);
      const ft = page.locator('ox-footer[data-decision-id="x1"]');
      expect(await ft.getAttribute('primary-label')).toBe('Agree · start work');
      expect(await ft.getAttribute('heading')).toBe('Agree on done');
      expect(await page.locator('.dq-batch-copy').textContent()).toBe('2 need only your approval');
      expect(await noOverflow(page)).toBe(true);
    } finally { await page.close(); }
  });
});

describe('decisions widget: batch review', () => {
  it.each([375, 960])('wraps long names and keeps the current card stable at %ipx', async width => {
    const long = 'Handoff-' + 'customer-acceptance-'.repeat(15) + 'contract';
    const page = await openWidget('decisions.html', {
      toolOutput: {
        decisions: [
          { id: DECISION, title: long, type: 'decision', status: 'pending' },
          { id: INITIATIVE, title: 'Resume the import run', type: 'approval', status: 'pending' },
        ],
      },
      meta: { 'orgx/widgetApproval': { approval_tokens: { [DECISION]: 'private-token-1', [INITIATIVE]: 'private-token-2' } } },
    }, width);
    try {
      const button = page.locator('[data-action="approve-ready"]');
      await button.waitFor();
      const current = page.locator('.decision-card').first();
      const initial = await current.evaluate(node => ({
        width: node.getBoundingClientRect().width,
        top: node.getBoundingClientRect().top + scrollY,
      }));
      await button.click();
      const review = page.locator('.dq-batch.is-review');
      expect(await review.locator('li strong').allTextContents()).toEqual([long, 'Resume the import run']);
      expect(await review.textContent()).toContain('Lets the agent run continue.');
      expect(await review.innerHTML()).not.toContain('private-token');
      expect(await current.getAttribute('inert')).toBe('');
      expect(await review.evaluate(node => {
        const bounds = node.getBoundingClientRect();
        return bounds.top >= 0 && bounds.bottom <= innerHeight;
      })).toBe(true);
      expect(await noOverflow(page)).toBe(true);
      expect(await current.evaluate(node => ({
        width: node.getBoundingClientRect().width,
        top: node.getBoundingClientRect().top + scrollY,
      }))).toEqual(initial);
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('dq-batch-review-title');
      expect(await page.evaluate(() => (window as unknown as { calls: unknown[] }).calls)).toEqual([]);
      await page.keyboard.press('Escape');
      expect(await current.getAttribute('inert')).toBeNull();
      expect(await button.evaluate(node => node === document.activeElement)).toBe(true);
    } finally { await page.close(); }
  });
});
