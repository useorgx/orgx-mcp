import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const origin = 'https://mcp.useorgx.com';
const endpoint = origin + '/mcp';
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE });
});
afterAll(async () => { await browser?.close(); });

async function openHome(javaScriptEnabled = true) {
  const page = await browser.newPage({
    javaScriptEnabled, reducedMotion: 'reduce', permissions: ['clipboard-write', 'clipboard-read'],
  });
  // Only the checked-in assets participate, never the live pixel or server.
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    return route.fulfill({ path: resolve('public', file) });
  });
  await page.goto(origin);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

async function copied(page: Page, id: string) {
  await page.locator(`[data-copy="${id}"]`).click();
  await page.waitForFunction(() => document.getElementById('feedback')?.textContent === 'Copied to clipboard');
  return page.evaluate(() => navigator.clipboard.readText());
}

describe('OrgX MCP home', () => {
  it('offers working client setup, keyboard navigation and exact copy values', async () => {
    const page = await openHome();
    try {
      expect(await copied(page, 'url')).toBe(endpoint);
      await page.click('#hero-connect-client-cta');
      expect(new URL(page.url()).hash).toBe('#connect');
      expect(await page.locator('#chatgpt a').getAttribute('href')).toMatch(/^https:\/\/chatgpt\.com\/plugins\//);
      await page.focus('#btn-chatgpt');
      await page.keyboard.press('ArrowRight');
      expect(await page.locator('#btn-claude').getAttribute('aria-selected')).toBe('true');
      expect(await copied(page, 'claude-url')).toBe(endpoint);
      await page.click('#btn-claude-code');
      expect(await copied(page, 'claude-command')).toBe('claude mcp add --transport http orgx ' + endpoint);
      await page.click('#btn-codex');
      expect(await copied(page, 'codex-command')).toBe('codex mcp add orgx --url ' + endpoint);
      await page.click('#btn-cursor');
      const install = new URL((await page.locator('#cursor a').getAttribute('href'))!);
      expect(JSON.parse(Buffer.from(install.searchParams.get('config')!, 'base64').toString())).toEqual({ url: endpoint });
      await page.click('#cursor summary');
      expect(JSON.parse(await copied(page, 'cursor-json'))).toEqual({ mcpServers: { orgx: { url: endpoint } } });
      await page.click('#btn-other');
      expect(await copied(page, 'remote-url')).toBe(endpoint);
      expect(await page.getByRole('tabpanel').count()).toBe(1);
    } finally { await page.close(); }
  });

  it('keeps the example in sync, accepts narrow screens and recovers from blocked clipboard writes', async () => {
    const page = await openHome();
    try {
      for (const width of [320, 390, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 780 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      }
      for (const [id, from, to] of [['next','codex','openai'], ['next','openai','claude'], ['next','claude','codex'], ['prev','openai','claude']]) {
        await page.click('#' + id);
        expect(await page.locator('.record article:visible').getAttribute('data-from')).toBe(from);
        expect(await page.locator('#to').getAttribute('src')).toBe('/home/' + to + '.svg');
      }
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
      await page.click('[data-copy="workspace-prompt"]');
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(await page.textContent('#workspace-prompt'));
      expect(await page.textContent('#feedback')).toContain('Text selected');
    } finally { await page.close(); }
  });

  it('retains all instructions and prompts with scripting disabled', async () => {
    const page = await openHome(false);
    try {
      expect(await page.locator('.panel:visible').count()).toBe(6);
      expect(await page.locator('.prompts p:visible').count()).toBe(3);
      expect(await page.locator('button:visible').count()).toBe(0);
      expect(await page.textContent('#url')).toBe(endpoint);
    } finally { await page.close(); }
  });
});
