import { z } from 'zod';
import { buildAppUrl, buildEntityLink } from './deepLinks';
import { idempotencyKeySchema } from './idempotencyKeySchema';
import { OrgXApiError } from './orgxApi';
import { shapeInWords } from './shapeInWords';

// Older app routes have strict bodies and reject these controls before writing.
// Do not remove them to make an unsupported deployment accept the request.
export const PROFILE_WORK_RETRY_CONTRACT = 'profile_work_update_v1';
const retryReceipt = z.object({
  retry_contract: z.literal(PROFILE_WORK_RETRY_CONTRACT),
  idempotency_key: idempotencyKeySchema,
  idempotent_replay: z.boolean(),
}).passthrough();

const source = z.object({ kind: z.string().max(40), label: z.string().max(400) }).strict();
/** Same draft edits as the app's barDraftSchemas; publication is not an edit. */
export const qualityBarPatch = z.discriminatedUnion('part', [
  z.object({ part: z.literal('criteria'), decide: z.boolean().optional(),
    items: z.array(z.object({ key: z.string().min(1).max(120), name: z.string().max(120), weight: z.number().min(0).max(1), question: z.string().max(600), source }).strict()).max(12).optional(),
    checks: z.array(z.object({ id: z.string().min(1).max(120), label: z.string().min(1).max(160), description: z.string().min(1).max(600), blocking: z.boolean(), checkerId: z.string().min(1).max(160), checkerVersion: z.string().min(1).max(40), added: z.boolean(), source }).strict()).max(20).optional(),
  }).strict(),
  z.object({ part: z.literal('line'), value: z.number().min(30).max(100).optional(), decide: z.boolean().optional() }).strict(),
  z.object({ part: z.literal('references'), pinned: z.record(z.string().guid(), z.boolean()).optional(), decide: z.boolean().optional() }).strict(),
  z.object({ part: z.literal('calibration'), choice: z.enum(['after_publish', 'not_now']).optional(), decide: z.boolean().optional() }).strict(),
  z.object({ part: z.literal('shipRule'), choice: z.enum(['approve_every', 'clear_when_trusted']).optional(), decide: z.boolean().optional() }).strict(),
  z.object({ part: z.literal('reopen'), target: z.enum(['criteria', 'line', 'references', 'calibration', 'shipRule']) }).strict(),
]);

export const qualityBarPatchFields = z.object({
  patches: z.array(shapeInWords(qualityBarPatch, { part: z.enum(['criteria', 'line', 'references', 'calibration', 'shipRule', 'reopen']) },
    'criteria: items [{key, name, weight 0 to 1, question, source}] and checks [{id, label, description, blocking, checkerId, checkerVersion, added, source}], each source {kind, label}. line: value 30 to 100. references: pinned {id: true}. calibration: choice after_publish or not_now. shipRule: choice approve_every or clear_when_trusted. reopen: target, one of the other parts. decide: true settles a part.')).min(1).max(8),
}).strict();
// Limits that a caller rarely meets are checks, not schema, so the tool stays small enough for ChatGPT to list.
const sized = (min: number, max: number) => z.string().trim().refine((value) => value.length >= min && value.length <= max, `Use ${min} to ${max} characters.`);
const oneToTwelve = [(list: unknown[]) => list.length >= 1 && list.length <= 12, 'Send 1 to 12 entries.'] as const;
/**
 * One thing every agent should know about the workspace (what we sell, who buys it...).
 * The app stores a written fact as derived, not confirmed, and never replaces a fact a
 * person confirmed, so there is no readiness field to send.
 */
export const workspaceFactWrite = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,47}$/),
  text: sized(1, 320).optional(),
  label: sized(1, 60).optional(),
  source: sized(1, 120).optional(),
  remove: z.literal(true).optional(),
}).strict().refine((fact) => fact.remove === true || fact.text !== undefined, 'Provide text, or remove: true.');
// The app tidies and refuses the same entries (its ruleStops.ts). Refusing them
// here first tells the calling AI which entry is wrong, before anything is saved.
const stopEntry = (tidy: (entry: string) => string) => z.string().trim().overwrite(tidy)
  .refine((entry) => entry.length >= 3 && entry.length <= 120, 'Use 3 to 120 characters.');
const WORD = /[\p{L}\p{N}]/u;
const hasTwoWords = (command: string) => command.split(' ').filter((part) => WORD.test(part)).length >= 2;
const isInRepository = (path: string) => !/^(?:[/~]|[a-z]:)/i.test(path) && !path.split('/').includes('..');
/** `*.sql` says a kind of file and `*` says nothing; `pricing*.json` and `migrations/**` say which ones. */
const namesAPlace = (path: string) => path.split('/').some((part) => part.includes('*')
  ? part.replace(/^\*+(?:\.[\p{L}\p{N}]+)+$/u, '').replace(/[^\p{L}\p{N}]/gu, '').length >= 3
  : WORD.test(part));
/** What a rule would block in the person's coding tools. OrgX only proposes it; it takes effect when the person approves it in OrgX. */
const ruleStops = z.object({
  files: z.array(stopEntry((path) => path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/(?<=.)\/+$/, ''))
    .refine(isInRepository, 'Send a path inside the repository, such as pricing.json or migrations/**.')
    .refine((path) => !/[{}?!]/.test(path), 'Only * and ** work as patterns. List each file or folder instead.')
    .refine(namesAPlace, 'Too broad. Name a real file or folder, such as pricing.json or migrations/**.')).refine(...oneToTwelve).optional(),
  commands: z.array(stopEntry((text) => text.replace(/\s+/g, ' '))
    .refine(hasTwoWords, 'Too broad. Use at least two words of the command, such as drop table customers.')).refine(...oneToTwelve).optional(),
}).strict().refine((stops) => stops.commands !== undefined || stops.files !== undefined, 'Send files, commands or both.');
/** Something the person corrected, checked on later work. `about` limits it to one client or subject. */
export const workspaceRuleWrite = z.object({
  statement: sized(8, 240),
  about: sized(2, 80).optional(),
  remove: z.literal(true).optional(),
  stops: ruleStops.optional()
    .describe('For a rule coding tools could break. files: paths the person named (pricing.json, migrations/**). None named? Leave stops out, OrgX looks. commands: text they contain, two words or more. Not with about or remove.'),
}).strict()
  .refine((rule) => !rule.stops || rule.about === undefined, { path: ['stops'], message: 'A block cannot tell which client the work is for. Leave out stops, or leave out about if the rule holds for all work.' })
  .refine((rule) => !rule.stops || rule.remove === undefined, { path: ['stops'], message: 'Leave out stops when dropping a rule. Only the person can turn a block off.' });
/** One text file or skill the people in a workspace share. */
const fullFileWrite = z.object({
  name: sized(1, 120),
  skill: z.boolean().optional(),
  /** What skill becomes below. Fields are checked twice, so the second pass must accept it. */
  kind: z.enum(['file', 'skill']).optional(),
  content: z.string().optional(),
  expected_version: z.number().optional(),
  remove: z.literal(true).optional(),
}).strict().refine((file) => file.remove === true || Boolean(file.content), 'Provide content, or remove: true.');
export const workspaceFileWrite = shapeInWords(fullFileWrite, { name: z.string() }, 'content: whole text. expected_version: the one you read, to replace or remove. skill, remove: true.')
  .transform(({ skill, ...file }) => ({ ...file, ...(skill === undefined ? {} : { kind: skill ? 'skill' : 'file' }) }));
export const workspaceProfileFields = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  facts: z.array(workspaceFactWrite).refine(...oneToTwelve).optional(),
  rules: z.array(workspaceRuleWrite).refine(...oneToTwelve).optional(),
  files: z.array(workspaceFileWrite).optional(),
}).strict().refine((fields) => Object.values(fields).some((value) => value !== undefined), 'Provide name, description, facts, rules or files.');
const savedFacts = z.object({
  written: z.array(z.string()), skipped_confirmed: z.array(z.string()),
  removed: z.array(z.string()).optional(), not_found: z.array(z.string()).optional(), not_saved_full: z.array(z.string()).optional(),
});
const savedFiles = z.object({
  saved: z.array(z.object({ name: z.string(), version: z.number() })), removed: z.array(z.string()), not_found: z.array(z.string()),
  conflicts: z.array(z.object({ name: z.string(), current_version: z.number() })),
});
function filesMessage(files: z.infer<typeof savedFiles>): string {
  return [
    files.saved.length ? `Saved ${files.saved.map((file) => `${file.name} (version ${file.version})`).join(', ')}. Everyone in this workspace can read it from their own apps.` : '',
    files.removed.length ? `Removed: ${files.removed.join(', ')}.` : '',
    files.not_found.length ? `No file named: ${files.not_found.join(', ')}.` : '',
    ...files.conflicts.map((file) => `Not saved: ${file.name} is already at version ${file.current_version}. Read it with orgx_get_workspace_context file, keep the other person's changes, then save with expected_version ${file.current_version}.`),
  ].filter(Boolean).join(' ');
}
function factsMessage(facts: z.infer<typeof savedFacts>): string {
  return [
    facts.written.length || !facts.removed?.length ? `${facts.written.length} fact(s) saved as derived; a person confirms them. Every app connected to this workspace can read them.` : '',
    facts.skipped_confirmed.length ? `Not changed, already confirmed by a person: ${facts.skipped_confirmed.join(', ')}.` : '',
    facts.removed?.length ? `Forgotten: ${facts.removed.join(', ')}.` : '',
    facts.not_found?.length ? `Nothing saved under: ${facts.not_found.join(', ')}.` : '',
    facts.not_saved_full?.length ? `Not saved, memory is full: ${facts.not_saved_full.join(', ')}. Ask the person which facts to drop, then send remove: true for those.` : '',
  ].filter(Boolean).join(' ');
}
// A rule's own page. It moved from /precedents to /rulebook, and an app of either age may answer.
const managePath = z.string().regex(/^\/(?:rulebook|precedents)\//);
const savedBlock = z.object({
  status: z.enum(['needs_you', 'on', 'off', 'not_proposed']),
  stops: z.object({ commands: z.array(z.string()).optional(), files: z.array(z.string()).optional() }),
  approve_path: z.string().startsWith('/decisions/').optional().catch(undefined),
  manage_path: managePath.optional().catch(undefined),
}).passthrough();
const savedRules = z.object({
  // A block this server cannot read must not make a saved rule look lost, or be reported as on.
  saved: z.array(z.object({ statement: z.string(), about: z.string().nullish(), block: savedBlock.optional().catch(undefined) }).passthrough()),
  removed: z.array(z.string()), not_found: z.array(z.string()),
  still_blocking: z.array(z.object({ statement: z.string(), manage_path: managePath })).optional().catch(undefined),
});
const orList = (items: string[]) => items.length > 1 ? `${items.slice(0, -1).join(', ')} or ${items.at(-1)}` : items.join('');
/** For a page the person has to press on. ChatGPT can turn an address into a button of its own, and those have opened nothing. */
const WRITTEN_LINK = 'Write this out as a link in your answer, not as a button';
/** Names what the answer covers, which can be less than what was asked for. Links come last: a chat app can take a full stop into one. */
function blockMessage({ status, stops, approve_path, manage_path }: z.infer<typeof savedBlock>, webUrl?: string | null): string {
  const named = [
    stops.files?.length ? `changes to ${orList(stops.files)}` : '',
    stops.commands?.length ? `commands containing ${orList(stops.commands.map((text) => `"${text}"`))}` : '',
  ].filter(Boolean).join(', and ') + (stops.files?.length && stops.commands?.length ? ',' : '');
  switch (status) {
    case 'needs_you':
      return `It can also stop ${named} in the person's connected coding tools, but nothing is stopped until they approve it. ${WRITTEN_LINK}, so they can approve it on a phone or a computer: ${buildAppUrl(approve_path ?? buildEntityLink('decision', '').path, webUrl)}`;
    case 'on':
      return `It already stops ${named} in the person's connected coding tools, and nothing more.${manage_path ? ` Only they can change that, at this link: ${buildAppUrl(manage_path, webUrl)}` : ''}`;
    case 'off':
      return 'The person already chose not to block this in their coding tools, so do not ask them again.';
    case 'not_proposed':
      return 'Only the rule was saved. It does not stop anything in the person\'s coding tools.';
  }
}
function rulesMessage(rules: z.infer<typeof savedRules>, webUrl?: string | null): string {
  return [
    ...rules.saved.map((rule) => {
      const checked = `OrgX will check this from now on${rule.about ? ` for ${rule.about}` : ''}: ${rule.statement}`;
      return rule.block ? `${checked}${/\p{P}$/u.test(checked) ? '' : '.'} ${blockMessage(rule.block, webUrl)}` : checked;
    }),
    rules.removed.length ? `${rules.removed.length} rule(s) dropped.` : '',
    rules.not_found.length ? `${rules.not_found.length} rule(s) to drop were not found.` : '',
    ...(rules.still_blocking ?? []).map((rule) => `The rule "${rule.statement}" still blocks in the person's connected coding tools. Only they can turn it off. ${WRITTEN_LINK}: ${buildAppUrl(rule.manage_path, webUrl)}`),
  ].filter(Boolean).join(' ');
}
/**
 * The app puts why it refused in details, and only its headline would reach the
 * AI. An app deployed before blocks existed refuses stops and saves nothing.
 */
function explainRefusal(error: unknown): unknown {
  if (!(error instanceof OrgXApiError) || error.statusCode !== 400) return error;
  const details = z.object({ fieldErrors: z.record(z.string(), z.array(z.string())) }).safeParse(error.backendDetails);
  const reasons = details.success ? [...new Set(Object.values(details.data.fieldErrors).flat())] : [];
  if (reasons.some((reason) => /^Unrecognized key.*"stops"/.test(reason)))
    error.message = 'Nothing was saved: this OrgX cannot take stops yet. Send the rule again without stops, and tell the person it is checked but not blocked.';
  else if (reasons.length) error.message = `${error.message}. ${reasons.join(' ')}`;
  return error;
}
/** One shared setting. The app decides what an agent may change; the rest becomes a suggestion. */
export const settingFields = z.object({
  value: z.union([z.string().max(200), z.number(), z.boolean(), z.array(z.string().max(200)).max(200)])
    .describe('The new value: a choice, true or false, dollars, a time such as 7:30 AM, or the whole list of what should be on.'),
  why: z.string().trim().min(1).max(240).optional().describe('One sentence the person reads beside the change or suggestion.'),
}).strict();
const settingKey = z.string().trim().max(240).regex(/^[a-z][a-z_]*\.[a-z0-9][a-z0-9._-]*$/i, 'id is a setting key, such as spend.daily_limit or tools.github.');
const settingResult = z.object({
  key: z.string(), message: z.string(),
  status: z.enum(['changed', 'partly', 'unchanged', 'suggested', 'refused', 'conflict']),
}).passthrough();
const SETTING_REVIEW_PATH = '/settings#setup';

const PROFILE_WORK_TYPES: readonly unknown[] = ['quality_bar', 'workspace', 'setting'];
/** Types saved by their own route, outside work records. */
export const isProfileWorkType = (type: unknown): boolean => PROFILE_WORK_TYPES.includes(type);

const kindKey = z.string().trim().min(1).max(200).regex(/^[a-z0-9_.-]+$/i);

export function validateProfileWorkUpdate(args: Record<string, unknown>): void {
  if (isProfileWorkType(args.type)) {
    if (args.artifact !== undefined) throw new Error('Workspace, quality_bar and setting accept fields only.');
    if (args.type === 'setting') {
      settingKey.parse(args.id);
      settingFields.parse(args.fields);
    } else if (args.type === 'quality_bar') {
      kindKey.parse(args.id);
      qualityBarPatchFields.parse(args.fields);
    } else {
      z.string().guid().parse(args.id);
      workspaceProfileFields.parse(args.fields);
      if (args.workspace_id !== undefined && args.workspace_id !== args.id)
        throw new Error('workspace_id must match the workspace id being edited.');
    }
    return;
  }
  if (args.fields && typeof args.fields === 'object' && 'patches' in args.fields)
    throw new Error('fields.patches applies to type quality_bar only.');
  if (args.fields && typeof args.fields === 'object' && 'value' in args.fields)
    throw new Error('fields.value applies to type setting only.');
}

export async function executeProfileWorkUpdate(
  args: Record<string, unknown>,
  request: (path: string, init: { method: string; body: string; headers: Record<string, string> }) => Promise<Record<string, unknown>>,
  /** How the connected app names itself. Kept beside what it saves; never proof of identity. */
  clientName?: string | null,
  /** The OrgX web app this server belongs to (ORGX_WEB_URL), for links a person opens. */
  webUrl?: string | null,
) {
  validateProfileWorkUpdate(args);
  const key = idempotencyKeySchema.parse(args.idempotency_key);
  const headers = { 'Idempotency-Key': key };
  const retry = { retry_contract: PROFILE_WORK_RETRY_CONTRACT, idempotency_key: key };
  const workspaceId = args.workspace_id === undefined ? undefined : z.string().guid().parse(args.workspace_id);
  let data: Record<string, unknown>;
  let message: string;
  let raw: Record<string, unknown>;
  let updated = true;
  if (args.type === 'quality_bar') {
    const fields = qualityBarPatchFields.parse(args.fields);
    raw = await request('/api/v1/quality-bars/drafts', { method: 'POST', headers,
      body: JSON.stringify({ kind_key: kindKey.parse(args.id), patches: fields.patches, ...(workspaceId ? { workspace_id: workspaceId } : {}), ...retry }),
    });
    const saved = z.object({ draft: z.object({ id: z.string().guid(), kindKey, status: z.literal('open') }).passthrough(),
      review_path: z.string().startsWith('/settings/quality/'), publish: z.literal('person_only'), created: z.boolean(),
    }).passthrough().parse(raw.data);
    if (saved.draft.kindKey !== args.id) throw new Error('Quality bar acknowledgement does not match the requested kind.');
    data = { id: saved.draft.id, type: 'quality_bar', name: saved.draft.kindKey, status: saved.draft.status,
      review_path: saved.review_path, publish: saved.publish, draft: saved.draft };
    message = `Draft saved. A person publishes it at ${saved.review_path}.`;
  } else if (args.type === 'workspace') {
    // A header, not a body field: older app routes refuse unknown body fields.
    const savedBy = clientName?.replace(/[^\x20-\x7e]/g, '').trim().slice(0, 80);
    raw = await request('/api/v1/workspaces/profile', { method: 'PATCH', headers: savedBy ? { ...headers, 'X-OrgX-Client-Name': savedBy } : headers,
      body: JSON.stringify({ ...workspaceProfileFields.parse(args.fields), workspace_id: args.id, ...retry }),
    }).catch((error: unknown) => { throw explainRefusal(error); });
    const saved = z.object({ workspace: z.object({ id: z.string().guid(), name: z.string(), description: z.string().nullable() }).passthrough(),
      facts: savedFacts.optional(),
      rules: savedRules.optional(), files: savedFiles.optional() }).parse(raw.data);
    if (saved.workspace.id !== args.id) throw new Error('Workspace acknowledgement does not match the requested workspace.');
    data = { ...saved.workspace, ...(saved.facts ? { facts: saved.facts } : {}), ...(saved.rules ? { rules: saved.rules } : {}), ...(saved.files ? { files: saved.files } : {}) };
    // A save that only met a newer version changed nothing.
    if (saved.files && !saved.files.saved.length && !saved.files.removed.length && !saved.facts && !saved.rules) updated = false;
    message = [
      saved.facts && factsMessage(saved.facts),
      saved.rules && rulesMessage(saved.rules, webUrl),
      saved.files && filesMessage(saved.files),
    ].filter(Boolean).join(' ') || 'Workspace updated.';
  } else if (args.type === 'setting') {
    const id = settingKey.parse(args.id);
    raw = await request('/api/v1/setup', { method: 'PATCH', headers,
      body: JSON.stringify({ changes: [{ key: id, ...settingFields.parse(args.fields) }], ...(workspaceId ? { workspace_id: workspaceId } : {}), ...retry }),
    });
    const [saved] = z.object({ results: z.array(settingResult).length(1) }).passthrough().parse(raw.data).results;
    if (saved!.key !== id) throw new Error('Setting acknowledgement does not match the requested setting.');
    // Refused leaves nothing behind, so it must not read as a saved change.
    if (saved!.status === 'refused' || saved!.status === 'conflict') throw new Error(saved!.message);
    updated = saved!.status === 'changed' || saved!.status === 'partly';
    data = { ...saved!, id, type: 'setting', review_path: SETTING_REVIEW_PATH };
    message = saved!.message;
  } else {
    throw new Error('Unsupported profile work update.');
  }
  const receipt = retryReceipt.parse(raw.data);
  if (receipt.idempotency_key !== key) throw new Error('Profile write acknowledgement does not match the retry key.');
  return { _v2_tool: 'orgx_write' as const, operation: 'update' as const, ok: true, updated,
    type: String(args.type), id: String(args.id), data, message, idempotent_replay: receipt.idempotent_replay, ...(raw.meta ? { meta: raw.meta } : {}) };
}
