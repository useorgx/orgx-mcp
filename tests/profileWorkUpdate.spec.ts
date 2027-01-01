import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { executeProfileWorkUpdate, PROFILE_WORK_RETRY_CONTRACT, qualityBarPatch, qualityBarPatchFields, validateProfileWorkUpdate } from '../src/profileWorkUpdate';
import { getWorkflowToolContract } from '../src/workflowTools';
import { CANONICAL_OUTPUT_SCHEMAS } from '../src/openaiOutputSchemas/canonical';
import { OrgXApiError } from '../src/orgxApi';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const tool = getWorkflowToolContract('orgx_update_work')!;
const args = (input: Record<string, unknown>) => tool.toCanonicalArgs(z.object(tool.inputSchema).strict().parse({ idempotency_key: 'profile:update:v1', ...input }));
const bar = { type: 'quality_bar', id: 'marketing.content_pack', workspace_id: ID, fields: { patches: [{ part: 'line', value: 85 }] } };
const criteria = qualityBarPatch.options[0];
const retry = { retry_contract: PROFILE_WORK_RETRY_CONTRACT, idempotency_key: 'profile:update:v1' };
const savedBar = { data: { draft: { id: OTHER, kindKey: bar.id, status: 'open', parts: {} }, created: false, publish: 'person_only', review_path: `/settings/quality/${bar.id}?tighten=criteria`, ...retry, idempotent_replay: false }, meta: { apiVersion: '1', workspaceId: ID } };

const rule = { statement: 'Never drop the customers table.', stops: { commands: ['drop table customers', 'truncate customers'] } };
const rulesInput = (...rules: unknown[]) => ({ type: 'workspace', id: ID, fields: { rules } });
/** Saves one rule against an app that answers with these `data.rules`. */
const saveRules = (rules: Record<string, unknown>, input: unknown = rule, webUrl?: string) => {
  const request = vi.fn().mockResolvedValue({ data: { workspace: { id: ID, name: 'OrgX', description: null }, rules: { saved: [], removed: [], not_found: [], ...rules }, ...retry, idempotent_replay: false } });
  return executeProfileWorkUpdate(args(rulesInput(input)), request, null, webUrl).then((result) => ({ result, request }));
};
/** What the calling AI reads when its arguments are refused, or null when they are accepted. */
const refusal = (input: Record<string, unknown>) => {
  const parsed = z.object(tool.inputSchema).safeParse({ idempotency_key: 'profile:update:v1', ...input });
  return parsed.success ? null : parsed.error.issues.map((issue) => `${issue.message} at ${z.core.toDotPath(issue.path)}`).join('\n');
};
const savedWith = (block?: unknown) => ({ saved: [{ key: 'said_1', statement: rule.statement, about: null, ...(block === undefined ? {} : { block }) }] });
const CHECKED = `OrgX will check this from now on: ${rule.statement}`;

describe('quality bar drafts and workspace profile through update work', () => {
  it('posts bounded draft patches, retains the retry key and exposes the human publication gate', async () => {
    const request = vi.fn().mockResolvedValue(savedBar);
    const result = await executeProfileWorkUpdate(args(bar), request);
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0]?.[0]).toBe('/api/v1/quality-bars/drafts');
    expect(request.mock.calls[0]?.[1]).toEqual({ method: 'POST', headers: { 'Idempotency-Key': 'profile:update:v1' }, body: JSON.stringify({ kind_key: bar.id, patches: bar.fields.patches, workspace_id: ID, ...retry }) });
    expect(result.data).toMatchObject({ status: 'open', publish: 'person_only', review_path: savedBar.data.review_path });
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);
  });

  it('patches only owner-editable profile fields and supports clearing the description', async () => {
    const request = vi.fn().mockResolvedValue({ data: { workspace: { id: ID, name: 'OrgX', description: null }, ...retry, idempotent_replay: true } });
    const result = await executeProfileWorkUpdate(args({ type: 'workspace', id: ID, fields: { name: 'OrgX', description: null } }), request);
    expect(request.mock.calls[0]).toEqual(['/api/v1/workspaces/profile', { method: 'PATCH', headers: { 'Idempotency-Key': 'profile:update:v1' }, body: JSON.stringify({ name: 'OrgX', description: null, workspace_id: ID, ...retry }) }]);
    expect(result.data).toMatchObject({ id: ID, description: null });
    expect(result.idempotent_replay).toBe(true);
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);
  });

  it('shares files, names the version, and tells the app how to settle a clash with a partner', async () => {
    const files = [{ name: 'Where we are', content: 'Done: list. Next: calls.' }, { name: 'Tone', content: 'Plain.', skill: true }];
    const answer = (saved: unknown[], conflicts: unknown[]) => vi.fn().mockResolvedValue({ data: { workspace: { id: ID, name: 'OrgX', description: null }, files: { saved, removed: [], not_found: [], conflicts }, ...retry, idempotent_replay: false } });
    const request = answer([{ name: 'Where we are', version: 2 }], []);
    const result = await executeProfileWorkUpdate(args({ type: 'workspace', id: ID, fields: { files } }), request);
    expect(JSON.parse(request.mock.calls[0]?.[1].body).files).toEqual([files[0], { name: 'Tone', content: 'Plain.', kind: 'skill' }]);
    expect(result.message).toContain('Saved Where we are (version 2)');
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);

    const clash = await executeProfileWorkUpdate(args({ type: 'workspace', id: ID, fields: { files: [files[0]] } }), answer([], [{ name: 'Where we are', current_version: 3 }]));
    expect(clash.message).toContain('Not saved: Where we are is already at version 3');
    expect(clash.message).toContain('expected_version 3');
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(clash).success).toBe(true);
    expect(refusal({ type: 'workspace', id: ID, fields: { files: [{ name: 'Empty' }] } })).not.toBeNull();
    expect(refusal({ type: 'workspace', id: ID, fields: { facts: [] } })).toContain('Send 1 to 12 entries.');
  });

  it('writes workspace facts and says which were saved and which a person had already confirmed', async () => {
    const facts = [{ key: 'offer', text: 'Checked agent work', source: 'artifact:homepage' }, { key: 'buyer', text: 'Everyone' }];
    const request = vi.fn().mockResolvedValue({ data: { workspace: { id: ID, name: 'OrgX', description: null }, facts: { written: ['offer'], skipped_confirmed: ['buyer'] }, ...retry, idempotent_replay: false } });
    const result = await executeProfileWorkUpdate(args({ type: 'workspace', id: ID, fields: { facts } }), request);
    expect(JSON.parse(request.mock.calls[0]?.[1].body)).toMatchObject({ facts, workspace_id: ID });
    expect(result.data).toMatchObject({ facts: { written: ['offer'], skipped_confirmed: ['buyer'] } });
    expect(result.message).toContain('1 fact(s) saved as derived');
    expect(result.message).toContain('buyer');
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);
    for (const bad of [{ facts: [] }, { facts: [{ key: 'offer', text: 'x', readiness: 'known' }] }, { facts: [{ key: 'Bad Key', text: 'x' }] }, { facts: [{ key: 'offer', text: 'x'.repeat(321) }] }])
      expect(() => validateProfileWorkUpdate({ type: 'workspace', id: ID, fields: bad })).toThrow();
  });

  it('says which app is saving, can forget a fact, and reports a full memory', async () => {
    const facts = { written: [], skipped_confirmed: [], removed: ['old_plan'], not_saved_full: ['one_more'] };
    const request = vi.fn().mockResolvedValue({ data: { workspace: { id: ID, name: 'OrgX', description: null }, facts, ...retry, idempotent_replay: false } });
    const input = args({ type: 'workspace', id: ID, fields: { facts: [{ key: 'old_plan', remove: true }, { key: 'one_more', text: 'New' }] } });
    const result = await executeProfileWorkUpdate(input, request, 'Grok\nBot');
    expect(request.mock.calls[0]?.[1].headers).toEqual({ 'Idempotency-Key': 'profile:update:v1', 'X-OrgX-Client-Name': 'GrokBot' });
    expect(JSON.parse(request.mock.calls[0]?.[1].body)).not.toHaveProperty('client');
    expect(result.message).toBe('Forgotten: old_plan. Not saved, memory is full: one_more. Ask the person which facts to drop, then send remove: true for those.');
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);
    expect(() => args({ type: 'workspace', id: ID, fields: { facts: [{ key: 'no_text' }] } })).toThrow();
  });

  it('saves a correction as something OrgX checks from now on', async () => {
    const rules = [{ statement: 'Never mention ad spend', about: 'Northbeam' }];
    const saved = { saved: [{ key: 'said_1', ...rules[0] }], removed: [], not_found: [] };
    const request = vi.fn().mockResolvedValue({ data: { workspace: { id: ID, name: 'OrgX', description: null }, rules: saved, ...retry, idempotent_replay: false } });
    const result = await executeProfileWorkUpdate(args({ type: 'workspace', id: ID, fields: { rules } }), request);
    expect(JSON.parse(request.mock.calls[0]?.[1].body)).toMatchObject({ rules, workspace_id: ID });
    expect(result.data).toMatchObject({ rules: saved });
    expect(result.message).toBe('OrgX will check this from now on for Northbeam: Never mention ad spend');
    expect(() => args({ type: 'workspace', id: ID, fields: { rules: [{ statement: 'short' }] } })).toThrow();
  });

  it('sends what a rule should stop, and hands back one full link to sign before anything is stopped', async () => {
    const block = { status: 'needs_you', stops: rule.stops, approve_path: `/decisions/${OTHER}` };
    const { result, request } = await saveRules(savedWith(block));
    expect(JSON.parse(request.mock.calls[0]?.[1].body)).toMatchObject({ rules: [rule], workspace_id: ID });
    expect(result.data).toMatchObject({ rules: { saved: [{ block }] } });
    expect(result.message).toBe(`${CHECKED} It can also stop commands containing "drop table customers" or "truncate customers" in the person's connected coding tools, but nothing is stopped until they approve it. Write this out as a link in your answer, not as a button, so they can approve it on a phone or a computer: https://useorgx.com/decisions/${OTHER}`);
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);

    const files = { files: ['pricing.json', 'migrations/**', 'billing/rates.csv'] };
    const staging = await saveRules(savedWith({ ...block, stops: files }), { statement: rule.statement, stops: { files: ['./pricing.json', 'migrations\\**', 'billing/rates.csv/'] } }, 'https://staging.useorgx.com');
    expect(JSON.parse(staging.request.mock.calls[0]?.[1].body).rules[0].stops).toEqual(files);
    expect(staging.result.message).toContain('stop changes to pricing.json, migrations/** or billing/rates.csv in');
    expect(staging.result.message).toMatch(new RegExp(`: https://staging\\.useorgx\\.com/decisions/${OTHER}$`));
  });

  it('names both when one rule covers a file and the command that changes it', async () => {
    const both = { statement: 'Nobody changes our prices without asking me.', stops: { files: ['pricing.json'], commands: ['npm run prices', 'update prices'] } };
    const { result, request } = await saveRules({ saved: [{ key: 'said_1', statement: both.statement, about: null, block: { status: 'needs_you', stops: both.stops, approve_path: `/decisions/${OTHER}` } }] }, both);
    expect(JSON.parse(request.mock.calls[0]?.[1].body).rules).toEqual([both]);
    expect(result.message).toContain('It can also stop changes to pricing.json, and commands containing "npm run prices" or "update prices", in the person\'s connected coding tools');
  });

  it('says only what is true for a block that is on, refused by the person, or could not be proposed', async () => {
    const message = async (block: Record<string, unknown>) => (await saveRules(savedWith({ stops: { commands: ['drop table customers'] }, ...block }))).result.message;
    // Names what the live block covers, not the longer list that was sent.
    expect(await message({ status: 'on', manage_path: '/rulebook/claim_1' })).toBe(`${CHECKED} It already stops commands containing "drop table customers" in the person's connected coding tools, and nothing more. Only they can change that, at this link: https://useorgx.com/rulebook/claim_1`);
    expect(await message({ status: 'off', manage_path: '/rulebook/claim_1' })).toBe(`${CHECKED} The person already chose not to block this in their coding tools, so do not ask them again.`);
    expect(await message({ status: 'not_proposed' })).toBe(`${CHECKED} Only the rule was saved. It does not stop anything in the person's coding tools.`);
    // A rule said without a full stop still reads as its own sentence.
    const [said] = savedWith({ status: 'not_proposed', stops: rule.stops }).saved;
    expect((await saveRules({ saved: [{ ...said, statement: 'Never drop the customers table' }] })).result.message).toMatch(/^OrgX will check this from now on: Never drop the customers table\. Only the rule was saved\./);
  });

  it('says a dropped rule still blocks, and that only the person can turn it off', async () => {
    const { result } = await saveRules({ removed: [rule.statement], still_blocking: [{ statement: rule.statement, manage_path: '/rulebook/claim_1' }] }, { statement: rule.statement, remove: true });
    expect(result.message).toBe(`1 rule(s) dropped. The rule "${rule.statement}" still blocks in the person's connected coding tools. Only they can turn it off. Write this out as a link in your answer, not as a button: https://useorgx.com/rulebook/claim_1`);
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);
  });

  it('still reads the address a rule had before its page moved', async () => {
    const { result } = await saveRules({ removed: [rule.statement], still_blocking: [{ statement: rule.statement, manage_path: '/precedents/claim_1' }] }, { statement: rule.statement, remove: true });
    expect(result.message).toContain('still blocks in the person\'s connected coding tools. Only they can turn it off. Write this out as a link in your answer, not as a button: https://useorgx.com/precedents/claim_1');
  });

  it('keeps a saved rule saved, and claims no block, when the answer has none it can read', async () => {
    for (const block of [undefined, { status: 'paused', stops: rule.stops }, { status: 'on' }, 'on']) {
      const { result } = await saveRules(savedWith(block));
      expect(result.message, JSON.stringify(block)).toBe(CHECKED);
    }
    expect((await saveRules({ removed: [rule.statement], still_blocking: 'yes' }, { statement: rule.statement, remove: true })).result.message).toBe('1 rule(s) dropped.');
    // Never a link to somewhere else: the list of waiting decisions holds the card too.
    for (const approve_path of [undefined, '//example.com/decisions/1', 'https://example.com/decisions/1'])
      expect((await saveRules(savedWith({ status: 'needs_you', stops: rule.stops, approve_path }))).result.message).toMatch(/: https:\/\/useorgx\.com\/decisions\?status=pending$/);
  });

  it('refuses a block that is too broad or cannot work, and says what to send instead', () => {
    const { statement } = rule;
    const commands = (...entries: unknown[]) => ({ statement, stops: { commands: entries } });
    const files = (...entries: unknown[]) => ({ statement, stops: { files: entries } });
    for (const [input, reason] of [
      [{ statement, stops: {} }, 'Send files, commands or both. at fields.rules[0].stops'],
      ...['git', 'git --', '&& git'].map((command) => [commands('drop table customers', command), 'Too broad. Use at least two words of the command, such as drop table customers. at fields.rules[0].stops.commands[1]'] as const),
      ...['***', '**/*', '*.ts', '**/*.test.ts', './*'].map((path) => [files(path), 'Too broad. Name a real file or folder, such as pricing.json or migrations/**. at fields.rules[0].stops.files[0]'] as const),
      ...['/etc/hosts', '~/pricing.json', 'C:\\pricing.json', '../pricing.json'].map((path) => [files(path), 'Send a path inside the repository, such as pricing.json or migrations/**. at fields.rules[0].stops.files[0]'] as const),
      ...['src/{a,b}.ts', 'pricing?.json', '!pricing.json'].map((path) => [files(path), 'Only * and ** work as patterns. List each file or folder instead. at fields.rules[0].stops.files[0]'] as const),
      [files(), 'Send 1 to 12 entries. at fields.rules[0].stops.files'],
      [files(...Array.from({ length: 13 }, (_, i) => `file${i}.json`)), 'Send 1 to 12 entries. at fields.rules[0].stops.files'],
      [files(' a '), 'Use 3 to 120 characters. at fields.rules[0].stops.files[0]'],
      [files('a'.repeat(121)), 'Use 3 to 120 characters. at fields.rules[0].stops.files[0]'],
      [{ statement, stops: ['pricing.json'] }, 'Invalid input: expected object, received array (rules[0].stops) at fields'],
      [{ statement, stops: { paths: ['pricing.json'] } }, 'Unrecognized key: "paths" at fields.rules[0].stops'],
      [{ ...rule, about: 'Northbeam' }, 'A block cannot tell which client the work is for. Leave out stops, or leave out about if the rule holds for all work. at fields.rules[0].stops'],
      [{ ...rule, remove: true }, 'Leave out stops when dropping a rule. Only the person can turn a block off. at fields.rules[0].stops'],
    ] as const) expect(refusal(rulesInput(input)), JSON.stringify(input)).toContain(reason);
    for (const input of [{ statement, stops: { ...rule.stops, files: ['pricing.json'] } }, commands('rm -rf'), commands(...Array.from({ length: 12 }, (_, i) => `drop table t${i}`)), files('pricing.json', 'migrations/**', 'src/**/*.ts', '**/pricing.json', 'pricing*.json', './.env', 'app/[id]/page.tsx')])
      expect(refusal(rulesInput(input)), JSON.stringify(input)).toBeNull();
  });

  it('gives the reason from the kind of fields that was sent, not from one that was not', () => {
    const broken = rulesInput({ statement: rule.statement, stops: 'pricing.json' });
    expect(refusal({ ...broken, fields: { description: 'Made-up lamps.', ...broken.fields } })).toBe('Invalid input: expected object, received string (rules[0].stops) at fields');
    expect(refusal({ type: 'task', id: ID, fields: { description: 'Paint it.', priority: 'soon' } })).toMatch(/^Invalid option: expected one of "low".* \(priority\) at fields$/);
    expect(refusal({ type: 'task', id: ID, fields: { metadata: { owner: 'Dana', stage: 2 } } }))
      .toBe('Unrecognized keys: "owner", "stage". metadata takes only notes, tags and, on a task, acceptance_criteria. Anything else belongs in description or notes at fields.metadata');
    // Nothing says which kind was meant.
    for (const fields of [{}, { colour: 'red' }]) expect(refusal({ type: 'task', id: ID, fields })).toBe('Invalid input at fields');
  });

  it('says why the app refused a rule, and what to send to an app that cannot take stops yet', async () => {
    const refused = (reason: string) => executeProfileWorkUpdate(args(rulesInput(rule)), vi.fn().mockRejectedValue(new OrgXApiError('Invalid workspace profile edit', 'API 400', 400, {
      backendCode: 'invalid_body', backendDetails: { formErrors: [], fieldErrors: { rules: [reason] } },
    })));
    await expect(refused('Unrecognized key: "stops"')).rejects.toMatchObject({ statusCode: 400, message: 'Nothing was saved: this OrgX cannot take stops yet. Send the rule again without stops, and tell the person it is checked but not blocked.' });
    await expect(refused('This looks like a password, key or token.')).rejects.toThrow('Invalid workspace profile edit. This looks like a password, key or token.');
  });

  it('changes one setting, and says plainly when it only became a suggestion', async () => {
    const setting = { type: 'setting', id: 'spend.daily_limit', workspace_id: ID, fields: { value: 4, why: 'Quiet week.' } };
    const answer = (status: string, message: string) => vi.fn().mockResolvedValue({ data: { results: [{ key: setting.id, status, message, value: 4, words: '$4 a day' }], ...retry, idempotent_replay: false } });
    const changed = answer('changed', 'Daily spend limit is now $4 a day.');
    const result = await executeProfileWorkUpdate(args(setting), changed);
    expect(changed.mock.calls[0]).toEqual(['/api/v1/setup', { method: 'PATCH', headers: { 'Idempotency-Key': 'profile:update:v1' }, body: JSON.stringify({ changes: [{ key: setting.id, value: 4, why: 'Quiet week.' }], workspace_id: ID, ...retry }) }]);
    expect(result).toMatchObject({ updated: true, id: setting.id, message: 'Daily spend limit is now $4 a day.' });
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(result).success).toBe(true);

    const waiting = await executeProfileWorkUpdate(args(setting), answer('suggested', 'Your suggestion waits for a person.'));
    expect(waiting).toMatchObject({ updated: false, data: { status: 'suggested', review_path: '/settings#setup' } });
    expect(CANONICAL_OUTPUT_SCHEMAS.orgx_write.safeParse(waiting).success).toBe(true);

    await expect(executeProfileWorkUpdate(args(setting), answer('refused', 'It can be at most $50 a day.'))).rejects.toThrow('at most $50');
    await expect(executeProfileWorkUpdate(args({ ...setting, id: 'spend.other' }), answer('changed', 'ok'))).rejects.toThrow('does not match');
    for (const id of ['tools.google-drive', 'bars.eng.pull_request'])
      expect(() => validateProfileWorkUpdate({ ...setting, id })).not.toThrow();
    for (const bad of [{ ...setting, id: 'Daily limit' }, { ...setting, fields: { why: 'x' } }, { ...setting, fields: { value: 4, actor: 'person' } }, { type: 'task', id: ID, fields: { value: 4 } }])
      expect(() => args(bad), JSON.stringify(bad)).toThrow();
  });

  it('rejects publication, cross-type patches and non-content workspace fields before a request', () => {
    for (const input of [
      { ...bar, fields: { patches: [{ part: 'publish' }] } },
      { ...bar, fields: { patches: [] } },
      { ...bar, fields: { title: 'Invalid' } },
      { ...bar, id: '../other' },
      { ...bar, fields: { patches: [{ part: 'line', value: 101 }] } },
      { type: 'task', id: ID, fields: bar.fields },
      { type: 'task', id: ID, fields: { description: null } },
      { type: 'workspace', id: ID, fields: { priority: 'high' } },
      { type: 'workspace', id: ID, workspace_id: OTHER, fields: { name: 'Other' } },
      { type: 'workspace', id: ID, fields: { name: 'x'.repeat(121) } },
      { type: 'workspace', id: ID, fields: { description: 'x'.repeat(2001) } },
      { type: 'workspace', id: ID, artifact: { name: 'Output', artifact_type: 'product.report', location: { external_url: 'https://example.com' } } },
    ]) expect(() => args(input), JSON.stringify(input)).toThrow();
  });

  it('describes a quality bar edit in words that name every field, and still says exactly what is wrong with one', () => {
    const { patches } = qualityBarPatchFields.shape;
    const listed = z.toJSONSchema(patches.element) as { properties: { part: { enum: string[] } }; description: string };
    // The words and the check are two places. A field added to one must be added to the other.
    const checked = qualityBarPatch.options.flatMap((option) => Object.keys(option.shape));
    const nested = [...Object.keys(criteria.shape.items.unwrap().element.shape), ...Object.keys(criteria.shape.checks.unwrap().element.shape), 'kind', 'label'];
    for (const field of new Set([...checked, ...nested].filter((name) => name !== 'part'))) expect(listed.description, field).toMatch(new RegExp(`\\b${field}\\b`));
    expect(listed.properties.part.enum).toEqual(qualityBarPatch.options.map((option) => option.shape.part.value));

    const reason = (patch: unknown) => refusal({ ...bar, fields: { patches: [patch] } });
    expect(reason({ part: 'line', value: 101 })).toBe('Too big: expected number to be <=100 at fields.patches[0].value');
    expect(reason({ part: 'line', target: 'line' })).toBe('Unrecognized key: "target" at fields.patches[0]');
    expect(reason({ part: 'reopen' })).toContain('at fields.patches[0].target');
    expect(reason({ part: 'criteria', items: [{ key: 'truth', name: 'Truth', weight: 2, question: 'Is it true?', source: { kind: 'yours', label: 'Your rule' } }] })).toBe('Too big: expected number to be <=1 at fields.patches[0].items[0].weight');
    expect(reason({ part: 'criteria', decide: true })).toBeNull();
  });

  it('does not turn missing, published or mismatched acknowledgements into success', async () => {
    for (const saved of [
      {},
      { ...savedBar.data, publish: 'agent' },
      { ...savedBar.data, draft: { ...savedBar.data.draft, status: 'published' } },
      { ...savedBar.data, draft: { ...savedBar.data.draft, kindKey: 'different' } },
      { ...savedBar.data, retry_contract: undefined },
      { ...savedBar.data, idempotency_key: 'different:key' },
    ]) await expect(executeProfileWorkUpdate(args(bar), vi.fn().mockResolvedValue({ data: saved }))).rejects.toThrow();
    await expect(executeProfileWorkUpdate(args({ type: 'workspace', id: ID, fields: { name: 'OrgX' } }), vi.fn().mockResolvedValue({ data: { workspace: { id: OTHER, name: 'Other', description: null } } }))).rejects.toThrow('does not match');
  });

  it('propagates a backend refusal without a second request or a legacy fallback', async () => {
    const request = vi.fn().mockRejectedValue(new Error('owner-only refusal'));
    await expect(executeProfileWorkUpdate(args(bar), request)).rejects.toThrow('owner-only refusal');
    expect(request).toHaveBeenCalledOnce();
  });

  it('makes pre-contract strict app endpoints refuse before their mutation handler', async () => {
    // Compatibility fixtures mirror the old app routes' strict top-level inputs.
    // New body controls must never be removed to accommodate those routes.
    const oldSchemas = {
      quality_bar: z.object({ kind_key: z.string(), patches: z.array(z.unknown()).optional(), workspace_id: z.string().uuid().optional(), work: z.unknown().optional() }).strict(),
      workspace: z.object({ name: z.string().optional(), description: z.string().nullable().optional(), workspace_id: z.string().uuid().optional() }).strict(),
    };
    for (const input of [bar, { type: 'workspace', id: ID, fields: { name: 'Changed' } }]) {
      const mutate = vi.fn();
      const schema = oldSchemas[input.type as keyof typeof oldSchemas];
      const request = vi.fn(async (_path: string, init: { body: string }) => {
        const body = JSON.parse(init.body);
        const { retry_contract: _contract, idempotency_key: _key, ...legacyBody } = body;
        expect(schema.safeParse(legacyBody).success).toBe(true);
        if (!schema.safeParse(body).success) throw new Error('Old strict endpoint refused retry controls');
        mutate();
        return {};
      });
      await expect(executeProfileWorkUpdate(args(input), request)).rejects.toThrow('Old strict endpoint');
      expect(request).toHaveBeenCalledOnce();
      expect(mutate).not.toHaveBeenCalled();
    }
  });
});
