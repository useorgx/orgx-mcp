const LARGE_VALUE_CHARS = 4_000;

/**
 * A run row stores the whole input it was started with (its context snapshot,
 * context pack and check plan). Those copies made inspecting a run return up to
 * half a megabyte. Keep the run's own facts and name what was left out, so the
 * reader knows it exists. Nothing is removed from the stored run.
 */
export function compactInspectedRun(run: Record<string, unknown>): Record<string, unknown> {
  const metadata = run.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return run;
  const kept: Record<string, unknown> = {};
  const omitted: { field: string; chars: number }[] = [];
  for (const [field, value] of Object.entries(metadata as Record<string, unknown>)) {
    const chars = value && typeof value === 'object' ? JSON.stringify(value).length : 0;
    if (chars > LARGE_VALUE_CHARS) omitted.push({ field, chars });
    else kept[field] = value;
  }
  return omitted.length ? { ...run, metadata: { ...kept, omitted_large_fields: omitted } } : run;
}
