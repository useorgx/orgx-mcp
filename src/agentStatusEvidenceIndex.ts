/**
 * Build once per collection and request. Owner aliases and task IDs have
 * different matching rules. Index positions so multiple hits for one row
 * count once, while repeated source rows and timestamp ties keep their order.
 */
export function indexAgentEvidence<T>(
  rows: readonly T[],
  ownerTokens: (row: T) => Iterable<string>,
  taskIds: (row: T) => readonly (string | null)[]
) {
  const byOwner = new Map<string, number[]>();
  const byTask = new Map<string, number[]>();
  function add(index: Map<string, number[]>, key: string, position: number) {
    const positions = index.get(key);
    if (positions) positions.push(position);
    else index.set(key, [position]);
  }

  rows.forEach((row, position) => {
    for (const token of ownerTokens(row)) add(byOwner, token, position);
    for (const id of taskIds(row)) if (id) add(byTask, id, position);
  });

  return (identity: ReadonlySet<string>, ids: ReadonlySet<string>): T[] => {
    const hits = new Set<number>();
    for (const token of identity) {
      for (const i of byOwner.get(token) ?? []) hits.add(i);
    }
    for (const id of ids) {
      for (const i of byTask.get(id) ?? []) hits.add(i);
    }
    return [...hits].sort((a, b) => a - b).map((i) => rows[i]);
  };
}
