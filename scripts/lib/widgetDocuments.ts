import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MCP_APPS_SHARED_COMPONENT_PATHS, mcpAppsInlineAssetPath, resolveWidgetBaseUrl,
  rewriteWidgetHtmlAssetUrls, sanitizeMcpAppsHtml,
} from '../../src/widgetConfig';
import { formatPageScript, minifyInlineAsset } from './inlineAssets.mjs';

// Compact only page-specific classic scripts and styles at build time.
// Preserve JSON, modules, markup and already minified shared assets.
export function compactPageAssets(html: string) {
  return html
    .replace(/<(style|script)>([\s\S]*?)<\/\1>/gi, (_, tag: string, body: string) => {
      const script = tag.toLowerCase() === 'script';
      const compact = minifyInlineAsset(script ? 'page.js' : 'page.css', body);
      return `<${tag}>${script ? compact.replace(/<\/script/gi, '<\\/script') : compact}</${tag}>`;
    });
}

// Multiple tools can reference a single page. Link its scripts and styles
// explicitly on the existing CSP origin, in their original execution order.
// Leave short bootstraps, modules, JSON and attributed tags untouched.
export function buildClaudeWidgetHtml(
  html: string, base: string, version: string, file: string,
  emit?: (path: string, source: string) => void,
) {
  const page = sanitizeMcpAppsHtml(rewriteWidgetHtmlAssetUrls(html, base, version));
  const counts = { js: 0, css: 0 };
  return page.replace(/<(style|script)>([\s\S]*?)<\/\1>/gi, (tag, kind: string, body: string) => {
    if (body.length < 1024) return tag;
    const ext = kind.toLowerCase() === 'script' ? 'js' : 'css';
    const n = ++counts[ext];
    const path = `inline/pages/${file.replace(/\.html$/, '')}${n === 1 ? '' : '-' + n}.${ext}`;
    emit?.(path, ext === 'js' ? formatPageScript(body) : minifyInlineAsset(path, body));
    const url = new URL(path, base);
    url.searchParams.set('v', version);
    return ext === 'js' ? `<script src="${url}"></script>` : `<link rel="stylesheet" href="${url}">`;
  });
}

export function writeWidgetDocuments(root: string, version: string) {
  const output = join(root, 'inline/documents');
  mkdirSync(join(output, 'claude'), { recursive: true });
  mkdirSync(join(root, 'inline/pages'), { recursive: true });
  const base = resolveWidgetBaseUrl({});
  const read = (name: string) => readFileSync(join(root, name), 'utf8');
  const paths = ['shared/interaction-kit.css', 'shared/interaction-kit.js', ...MCP_APPS_SHARED_COMPONENT_PATHS];
  for (const file of readdirSync(root)) {
    if (!/^[a-z0-9-]+\.html$/.test(file) || file === 'index.html') continue;
    const html = read(file);
    const compact = buildClaudeWidgetHtml(html, base, version, file,
      (path, source) => writeFileSync(join(root, path), source));
    writeFileSync(join(output, 'claude', file + '.json'), JSON.stringify({
      version, file, base, text: compact, rewritten: true, faviconStripped: !compact.includes('rel="icon"'),
    }));
    const rewritten = rewriteWidgetHtmlAssetUrls(html, base);
    const sharedComponents = Object.fromEntries(paths.filter(path => rewritten.includes(path))
      .map(path => [path, read(mcpAppsInlineAssetPath(path))]));
    const text = sanitizeMcpAppsHtml(compactPageAssets(rewritten), {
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
