/**
 * The workspace a person picked in the OrgX panel, kept per person.
 *
 * ChatGPT does not promise that two presses in the panel reach the same MCP
 * session: the switch was saved on one session and the next read ran on
 * another, which inferred the default workspace again. So the choice lives
 * outside the session. Only the panel's own reads use it; it never decides
 * where an agent's tool call writes.
 */
export type PanelWorkspaceChoice = { id: string; name: string | null };

type ChoiceStub = {
  readPanelWorkspace(): Promise<unknown>;
  writePanelWorkspace(choice: PanelWorkspaceChoice): Promise<void>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stubFor(namespace: unknown, userId: string | null | undefined): ChoiceStub | null {
  const objects = namespace as Pick<DurableObjectNamespace, 'idFromName' | 'get'> | undefined;
  if (!userId || typeof objects?.idFromName !== 'function' || typeof objects.get !== 'function') return null;
  return objects.get(objects.idFromName(`panel-workspace:${userId}`)) as unknown as ChoiceStub;
}

/** Null when nothing was picked or the store did not answer: the panel then falls back to the session. */
export async function readPanelWorkspaceChoice(namespace: unknown, userId: string | null | undefined): Promise<PanelWorkspaceChoice | null> {
  try {
    const value = (await stubFor(namespace, userId)?.readPanelWorkspace()) as Partial<PanelWorkspaceChoice> | null | undefined;
    if (!value || typeof value.id !== 'string' || !UUID_RE.test(value.id)) return null;
    return { id: value.id, name: typeof value.name === 'string' && value.name ? value.name : null };
  } catch (error) {
    console.warn('[panel] workspace choice read failed', { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

export async function savePanelWorkspaceChoice(namespace: unknown, userId: string | null | undefined, choice: PanelWorkspaceChoice): Promise<void> {
  try {
    await stubFor(namespace, userId)?.writePanelWorkspace(choice);
  } catch (error) {
    // The panel re-reads after a switch and says so if the workspace did not change.
    console.warn('[panel] workspace choice save failed', { error: error instanceof Error ? error.message : String(error) });
  }
}
