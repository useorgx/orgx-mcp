// Operator-only stdio. Files and destination are fixed at process startup.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { budgets, compare, report, searchTypes, trace } from './metrics.mjs';
import { connect, publicRead, refresh, search } from './probe.mjs';
const [currentPath, basePath] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const current = read(currentPath);
const base = basePath ? read(basePath) : null;
const server = new McpServer({
  name: 'orgx-local-performance',
  version: '1.0.0',
});
const operation = z.enum(Object.keys(budgets));
const names = { operation };
const token = process.env.MCP_BENCHMARK_AUTH_TOKEN;
let session,
  previous = new Map(),
  revision = randomUUID();
function tool(name, description, inputSchema, handler) {
  server.registerTool(name, { description, inputSchema }, async (args) => {
    try {
      const result = await handler(args);
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'Unavailable or incomplete measurement. Check the configured inputs.',
          },
        ],
      };
    }
  });
}
tool(
  'orgx_get_performance',
  'Summarize the configured six-operation run.',
  {},
  () => report(current),
);
tool(
  'orgx_list_issues',
  'List budget misses, missing evidence and failures by operation.',
  {},
  () => report(current).filter((r) => r.issue),
);
tool(
  'orgx_get_trace',
  'Read one sanitized timing sample by zero-based index.',
  { ...names, index: z.number().int().nonnegative() },
  ({ operation, index }) => {
    const rows = current.samples[operation];
    if (!rows || index >= rows.length) throw Error();
    return trace(rows[index]);
  },
);
tool(
  'orgx_inspect_issue',
  'Return the slowest five samples and failed count for one operation.',
  names,
  ({ operation }) => {
    const summary = report(current).find((r) => r.name === operation);
    const slowest = (current.samples[operation] ?? [])
      .map((r, index) => ({ index, ...trace(r) }))
      .filter((r) => r.ms !== null)
      .sort((a, b) => b.ms - a.ms)
      .slice(0, 5);
    return { summary, slowest };
  },
);
if (base) {
  const comparison = () => compare(base, current);
  tool(
    'orgx_compare_releases',
    'Compare runs of the same client and workload.',
    {},
    comparison,
  );
  tool(
    'orgx_verify_fix',
    'Check sample coverage, errors, p95 regression and budget for one operation.',
    names,
    ({ operation }) => comparison().find((r) => r.name === operation),
  );
}
tool(
  'orgx_get_service_health',
  'Probe both public health endpoints now.',
  {},
  async () => Promise.all(['health', 'api'].map((name) => publicRead(name, 1))),
);
const client = async () => {
  session ??= connect(token).catch((e) => {
    session = undefined;
    throw e;
  });
  return (await session).client;
};
tool(
  'orgx_reproduce_issue',
  'Run one fixed read-only production probe. Authenticated probes require an operator token.',
  names,
  async ({ operation }) =>
    searchTypes.includes(operation)
      ? (await search(await client(), operation)).sample
      : publicRead(operation, 1),
);
if (token)
  tool(
    'orgx_refresh_context',
    'Read the top five initiatives, tasks and artifacts. Send the last page revision for a delta. Leaving the page does not imply deletion.',
    { since: z.string().uuid().optional() },
    async ({ since }) => {
      const start = revision;
      const full = since === undefined || since !== revision;
      const { hashes, delta } = await refresh(
        await client(),
        full ? new Map() : previous,
      );
      if (start !== revision) throw Error();
      previous = hashes;
      revision = randomUUID();
      return { revision, full, ...delta };
    },
  );
await server.connect(new StdioServerTransport());
