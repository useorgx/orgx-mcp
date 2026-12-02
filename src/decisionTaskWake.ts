export const DECISION_WAKE_LEASE_MS = 20_000;
const MAX_FRAME_LENGTH = 16 * 1024;
const CURSOR = /^[A-Za-z0-9_.-]{1,512}$/;

export type DecisionWake = (
  decisionId: string, workspaceId: string, cursor: string | undefined, signal: AbortSignal,
) => Promise<{ cursor?: string; changed: boolean }>;

/** The resource stream only carries wake hints. Its consumer rereads the decision. */
export async function readDecisionWake(response: Response, workspaceId: string, signal: AbortSignal) {
  if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0]?.trim() !== 'text/event-stream') {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('Decision event stream is unavailable');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', abort, { once: true });
  let connected = false;
  let buffer = '';
  let event = '';
  let id = '';
  let data = '';
  let frameSize = 0;
  try {
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let start = 0;
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n', start)) {
        frameSize += end - start + 1;
        if (frameSize > MAX_FRAME_LENGTH) throw new Error('Decision event frame is too large');
        const line = buffer.slice(start, end).replace(/\r$/, '');
        start = end + 1;
        if (line === '') {
          if (event === 'connected') {
            const scope: unknown = JSON.parse(data);
            connected = !!scope && typeof scope === 'object' && 'workspaceId' in scope && scope.workspaceId === workspaceId;
            if (!connected) throw new Error('Unexpected decision event stream scope');
          } else if (connected && event === 'ledger_event' && CURSOR.test(id)) {
            return { changed: true, cursor: id };
          } else if (connected && event === 'complete') {
            return { changed: false };
          } else if (event === 'error') {
            throw new Error('Decision event stream failed');
          }
          event = '';
          id = '';
          data = '';
          frameSize = 0;
        } else if (line.startsWith('event:')) {
          event = line.slice(6).trim();
        } else if (line.startsWith('id:')) {
          id = line.slice(3).trim();
        } else if (line.startsWith('data:')) {
          data += `${line.slice(5).trimStart()}\n`;
        }
      }
      buffer = buffer.slice(start);
      if (frameSize + buffer.length > MAX_FRAME_LENGTH) throw new Error('Decision event frame is too large');
    }
    if (!signal.aborted) throw new Error('Decision event stream closed without a completion');
    return { changed: false };
  } finally {
    signal.removeEventListener('abort', abort);
    abort();
    reader.releaseLock();
  }
}
