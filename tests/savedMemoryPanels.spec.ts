/**
 * What a person told any of their apps, as the two cards show it: the sentence
 * first, and the app it came from beside it. Boots the real cards with the
 * scripts their own pages name.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareSearchResult } from '../src/searchResultDelivery';

const ROOT = resolve(process.cwd(), 'public/widgets');
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const DAY = 24 * 60;
const HOURS = {
  id: 'fact:wednesday_hours', type: 'fact', title: 'Wednesday closing time', summary: 'We close at 4:15 PM on Wednesdays.',
  status: 'confirmed', saved_by: 'Claude', created_at: ago(30), relevance_score: 1,
};
const PRICES = { id: 'rule:prices', type: 'rule', title: 'Nobody changes our prices without asking me.', summary: null, saved_by: 'ChatGPT', created_at: null };
const TASK = { id: '11111111-1111-4111-8111-111111111111', type: 'task', title: 'Print the door sign', status: 'active' };
const DECISION = { id: '11111111-1111-4111-8111-111111111112', type: 'decision', title: 'Approve the new door sign', status: 'pending' };
/** What OrgX sends when nothing matched well: a line each, closest first. */
const LINES = [
  'Shipping day: We ship on Fridays. (not confirmed)',
  'Rule about the price list: Nobody changes our prices without asking me.',
  'Offer: Hand-poured candles, boxed by the dozen.',
  'Voice: Short and plain. (not confirmed)',
];

let dom: JSDOM;
async function boot(card: 'search-results' | 'workspace-map', openai: Record<string, unknown>) {
  dom = new JSDOM(readFileSync(resolve(ROOT, `${card}.html`), 'utf8'), { url: `https://mcp.useorgx.com/widgets/${card}.html`, runScripts: 'outside-only' });
  Object.assign(dom.window, { openai: { callTool: vi.fn(), setWidgetHeight: vi.fn(), ...openai }, fetch: vi.fn().mockResolvedValue({ ok: true }) });
  for (const script of dom.window.document.querySelectorAll('script')) {
    const src = script.getAttribute('src');
    if (src && /mcp-apps-sdk/.test(src)) continue;
    dom.window.eval(src ? readFileSync(resolve(ROOT, src), 'utf8') : script.textContent!);
  }
  await vi.advanceTimersByTimeAsync(300);
  return dom.window.document;
}
const text = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
/** Each row as it reads: the sentence, the app and when, and the line under it. */
const rows = (scope: ParentNode) => [...scope.querySelectorAll('.sm-row')].map((row) =>
  [text(row.querySelector('.sm-says')), [...row.querySelectorAll('.sm-from > *')].map(text).join(' · '), text(row.querySelector('.sm-under'))]);

beforeEach(() => vi.useFakeTimers());
afterEach(() => { dom?.window.close(); vi.useRealTimers(); });

describe('the search card', () => {
  /** The answer as the connector delivers it, with the card's own copy beside the published one. */
  const deliver = (results: unknown[], extra: Record<string, unknown> = {}, alsoSaved?: Record<string, unknown>) => {
    const structuredContent = { type: 'all', search_mode: 'mixed_relevance', query: 'closing time', count: results.length, results, pagination: { has_more: false }, next_call: null, ...extra };
    const sent = prepareSearchResult('orgx_search', {
      structuredContent, content: [], ...(alsoSaved ? { _meta: { 'orgx/searchPayload': { also_saved: alsoSaved } } } : {}),
    } as { structuredContent: unknown; content: unknown[]; _meta?: Record<string, unknown> }, undefined, { query: 'closing time' });
    expect(JSON.stringify(sent.structuredContent)).not.toContain('also_saved');
    return { toolInput: { query: 'closing time' }, toolOutput: sent.structuredContent, toolResponseMetadata: sent._meta };
  };

  it('answers with the saved fact, who was told, and that the person confirmed it', async () => {
    const doc = await boot('search-results', deliver([HOURS]));
    expect(rows(doc)).toEqual([['We close at 4:15 PM on Wednesdays.', 'from Claude · 30m ago', 'Wednesday closing time · confirmed by you']]);
    expect(text(doc.getElementById('content'))).toContain('1 saved');
    expect(text(doc.getElementById('content'))).not.toContain('fact:wednesday_hours');
    expect(doc.querySelector('ox-footer')?.getAttribute('heading')).toBe('Shared with every connected app');
  });

  it('keeps the work records one tap down, and says when one waits for a decision', async () => {
    const doc = await boot('search-results', deliver([HOURS, PRICES, TASK, DECISION]));
    expect(rows(doc)).toHaveLength(2);
    const fold = doc.querySelector('.sr-fold')!;
    expect(text(fold.querySelector('.ox-more__btn'))).toContain('2 work records also match');
    expect(text(fold.querySelector('.ox-more__btn'))).toContain('1 needs your decision');
    expect(text(fold)).toContain('Print the door sign');
  });

  it('shows what is saved when nothing uses the words of the question', async () => {
    const doc = await boot('search-results', deliver([], { query: 'opening hours' }, { total: 2, shown: ['Wednesday closing time: We close at 4:15 PM on Wednesdays.'], items: [HOURS, PRICES] }));
    expect(text(doc.querySelector('.sr-near'))).toBe('No close match. This is what you have saved:');
    expect(rows(doc)).toHaveLength(2);
    expect(text(doc.getElementById('content'))).not.toContain('No results');
  });

  it('reads a plain line as the sentence and what it is about', async () => {
    const doc = await boot('search-results', deliver([], {}, { total: 3, shown: LINES.slice(0, 2).concat('Just a sentence') }));
    expect(rows(doc)).toEqual([
      ['We ship on Fridays.', '', 'Shipping day'],
      ['Nobody changes our prices without asking me.', '', 'Rule about the price list'],
      ['Just a sentence', '', ''],
    ]);
  });

  describe('when no saved line holds most of the words an app searched with', () => {
    const padded = { query: 'When do we ship? shipping schedule release cadence' };
    /** The card in the order it reads: saved sentences and work titles that are in view, not folded away. */
    const inView = (doc: Document) => [...doc.querySelectorAll('.sm-says, .result-card .r-title')]
      .filter((node) => !node.closest('.ox-more__body, [hidden]')).map(text);

    it('puts the line that holds a word of the question first, and keeps the work in view under it', async () => {
      const doc = await boot('search-results', deliver([TASK], padded, { total: 4, shown: LINES }));
      expect(inView(doc)).toEqual(['We ship on Fridays.', 'Print the door sign']);
      expect(text(doc.querySelector('.sr-count'))).toBe('1 saved · 1 result');
      const fold = doc.querySelector('.sr-fold .ox-more__btn');
      expect(text(fold)).toContain('What else you have saved');
      expect(text(fold)).toContain('not a close match');
      expect(text(doc.querySelector('.sr-fold'))).not.toContain('We ship on Fridays.');
    });

    it('never says that there is no close match when a line leads', async () => {
      const doc = await boot('search-results', deliver([], padded, { total: 4, shown: LINES }));
      expect(doc.querySelector('.sr-near')).toBeNull();
      expect(inView(doc)).toEqual(['We ship on Fridays.']);
      expect(text(doc.querySelector('.sr-count'))).toBe('1 saved');
      expect(text(doc.querySelector('.sr-fold .ox-more__btn'))).toContain('What else you have saved');
    });

    it.each([
      ['shipped orders last month', ['We ship on Fridays.']],
      ['price update for wholesale buyers', ['Nobody changes our prices without asking me.']],
      ['quarterly tax filing', []],
      ['what do we do and where are they', []],
    ])('reads “%s” by its telling words', async (query, first) => {
      const doc = await boot('search-results', deliver([TASK], { query }, { total: 4, shown: LINES }));
      expect(inView(doc)).toEqual([...first, 'Print the door sign']);
    });

    it('does not count a word that most of the saved lines hold', async () => {
      const shown = ['Shop name: Corner shop', 'Shop address: The shop is at 12 Mill Lane.', 'Shop owner: Sam runs the shop.', 'Shipping day: We ship on Fridays.'];
      const doc = await boot('search-results', deliver([TASK], { query: 'shop opening party list' }, { total: 4, shown }));
      expect(inView(doc)).toEqual(['Print the door sign']);
    });

    it('still says who was told when OrgX sends whole records', async () => {
      const ships = { id: 'fact:shipping_day', type: 'fact', title: 'Shipping day', summary: 'We ship on Fridays.', status: 'unconfirmed', saved_by: 'ChatGPT', created_at: ago(5) };
      const doc = await boot('search-results', deliver([TASK], padded, { total: 2, shown: [], items: [HOURS, ships] }));
      expect(rows(doc)[0]).toEqual(['We ship on Fridays.', 'from ChatGPT · 5m ago', 'Shipping day']);
    });
  });

  it('leads with the work when only the work matches, and offers what is saved under it', async () => {
    const doc = await boot('search-results', deliver([TASK], { query: 'door sign' }, { total: 1, shown: [], items: [HOURS] }));
    expect(text(doc.getElementById('content'))).toContain('Print the door sign');
    expect(text(doc.querySelector('.sr-fold .ox-more__btn'))).toContain('What you have saved');
  });

  it('still says that nothing was found when nothing is saved either', async () => {
    const doc = await boot('search-results', deliver([]));
    expect(rows(doc)).toEqual([]);
    expect(text(doc.getElementById('content'))).toContain('No results on this page');
  });

  it('says that a search did not finish beside the fact it did find', async () => {
    const doc = await boot('search-results', deliver([HOURS], { complete: false, retrieval: { status: 'partial', unavailable_sources: ['keyword'] } }));
    expect(rows(doc)).toHaveLength(1);
    expect(doc.querySelector('ox-footer')?.getAttribute('heading')).toBe('Some sources didn’t answer');
  });

  it('prints a saved sentence as text, whatever is in it', async () => {
    const doc = await boot('search-results', deliver([{ ...HOURS, summary: '<img src=x onerror="alert(1)"> closed', saved_by: '<b>App</b>' }]));
    expect(doc.querySelector('.sm-row img')).toBeNull();
    expect(rows(doc)[0]![0]).toBe('<img src=x onerror="alert(1)"> closed');
    expect(rows(doc)[0]![1]).toContain('from <b>App</b>');
  });
});

describe('the workspace card', () => {
  const workspace = { id: '55555555-5555-4555-8555-555555555555', name: 'Corner shop' };
  const fact = (n: number, more: Record<string, unknown> = {}) => ({ key: `fact_${n}`, label: `Fact ${n}`, text: `Sentence ${n}.`, saved_by: n % 2 ? 'Claude' : 'ChatGPT', updated_at: ago((10 - n) * DAY), confirmed: false, ...more });
  const read = (memory: unknown) => boot('workspace-map', { toolOutput: { workspace, initiative: null, memory } });

  it('shows what every connected app shares, newest first, and which app was told', async () => {
    const doc = await read({ facts: [fact(1), fact(3, { replaced: { text: 'Sentence 2.' } })], facts_total: 2, rules: [{ key: 'prices', statement: PRICES.title, saved_by: 'Gemini' }], rules_total: 1 });
    expect(text(doc.querySelector('h1'))).toBe('Shared with every connected app');
    expect(text(doc.querySelector('.wm-meta'))).toBe('2 facts and 1 rule, saved from Claude and Gemini');
    expect(rows(doc)).toEqual([
      ['Sentence 3.', expect.stringMatching(/^from Claude · \S/), 'Fact 3 · was “Sentence 2.”'],
      ['Sentence 1.', expect.stringMatching(/^from Claude · \S/), 'Fact 1'],
      [PRICES.title, 'from Gemini', 'Rule'],
    ]);
    expect(text(doc.querySelector('.wm-hint'))).toBe('To change one, tell any connected app.');
  });

  it('folds a long list and says how many are not in it', async () => {
    const doc = await read({ facts: Array.from({ length: 9 }, (_, i) => fact(i + 1)), facts_total: 40, rules: [], rules_total: 0 });
    expect(text(doc.querySelector('.ox-more__btn'))).toContain('Show 4 more');
    expect(text(doc.querySelector('.wm-hint'))).toBe('31 more are saved. Ask this chat for the rest. To change one, tell any connected app.');
  });

  it('says how to start when nothing is saved', async () => {
    const doc = await read({ facts: [], facts_total: 0, rules: [], rules_total: 0 });
    expect(text(doc.querySelector('h1'))).toBe('Nothing saved here yet.');
    expect(doc.querySelectorAll('.sm-row')).toHaveLength(0);
  });

  it('stays the plain workspace card when the read carries no memory', async () => {
    const doc = await read(undefined);
    expect(text(doc.getElementById('content'))).toContain('This is the connected workspace');
  });
});
