export const SESSIONLESS_BOOTSTRAP_CLIENT = { name: 'orgx-sessionless-bootstrap', version: '1' } as const;
export const SESSIONLESS_BOOTSTRAP_TIMEOUT_MS = 2_500;
const INITIALIZE_ID = 'orgx-sessionless-bootstrap';
const DEFAULT_PROTOCOL = '2025-06-18';
const MAX_HANDSHAKE_BYTES = 65_536;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Read the initialize result, not just its headers. SSE may remain open after the result. */
async function readRpc(response: Response, signal: AbortSignal, expectedId?: string) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Missing handshake response');
  const decoder = new TextDecoder();
  const sse = response.headers.get('content-type')?.includes('text/event-stream');
  let buffer = '';
  let bytes = 0;
  const onAbort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    while (true) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      bytes += chunk.value?.byteLength ?? 0;
      if (bytes > MAX_HANDSHAKE_BYTES) throw new Error('Handshake response too large');
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      let messages: string[];
      if (sse) {
        const frames = buffer.replace(/\r\n/g, '\n').split('\n\n');
        buffer = frames.pop() ?? '';
        messages = frames.map(frame => frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n'));
      } else messages = [buffer];
      for (const message of messages) {
        let parsed: Record<string, unknown>;
        try { parsed = record(JSON.parse(message)); } catch { continue; }
        if (parsed.jsonrpc === '2.0' && (expectedId === undefined || parsed.id === expectedId)) return parsed;
      }
      if (chunk.done) throw new Error('Missing handshake result');
    }
  } finally {
    signal.removeEventListener('abort', onAbort);
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Only the transport's exact pre-execution refusal may be replayed. */
export async function recoverSessionlessMcpRequest(
  original: Request,
  refusal: Response,
  fetchSession: (request: Request) => Promise<Response>
): Promise<Response> {
  if (refusal.status !== 400 || original.headers.has('mcp-session-id') || original.method !== 'POST') return refusal;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Session bootstrap timed out')), SESSIONLESS_BOOTSTRAP_TIMEOUT_MS);
  let opened: { sessionId: string; protocolVersion: string } | null = null;
  const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true }));
  try {
    opened = await Promise.race([(async () => {
      const errorResponse = await readRpc(refusal.clone(), controller.signal);
      const error = record(errorResponse.error);
      if (errorResponse.id !== null || error.code !== -32000 || !/^Bad Request: Mcp-Session-Id header is required$/i.test(String(error.message ?? ''))) return null;
      const body = record(await original.clone().json());
      if (typeof body.method !== 'string' || body.method === 'initialize' || body.method.startsWith('notifications/')) return null;
      const headers = new Headers(original.headers);
      headers.delete('content-length');
      headers.delete('mcp-session-id');
      headers.set('content-type', 'application/json');
      headers.set('accept', 'application/json, text/event-stream');
      const post = (payload: unknown) => new Request(original.url, { method: 'POST', headers, signal: controller.signal, body: JSON.stringify(payload) });
      const initialized = await fetchSession(post({ jsonrpc: '2.0', id: INITIALIZE_ID, method: 'initialize', params: {
        protocolVersion: headers.get('mcp-protocol-version')?.trim() || DEFAULT_PROTOCOL,
        capabilities: {}, clientInfo: SESSIONLESS_BOOTSTRAP_CLIENT,
      } }));
      controller.signal.throwIfAborted();
      const sessionId = initialized.headers.get('mcp-session-id')?.trim();
      if (!initialized.ok || !sessionId || !/^[\x21-\x7e]+$/.test(sessionId)) { void initialized.body?.cancel().catch(() => undefined); return null; }
      const result = await readRpc(initialized, controller.signal, INITIALIZE_ID);
      const protocolVersion = record(result.result).protocolVersion;
      if (result.error || typeof protocolVersion !== 'string' || !protocolVersion.trim()) return null;
      headers.set('mcp-session-id', sessionId);
      headers.set('mcp-protocol-version', protocolVersion);
      const ack = await fetchSession(post({ jsonrpc: '2.0', method: 'notifications/initialized' }));
      void ack.body?.cancel().catch(() => undefined);
      return ack.ok ? { sessionId, protocolVersion } : null;
    })(), aborted]);
  } catch {
    // A failed handshake performed no tool call. Retain the original refusal.
    return refusal;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  if (!opened) return refusal;
  const headers = new Headers(original.headers);
  headers.delete('content-length');
  headers.set('mcp-session-id', opened.sessionId);
  headers.set('mcp-protocol-version', opened.protocolVersion);
  // Once dispatched, propagate its real result/failure; never replay again.
  const replayed = await fetchSession(new Request(original.url, { method: 'POST', headers, signal: original.signal, body: await original.text() }));
  if (replayed.headers.has('mcp-session-id')) return replayed;
  const response = new Response(replayed.body, replayed);
  response.headers.set('mcp-session-id', opened.sessionId);
  return response;
}
