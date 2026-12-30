/**
 * A search reads one workspace. Someone who keeps projects in several and
 * comes back to one by name got nothing from the workspace the app happened
 * to open, and the app then hunted through each of them in turn. When the
 * name is not here, look for it once across all the person's workspaces.
 */
type Row = Record<string, unknown>;

const FILLER = new Set(['the', 'and', 'for', 'our', 'project', 'initiative', 'about', 'with']);
/** How long the person waits for this at most. */
export const OTHER_WORKSPACE_TIMEOUT_MS = 3_000;

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const words = (value: string) => [...new Set(
  (value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 && !FILLER.has(word))
)];

/** The search names this project: its whole name, or two or more words of it. */
export function namesProject(query: string, title: string): boolean {
  const asked = words(query);
  const named = words(title);
  if (!asked.length || !named.length) return false;
  if (named.every((word) => asked.includes(word))) return named.length > 1 || asked.length === 1;
  return asked.length > 1 && asked.every((word) => named.includes(word));
}

export async function findProjectElsewhere(params: {
  query: string;
  found: Row[];
  /** Workspaces this person can open; only their names are used. */
  listWorkspaces: (signal: AbortSignal) => Promise<Row[]>;
  /** This person's own projects in any workspace: by words, or the latest when null. */
  listInitiatives: (query: string | null, signal: AbortSignal) => Promise<Row[]>;
  timeoutMs?: number;
}): Promise<string | null> {
  const { query, found } = params;
  if (!words(query).length) return null;
  const title = (row: Row) => text(row.title) || text(row.name);
  if (found.some((row) => row.type === 'initiative' && namesProject(query, title(row)))) return null;

  const signal = AbortSignal.timeout(params.timeoutMs ?? OTHER_WORKSPACE_TIMEOUT_MS);
  // The words find a project of any age; the latest ones cover a name inside a sentence.
  const [byWords, latest, workspaces] = await Promise.all([
    params.listInitiatives(query, signal).catch(() => []),
    params.listInitiatives(null, signal).catch(() => []),
    params.listWorkspaces(signal).catch(() => []),
  ]);
  const names = new Map(workspaces.map((row) => [text(row.id), text(row.name) || text(row.title)]));
  const matches = [...new Map([...byWords, ...latest].map((row) => [text(row.id), row])).values()]
    .filter((row) => text(row.id) && namesProject(query, title(row)))
    .slice(0, 3);
  if (!matches.length) return null;

  return [
    'These results do not include it, but a project by this name is in a workspace this person can open:',
    ...matches.map((row) => {
      const workspace = names.get(text(row.workspace_id));
      return `- ${JSON.stringify(title(row))}${workspace ? ` in workspace ${JSON.stringify(workspace)}` : ''}: call orgx_inspect with type initiative and id ${text(row.id)}`;
    }),
    'If that is the project they mean, inspect it directly; no other search is needed.',
  ].join('\n');
}
