/** The first read should work with both the full and the lightweight API response. */
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

const flag = (value: unknown) => typeof value === 'boolean' ? value : null;

function compactSystem(item: unknown) {
  const system = object(item);
  const authorized = object(system.authorized);
  return {
    id: system.id ?? null, name: system.name ?? null, kind: system.kind ?? null, readiness: system.readiness ?? null,
    supported: flag(object(system.supported).value),
    connected: flag(object(system.connected).value),
    authorized: { value: flag(authorized.value), read: authorized.read ?? null, act: authorized.act ?? null },
    working_now: flag(object(system.working_now).value),
    unattended: flag(object(system.unattended).value),
    verifiable: flag(object(system.verifiable).value),
    summary: system.summary ?? null,
  };
}

const FIRST_READ_LIMIT = 20;

/** What every connected app saved. Older API versions send none, so it is left out rather than shown as empty. */
function compactMemory(value: unknown) {
  const memory = object(value);
  if (!Array.isArray(memory.facts) || !Array.isArray(memory.rules)) return null;
  const facts_total = typeof memory.facts_total === 'number' ? memory.facts_total : memory.facts.length;
  const rules_total = typeof memory.rules_total === 'number' ? memory.rules_total : memory.rules.length;
  const facts = memory.facts.slice(0, FIRST_READ_LIMIT);
  const rules = memory.rules.slice(-FIRST_READ_LIMIT);
  return {
    facts, rules, facts_total, rules_total,
    missing: Array.isArray(memory.missing) ? memory.missing : [],
    ...(typeof memory.note === 'string' ? { note: memory.note } : {}),
    ...(facts_total > facts.length || rules_total > rules.length ? { more: 'Call again without projection to read the rest.' } : {}),
  };
}

/** Who else works here, what they just did and what they shared. Absent when one person uses the workspace. */
function compactShared(value: unknown) {
  const shared = object(value);
  if (!Array.isArray(shared.recent) || !Array.isArray(shared.files)) return null;
  const files = shared.files.slice(0, FIRST_READ_LIMIT);
  return {
    people: Array.isArray(shared.people) ? shared.people : null,
    ...(shared.handover ? { handover: shared.handover } : {}),
    recent: shared.recent.slice(0, 10), files,
    ...(shared.files.length > files.length ? { files_total: shared.files.length } : {}),
    ...(Array.isArray(shared.shared_with_you) ? { shared_with_you: shared.shared_with_you.slice(0, FIRST_READ_LIMIT) } : {}),
    ...(typeof shared.note === 'string' ? { note: shared.note } : {}),
  };
}

export function projectOnboardingContext(raw: Record<string, unknown>) {
  const data = object(raw.data);
  const workspace = object(data.workspace);
  if (typeof workspace.id !== 'string' || !workspace.id) {
    throw new Error('OrgX could not confirm the workspace. Check account access before continuing.');
  }
  const memory = compactMemory(data.memory);
  const shared = compactShared(data.shared);
  const report = object(data.capability_report);
  const systems = Array.isArray(report.systems) ? report.systems : null;
  const canContinue = flag(report.can_continue_unattended);
  const references = Array.isArray(data.references)
    ? data.references.map(object)
        .filter(ref => ref.type === 'workspace' && ref.id === workspace.id)
        .map(({ type, id, uri, url }) => ({ type, id, uri: uri ?? null, url: url ?? null }))
    : [];
  // Limit the model-facing inventory. Prioritize a usable runner, then other
  // runners, so connector-heavy workspaces still show execution readiness.
  const limit = 8;
  const rank = (value: unknown) => {
    const item = object(value);
    return item.kind !== 'runner' ? 2 : object(item.working_now).value === true ? 0 : 1;
  };
  return {
    data: {
      projection: 'onboarding',
      workspace: {
        id: workspace.id,
        ...(typeof workspace.name === 'string' ? { name: workspace.name } : {}),
      },
      ...(memory ? { memory } : {}),
      ...(shared ? { shared } : {}),
      references,
      capability_report: systems ? {
        systems: [...systems].sort((a, b) => rank(a) - rank(b)).slice(0, limit).map(compactSystem),
        systems_returned_by_api: systems.length,
        truncated: systems.length > limit,
        inventory: report.inventory ?? null,
        can_continue_unattended: canContinue,
        next_unlock: report.next_unlock ?? null,
      } : null,
      ...(typeof data.settings === 'string' ? { settings: data.settings } : {}),
      next_actions: [
        'Offer one checked result now: ask for a draft and the source it should match, call orgx_request_independent_artifact_review with check where this connection offers it, and show the riskiest claim beside the words that back it.',
        ...(canContinue !== true || !systems ? ['Keep this review in chat. Unattended work is unavailable or unconfirmed.'] : []),
        'Use full context only when needed. Confirm authority before saving a rule, submitting work or starting a run.',
      ],
    },
    meta: raw.meta,
  };
}
