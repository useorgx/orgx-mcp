import { readFileSync } from 'node:fs';
import { budgets, compare, report, searchTypes } from './metrics.mjs';
import { connect, publicRead, search } from './probe.mjs';
const [mode = 'public', a, b] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
if (mode === 'compare') {
  const rows = compare(read(a), read(b));
  console.log(JSON.stringify(rows, null, 2));
  if (rows.some((r) => r.verdict !== 'within budget')) process.exitCode = 1;
} else if (mode === 'report') {
  const rows = report(read(a));
  console.table(rows);
  if (process.env.GITHUB_ACTIONS)
    for (const row of rows) {
      if (row.issue)
        console.log(
          '::warning::' +
            row.name +
            ' ' +
            row.issue +
            ' (p95 ms ' +
            (row.p95 ?? 'unavailable') +
            ')',
        );
    }
} else {
  if (!['public', 'all'].includes(mode))
    throw Error('Use public, all, report FILE or compare BEFORE AFTER');
  const iterations = Number(a ?? 10);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100)
    throw Error('Invalid sample count');
  const run = {
    client: mode === 'all' ? 'sdk-session' : 'public',
    workload: 'typed-five-v1',
    started: new Date().toISOString(),
    samples: {},
    first: {},
  };
  const session =
    mode === 'all' ? await connect(process.env.MCP_BENCHMARK_AUTH_TOKEN) : null;
  if (session) {
    run.setup_ms = session.setup_ms;
    run.worker_version = session.client.getServerVersion()?.version;
  }
  try {
    for (const name of Object.keys(budgets)) {
      if (searchTypes.includes(name) && !session) continue;
      const rows = (run.samples[name] = []);
      for (let i = 0; i <= iterations; i++) {
        let sample = null;
        try {
          sample = searchTypes.includes(name)
            ? (await search(session.client, name)).sample
            : await publicRead(name, i + 1);
        } catch {
          process.exitCode = 1;
        }
        if (i === 0) run.first[name] = sample;
        else rows.push(sample);
      }
    }
  } finally {
    await session?.client.close();
  }
  console.log(JSON.stringify(run, null, 2));
}
