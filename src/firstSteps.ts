import { captureOAuthJourney, type OAuthJourneyIdentity } from './oauthJourney';
import type { FIRST_STEP_STAGES } from './oauthJourneyContract';
import type { PosthogTelemetryEnv } from './posthogTelemetry';
import { canonicalAccountId } from './telemetryContract';

/**
 * What happens after Connect. Pairing events stop at `token_issued`, so nobody
 * could see whether the client then read the tools, used one, or got a draft
 * checked. Each stage is recorded once per connection, with the pairing's own
 * id. A failed or missing record never changes an answer.
 */
export type FirstStepStage = typeof FIRST_STEP_STAGES[number];
type Lifecycle = { waitUntil?: (promise: Promise<unknown>) => unknown };

const KEEP_SECONDS = 180 * 86_400;
/** Spares a storage read on every call. Lost on restart, when storage answers. */
const seen = new Set<string>();
const SEEN_LIMIT = 5_000;

export function captureFirstStep(params: {
  env: PosthogTelemetryEnv & { OAUTH_KV?: KVNamespace };
  ctx?: Lifecycle;
  stage: FirstStepStage;
  identity: OAuthJourneyIdentity;
}): void {
  const attempt = canonicalAccountId(params.identity.pairingAttemptId);
  // Connections made before the id existed, and API keys, never paired.
  if (!attempt || params.identity.telemetryOptOut === true || !params.env.OAUTH_KV) return;
  const key = `first_step:${attempt}:${params.stage}`;
  if (seen.has(key)) return;
  if (seen.size >= SEEN_LIMIT) seen.clear();
  seen.add(key);
  const store = params.env.OAUTH_KV;
  const record = (async () => {
    if (await store.get(key)) return;
    await store.put(key, '1', { expirationTtl: KEEP_SECONDS });
    const { pairingAttemptId, orgxUserId, telemetryOptOut } = params.identity;
    captureOAuthJourney({ env: params.env, ctx: params.ctx, stage: params.stage, identity: { pairingAttemptId, orgxUserId, telemetryOptOut } });
  })().catch(() => { seen.delete(key); });
  try { params.ctx?.waitUntil?.(record); } catch { /* It still runs. */ }
}
