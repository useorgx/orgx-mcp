/** Who may ask, and for how much. Kept apart from the container so it can be tested. */
export const MAX_BODY = 256 * 1024;

async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}

/** Compares digests, so the time taken says nothing about the token. */
async function sameSecret(given: string, wanted: string): Promise<boolean> {
  const [a, b] = await Promise.all([digest(given), digest(wanted)]);
  let difference = 0;
  for (let i = 0; i < a.length; i += 1) difference |= a[i] ^ b[i];
  return difference === 0;
}

/** Returns the refusal, or null when the request may go through. */
export async function refuse(request: Request, token: string | undefined): Promise<Response | null> {
  const say = (status: number, error: string) => Response.json({ error }, { status });
  if (new URL(request.url).pathname !== '/v1/find' || request.method !== 'POST') return say(404, 'not found');
  if (!token) return say(503, 'not configured');
  if (!(await sameSecret(request.headers.get('authorization') ?? '', `Bearer ${token}`))) return say(401, 'unauthorized');
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return say(413, 'too large');
  return null;
}
