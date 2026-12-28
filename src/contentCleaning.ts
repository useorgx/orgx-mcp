/**
 * Removes keys, passwords and contact details from text before OrgX keeps or
 * shows it. Pure and dependency-free: this file is the same in useorgx/orgx-mcp
 * (cleans before contents leave the connector) and hopeatina/orgx (cleans again
 * before storing, and before an admin page shows a task's text).
 *
 * Patterns find things with a fixed shape. They cannot find names or street
 * addresses; the app's name-masking step does that. Neither can judge whether a
 * plan is confidential, so access and a short life protect that.
 */
export type RemovedKind = 'secret' | 'email' | 'phone' | 'account' | 'person' | 'address';
export type RemovedCounts = Partial<Record<RemovedKind, number>>;

const MAX_DEPTH = 12;
const MAX_INPUT = 200_000;

const SENSITIVE_FIELD =
  /(?:^|[_-])(?:password|passwd|pwd|passphrase|secrets?|tokens?|api_?key|access_?key|private_?key|signing_?key|encryption_?key|service_?key|credentials?|authorization|cookies?|bearer|jwt|otp|pin|ssn|cvv|dsn|connection_?string|database_?url)$/i;
/** Counts and budgets, not credentials. */
const HARMLESS_FIELD = /(?:max|min|input|output|total|cached|reasoning|prompt|completion|budget|num|estimated)_?tokens?$|^idempotency/i;

const snake = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
export const isSensitiveField = (key: string) =>
  SENSITIVE_FIELD.test(snake(key)) && !HARMLESS_FIELD.test(snake(key));

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  // Whole key blocks, including one cut off before its END line.
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, ''],
  // A login inside a link: scheme://user:password@host
  [/\b([a-z][a-z0-9+.-]{1,20}:\/\/)[^\s/:@"']{0,200}:[^\s/@"']{1,300}@/gi, '$1'],
  [/\b(Authorization\s*[:=]\s*(?:Bearer|Basic|Token)?\s*)[A-Za-z0-9._~+/=-]{8,}/gi, '$1'],
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, ''],
  // Issued key formats: OpenAI, Anthropic, Stripe, OrgX, GitHub, GitLab, Slack,
  // AWS, Google, npm, Hugging Face, SendGrid, PostHog, Supabase, Linear, others.
  [/\b(?:sk|pk|rk|ak|fk|gk|whsec|oxk|phc|phx|sbp|sb_secret|sb_publishable|lin_api|lin_oauth|ntn|secret|dop_v1|shpat|shpss|pplx|gsk|xai|fal|tvly|dckr_pat|vcp|tskey)[-_][A-Za-z0-9_-]{12,}/g, ''],
  [/\bgh[oprsu]_[A-Za-z0-9]{16,}|\bgithub_pat_[A-Za-z0-9_]{16,}|\bglpat-[A-Za-z0-9_-]{16,}/g, ''],
  [/\bxox[a-z]-[A-Za-z0-9-]{10,}|\bxapp-[A-Za-z0-9-]{10,}|\bhooks\.slack\.com\/services\/\S+/g, ''],
  [/\b(?:AKIA|ASIA|AROA|AIDA)[A-Z0-9]{12,}|\bAIza[A-Za-z0-9_-]{30,}|\bya29\.[A-Za-z0-9_-]{16,}/g, ''],
  [/\b(?:npm|hf|re)_[A-Za-z0-9_]{16,}|\bSG\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}/g, ''],
  // ?token=… and SOME_API_KEY=… and "password: …"
  [/([?&](?:access_token|refresh_token|token|key|api_key|apikey|sig|signature|code|secret|password)=)[^&\s"'<>]{4,}/gi, '$1'],
  [/\b([A-Z0-9_]{0,60}(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS|DSN)\s*=\s*)(?!\[removed)["']?[^\s"',;]{6,}["']?/g, '$1'],
  [/\b((?:password|passwd|passphrase|passcode|api[ _-]?key|secret[ _-]?key|access[ _-]?token|client[ _-]?secret)["']?\s*(?::|=|\bis\b)\s*)(?!\[removed)["']?[^\s"',;]{4,}["']?/gi, '$1'],
];

const EMAIL = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}\b/g;
const PHONE = /(?<![\w.:/-])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]\d{3,4}(?![\w-]|\.\d)|(?<![\w.])\+\d{9,15}\b/g;
const SSN = /(?<![\w-])\d{3}-\d{2}-\d{4}(?![\w-])/g;
const CARD = /(?<![\w.-])\d(?:[ -]?\d){12,18}(?![\w-]|\.\d)/g;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,4})?\b/g;

function passesLuhn(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2) digit = digit > 4 ? digit * 2 - 9 : digit * 2;
    sum += digit;
  }
  return sum % 10 === 0;
}

/** Kept so a cleaned text has the same lines as the original. */
export const lineBreaks = (match: string) => '\n'.repeat(match.split('\n').length - 1);

export const removedLabel = (kind: RemovedKind) => `[removed: ${kind}]`;

export function cleanText(value: string, counts: RemovedCounts = {}): string {
  const mark = (kind: RemovedKind) => {
    counts[kind] = (counts[kind] ?? 0) + 1;
    return removedLabel(kind);
  };
  let text = value.length > MAX_INPUT ? value.slice(0, MAX_INPUT) : value;
  for (const [pattern, keep] of SECRET_PATTERNS) {
    text = text.replace(pattern, (match, lead) => {
      const kept = keep && typeof lead === 'string' ? lead : '';
      return `${kept}${mark('secret')}${lineBreaks(match.slice(kept.length))}`;
    });
  }
  return text
    .replace(EMAIL, () => mark('email'))
    .replace(SSN, () => mark('account'))
    .replace(CARD, (match) => (passesLuhn(match) ? mark('account') : match))
    .replace(IBAN, () => mark('account'))
    .replace(PHONE, (match) => `${mark('phone')}${lineBreaks(match)}`);
}

/** Cleans every string in a JSON value, and blanks fields named like a secret. */
export function cleanValue(value: unknown, counts: RemovedCounts = {}, depth = 0): unknown {
  if (typeof value === 'string') return cleanText(value, counts);
  if (!value || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return '[too deep to keep]';
  if (Array.isArray(value)) return value.map((item) => cleanValue(item, counts, depth + 1));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => {
    const name = cleanText(key, counts);
    if (isSensitiveField(key) && item !== null && item !== '' && typeof item !== 'boolean') {
      counts.secret = (counts.secret ?? 0) + 1;
      return [name, removedLabel('secret')];
    }
    return [name, cleanValue(item, counts, depth + 1)];
  }));
}
