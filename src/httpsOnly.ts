/**
 * Plain http reaches this worker, and OAuth cannot describe itself there: its
 * issuer must be https, so every such request ended in a transport exception
 * answered with HTTP 200. Scanners alone raised thousands of them. Send the
 * caller to the same address over https before anything else runs.
 *
 * `cf-ray` is only set by Cloudflare's edge, so `wrangler dev`, which serves
 * the production hostname over http, is left alone.
 */
export function redirectPlainHttp(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.protocol !== 'http:' || !request.headers.get('cf-ray')) return null;
  url.protocol = 'https:';
  return new Response(null, { status: 308, headers: { location: url.toString() } });
}
