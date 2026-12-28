/**
 * Finds names, addresses and leftover secrets in text. Runs in a Cloudflare
 * container with no internet access, writes nothing to disk and never logs
 * text. Only the Worker in ../src can reach it. See ../README.md.
 *
 *   GET  /health    200 once both models are loaded, 503 before
 *   POST /v1/find   {"texts": [str]} -> {"spans": [{"label": str, "text": str}]}
 */
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { find } from './find.mjs';

const PORT = Number(process.env.PORT ?? 8080);
const MAX_BODY = 256 * 1024;

export function createFilterServer(load) {
  let ready = false;
  load().then(() => { ready = true; }, () => {});
  return createServer(async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (request.method === 'GET' && request.url === '/health') return send(ready ? 200 : 503, { ok: ready });
    if (request.method !== 'POST' || request.url !== '/v1/find') return send(404, { error: 'not found' });
    let texts;
    try {
      const parts = [];
      let size = 0;
      for await (const part of request) {
        size += part.length;
        if (size > MAX_BODY) return send(413, { error: 'too large' });
        parts.push(part);
      }
      ({ texts } = JSON.parse(Buffer.concat(parts).toString('utf8')));
    } catch {
      return send(400, { error: 'invalid JSON' });
    }
    if (!Array.isArray(texts) || texts.some((text) => typeof text !== 'string')) return send(400, { error: 'texts must be strings' });
    try {
      send(200, { spans: await find(texts, load) });
    } catch (error) {
      // The kind of error only. Never the text.
      console.error('privacy filter failed:', error?.name ?? 'error');
      send(500, { error: 'filter failed' });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { loadModels } = await import('./models.mjs');
  const loading = loadModels();
  loading.catch((error) => {
    console.error('models failed to load:', error?.message);
    process.exit(1);
  });
  createFilterServer(() => loading).listen(PORT, () => console.log(`privacy filter on ${PORT}`));
}
