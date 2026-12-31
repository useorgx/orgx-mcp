/**
 * An answered decision stores how the answer was proven and which worker is
 * carrying it on. OrgX's server needs both. A reader needs who answered, when
 * and what they chose, so neither leaves with the decision.
 */
const PRIVATE_KEYS = new Set([
  'passkey', 'credentialId', 'credential_id', 'authenticatorData', 'authenticator_data',
  'clientDataJSON', 'client_data_json', 'userHandle', 'user_handle',
  'claim_token', 'claimToken',
]);

/** Drops those fields at any depth. Returns the same value when it holds none. */
export function withoutAnswerProof<T>(value: T): T {
  if (Array.isArray(value)) {
    const next = value.map((item) => withoutAnswerProof(item));
    return next.some((item, index) => item !== value[index]) ? (next as T) : value;
  }
  if (!value || typeof value !== 'object') return value;
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (PRIVATE_KEYS.has(key)) {
      changed = true;
      continue;
    }
    next[key] = withoutAnswerProof(item);
    if (next[key] !== item) changed = true;
  }
  return changed ? (next as T) : value;
}
