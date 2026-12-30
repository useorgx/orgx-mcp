/**
 * A search reads one workspace. Someone who keeps projects in several and
 * comes back to one by name got nothing from the workspace the app happened
 * to open, and the app then hunted through each of them in turn. When the
 * name is not here, look for it once in the person's other workspaces.
 */
type Row = Record<string, unknown>;

const FILLER = new Set(['the', 'and', 'for', 'our', 'project', 'initiative', 'about', 'with']);
/** Reads per search, and how long the person waits for them at most. */
export const OTHER_WORKSPACE_LIMIT = 8;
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
  currentWorkspaceId: string | null;
  found: Row[];
  listWorkspaces: (signal: AbortSignal) => Promise<Row[]>;
  listInitiatives: (workspaceId: string, signal: AbortSignal) => Promise<Row[]>;
  timeoutMs?: number;
}): Promise<string | null> {
  const { query, currentWorkspaceId, found } = params;
  if (!words(query).length) return null;
  if (found.some((row) => row.type === 'initiative' && namesProject(query, text(row.title) || text(row.name)))) return null;

  const signal = AbortSignal.timeout(params.timeoutMs ?? OTHER_WORKSPACE_TIMEOUT_MS);
  const others = (await params.listWorkspaces(signal).catch(() => []))
    .filter((row) => text(row.id) && text(row.id) !== currentWorkspaceId)
    .slice(0, OTHER_WORKSPACE_LIMIT);
  const matches = (await Promise.all(others.map(async (workspace) => {
    const rows = await params.listInitiatives(text(workspace.id), signal).catch(() => []);
    return rows.filter((row) => text(row.id) && namesProject(query, text(row.title) || text(row.name)))
      .map((row) => ({ row, workspace }));
  }))).flat().slice(0, 3);
  if (!matches.length) return null;

  return [
    'These results do not include it, but a project by this name is in a workspace this person can open:',
    ...matches.map(({ row, workspace }) =>
      `- ${JSON.stringify(text(row.title) || text(row.name))} in workspace ${JSON.stringify(text(workspace.name) || text(workspace.title) || 'Untitled')}: call orgx_inspect with type initiative and id ${text(row.id)}`),
    'If that is the project they mean, inspect it directly; no other search is needed.',
  ].join('\n');
}
