import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { executeProfileWorkUpdate, PROFILE_WORK_RETRY_CONTRACT, validateProfileWorkUpdate } from '../src/profileWorkUpdate';
import { getWorkflowToolContract } from '../src/workflowTools';
import { CANONICAL_OUTPUT_SCHEMAS } from '../src/openaiOutputSchemas/canonical';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const tool = getWorkflowToolContract('orgx_update_work')!;
const args = (input: Record<string, unknown>) => tool.toCanonicalArgs(z.object(tool.inputSchema).strict().parse({ idempotency_key: 'profile:update:v1', ...input }));
const bar = { type: 'quality_bar', id: 'marketing.content_pack', workspace_id: ID, fields: { patches: [{ part: 'line', value: 85 }] } };
const retry = { retry_contract: PROFILE_WORK_RETRY_CONTRACT, idempotency_key: 'profile:update:v1' };
const savedBar = { data: { draft: { id: OTHER, kindKey: bar.id, status: 'open', parts: {} }, created: false, publish: 'person_only', review_path: `/settings/quality/${bar.id}?tighten=criteria`, ...retry, idempotent_replay: false }, meta: { apiVersion: '1', workspaceId: ID } };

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
