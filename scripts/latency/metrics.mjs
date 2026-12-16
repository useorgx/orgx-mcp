export const budgets = Object.freeze({
  health: 75,
  discovery: 100,
  api: 200,
  initiative: 300,
  task: 300,
  artifact: 300,
});
export const searchTypes = ['initiative', 'task', 'artifact'];
export function distribution(values) {
  const sorted = values
    .filter((v) => Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);
  const n = sorted.length;
  const quantile = (q) => sorted[Math.ceil(n * q) - 1] ?? null;
  return {
    attempts: values.length,
    failures: values.length - n,
    median: n
      ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2
      : null,
    p95: n >= 20 ? quantile(0.95) : null,
    p99: n >= 100 ? quantile(0.99) : null,
    max: quantile(1),
  };
}
export function report(run) {
  return Object.entries(budgets).map(([name, budget]) => {
    const rows = run.samples?.[name] ?? [];
    const stats = distribution(rows.map((row) => row?.ms));
    const issue = stats.failures
      ? 'failed'
      : !stats.attempts
        ? 'missing'
        : stats.p95 === null
          ? stats.max > budget
            ? 'slow sample'
            : 'insufficient'
          : stats.p95 > budget
            ? 'over budget'
            : null;
    return { name, budget, ...stats, issue };
  });
}
export function compare(before, after) {
  if (
    !before?.client ||
    before.client !== after.client ||
    !before.workload ||
    before.workload !== after.workload
  )
    throw Error('Unmatched client or workload');
  const previous = report(before);
  const mixed = [before, after].some(
    (run) =>
      new Set((run.samples.api ?? []).map((x) => x?.revision).filter(Boolean))
        .size > 1,
  );
  return report(after).map((row, i) => {
    const base = previous[i];
    const medianChangeMs =
      row.median === null || base.median === null
        ? null
        : row.median - base.median;
    const regression =
      row.failures > 0 ||
      (base.p95 !== null &&
        row.p95 !== null &&
        row.p95 > base.p95 * 1.2 &&
        row.p95 - base.p95 > 25);
    return {
      ...row,
      medianChangeMs,
      regression,
      verdict: regression
        ? 'regression'
        : mixed ||
            row.issue ||
            base.p95 === null ||
            base.failures ||
            base.attempts !== row.attempts
          ? 'unverified'
          : 'within budget',
    };
  });
}
const timingKeys = [
  'api_upstream_wall_ms',
  'api_attempts',
  'origin_identity_ms',
  'origin_execution_ms',
  'origin_total_ms',
  'origin_total_count',
  'tool_execution_ms',
  'api_timeouts',
];
export function trace(row) {
  const fields = Object.fromEntries(
    timingKeys
      .filter((k) => Number.isFinite(row?.[k]) && row[k] >= 0)
      .map((k) => [k, row[k]]),
  );
  const id = row?.trace_id;
  const residual = (a, b) =>
    Number.isFinite(a) && Number.isFinite(b) && a >= b ? a - b : null;
  return {
    ms: Number.isFinite(row?.ms) && row.ms >= 0 ? row.ms : null,
    ...fields,
    trace_id:
      typeof id === 'string' && /^[0-9a-f]{32}$/.test(id) && !/^0+$/.test(id)
        ? id
        : null,
    outside_tool_ms: residual(row?.ms, fields.tool_execution_ms),
    upstream_outside_origin_ms:
      fields.api_attempts === 1 && fields.origin_total_count === 1
        ? residual(fields.api_upstream_wall_ms, fields.origin_total_ms)
        : null,
  };
}
