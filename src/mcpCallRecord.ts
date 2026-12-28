import { SUBMITTED_INFORMATIONAL_TOOL_EXECUTIONS } from './submittedInformationalTools';

/**
 * What one tool call was about, for OrgX's own call ledger.
 *
 * The ledger said which tool ran and which argument names it got, but not which
 * task it touched, what it created, or why it failed. This reads those three
 * facts as identifiers, codes and OrgX's own error sentence. It never returns
 * an argument's text.
 */
export type McpCallRecord = {
  conversationId?: string;
  model?: string;
  metadata: {
    /** `type:uuid` of each record the caller named. */
    touched?: string[];
    /** `type:uuid` of each record the reply names that the caller did not. */
    created?: string[];
    /** HTTP-style status inside a reply that failed with HTTP 200. */
    error_status?: number;
    /** OrgX's sentence to the agent, with quoted values and keys removed. */
    error_message?: string;
  };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECORD_TYPES = [
  'initiative', 'workstream', 'milestone', 'task', 'decision', 'artifact',
  'run', 'receipt', 'plan_session', 'goal',
] as const;
type RecordType = (typeof RECORD_TYPES)[number];
const recordTypes = new Set<string>(RECORD_TYPES);
const TYPE_BY_KEY = new Map<string, RecordType>(
  RECORD_TYPES.flatMap((type) => {
    const camel = type.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
    return [[`${type}_id`, type], [`${camel}Id`, type]] as Array<[string, RecordType]>;
  })
);
TYPE_BY_KEY.set('session_id', 'plan_session');

const MAX_REFERENCES = 12;
const MAX_RESULT_DEPTH = 4;
const MAX_RESULT_NODES = 400;
const MAX_MESSAGE = 300;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function boundedString(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= max ? trimmed : undefined;
}

function recordType(value: unknown): RecordType | undefined {
  return typeof value === 'string' && recordTypes.has(value) ? (value as RecordType) : undefined;
}

function reference(type: string, id: unknown): string | undefined {
  return typeof id === 'string' && UUID.test(id) ? `${type}:${id.toLowerCase()}` : undefined;
}

/** Records named by one object: `task_id`, or `id` beside a `type`. */
function namedBy(value: Record<string, unknown>, ownType?: RecordType): string[] {
  const found: string[] = [];
  const type = recordType(value.type) ?? recordType(value.entity_type) ??
    recordType(value.entityType) ?? ownType;
  const id = type && (reference(type, value.id) ?? reference(type, value.entity_id) ??
    reference(type, value.entityId));
  if (id) found.push(id);
  for (const [key, keyType] of TYPE_BY_KEY) {
    const named = reference(keyType, value[key]);
    if (named) found.push(named);
  }
  return found;
}

/** `orgx_update_work` and friends name their target as a bare `id`. */
function readTouched(args: Record<string, unknown>): string[] {
  const found = new Set(namedBy(args));
  for (const key of ['target', 'entity', 'scope']) {
    for (const item of namedBy(asRecord(args[key]))) found.add(item);
  }
  const bare = reference('record', args.id);
  if (bare && ![...found].some((item) => item.endsWith(bare.slice(bare.indexOf(':'))))) found.add(bare);
  return [...found].slice(0, MAX_REFERENCES);
}

function readCreated(structured: Record<string, unknown>, touched: string[]): string[] {
  const known = new Set(touched.map((item) => item.slice(item.indexOf(':') + 1)));
  const found = new Set<string>();
  const queue: Array<{ value: unknown; type?: RecordType; depth: number }> =
    [{ value: structured, depth: 0 }];
  for (let seen = 0; queue.length && seen < MAX_RESULT_NODES && found.size < MAX_REFERENCES; seen += 1) {
    const { value, type, depth } = queue.shift()!;
    if (Array.isArray(value)) {
      for (const item of value) queue.push({ value: item, type, depth });
      continue;
    }
    const record = asRecord(value);
    for (const item of namedBy(record, type)) {
      if (!known.has(item.slice(item.indexOf(':') + 1))) found.add(item);
    }
    if (depth >= MAX_RESULT_DEPTH) continue;
    for (const [key, child] of Object.entries(record)) {
      if (!child || typeof child !== 'object') continue;
      queue.push({ value: child, type: recordType(key) ?? recordType(key.replace(/s$/, '')), depth: depth + 1 });
    }
  }
  return [...found].slice(0, MAX_REFERENCES);
}

/** Keep our sentence; drop anything it quotes back and anything key-shaped. */
export function boundErrorMessage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value
    .slice(0, 4000)
    .replace(/"[^"]*"|`[^`]*`|“[^”]*”|(?<![A-Za-z])'[^']*'(?![A-Za-z])/g, '[value]')
    .replace(/\bBearer\s+\S+/gi, '[removed]')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, '[removed]')
    .replace(/\bhttps?:\/\/\S+/gi, '[link]')
    .replace(/\b(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}\b/g, (word) => (UUID.test(word) ? word : '[removed]'))
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > MAX_MESSAGE ? `${cleaned.slice(0, MAX_MESSAGE - 1)}…` : cleaned;
}

/** The specific code inside a failed tool result, when it carries one. */
export function readToolErrorCode(value: unknown): string | null {
  const structured = asRecord(asRecord(value).structuredContent);
  const code = asRecord(structured.error).code ?? structured.error_code ?? structured.code;
  return typeof code === 'string' && /^[a-z][a-z0-9_.:-]{1,95}$/i.test(code) ? code.toLowerCase() : null;
}

/** Hosts name the conversation in `_meta`; agents rarely repeat it in `_context`. */
function readConversationId(context: unknown, requestMeta: unknown): string | undefined {
  const meta = asRecord(requestMeta);
  let codex = meta['x-codex-turn-metadata'];
  if (typeof codex === 'string' && codex.length <= 16_384) {
    try { codex = JSON.parse(codex); } catch { codex = undefined; }
  }
  // Codex also lists local folders there. Only the session id is read.
  return boundedString(asRecord(asRecord(context).conversation).id, 160) ??
    boundedString(meta['openai/session'], 160) ??
    boundedString(asRecord(codex).session_id, 160);
}

export function readMcpCallRecord(input: {
  toolName: string;
  args: Record<string, unknown>;
  context?: unknown;
  requestMeta?: unknown;
  /** The JSON-RPC response record for this call. */
  response?: unknown;
  isError: boolean;
}): McpCallRecord {
  const informational = SUBMITTED_INFORMATIONAL_TOOL_EXECUTIONS.has(input.toolName);
  const envelope = asRecord(input.response);
  const result = asRecord(envelope.result);
  const structured = asRecord(result.structuredContent);
  const error = asRecord(structured.error);
  const metadata: McpCallRecord['metadata'] = {};

  const touched = readTouched(input.args);
  if (touched.length) metadata.touched = touched;

  if (input.isError) {
    const status = error.status ?? structured.status;
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 600) {
      metadata.error_status = status;
    }
    if (!informational) {
      const first = Array.isArray(result.content) ? asRecord(result.content[0]).text : undefined;
      const message = boundErrorMessage(
        error.message ?? asRecord(envelope.error).message ?? structured.message ?? first
      );
      if (message) metadata.error_message = message;
    }
  } else if (!informational) {
    const created = readCreated(structured, touched);
    if (created.length) metadata.created = created;
  }

  const context = asRecord(input.context);
  return {
    conversationId: readConversationId(input.context, input.requestMeta),
    model: boundedString(asRecord(context.client).model ?? context.model, 120),
    metadata,
  };
}
