import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { searchTypes, trace } from './metrics.mjs';
export async function publicRead(name, id) {
  const url = {
    health: 'https://mcp.useorgx.com/health',
    discovery: 'https://mcp.useorgx.com/public',
    api: 'https://useorgx.com/api/health',
  }[name];
  const start = performance.now();
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    ...(name === 'discovery'
      ? {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list' }),
        }
      : {}),
  });
  const body = await response.text();
  const data = name === 'health' ? null : JSON.parse(body);
  const valid =
    name === 'health'
      ? body.trim() === 'ok'
      : name === 'discovery'
        ? data.id === id &&
          !data.error &&
          Array.isArray(data.result?.tools) &&
          data.result.tools.length > 0
        : data.status === 'healthy';
  if (!response.ok || !valid) throw Error('Invalid probe response');
  return {
    ms: Math.round(performance.now() - start),
    ...(name === 'api' && /^[0-9a-f]{7,40}$/.test(data.version)
      ? { revision: data.version }
      : {}),
  };
}
export async function connect(token) {
  if (!token) throw Error('No benchmark token configured');
  const client = new Client({ name: 'orgx-latency', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL('https://mcp.useorgx.com/mcp'),
    {
      requestInit: {
        headers: { authorization: 'Bearer ' + token },
        redirect: 'error',
      },
    },
  );
  const start = performance.now();
  try {
    await client.connect(transport, { timeout: 15000 });
    return { client, setup_ms: Math.round(performance.now() - start) };
  } catch {
    await client.close().catch(() => {});
    throw Error('MCP setup failed');
  }
}
export async function search(client, type) {
  if (!searchTypes.includes(type)) throw Error('Unsupported probe');
  const start = performance.now();
  const result = await client.callTool(
    {
      name: 'orgx_search',
      arguments: { type, limit: 5, fields: ['id', 'title'] },
    },
    undefined,
    { timeout: 30000 },
  );
  const data = result.structuredContent;
  if (
    result.isError ||
    data?.degraded ||
    data?.type !== type ||
    data.count !== 5 ||
    !Array.isArray(data.results) ||
    data.results.length !== 5 ||
    data.results.some((row) => typeof row?.id !== 'string' || !row.id) ||
    new Set(data.results.map((row) => row.id)).size !== 5
  )
    throw Error('Incomplete search');
  return {
    sample: trace({
      ...result._meta?.['orgx/performance'],
      trace_id: result._meta?.['orgx/diagnostics']?.trace_id,
      ms: Math.round(performance.now() - start),
    }),
    rows: data.results.map(({ id, title }) => ({ id, title })),
  };
}
// Keep only hashes between reads. Always reauthorize each page, including unchanged results.
export async function refresh(client, previous = new Map()) {
  const pages = await Promise.all(
    searchTypes.map((type) => search(client, type)),
  );
  const hashes = new Map(),
    changed = [],
    order = [];
  pages.forEach(({ rows }, i) =>
    rows.forEach((row) => {
      const key = searchTypes[i] + '/' + row.id;
      const hash = createHash('sha256')
        .update(JSON.stringify(row))
        .digest('hex');
      hashes.set(key, hash);
      order.push(key);
      if (previous.get(key) !== hash)
        changed.push({ type: searchTypes[i], ...row });
    }),
  );
  return {
    hashes,
    delta: {
      changed,
      order,
      left_page: [...previous.keys()].filter((k) => !hashes.has(k)),
    },
  };
}
