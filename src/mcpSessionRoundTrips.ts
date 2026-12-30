/**
 * The agents SDK makes three calls to a session object, one after another, for
 * every POST: a set-name fetch, getInitializeRequest(), and the websocket fetch
 * that carries the message. Each is a network trip between the edge and the
 * object, and they were about 40% of a typical tool call.
 *
 * partyserver reads the name and props from headers on ANY fetch, and the
 * authenticated contract lookup in requestSessionToolContract has just proved
 * that the session is initialized. So an existing session needs one trip, not
 * three, and a new one two, not four. The object still runs the same start-up
 * and identity checks: it reads the same headers, on the fetch that remains.
 */
const SET_NAME_PATH = '/cdn-cgi/partyserver/set-name/';
const ROOM = 'x-partykit-room';
const PROPS = 'x-partykit-props';

type SessionStub = {
  fetch(request: Request): Promise<Response>;
  getInitializeRequest(): Promise<unknown>;
  setInitializeRequest(request: unknown): Promise<void>;
};
export type SessionTrip = 'existing' | 'new' | 'unknown';

const provenSessions = new WeakMap<object, string>();

/** Called only after the session object matched this caller's identity and grant. */
export function noteInitializedSession(ctx: object, sessionId: string): void {
  provenSessions.set(ctx, sessionId);
}

export function sessionTripFor(request: Request, ctx: object): SessionTrip {
  if (request.method !== 'POST') return 'unknown';
  const sessionId = request.headers.get('mcp-session-id')?.trim();
  if (!sessionId) return 'new';
  return provenSessions.get(ctx) === sessionId ? 'existing' : 'unknown';
}

export function withFewerSessionTrips<T extends object>(stub: T, trip: SessionTrip): T {
  if (trip === 'unknown') return stub;
  const target = stub as unknown as SessionStub;
  let name: string | null = null;
  let props: string | null = null;
  let pendingInitialize: unknown;
  const fast: SessionStub = {
    async fetch(request) {
      const setName = new URL(request.url).pathname === SET_NAME_PATH;
      if (setName && trip === 'existing') {
        name = request.headers.get(ROOM);
        props = request.headers.get(PROPS);
        return Response.json({ ok: true });
      }
      if (setName) return target.fetch(request);
      if (trip === 'new') {
        if (pendingInitialize === undefined) return target.fetch(request);
        // Sent in this order on one stub, so the object stores the handshake first.
        const stored = target.setInitializeRequest(pendingInitialize);
        pendingInitialize = undefined;
        const [response] = await Promise.all([target.fetch(request), stored]);
        return response;
      }
      const headers = new Headers(request.headers);
      // A caller's own copies of these headers must never reach the object.
      headers.delete(ROOM);
      headers.delete(PROPS);
      if (name) headers.set(ROOM, name);
      if (props) headers.set(PROPS, props);
      return target.fetch(new Request(request, { headers }));
    },
    // The SDK only asks whether this is set, and ignores it for an initialize.
    async getInitializeRequest() {
      return trip === 'existing' ? { proven: true } : undefined;
    },
    async setInitializeRequest(request) {
      pendingInitialize = request;
    },
  };
  return new Proxy(stub, {
    get(object, prop) {
      if (Object.prototype.hasOwnProperty.call(fast, prop)) return fast[prop as keyof SessionStub];
      const value = Reflect.get(object, prop, object) as unknown;
      // An RPC stub turns `.bind` into a remote property, so call it in place.
      return typeof value === 'function'
        ? (...args: unknown[]) => (object as unknown as Record<PropertyKey, (...a: unknown[]) => unknown>)[prop](...args)
        : value;
    },
  });
}
