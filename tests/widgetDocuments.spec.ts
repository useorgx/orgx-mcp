import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildClaudeWidgetHtml, compactPageAssets, writeWidgetDocuments } from '../scripts/lib/widgetDocuments';
import { WIDGET_BUILD_VERSION } from '../src/generated/widgetBuildInfo';
import { createWidgetAssetReader } from '../src/widgetAssetReader';
import { resolveWidgetBaseUrl, rewriteWidgetHtmlAssetUrls, sanitizeMcpAppsHtml } from '../src/widgetConfig';

const root = join(process.cwd(), 'public/widgets');
const base = resolveWidgetBaseUrl({});
const query = '?v=' + WIDGET_BUILD_VERSION;
const load = (req: Request) => new Response(readFileSync(join(root, new URL(req.url).pathname.slice('/widgets/'.length)), 'utf8'));

describe('production widget document delivery', () => {
  it('renders every widget byte-for-byte in one cold read and zero repeat reads', async () => {
    writeWidgetDocuments(root, WIDGET_BUILD_VERSION);
    for (const file of readdirSync(root).filter(f => f.endsWith('.html') && f !== 'index.html')) {
      const fetch = vi.fn(async (req: Request) => load(req));
      const binding = { fetch } as Pick<Fetcher, 'fetch'>;
      const packed = createWidgetAssetReader(binding, base);
      const legacy = createWidgetAssetReader({ fetch: async (req: Request) => load(req) } as Pick<Fetcher, 'fetch'>, base);
      try {
        const html = (await legacy.readAsset(file + query, 'text/html')).text;
        const rewritten = rewriteWidgetHtmlAssetUrls(html, base);
        const sharedComponents = await legacy.readInlineAssets(rewritten);
        const expected = sanitizeMcpAppsHtml(rewritten, {
          interactionKitCss: sharedComponents['shared/interaction-kit.css'],
          interactionKitJs: sharedComponents['shared/interaction-kit.js'],
          sharedComponents,
        });
        const compactExpected = compactPageAssets(expected);
        const doc = await packed.readDocument(file, query);
        expect(doc?.text === compactExpected, file).toBe(true);
        expect((await packed.readDocument(file, query))?.text === compactExpected, file).toBe(true);
        expect(Buffer.byteLength(doc!.text), file).toBeLessThanOrEqual(Buffer.byteLength(expected));
        expect(fetch).toHaveBeenCalledTimes(1);
        const compact = await packed.readDocument(file, query, 'claude');
        expect(compact?.text === buildClaudeWidgetHtml(html, base, WIDGET_BUILD_VERSION, file), file).toBe(true);
        expect(compact?.text).not.toContain('data-inline-asset=');
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        legacy.dispose();
        packed.dispose();
      }
    }
  });
  it('declines stale versions, wrong documents, and non-widget paths', async () => {
    const fetch = vi.fn(async () => Response.json({ file: 'other.html', version: WIDGET_BUILD_VERSION, base, text: 'other' }));
    const reader = createWidgetAssetReader({ fetch } as Pick<Fetcher, 'fetch'>, base);
    try {
      expect(await reader.readDocument('agent-status.html', '?v=old')).toBeNull();
      expect(await reader.readDocument('../agent-status.html', query)).toBeNull();
      expect(await reader.readDocument('agent-status.html', query)).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally { reader.dispose(); }
  });
});
