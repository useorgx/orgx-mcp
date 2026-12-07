import { AsyncLocalStorage } from 'node:async_hooks';
import type { TokenExchangeCallbackOptions } from '@cloudflare/workers-oauth-provider';
import { captureOAuthJourney, type OAuthJourneyIdentity } from './oauthJourney';
import type { PosthogTelemetryEnv } from './posthogTelemetry';

/**
 * The step between "sent back to the client" and "first tool call": did the
 * client redeem its authorization code? Only the first exchange of a grant is
 * a pairing step; refreshes are routine and are not recorded.
 */
type Scope = { identity?: OAuthJourneyIdentity };
type Lifecycle = { waitUntil?: (promise: Promise<unknown>) => unknown };
const scopes = new AsyncLocalStorage<Scope>();
const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

/** Provider callback. Reads trusted grant props only and never changes them. */
export function noteTokenExchange(options: TokenExchangeCallbackOptions): void {
  const scope = scopes.getStore();
  if (!scope || options.grantType !== 'authorization_code') return;
  const props = (options.props ?? {}) as Record<string, unknown>;
  scope.identity = {
    orgxUserId: text(props.orgxUserId),
    pairingAttemptId: text(props.pairingAttemptId),
    telemetryOptOut: props.telemetryOptOut === true,
  };
}

async function isCodeExchange(request: Request): Promise<boolean> {
  if (request.method !== 'POST' || new URL(request.url).pathname !== '/token') return false;
  if (!(request.headers.get('content-type') ?? '').includes('application/x-www-form-urlencoded')) return false;
  try {
    // Only the grant type is read; the code, verifier and secret are never kept.
    return new URLSearchParams(await request.clone().text()).get('grant_type') === 'authorization_code';
  } catch { return false; }
}

/** Observation only: it never changes or delays the provider's own response. */
export async function observeTokenExchange(
  request: Request,
  env: PosthogTelemetryEnv,
  ctx: Lifecycle | undefined,
  run: () => Promise<Response>
): Promise<Response> {
  let tracked = false;
  try { tracked = await isCodeExchange(request); } catch { /* observation is optional */ }
  if (!tracked) return run();
  const scope: Scope = {};
  const response = await scopes.run(scope, run);
  try {
    captureOAuthJourney({ env, ctx, request, identity: scope.identity,
      stage: response.ok && scope.identity ? 'token_issued' : 'token_failed' });
  } catch { /* Optional capture never changes a token response. */ }
  return response;
}
