import type { RateLimitDecision } from './edgeRateLimit';

export type RequestAdmission = (check: () => Promise<RateLimitDecision>) => Promise<RateLimitDecision>;

// One external request may need initialize, initialized and a single replay
// after a pre-execution refusal. Never key this by session or ExecutionContext:
// a WebSocket reuses both across independently rate-limited messages.
export function createRequestAdmission(prefetch?: Promise<RateLimitDecision>): RequestAdmission {
  // A verified prefetch can finish after a 403/409 short-circuit. Observe any
  // rejection without replacing the original promise or admitting on failure.
  prefetch?.catch(() => undefined);
  let pending = prefetch;
  return (check) => pending ??= check();
}
