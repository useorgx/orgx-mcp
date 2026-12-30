import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

describe('social preview metadata', () => {
  const publicIndex = readFileSync(
    resolve(process.cwd(), 'public/index.html'),
    'utf8'
  );
  const walkthrough = readFileSync(
    resolve(process.cwd(), 'public/hope-ux.html'),
    'utf8'
  );
  const previewPage = readFileSync(
    resolve(process.cwd(), 'public/og-preview.html'),
    'utf8'
  );
  const renderScript = readFileSync(
    resolve(process.cwd(), 'scripts/render-social-preview.mjs'),
    'utf8'
  );

  it('points both share tags at the card, on every page that has them', () => {
    const url = 'https://mcp.useorgx.com/screenshots/orgx-mcp-share.jpg';
    for (const page of [publicIndex, walkthrough]) {
      expect(page).toMatch(new RegExp(`property="og:image"\\s+content="${url}"`));
      expect(page).toMatch(new RegExp(`name="twitter:image"\\s+content="${url}"`));
      expect(page).toContain('property="og:image:alt"');
    }
    expect(publicIndex).not.toContain('https://mcp.useorgx.com/control_tower.png');
  });

  it('says what the home page says and labels the example', () => {
    const headline = 'Switch agents. <span>Keep the thread.</span>';
    expect(previewPage).toContain(headline);
    expect(publicIndex).toContain('Switch agents. Keep the thread.');
    expect(previewPage).toContain('<span>Example</span>');
  });

  it('loads only files that ship with the site', () => {
    const missing = [...previewPage.matchAll(/(?:src="|url\(')(\/[^"']+)/g)]
      .map((match) => match[1])
      .filter((path) => !existsSync(resolve(process.cwd(), `public${path}`)));
    expect(missing).toEqual([]);
  });

  it('stays under the size WhatsApp will show', () => {
    for (const script of ['orgx-mcp-og.png', 'orgx-mcp-share.jpg']) {
      expect(renderScript).toContain(script);
    }
    expect(
      statSync(resolve(process.cwd(), 'public/screenshots/orgx-mcp-share.jpg')).size
    ).toBeLessThan(300_000);
  });
});
