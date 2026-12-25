import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { compare, distribution, report, trace } from './metrics.mjs';
import { refresh, search } from './probe.mjs';

test('separate sparse samples, failed calls and tails', () => {
  assert.deepEqual(distribution([5, 1, null, NaN, 0, 9]), {
    median: 3,
    failures: 2,
    attempts: 6,
    p95: null,
    p99: null,
    max: 9,
  });
  assert.equal(
    distribution(Array.from({ length: 100 }, (_, i) => i + 1)).p99,
    99,
  );
  assert.equal(report({})[0].issue, 'missing');
});
test('release checks reject cross-client comparisons and false passes', () => {
  const run = (ms, n = 20) => ({
    client: 'sdk',
    workload: 'typed',
    samples: { health: Array.from({ length: n }, () => ({ ms })) },
  });
  assert.throws(() => compare(run(50), { ...run(40), client: 'connector' }));
  assert.equal(compare(run(50), run(40))[0].verdict, 'within budget');
  assert.equal(compare(run(50), run(40, 4))[0].verdict, 'unverified');
  assert.equal(compare(run(50), run(100))[0].verdict, 'regression');
  assert.equal(compare(run(50), run(null))[0].verdict, 'regression');
});
test('never subtract overlapping attempts or reflect raw payloads', () => {
  const input = {
    api_attempts: 2,
    api_upstream_wall_ms: 200,
    origin_total_ms: 100,
    origin_total_count: 1,
    secret: 'private',
  };
  assert.equal(trace(input).upstream_outside_origin_ms, null);
  assert.equal(
    trace({ ...input, api_attempts: 1 }).upstream_outside_origin_ms,
    100,
  );
  assert.ok(!JSON.stringify(trace(input)).includes('private'));
});
test('one session, three independent fresh reads, no stale fallback or stored bodies', async () => {
  let count = 0,
    changed = false;
  const client = {
    async callTool({ arguments: { type } }) {
      count++;
      return {
        structuredContent: {
          type,
          count: 5,
          results: Array.from({ length: 5 }, (_, i) => ({
            id: String(i + 1),
            title: changed && i === 0 ? 'new' : 'old',
            secret: 'private',
          })),
        },
      };
    },
  };
  const first = await refresh(client);
  assert.equal(first.delta.changed.length, 15);
  assert.ok(!JSON.stringify(first.delta).includes('private'));
  assert.equal((await refresh(client, first.hashes)).delta.changed.length, 0);
  changed = true;
  assert.equal((await refresh(client, first.hashes)).delta.changed.length, 3);
  assert.equal(count, 9);
  await assert.rejects(
    refresh({ callTool: async () => ({ isError: true }) }, first.hashes),
  );
  await assert.rejects(search(client, 'workspace'));
});
test('operator can inspect benchmark samples over stdio without credentials', async () => {
  const client = new Client({ name: 'test', version: '1' });
  const dir = mkdtempSync(tmpdir() + '/orgx-run-');
  const file = dir + '/run.json';
  writeFileSync(
    file,
    JSON.stringify({
      client: 'sdk',
      workload: 'typed',
      samples: { artifact: [null, null, { ms: 1200 }] },
    }),
  );
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['scripts/latency/server.mjs', file, file],
        env: {},
      }),
    );
    const { tools } = await client.listTools();
    assert.equal(tools.length, 8);
    const call = async (name, args) =>
      JSON.parse(
        (await client.callTool({ name, arguments: args })).content[0].text,
      );
    assert.equal(
      (await call('orgx_get_trace', { operation: 'artifact', index: 2 })).ms,
      1200,
    );
    assert.equal(
      (await call('orgx_verify_fix', { operation: 'task' })).verdict,
      'unverified',
    );
    assert.equal((await call('orgx_get_performance', {})).length, 6);
  } finally {
    await client.close();
    unlinkSync(file);
    rmdirSync(dir);
  }
});
