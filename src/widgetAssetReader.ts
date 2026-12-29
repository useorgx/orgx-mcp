import { WIDGET_BUILD_VERSION } from './generated/widgetBuildInfo';
import {
  MCP_APPS_SHARED_COMPONENT_PATHS, resolveWidgetBaseUrl,
  mcpAppsInlineAssetPath,
} from './widgetConfig';

/** Resource reads must finish before the host gives up opening the widget. */
export const WIDGET_RESOURCE_TIMEOUT_MS = 5_000;
const ASSET_CONCURRENCY = 6;

// Only successful static binding assets are reusable. Never retain streams,
// in-flight promises, public HTTP responses or authenticated API fallbacks.
const staticAssets = new WeakMap<object, Map<string, string>>();
const MAX_CHARS = 2_000_000;

export interface WidgetAssetText {
  status: number;
  ok: boolean;
  text: string;
}

async function readText(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel(signal.reason).catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  let text = '';
  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
    }
    if (signal.aborted) throw signal.reason;
    return text + decoder.decode();
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}

/**
 * One deadline includes response bodies and all shared assets. The ASSETS
 * binding avoids sending every resource dependency back through the public
 * edge; deployments without the binding retain the public-asset path.
 */
export function createWidgetAssetReader(
  assets: Pick<Fetcher, 'fetch'> | undefined,
  baseUrl: string,
  timeoutMs = WIDGET_RESOURCE_TIMEOUT_MS
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`Widget resource loading timed out after ${timeoutMs}ms`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  async function readResponse(
    load: (signal: AbortSignal) => Promise<Response>
  ): Promise<WidgetAssetText> {
    return Promise.race([
      (async () => {
        if (controller.signal.aborted) {
          throw controller.signal.reason;
        }
        const response = await load(controller.signal);
        // Consume the body inside the deadline, rather than timing only headers.
        const text = response.ok ? await readText(response, controller.signal) : '';
        if (!response.ok) void response.body?.cancel().catch(() => {});
        return { status: response.status, ok: response.ok, text };
      })(),
      deadline,
    ]);
  }

  async function readAsset(path: string, accept: string) {
    if (controller.signal.aborted) throw controller.signal.reason;
    const url = new URL(path, baseUrl);
    const key = JSON.stringify([url.href, accept]);
    const cache = assets && (staticAssets.get(assets) ?? new Map<string, string>());
    if (assets && cache) staticAssets.set(assets, cache);
    const cached = cache?.get(key);
    if (cached !== undefined) return { status: 200, ok: true, text: cached };
    const result = await readResponse((signal) => {
      const request = new Request(url, {
        headers: { accept },
        signal,
      });
      return assets ? assets.fetch(request) : fetch(request);
    });
    if (cache && result.status === 200 && result.text && result.text.length + key.length <= MAX_CHARS) {
      cache.set(key, result.text);
      let size = 0;
      for (const [k, v] of cache) size += k.length + v.length;
      for (const [k, v] of cache) {
        if (size <= MAX_CHARS && cache.size <= 64) break;
        cache.delete(k);
        size -= k.length + v.length;
      }
    }
    return result;
  }

  async function readInlineAsset(path: string): Promise<string | null> {
    const accept = path.endsWith('.css')
      ? 'text/css,*/*'
      : 'text/javascript,application/javascript,*/*';
    for (const candidate of [mcpAppsInlineAssetPath(path), path]) {
      const response = await readAsset(candidate, accept);
      if (response.ok) return response.text;
    }
    return null;
  }

  async function readInlineAssets(html: string) {
    const paths = [
      'shared/interaction-kit.css',
      'shared/interaction-kit.js',
      ...MCP_APPS_SHARED_COMPONENT_PATHS,
    ].filter((path) => html.includes(path));
    const result: Record<string, string | null> = {};
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(ASSET_CONCURRENCY, paths.length) }, async () => {
      while (next < paths.length) {
        const path = paths[next++];
        try {
          result[path] = await readInlineAsset(path);
        } catch {
          result[path] = null;
        }
      }
    }));
    if (controller.signal.aborted) {
      throw new Error('Widget resource loading timed out');
    }
    return result;
  }

  // Only use the deployment's static binding and exact current production
  // version. Legacy, preview and missing documents use normal assembly.
  async function readDocument(file: string, query: string, format: 'inline' | 'claude' = 'inline') {
    if (!assets || baseUrl !== resolveWidgetBaseUrl({}) ||
        query !== `?v=${WIDGET_BUILD_VERSION}` || !/^[a-z0-9-]+\.html$/.test(file)) return null;
    try {
      const directory = format === 'claude' ? 'inline/documents/claude/' : 'inline/documents/';
      const result = await readAsset(directory + file + '.json', 'application/json');
      if (result.status !== 200) return null;
      const doc = JSON.parse(result.text);
      if (doc?.version !== WIDGET_BUILD_VERSION || doc.file !== file || doc.base !== baseUrl ||
          typeof doc.text !== 'string' || !doc.text) return null;
      return { text: doc.text as string, rewritten: doc.rewritten === true,
        kit: doc.kit === true, faviconStripped: doc.faviconStripped === true };
    } catch {
      return null;
    }
  }

  return {
    readAsset,
    readDocument,
    readResponse,
    readInlineAssets,
    dispose: () => clearTimeout(timer),
  };
}
