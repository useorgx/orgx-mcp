import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync('public/widgets/search-results.html', 'utf8');
const runtime = readFileSync('public/widgets/shared/widget-runtime.js', 'utf8');
// The widget also loads the shared icon set for its result rows.
const icons = readFileSync('public/widgets/shared/orgx-icons.js', 'utf8') + '\n;' + readFileSync('public/widgets/shared/disclosure.js', 'utf8') + '\n;' + readFileSync('public/widgets/shared/saved-memory.js', 'utf8');
const payload = { query: 'launch', results: [{ id: 'i-1', title: 'Launch plan', type: 'initiative' }] };
let dom: JSDOM;
function boot(toolOutput: unknown, metadata?: unknown, callTool = vi.fn()) {
  dom = new JSDOM(html, { url: 'https://mcp.useorgx.com/widgets/search-results.html', runScripts: 'outside-only' });
  Object.assign(dom.window, { openai: { toolOutput, toolResponseMetadata: metadata, callTool, setWidgetHeight: vi.fn() }, fetch: vi.fn().mockResolvedValue({ ok: true }) });
  dom.window.eval(runtime);
    dom.window.eval(icons);
  for (const script of dom.window.document.querySelectorAll('script:not([src])')) dom.window.eval(script.textContent!);
  return dom.window as unknown as Window & { loadMoreResults(): Promise<void> };
}
function update(toolOutput: unknown) {
  (dom.window as any).openai.toolOutput = toolOutput;
  dom.window.dispatchEvent(new dom.window.CustomEvent('openai:set_globals', { detail: { globals: { toolOutput } } }));
}
const text = () => dom.window.document.getElementById('content')!.textContent!;
describe('search delivery through the real ChatGPT widget', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { dom?.window.close(); vi.useRealTimers(); });
  it('opens a project and a nested task result at their own records', async () => {
    boot({ results: [
      { id: 'p-1', type: 'project', title: 'Release project' },
      { type: 'task', entity: { id: 't-1', title: 'Release task' } },
      { id: 'memory-1', entity_type: 'decision', entity_id: 'd-1', title: 'Release decision' },
    ] });
    const openExternal = vi.fn();
    (dom.window as any).openai.openExternal = openExternal;
    await vi.advanceTimersByTimeAsync(250);
    for (const path of ['/projects/p-1', '/tasks/t-1', '/decisions/d-1']) {
      const anchor = dom.window.document.querySelector(`a[href="https://useorgx.com${path}"]`) as HTMLAnchorElement;
      expect(anchor, path).not.toBeNull();
      anchor.click();
      expect(openExternal).toHaveBeenLastCalledWith({ href: `https://useorgx.com${path}` });
    }
    expect(openExternal).toHaveBeenCalledTimes(3);
  });
  it.each([
    payload,
    { structuredContent: payload },
    { ok: true, summary: 'One match', data: payload },
    { structuredContent: { ok: true, data: payload } },
    { result: { structuredContent: payload } },
    { output: { ok: true, data: payload } },
    { content: [{ type: 'text', text: 'One match' }, { type: 'text', text: JSON.stringify(payload) }] },
    JSON.stringify(payload),
    { query: 'launch', results_by_type: { initiatives: payload.results } },
  ])('renders a completed response without the screenshot failure: %j', async (output) => {
    boot(output);
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
    expect(text()).not.toContain('Search unavailable');
  });
  it('does not settle on partial globals and recovers when results arrive', async () => {
    boot({ query: 'launch' });
    await vi.advanceTimersByTimeAsync(250);
    expect(dom.window.document.querySelector('.search-skeleton')).not.toBeNull();
    update({ ok: true, data: payload });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
    update({ query: 'launch' });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
  });
  it.each(['A summary without rows', undefined])('recovers from widget-only metadata when output is %j', async (output) => {
    boot(output, { 'orgx/searchPayload': payload });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
  });
  it('uses metadata when it arrives after partial host globals', async () => {
    boot({ query: 'launch' });
    (dom.window as any).openai.toolResponseMetadata = { 'orgx/searchPayload': payload };
    dom.window.dispatchEvent(new dom.window.CustomEvent('openai:set_globals', { detail: { globals: { toolResponseMetadata: (dom.window as any).openai.toolResponseMetadata } } }));
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
  });
  it('keeps the globals path working while the SDK handshake never completes', async () => {
    dom = new JSDOM(html, { url: 'https://mcp.useorgx.com/widgets/search-results.html', runScripts: 'outside-only' });
    Object.defineProperty(dom.window, 'parent', { value: {} });
    Object.assign(dom.window, {
      openai: { toolOutput: payload, setWidgetHeight: vi.fn() },
      McpApps: { App: class { connect() { return new Promise(() => {}); } } },
    });
    dom.window.eval(runtime);
    dom.window.eval(icons);
    for (const script of dom.window.document.querySelectorAll('script:not([src])')) dom.window.eval(script.textContent!);
    await vi.advanceTimersByTimeAsync(12_100);
    expect(text()).toContain('Launch plan');
    expect(text()).not.toContain('Search unavailable');
  });
  it('renders a result delivered only by the MCP Apps SDK while globals are incomplete', async () => {
    dom = new JSDOM(html, { url: 'https://mcp.useorgx.com/widgets/search-results.html', runScripts: 'outside-only' });
    let app: any;
    Object.defineProperty(dom.window, 'parent', { value: {} });
    Object.assign(dom.window, {
      openai: { toolOutput: { query: 'launch' }, setWidgetHeight: vi.fn() },
      McpApps: { App: class {
        constructor() { app = this; }
        connect() { return Promise.resolve(); }
        getHostContext() { return {}; }
      } },
    });
    dom.window.eval(runtime);
    dom.window.eval(icons);
    for (const script of dom.window.document.querySelectorAll('script:not([src])')) dom.window.eval(script.textContent!);
    app.ontoolresult({ structuredContent: { ok: true, data: payload } });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
  });
  it('can retry through ChatGPT while the SDK handshake is stalled', async () => {
    dom = new JSDOM(html, { url: 'https://mcp.useorgx.com/widgets/search-results.html', runScripts: 'outside-only' });
    const callTool = vi.fn().mockResolvedValue({ structuredContent: payload });
    Object.defineProperty(dom.window, 'parent', { value: {} });
    Object.assign(dom.window, {
      openai: { toolOutput: { query: 'launch' }, toolInput: { type: 'initiative', limit: 1 }, callTool, setWidgetHeight: vi.fn() },
      McpApps: { App: class { connect() { return new Promise(() => {}); } } },
    });
    dom.window.eval(runtime);
    dom.window.eval(icons);
    for (const script of dom.window.document.querySelectorAll('script:not([src])')) dom.window.eval(script.textContent!);
    await vi.advanceTimersByTimeAsync(12_100);
    await (dom.window as any).retrySearch();
    expect(callTool).toHaveBeenCalledWith('orgx_search', { type: 'initiative', limit: 1 });
    expect(text()).toContain('Launch plan');
  });
  it('removes markdown and UUID noise from display while keeping the original destination', async () => {
    const id = 'ff966794-695b-42eb-a5b7-111111111111';
    boot({ results: [{ id, title: '## **Execute task ' + id + '**', type: 'task' }] });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Execute linked task');
    expect(text()).not.toContain(id);
    expect(text()).not.toContain('**');
    expect(dom.window.document.querySelector('.result-card')?.getAttribute('href')).toContain(id);
    expect(dom.window.document.querySelector('.sr-hd ox-glyph[kind="question"]')).toBeNull();
    expect(dom.window.document.querySelector('.sr-help-btn')!.getAttribute('aria-label')).toBe('How search works');
  });
  it('offers scoped browsing from the same recovery data seen by the model', async () => {
    const args = { type: 'task', status: 'approved', workspace_id: 'ws', initiative_id: 'init', created_from: '2026-10-01T00:00:00Z', limit: 10 };
    const callTool = vi.fn().mockResolvedValue({ structuredContent: { results: [{ title: 'Scoped task', type: 'task' }] } });
    boot(undefined, { 'orgx/searchPayload': { results: [], search_guidance: {
      message: 'No records matched this page and its filters.', hint: 'Browse the same filters without query.', next_call: { tool: 'orgx_search', args },
    } } }, callTool);
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Browse same filters');
    await (dom.window as any).browseSearchScope();
    expect(callTool).toHaveBeenCalledWith('orgx_search', args);
    expect(text()).toContain('Scoped task');
  });
  it('starts a new filtered search with inclusive ISO bounds and resets pagination', async () => {
    const callTool = vi.fn().mockResolvedValue({ structuredContent: { results: [{ title: 'Filtered task', type: 'task' }] } });
    boot({ results: [{ title: 'Old task', type: 'task' }] }, undefined, callTool);
    (dom.window as any).openai.toolInput = { query: 'launch', type: 'initiative', cursor: 'old-page', offset: 2, limit: 1 };
    await vi.advanceTimersByTimeAsync(250);
    const form = dom.window.document.querySelector('form')!;
    (form.elements.namedItem('type') as HTMLSelectElement).value = 'task';
    (form.elements.namedItem('from') as HTMLInputElement).value = '2026-10-02T09:00';
    (form.elements.namedItem('to') as HTMLInputElement).value = '2026-10-02T09:00';
    await (dom.window as any).applySearchFilters({ preventDefault() {}, currentTarget: form });
    expect(callTool).toHaveBeenCalledWith('orgx_search', { query: 'launch', type: 'task', limit: 1,
      created_from: new Date('2026-10-02T09:00').toISOString(), created_to: new Date('2026-10-02T09:00').toISOString() });
    expect(text()).toContain('Filtered task'); expect(text()).not.toContain('Old task');
  });
  it('clears dates while preserving the type required for browsing', async () => {
    const callTool = vi.fn().mockResolvedValue({ structuredContent: payload });
    boot(payload, undefined, callTool);
    (dom.window as any).openai.toolInput = { type: 'initiative', limit: 1, created_from: '2026-10-01T00:00Z' };
    await vi.advanceTimersByTimeAsync(250);
    (dom.window as any).clearSearchFilters();
    await vi.advanceTimersByTimeAsync(250);
    expect(callTool).toHaveBeenCalledWith('orgx_search', { type: 'initiative', limit: 1 });
  });
  it('preserves loaded results when the filtered request fails', async () => {
    const callTool = vi.fn().mockRejectedValue(new Error('transport unavailable'));
    boot(payload, undefined, callTool); (dom.window as any).openai.toolInput = { query: 'launch' };
    await vi.advanceTimersByTimeAsync(250);
    const form = dom.window.document.querySelector('form')!;
    await (dom.window as any).applySearchFilters({ preventDefault() {}, currentTarget: form });
    expect(text()).toContain('Launch plan'); expect(text()).toContain('previous results are still shown');
  });
  it('retries the original request after a delivery timeout and renders the recovered result', async () => {
    const callTool = vi.fn().mockResolvedValue({ structuredContent: payload });
    boot({ query: 'launch' }, undefined, callTool);
    (dom.window as any).openai.toolInput = { type: 'initiative', limit: 1 };
    await vi.advanceTimersByTimeAsync(12_100);
    expect(text()).toContain('Retry search');
    expect(text()).not.toContain('Couldn’t reach OrgX');
    await (dom.window as any).retrySearch();
    expect(callTool).toHaveBeenCalledWith('orgx_search', { type: 'initiative', limit: 1 });
    expect(text()).toContain('Launch plan');
  });
  it('reports a genuinely incomplete response once, then recovers', async () => {
    boot({ query: 'launch' }, { 'orgx/widgetDiagnostics': { endpoint: 'https://mcp.useorgx.com/telemetry/search-widget', grant: 'scoped-grant' } });
    await vi.advanceTimersByTimeAsync(12_100);
    expect(text()).toContain('Search unavailable');
    expect(text()).not.toContain('No results on this page');
    const fetchMock = (dom.window as any).fetch;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ grant: 'scoped-grant', code: 'incomplete_response', protocol: 'chatgpt' });
    expect(fetchMock.mock.calls[0][1].body).not.toContain('launch');
    update(payload);
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
  });
  it('shows a real failure rather than stale metadata or an empty success', async () => {
    boot({ structuredContent: { ok: false, error: { message: 'Search backend timed out' } } }, { 'orgx/searchPayload': payload });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Search backend timed out');
    expect(text()).not.toContain('Launch plan');
  });
  it('never shows a raw code, provider JSON or database message as the failure', async () => {
    for (const raw of ['vector_search_failed', 'relation "public.memory_chunks" does not exist', '{"type":"error","request_id":"req_011Cf7pMT843cbh1sJJG2PXq"}']) {
      boot({ structuredContent: { ok: false, error: { code: 'upstream_unavailable', message: raw } } }, { 'orgx/searchPayload': payload });
      await vi.advanceTimersByTimeAsync(250);
      expect(text()).not.toContain(raw);
      expect(text()).not.toContain('upstream_unavailable');
      expect(text()).toContain('Search unavailable');
      expect(text()).not.toContain('Reason:');
    }
  });
  it('accepts empty search results and recommendation/history responses containing query', async () => {
    boot({ query: 'launch', results: [] });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('No results on this page');
    update({ query: 'launch', recommendations: [{ label: 'Approve launch', entityType: 'decision' }] });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Approve launch');
    update({ query: 'launch', decisions: [{ title: 'Launch approved' }] });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch approved');
  });
  it('unwraps paginated responses and preserves rows on failure', async () => {
    const callTool = vi.fn().mockResolvedValueOnce({ ok: true, data: { results: [{ title: 'Second page', type: 'task' }] } }).mockRejectedValueOnce(new Error('offline'));
    const win = boot({ ...payload, pagination: { has_more: true }, next_call: { tool: 'orgx_search', args: { type: 'initiative', offset: 1 } } }, undefined, callTool);
    await vi.advanceTimersByTimeAsync(250);
    await win.loadMoreResults();
    expect(text()).toContain('Second page');
    await win.loadMoreResults();
    expect(text()).toContain('Second page');
    expect(text()).toContain('current results are preserved');
  });
});

// Live QA (ChatGPT, 2026-10-02): one call rendered "Search unavailable — The
// search results did not arrive in this card" while the same search worked
// elsewhere. The card started a fixed 12 s deadline when the iframe booted and
// only heard results through events. A host that mounts the card while the
// search is still running, or updates window.openai without an event the card
// hears, turned a healthy search into that failure.
describe('search delivery races (C5)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { dom?.window.close(); vi.useRealTimers(); });
  it('renders a result the host published without an event the card heard', async () => {
    boot(null);
    (dom.window as any).openai.toolInput = { query: 'launch' };
    await vi.advanceTimersByTimeAsync(250);
    expect(dom.window.document.querySelector('.search-skeleton')).not.toBeNull();
    (dom.window as any).openai.toolOutput = { structuredContent: payload };
    await vi.advanceTimersByTimeAsync(1_300);
    expect(text()).toContain('Launch plan');
    expect(text()).not.toContain('Search unavailable');
  });
  it('recovers widget-only metadata that arrived without an event', async () => {
    boot({ query: 'launch' });
    (dom.window as any).openai.toolResponseMetadata = { 'orgx/searchPayload': payload };
    await vi.advanceTimersByTimeAsync(1_300);
    expect(text()).toContain('Launch plan');
  });
  it('keeps searching while the call is still in flight past the first deadline', async () => {
    boot(null);
    (dom.window as any).openai.toolInput = { query: 'launch' };
    await vi.advanceTimersByTimeAsync(20_000);
    expect(text()).not.toContain('Search unavailable');
    const footer = dom.window.document.querySelector('.search-skeleton ox-footer')!;
    expect(footer.getAttribute('heading')).toBe('Still searching');
    update(payload);
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
  });
  it('gives up on a search that never returns, with a retry', async () => {
    boot(null);
    (dom.window as any).openai.toolInput = { query: 'launch' };
    await vi.advanceTimersByTimeAsync(59_000);
    expect(text()).not.toContain('Search unavailable');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(text()).toContain('Search unavailable');
    expect(text()).toContain('Retry search');
  });
  it('still reports a delivered but incomplete response at the first deadline', async () => {
    boot({ query: 'launch' });
    (dom.window as any).openai.toolInput = { query: 'launch' };
    await vi.advanceTimersByTimeAsync(12_100);
    expect(text()).toContain('Search unavailable');
  });
});

describe('search results read consistently (C6, C8)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { dom?.window.close(); vi.useRealTimers(); });
  const rows = Array.from({ length: 20 }, (_, i) => ({
    id: `r-${i}`, title: i === 0 ? 'Exact title' : `Record ${i}`, type: 'artifact', score: i === 0 ? 0.05 : 0.02,
  }));
  it('shows no raw relevance scores', async () => {
    boot({ query: 'Exact title', results: rows });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Exact title');
    expect(text()).not.toMatch(/\d+% match/);
  });
  it('agrees on one count in the header, the range and the footer', async () => {
    boot({ query: 'Exact title', results: rows, pagination: { has_more: true }, next_call: { tool: 'orgx_search', args: { type: 'artifact', offset: 20 } } });
    await vi.advanceTimersByTimeAsync(250);
    const doc = dom.window.document;
    expect(doc.querySelector('.sr-count')!.textContent).toBe('20+ results');
    expect(doc.querySelector('.page-range')!.textContent).toBe('1–5 of 20+');
    expect(doc.querySelector('ox-footer')!.getAttribute('heading')).toBe('20 loaded');
    expect(doc.querySelector('.sr-more')!.textContent).toBe('Load more results');
    expect(text()).not.toContain('of 20 loaded');
  });
  it('makes filters a real control with presets, and help a small header button', async () => {
    boot({ query: 'Exact title', results: rows });
    await vi.advanceTimersByTimeAsync(250);
    const doc = dom.window.document;
    const toggle = doc.querySelector('.sr-filter-toggle')!;
    expect(toggle.textContent!.trim()).toBe('Search filters');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(doc.getElementById(toggle.getAttribute('aria-controls')!)!.hidden).toBe(true);
    const presets = Array.from(doc.querySelectorAll('input[name="range"]')).map((input) => (input as HTMLInputElement).value);
    expect(presets).toEqual(['any', '1', '7', '30', 'custom']);
    // Custom dates stay out of sight until Custom is chosen.
    expect((doc.querySelector('.sr-custom') as HTMLElement).hidden).toBe(true);
    const help = doc.querySelector('.sr-help-btn')!;
    expect(help.closest('.sr-hd')).not.toBeNull();
    expect(help.getAttribute('aria-expanded')).toBe('false');
    // The counts footer said the header's count again; it is gone.
    expect(doc.querySelector('ox-footer')).toBeNull();
    expect(html).toMatch(/\.sr-field select, \.sr-field input\[type="datetime-local"\] \{[^}]*appearance: none;[^}]*background-color: var\(--ox-well-bg\)/);
  });

  it('starts a filtered search from a created-date preset', async () => {
    const callTool = vi.fn().mockResolvedValue({ structuredContent: { results: [{ title: 'Recent task', type: 'task' }] } });
    boot({ results: [{ title: 'Old task', type: 'task' }] }, undefined, callTool);
    (dom.window as any).openai.toolInput = { query: 'launch' };
    await vi.advanceTimersByTimeAsync(250);
    const form = dom.window.document.querySelector('.sr-filter-panel form') as HTMLFormElement;
    (form.querySelector('input[name="range"][value="7"]') as HTMLInputElement).checked = true;
    const before = Date.now();
    await (dom.window as any).applySearchFilters({ preventDefault() {}, currentTarget: form });
    const args = callTool.mock.calls[0][1];
    expect(args.query).toBe('launch');
    expect(args.created_to).toBeUndefined();
    const from = Date.parse(args.created_from);
    expect(before - from).toBeGreaterThanOrEqual(7 * 86_400_000 - 120_000);
    expect(before - from).toBeLessThanOrEqual(7 * 86_400_000 + 120_000);
    expect(text()).toContain('Recent task');
    expect(text()).toContain('Past week');
  });
});

describe('search filters, guidance and paging recover cleanly', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { dom?.window.close(); vi.useRealTimers(); });
  it('drops collection-only filters when the type is cleared, so the mixed search is accepted', async () => {
    const callTool = vi.fn().mockResolvedValue({ structuredContent: payload });
    boot({ results: [{ title: 'A', type: 'task' }] }, undefined, callTool);
    (dom.window as any).openai.toolInput = { query: 'launch', type: 'task', status: 'active', initiative_id: 'init', fields: ['title'], limit: 5 };
    await vi.advanceTimersByTimeAsync(250);
    await (dom.window as any).clearSearchFilters();
    expect(callTool).toHaveBeenCalledWith('orgx_search', { query: 'launch', limit: 5 });
  });
  it('keeps collection filters while a type is still chosen', async () => {
    const callTool = vi.fn().mockResolvedValue({ structuredContent: payload });
    boot({ results: [{ title: 'A', type: 'task' }] }, undefined, callTool);
    (dom.window as any).openai.toolInput = { query: 'launch', type: 'task', status: 'active' };
    await vi.advanceTimersByTimeAsync(250);
    const form = dom.window.document.querySelector('.sr-filter-panel form') as HTMLFormElement;
    await (dom.window as any).applySearchFilters({ preventDefault() {}, currentTarget: form });
    expect(callTool).toHaveBeenCalledWith('orgx_search', { query: 'launch', type: 'task', status: 'active' });
  });
  it('shows the no-results hint and Browse when only the metadata copy carries guidance', async () => {
    const empty = { type: 'task', search_mode: 'typed_collection', query: 'x', count: 0, results: [], pagination: { has_more: false }, next_call: null };
    const args = { type: 'task', limit: 10 };
    boot(empty, { 'orgx/searchPayload': { ...empty, search_guidance: {
      message: 'No records matched this page and its filters.', hint: 'Browse the same filters without query.', next_call: { tool: 'orgx_search', args },
    } } });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Browse the same filters without query.');
    expect(text()).toContain('Browse same filters');
  });
  it('clears a failed Load more once a new search lands', async () => {
    const callTool = vi.fn().mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ structuredContent: { results: [{ title: 'Filtered', type: 'decision' }] } });
    const win = boot({ query: 'q', type: 'task', results: [{ title: 'A', type: 'task' }], pagination: { has_more: true },
      next_call: { tool: 'orgx_search', args: { query: 'q', type: 'task', offset: 1 } } }, undefined, callTool);
    (dom.window as any).openai.toolInput = { query: 'q', type: 'task' };
    await vi.advanceTimersByTimeAsync(250);
    await win.loadMoreResults();
    expect(text()).toContain('More results could not be loaded');
    const form = dom.window.document.querySelector('.sr-filter-panel form') as HTMLFormElement;
    (form.elements.namedItem('type') as HTMLSelectElement).value = 'decision';
    await (dom.window as any).applySearchFilters({ preventDefault() {}, currentTarget: form });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Filtered');
    expect(text()).not.toContain('More results could not be loaded');
    expect(dom.window.document.querySelector('ox-footer[state="failed"]')).toBeNull();
  });
  it('filters a search that arrived through MCP Apps tool input, without window.openai', async () => {
    dom = new JSDOM(html, { url: 'https://mcp.useorgx.com/widgets/search-results.html', runScripts: 'outside-only' });
    let app: any;
    const callServerTool = vi.fn().mockResolvedValue({ structuredContent: { results: [{ title: 'Filtered task', type: 'task' }] } });
    Object.defineProperty(dom.window, 'parent', { value: {} });
    Object.assign(dom.window, {
      fetch: vi.fn().mockResolvedValue({ ok: true }),
      McpApps: { App: class {
        constructor() { app = this; }
        connect() { return Promise.resolve(); }
        getHostContext() { return {}; }
        callServerTool(params: unknown) { return callServerTool(params); }
      } },
    });
    dom.window.eval(runtime);
    dom.window.eval(icons);
    for (const script of dom.window.document.querySelectorAll('script:not([src])')) dom.window.eval(script.textContent!);
    app.ontoolinput({ arguments: { query: 'launch', type: 'initiative', limit: 3 } });
    app.ontoolresult({ structuredContent: payload });
    await vi.advanceTimersByTimeAsync(250);
    expect(text()).toContain('Launch plan');
    expect((dom.window as any).OrgXWidgetRuntime.getToolInput()).toEqual({ query: 'launch', type: 'initiative', limit: 3 });
    const form = dom.window.document.querySelector('.sr-filter-panel form') as HTMLFormElement;
    (form.elements.namedItem('type') as HTMLSelectElement).value = 'task';
    await (dom.window as any).applySearchFilters({ preventDefault() {}, currentTarget: form });
    expect(callServerTool).toHaveBeenCalledWith({ name: 'orgx_search', arguments: { query: 'launch', type: 'task', limit: 3 } });
    expect(text()).toContain('Filtered task');
  });
});
