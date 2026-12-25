import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MCP_APPS_SHARED_COMPONENT_PATHS, mcpAppsInlineAssetPath, resolveWidgetBaseUrl,
  rewriteWidgetHtmlAssetUrls, sanitizeMcpAppsHtml,
} from '../../src/widgetConfig';

export function writeWidgetDocuments(root: string, version: string) {
  const output = join(root, 'inline/documents');
  mkdirSync(output, { recursive: true });
  const base = resolveWidgetBaseUrl({});
  const read = (name: string) => readFileSync(join(root, name), 'utf8');
  const paths = ['shared/interaction-kit.css', 'shared/interaction-kit.js', ...MCP_APPS_SHARED_COMPONENT_PATHS];
  for (const file of readdirSync(root)) {
    if (!/^[a-z0-9-]+\.html$/.test(file) || file === 'index.html') continue;
    const html = read(file);
    const rewritten = rewriteWidgetHtmlAssetUrls(html, base);
    const sharedComponents = Object.fromEntries(paths.filter(path => rewritten.includes(path))
      .map(path => [path, read(mcpAppsInlineAssetPath(path))]));
    const text = sanitizeMcpAppsHtml(rewritten, {
      interactionKitCss: sharedComponents['shared/interaction-kit.css'],
      interactionKitJs: sharedComponents['shared/interaction-kit.js'],
      sharedComponents,
    });
    writeFileSync(join(output, file + '.json'), JSON.stringify({
      version, file, base, text, rewritten: rewritten !== html,
      faviconStripped: text !== rewritten && !text.includes('rel="icon"'),
      kit: text.includes('data-inline-asset="interaction-kit.css"') || text.includes('data-inline-asset="interaction-kit.js"'),
    }));
  }
}
