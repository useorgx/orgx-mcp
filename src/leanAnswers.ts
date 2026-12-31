import { withoutAnswerProof } from './answerProof';

type Row = Record<string, unknown>;

/** Everything an agent reads stays in its context for the rest of the session. */
const SEARCH_TEXT_CHARS = 400;
const LONG_TEXT_FIELDS = ['summary', 'description', 'snippet', 'content'] as const;

const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.filter(isRow) : [];
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function without(row: Row, keys: readonly string[]): Row {
  return Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
}

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A list row is a pointer. A field the caller named comes back whole. */
function leanSearch(data: Row, args: Row): Row {
  if (data.search_mode !== 'typed_collection' || !Array.isArray(data.results)) return data;
  const asked = new Set(Array.isArray(args.fields) ? args.fields : []);
  return { ...data, results: data.results.map((row) => {
    if (!isRow(row)) return row;
    const next = { ...row };
    let clipped = false;
    for (const field of LONG_TEXT_FIELDS) {
      const text = next[field];
      if (asked.has(field) || typeof text !== 'string' || text.length <= SEARCH_TEXT_CHARS) continue;
      next[field] = clip(text, SEARCH_TEXT_CHARS);
      clipped = true;
    }
    return clipped ? { ...next, text_shortened: true } : next;
  }) };
}

/** The card merges recent_artifacts with proof_cards by id, so say each artifact once. */
function leanProgress(data: Row, args: Row): Row {
  if (args.view === 'full') return data;
  const next = without(data, ['widget_state_contract']);
  // One prompt carries the hand-off; the per-app copies only repeat it.
  if (isRow(data.proof_handoff)) next.proof_handoff = { ...data.proof_handoff, surface_prompts: [] };
  const recent = rows(data.recent_artifacts);
  const cards = rows(data.proof_cards);
  const recentIds = new Set(recent.map((row) => row.id).filter(Boolean));
  const cardById = new Map(cards.filter((row) => row.id).map((row) => [row.id, row]));
  next.recent_artifacts = recent.map((row) => ({ ...(cardById.get(row.id) ?? {}), ...row }));
  if (Array.isArray(data.proof_cards)) next.proof_cards = cards.filter((row) => !recentIds.has(row.id));
  if (Array.isArray(data.review_items)) {
    next.review_items = rows(data.review_items).filter((row) => !recentIds.has(row.id) && !cardById.has(row.id));
  }
  for (const key of ['proof_cards', 'review_items']) {
    if (Array.isArray(next[key]) && !(next[key] as unknown[]).length) delete next[key];
  }
  return next;
}

/** Scheduler caches and planner logs live in metadata; name them instead of printing them. */
function leanMetadata(metadata: unknown): unknown {
  if (!isRow(metadata)) return metadata;
  const kept: Row = {};
  const omitted = rows(metadata.omitted_large_fields).slice();
  for (const [field, value] of Object.entries(metadata)) {
    if (field === 'omitted_large_fields') continue;
    // Only these two: other metadata can hold the checks an agent works from.
    if (field === 'scoring_cache' || field === 'autopilotPlanner') omitted.push({ field, chars: JSON.stringify(value ?? null).length });
    else kept[field] = value;
  }
  return omitted.length ? { ...kept, omitted_large_fields: omitted } : metadata;
}

function leanInspect(data: Row): Row {
  const next = { ...data };
  if (isRow(data.entity) && ['initiative', 'workstream', 'milestone', 'task'].includes(String(data.type))) {
    next.entity = { ...data.entity, ...('metadata' in data.entity ? { metadata: leanMetadata(data.entity.metadata) } : {}) };
  }
  if (!isRow(data.context_pack)) return next;
  // decision_brief is marked internal_shadow and restates the frame above it.
  const pack = without(data.context_pack, ['decision_brief']);
  if (same(pack.contextCapsule, pack.context_capsule)) delete pack.contextCapsule;
  if (isRow(pack.sessionActivation) && same(pack.sessionWorkContext, pack.sessionActivation.work_context)) {
    delete pack.sessionWorkContext;
  }
  next.context_pack = pack;
  return next;
}

/** Drop repeats and empty slots only. Every bar, clause and reason is still there. */
function leanWorkspace(envelope: Row, args: Row): Row {
  const data = isRow(envelope.data) ? envelope.data : null;
  if (!data) return envelope;
  const next = { ...data };
  if (Array.isArray(data.responsibilities)) {
    next.responsibilities = data.responsibilities.map((item) => !isRow(item) || !Array.isArray(item.clauses) ? item : {
      ...item,
      // `missing` already names each clause with no text.
      clauses: rows(item.clauses).filter((clause) => clause.text !== null).map((clause) => without(clause, ['source', 'key'])),
    });
  }
  if (isRow(data.quality_bars) && Array.isArray(data.quality_bars.bars) && args.bars === undefined) {
    next.quality_bars = { ...data.quality_bars, bars: rows(data.quality_bars.bars).map((bar) => {
      const lean = without(bar, ['version', 'criteria', ...(bar.key === bar.kind_key ? ['kind_key'] : [])]);
      for (const [key, value] of Object.entries(lean)) {
        if (value === null || (Array.isArray(value) && !value.length)) delete lean[key];
      }
      return { ...lean, criteria: rows(bar.criteria).map((criterion) =>
        Object.fromEntries(Object.entries(without(criterion, ['key'])).filter(([, value]) => value !== null))) };
    }) };
  }
  return { ...envelope, data: next };
}

/** Button wiring for the card. An app with no card can only read it. */
function leanDecisions(data: Row, showsCards: boolean): Row {
  if (showsCards || !Array.isArray(data.decisions)) return data;
  return { ...data, decisions: data.decisions.map((item) => {
    if (!isRow(item)) return item;
    const next = without(item, ['widget_actions', 'widget_actionable']);
    if (isRow(item.review_packet)) {
      const packet = item.review_packet;
      next.review_packet = Object.fromEntries(['id', 'recommendation', 'consequences', 'evidence', 'uncertainty', 'duplicateCount']
        .filter((key) => packet[key] !== undefined && packet[key] !== null).map((key) => [key, packet[key]]));
    }
    return next;
  }) };
}

export function leanAnswer(tool: string, args: Row, data: Row, showsCards = true): Row {
  switch (tool) {
    case 'orgx_search': return leanSearch(withoutAnswerProof(data), args);
    case 'orgx_get_initiative_progress': return leanProgress(data, args);
    case 'orgx_inspect': return leanInspect(data);
    case 'orgx_get_workspace_context': return leanWorkspace(data, args);
    case 'orgx_list_pending_decisions': return leanDecisions(withoutAnswerProof(data), showsCards);
    default: return data;
  }
}

type ToolResult = { isError?: boolean; content?: unknown; structuredContent?: unknown };

/** Trim a successful answer, keeping the JSON text copy in step with the structured one. */
export function leanToolResult<T>(tool: string, args: Row, result: T, showsCards = true): T {
  const current = result as ToolResult | null | undefined;
  if (!current || current.isError || !isRow(current.structuredContent)) return result;
  const before = current.structuredContent;
  const after = leanAnswer(tool, args, before, showsCards);
  if (after === before) return result;
  let original: string | undefined;
  const content = Array.isArray(current.content) ? current.content.map((block) => {
    if (!isRow(block) || block.type !== 'text' || typeof block.text !== 'string' || !block.text.startsWith('{')) return block;
    original ??= JSON.stringify(before);
    return block.text === original ? { ...block, text: JSON.stringify(after) } : block;
  }) : current.content;
  return { ...current, content, structuredContent: after } as T;
}

/** Terminal clients known to draw no OrgX card. Unknown apps keep the full card data. */
export function clientShowsCards(clientName: string | null | undefined): boolean {
  return !/^claude-code\b/i.test(clientName ?? '');
}
