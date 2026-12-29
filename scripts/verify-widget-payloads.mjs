import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright';

// Real tool-shaped payloads, independent of the gallery's demo fixtures.
const origin = 'http://widget-payload.test';
const root = resolve('public');
const output = resolve('artifacts/widget-payloads');
mkdirSync(output, { recursive: true });
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch(!existsSync(chromium.executablePath()) && existsSync(chrome) ? { executablePath: chrome } : {});
let checks = 0;
try {
  for (const width of [1440, 375]) {
    for (const theme of ['dark', 'light']) {
      const planning = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      const firstStep = 'Define the first workstream and its task, including the acceptance check.';
      await setup(planning, {
        initiative_id: 'weekly-launch', name: 'Weekly launch review', status: 'planning',
        lifecycle_stage: 'planning', progress_pct: 0, health_score: 0,
        workstreams: [], milestones: [], tasks: [], next_steps: [firstStep],
      }, theme);
      await planning.goto(`${origin}/widgets/initiative-pulse.html?resource=true&theme=${theme}`);
      await planning.getByText('No workstreams, milestones, or tasks recorded.', { exact: true }).waitFor();
      await planning.getByText(firstStep, { exact: true }).first().waitFor();
      assert.equal(await planning.locator('.pulse-health, .pulse-progress-value').count(), 0);
      assert.ok(await planning.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await planning.screenshot({ path: `${output}/initiative-planning-${theme}-${width}.png`, fullPage: true });
      await planning.close(); checks++;
      for (const { action, allowed } of [{ action: 'estimate' }, { action: 'guard', allowed: false }, { action: 'guard', allowed: true }, { action: 'route' }]) {
        const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
        await setup(page, { _action: action, allowed, initiative_name: 'Launch', estimate: { recommended_model: 'standard', estimated_cost_usd: 0.02 } }, theme);
        await page.goto(`${origin}/widgets/task-spawned.html?resource=true&theme=${theme}`);
        // The kit-built card: its receipt rows sit one tap down, in Details.
        await openDetails(page);
        await assertPreflight(page, allowed === false);
        await page.screenshot({ path: `${output}/${action}${allowed === true ? '-allowed' : ''}-${theme}-${width}.png`, fullPage: true });
        await page.close(); checks++;
      }
      for (const populated of [false, true]) {
        const partial = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
        await setup(partial, { type: 'all', query: 'release proof', complete: false, degraded: true,
          retrieval: { status: 'partial', unavailable_sources: ['keyword'] },
          message: 'The OrgX keyword search did not finish. More records may be on file.',
          results: populated ? [{ id: 'proof-1', type: 'artifact', title: 'Example proof' }] : [] }, theme);
        await partial.goto(`${origin}/widgets/search-results.html?resource=true&theme=${theme}`);
        await partial.locator('#search-availability').waitFor();
        const text = await renderedText(partial.locator('#content'));
        assert.doesNotMatch(text, /Nothing in OrgX matches|No results on this page/);
        assert.match(text, populated ? /Example proof/ : /Search incomplete/);
        assert.ok(await partial.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await partial.screenshot({ path: `${output}/search-partial-${populated ? 'populated' : 'empty'}-${theme}-${width}.png`, fullPage: true });
        await partial.getByRole('button', { name: 'Retry search', exact: true }).click();
        await partial.getByText('Recovered proof', { exact: true }).waitFor();
        assert.equal(await partial.locator('#search-availability, #orgx-data-availability').count(), 0);
        assert.equal(await partial.locator('.result-card').count(), 1);
        await partial.close(); checks++;
      }
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
      await setup(page, { type: 'task', query: 'campaign', pagination: { has_more: true }, next_call: { tool: 'orgx_search', args: { type: 'task', offset: 8 } }, results: Array.from({ length: 8 }, (_, i) => ({ id: `task-${i}`, name: `Campaign ${i}`, snippet: '', description: i === 0 ? '## Your Assignment **Goal:** Produce a [campaign](https://example.com).' : undefined })) }, theme);
      await page.goto(`${origin}/widgets/search-results.html?resource=true&theme=${theme}`);
      await page.locator('.result-card').first().waitFor();
      const text = await page.locator('#content').innerText();
      assert.match(text, /Your Assignment Goal: Produce a campaign/);
      assert.doesNotMatch(text, /##|\*\*|Recently updated|Just now|No excerpt available/);
      assert.match(await page.locator('.result-card').first().getAttribute('href'), /\/tasks\/task-0$/); // the task page (OrgXLinks.task)
      assert.match(text, /Campaign 0/);
      await page.getByRole('button', { name: 'Next', exact: true }).click();
      assert.doesNotMatch(await page.locator('.result-list').innerText(), /Campaign 0/);
      await page.getByRole('button', { name: 'Previous', exact: true }).click();
      assert.match(await page.locator('.result-list').innerText(), /Campaign 0/);
      await page.getByRole('button', { name: 'Load more results', exact: true }).click();
      await page.getByRole('alert').waitFor();
      assert.match(await page.locator('.result-list').innerText(), /Campaign 0/);
      await page.getByRole('button', { name: 'Load more results', exact: true }).click();
      await page.getByText('Campaign 8', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Load more results', exact: true }).count(), 0);
      await page.screenshot({ path: `${output}/search-${theme}-${width}.png`, fullPage: true });
      await page.close(); checks++;
    }
  }
  // Execution evidence must fail the preflight contract even when its title
  // claims that nothing started. These are local host fixtures, not tool calls.
  for (const status of ['queued', 'in_progress']) {
    const page = await browser.newPage({ viewport: { width: 375, height: 900 }, reducedMotion: 'reduce' });
    await setup(page, { _action: 'spawn', title: 'Nothing was started', agent_name: 'Engineering', workspace_name: 'Contract fixture', run_id: 'contract-started-run', status }, 'dark');
    await page.goto(`${origin}/widgets/task-spawned.html?resource=true&theme=dark`);
    await openDetails(page);
    assert.match(await renderedText(page.locator('#content')), /Nothing was started/);
    await assert.rejects(() => assertPreflight(page), /preflight card state/);
    await page.close(); checks++;
  }
  {
    const page = await browser.newPage({ viewport: { width: 375, height: 900 }, reducedMotion: 'reduce' });
    await setup(page, { _action: 'estimate', estimate: { estimated_cost_usd: 0.02 } }, 'dark');
    await page.goto(`${origin}/widgets/task-spawned.html?resource=true&theme=dark`);
    await openDetails(page);
    await assertPreflight(page);
    await page.locator('#dispatchFooter').evaluate(footer => footer.setAttribute('state', 'queued'));
    await assert.rejects(() => assertPreflight(page), /preflight footer state/); checks++;
    await page.locator('#dispatchFooter').evaluate(footer => footer.setAttribute('state', 'caught-up'));
    await page.evaluate(async () => { try { await window.openai.callTool('orgx_spawn', {}); } catch {} });
    await assert.rejects(() => assertPreflight(page), /preflight host effects/); checks++;
    await page.evaluate(() => { window.__payloadEffects = []; window.openai.openExternal({ href: 'https://useorgx.com/runs/contract-negative' }); });
    await assert.rejects(() => assertPreflight(page), /preflight host effects/); checks++;
    await page.evaluate(() => { window.__payloadEffects = []; });
    await assertPreflight(page);
    const footer = page.locator('#dispatchFooter');
    const attributes = await footer.evaluate(host => Array.from(host.attributes, attribute => [attribute.name, attribute.value]));
    await footer.evaluate(host => {
      if (!host.shadowRoot) throw new Error('Footer shadow root is unavailable to the contract');
      host.shadowRoot.replaceChildren();
    });
    assert.deepEqual(await footer.evaluate(host => Array.from(host.attributes, attribute => [attribute.name, attribute.value])), attributes);
    await assert.rejects(() => assertPreflight(page), /preflight visible heading/); checks++;
    await page.close();
  }
  for (const width of [1440, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
    await setup(page, null, 'dark');
    await page.goto(`${origin}/widgets/scaffolded-initiative.html?demo=true&theme=dark`);
    const toggle = page.locator('[data-toggle-all]');
    await toggle.waitFor();
    assert.equal(await page.locator('.node-toggle[aria-expanded="true"]').count(), 0);
    await toggle.click();
    assert.ok(await page.locator('.node-toggle[aria-expanded="true"]').count() > 0);
    await toggle.click();
    assert.equal(await page.locator('.node-toggle[aria-expanded="true"]').count(), 0);
    await page.goto(`${origin}/widgets/agent-status.html?demo=true&theme=dark`);
    await page.locator('[data-agent-tab]').first().waitFor();
    const nextAgent = page.locator('[data-agent-tab]').nth(1);
    const nextAgentId = await nextAgent.getAttribute('data-agent-tab');
    const nextAgentName = await nextAgent.locator('.switcher-name').innerText();
    await nextAgent.click();
    const selectedAgent = page.locator('[data-agent-tab][aria-pressed="true"]');
    assert.equal(await selectedAgent.count(), 1);
    assert.equal(await selectedAgent.getAttribute('data-agent-tab'), nextAgentId);
    // The pressed row names the agent; the panel carries that name for screen readers and does not print it twice.
    assert.ok((await page.locator('#agent-command-panel').getAttribute('aria-label')).includes(nextAgentName));
    await page.locator('[data-action="toggle-details"]').click();
    assert.equal(await page.locator('[data-action="toggle-details"]').getAttribute('aria-expanded'), 'true');
    await page.goto(`${origin}/widgets/morning-brief.html?demo=true&theme=dark`);
    await page.locator('#trigger-output').click();
    assert.equal(await page.locator('#trigger-output').getAttribute('aria-expanded'), 'true');
    await page.goto(`${origin}/widgets/entity-card.html?demo=true&theme=dark`);
    await page.locator('[data-ox-more]').first().click();
    await page.locator('.ec-proof').waitFor();
    await page.goto(`${origin}/widgets/work-ledger.html?demo=true&theme=dark`);
    await page.locator('.wl-stats').waitFor();
    await page.goto(`${origin}/widgets/plan-session-live.html?demo=true&theme=dark`);
    await page.locator('[data-lens="activity"]').click();
    assert.equal(await page.locator('[data-lens="activity"]').getAttribute('aria-selected'), 'true');
    await page.locator('[data-lens="plan"]').click();
    if (width === 375) await page.locator('[data-section-select]').selectOption('1');
    else await page.locator('[data-section-index="1"]').click();
    assert.match(await page.locator('[data-section-body]').innerText(), /Answer Room/);
    await page.goto(`${origin}/widgets/initiative-pulse.html?demo=true&theme=dark`);
    const needsYou = page.locator('.pulse-rail-button[data-panel-key="actions"]');
    assert.equal(await page.locator('ox-attention-line button').count(), 0);
    await needsYou.click();
    assert.equal(await needsYou.getAttribute('aria-expanded'), 'true');
    await page.close(); checks += 6;
  }
  console.log(`${checks} payload, no-dispatch negative-control, pagination, and disclosure cases passed`);
} finally { await browser.close(); }

// The card shows a name and one state; the run record opens from Details.
async function openDetails(page) {
  await page.locator('.wcard[data-state]').waitFor();
  const row = page.locator('.wcard[data-state] .rows ox-receipt-row').first();
  assert.equal(await row.isVisible(), false, 'the run record waits behind Details');
  await page.locator('.wcard [data-ox-more]').first().click();
  await row.waitFor();
}

async function assertPreflight(page, blocked = false) {
  assert.equal(await page.locator('.wcard').getAttribute('data-state'), blocked ? 'blocked' : 'preflight', 'preflight card state');
  const footer = page.locator('#dispatchFooter');
  assert.equal(await footer.getAttribute('state'), blocked ? 'rejected' : 'caught-up', 'preflight footer state');
  assert.equal(await footer.getAttribute('variant'), blocked ? 'confirms-in-orgx' : 'reads', 'preflight footer variant');
  assert.equal(await footer.getAttribute('heading'), 'Nothing started', 'preflight must explain that work has not started');
  assert.match(await renderedText(footer), /Nothing started/, 'preflight visible heading');
  assert.ok(!(await footer.getAttribute('action-label')) && !(await footer.getAttribute('primary-label')), 'preflight must not offer an execution action');
  assert.doesNotMatch(await renderedText(page.locator('#content')), /Queued|Routing pending|Sync time unavailable|Awaiting receipt ID|Open execution/i);
  assert.deepEqual(await page.evaluate(() => window.__payloadEffects), [], 'preflight host effects');
}

// What a reader sees: light DOM text plus the visible text inside the kit
// elements' shadow roots (chip labels, footer headings, receipt rows).
// innerText skips hidden text, such as the chip's reserved-width labels.
async function renderedText(locator) {
  return locator.evaluate(root => {
    const parts = [root.innerText];
    const visit = (element) => {
      if (element.tagName === 'STYLE' || element.tagName === 'SCRIPT') return;
      // display: contents has no box of its own; read its children instead.
      if (getComputedStyle(element).display === 'contents') {
        for (const node of element.childNodes) {
          if (node.nodeType === Node.TEXT_NODE) parts.push(node.textContent);
          else if (node instanceof HTMLElement) visit(node);
        }
        return;
      }
      // innerText of an unrendered element falls back to its raw text, so skip those.
      if (!element.checkVisibility({ visibilityProperty: true })) return;
      parts.push(element.innerText);
      readShadows(element);
    };
    const readShadows = (scope) => {
      // A locator can target the custom element itself, not only its parent.
      for (const host of [scope, ...scope.querySelectorAll('*')]) {
        if (!host.shadowRoot) continue;
        for (const child of host.shadowRoot.children) if (child instanceof HTMLElement) visit(child);
      }
    };
    readShadows(root);
    return parts.join('\n');
  });
}

async function setup(page, payload, theme) {
  await page.route(`${origin}/**`, async route => {
    const path = resolve(root, new URL(route.request().url()).pathname.slice(1));
    if (!path.startsWith(root + '/')) return route.fulfill({ status: 403 });
    if (!existsSync(path)) return route.fulfill({ status: 404 });
    await route.fulfill({ body: readFileSync(path), contentType: { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[extname(path)] || 'application/octet-stream' });
  });
  await page.addInitScript(({ payload, theme }) => {
    if (payload === null) return;
    let calls = 0;
    window.__payloadEffects = [];
    window.openai = { theme, toolOutput: payload, toolInput: { query: payload.query || 'release proof', limit: 5 }, setWidgetHeight() {}, openExternal: (...args) => window.__payloadEffects.push({ kind: 'openExternal', args }), callTool: async (name, args) => {
      window.__payloadEffects.push({ kind: 'callTool', name, args });
      if (name === 'orgx_search' && payload.complete === false) return { structuredContent: { type: 'all', complete: true, results: [{ id: 'recovered', title: 'Recovered proof', type: 'artifact' }], count: 1 } };
      if (name !== 'orgx_search' || args.offset !== 8) throw new Error('Unexpected continuation');
      if (++calls === 1) throw new Error('Temporary failure');
      return { structuredContent: { type: 'task', results: [{ id: 'task-8', name: 'Campaign 8' }], pagination: { has_more: false }, next_call: null } };
    } };
  }, { payload, theme });
}
