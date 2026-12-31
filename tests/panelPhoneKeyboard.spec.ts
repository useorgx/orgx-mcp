import { installHostedWidgetFixtures, WIDGET_FIXTURE_ORIGIN } from './hostedWidgetFixtures';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * A phone's keyboard over the panel, the two ways a host can handle it: the
 * view is made shorter, or it stays the same height with the keyboard drawn
 * over it and the page is never told. Either way the field and its send button
 * must be readable, and a press must not move the page under the finger.
 */
const PHONE = { width: 402, height: 874 };
const KEYBOARD = 336;
const url = `${WIDGET_FIXTURE_ORIGIN}/widgets/orgx-panel.html?gallery=true&platform=mobile&host=chatgpt&display=fullscreen&safe=116,0,140,0`;
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
let browser: Browser;
beforeAll(async () => { browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) }); });
afterAll(async () => { await browser?.close(); });

async function open(state: string) {
  const ctx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, colorScheme: 'dark', reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await installHostedWidgetFixtures(page);
  await page.goto(`${url}&state=${state}`);
  await page.locator('.top.has-tabs').waitFor();
  await page.waitForTimeout(300);
  return { page, close: () => ctx.close() };
}
const box = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
/** A finger, not Playwright's tap(), which scrolls the page before it presses. */
const press = async (page: Page, sel: string) => { const b = (await page.locator(sel).first().boundingBox())!; await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
const y = (page: Page) => page.evaluate(() => window.scrollY);
const raise = async (page: Page, host: string) => { if (host === 'resizes the view') await page.setViewportSize({ width: PHONE.width, height: PHONE.height - KEYBOARD }); await page.waitForTimeout(900); };

describe.each(['resizes the view', 'draws the keyboard over it'])('when the host %s', (host) => {
  it('shows the send back note whole, keeps the field alive, and returns to the same place', async () => {
    const { page, close } = await open('attention');
    try {
      await page.evaluate(() => window.scrollTo(0, 60));
      await page.waitForTimeout(100);
      const before = await y(page);
      await press(page, '.pn-dock [data-action="sendback"]');
      await page.locator('.composer textarea').evaluate((el) => { (window as unknown as { __field: Element }).__field = el; });
      await raise(page, host);
      const head = (await box(page, '.top')).bottom;
      expect((await box(page, '.composer label[for^="reason-"]')).top).toBeGreaterThanOrEqual(head);
      expect((await box(page, '[data-action="submit-sendback"]')).bottom).toBeLessThanOrEqual(PHONE.height - KEYBOARD);
      // The same element: a repaint would have closed the keyboard.
      expect(await page.evaluate(() => (window as unknown as { __field: Element }).__field === document.activeElement)).toBe(true);
      const at = await y(page);
      await page.keyboard.type('Wait for QA');
      await page.waitForTimeout(150);
      expect(Math.abs((await y(page)) - at)).toBeLessThanOrEqual(1);
      await press(page, '[data-action="cancel-sendback"]');
      await page.setViewportSize(PHONE);
      await page.waitForTimeout(900);
      expect(Math.abs((await y(page)) - before)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.hasAttribute('data-typing'))).toBe(false);
    } finally { await close(); }
  }, 30000);

  it('sending the note leaves the decision where it was', async () => {
    const { page, close } = await open('attention');
    try {
      await press(page, '.pn-dock [data-action="sendback"]');
      await raise(page, host);
      await page.keyboard.type('Wait for QA');
      await press(page, '[data-action="submit-sendback"]');
      await page.setViewportSize(PHONE);
      await page.waitForTimeout(700);
      expect(await y(page)).toBeLessThanOrEqual(1);
    } finally { await close(); }
  }, 30000);

  it('sends back several from the top of the view, and a quick reason moves nothing', async () => {
    const { page, close } = await open('bulk-many');
    try {
      await press(page, '[data-action="bulk-group"]');
      await page.evaluate(() => window.scrollTo(0, 150));
      const list = await y(page);
      await press(page, '[data-action="bulk-sendback"]');
      await page.waitForTimeout(200);
      expect(await y(page)).toBe(0);
      const note = await box(page, '#bulk-note');
      await press(page, '[data-action="bulk-note-pick"]');
      await page.waitForTimeout(200);
      expect((await box(page, '#bulk-note')).top).toBeCloseTo(note.top, 0);
      await press(page, '#bulk-note');
      await raise(page, host);
      expect((await box(page, '.bulk-l')).top).toBeGreaterThanOrEqual((await box(page, '.top')).bottom);
      expect((await box(page, '#bulk-note')).bottom).toBeLessThanOrEqual(PHONE.height - KEYBOARD);
      await press(page, '[data-action="bulk-note-cancel"]');
      await page.setViewportSize(PHONE);
      await page.waitForTimeout(700);
      expect(Math.abs((await y(page)) - list)).toBeLessThanOrEqual(1);
    } finally { await close(); }
  }, 30000);
});

describe('a press on a phone', () => {
  it('keeps what was pressed under the finger', async () => {
    const { page, close } = await open('option-multiselect');
    try {
      const sel = '[data-action="toggle-option"]';
      await page.evaluate(() => window.scrollTo(0, 80));
      const before = (await box(page, sel)).top;
      await press(page, sel);
      await page.waitForTimeout(500);
      expect(Math.abs((await box(page, sel)).top - before)).toBeLessThanOrEqual(1);
    } finally { await close(); }
  }, 30000);

  it('keeps the header the same height while a workspace opens', async () => {
    const a = await open('attention');
    const b = await open('switching');
    try {
      const h = async (p: Page) => { const r = await box(p, '.top'); return r.bottom - r.top; };
      expect(Math.abs((await h(a.page)) - (await h(b.page)))).toBeLessThanOrEqual(1);
    } finally { await a.close(); await b.close(); }
  }, 30000);
});
