import { separateOperationWidgetMeta } from './operationRegistration';

type Row = Record<string, unknown>;
const row = (value: unknown): Row | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : null;

/** The report is already saved, so the button never holds it up for longer than this. */
const APPROVAL_READ_WAIT_MS = 3_000;

function withinWait<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('approval read took too long')), APPROVAL_READ_WAIT_MS);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** Finished work that is recorded, not failing a check, and still waits for a person. */
export function awaitingApproval(raw: Row): { artifactId: string; workspaceId: string | null } | null {
  const data = row(raw.data);
  if (!data || data.state !== 'blocked' || row(data.work_check)?.state === 'held') return null;
  const id = row(row(data.artifact)?.artifact)?.id;
  const workspaceId = row(raw.meta)?.workspaceId;
  return typeof id === 'string' && id
    ? { artifactId: id, workspaceId: typeof workspaceId === 'string' ? workspaceId : null }
    : null;
}

/**
 * Ask OrgX whether the person may approve this work now. OrgX decides: the card
 * offers Approve only when OrgX lists it and issues the single-use token for
 * it. The token goes in `_widget_meta`, which reaches the card and never the
 * model. The report already stands, so a failed read only leaves the button out.
 */
export async function withApproval(raw: Row, read: (path: string) => Promise<Row>): Promise<Row> {
  const work = awaitingApproval(raw);
  if (!work) return raw;
  try {
    const query = new URLSearchParams({ widget_meta: '1', ...(work.workspaceId ? { workspace_id: work.workspaceId } : {}) });
    const { data, meta } = separateOperationWidgetMeta(
      await withinWait(read(`/api/v1/workflows/artifact-review/${encodeURIComponent(work.artifactId)}?${query}`))
    );
    const review = row(data.data) ?? data;
    const allowed = Array.isArray(review.available_actions) && review.available_actions.some((action) => row(action)?.id === 'approve');
    const token = row(row(meta?.['orgx/widgetApproval'])?.approval_tokens)?.[work.artifactId];
    if (!allowed || typeof token !== 'string' || !token) return raw;
    const version = row(review.artifact)?.version;
    return {
      ...raw,
      data: { ...row(raw.data), approval: { artifact_id: work.artifactId, ...(typeof version === 'number' ? { version } : {}) } },
      _widget_meta: { approval_tokens: { [work.artifactId]: token } },
    };
  } catch (error) {
    console.warn('[work-approval] could not be read', { error: error instanceof Error ? error.message : String(error) });
    return raw;
  }
}
