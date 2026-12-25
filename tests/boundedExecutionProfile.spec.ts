import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { CONTRACT_TOOL_DEFINITIONS } from '../src/contractTools';
import { CHATGPT_TOOL_DEFINITIONS } from '../src/toolDefinitions';
import { getWorkflowToolContract } from '../src/workflowTools';
import {
  applyDispatchContractToArgs,
  buildAcceptanceBinding,
  normalizeDispatchContract,
} from '../src/dispatchContract';
import { buildOrgxSpawnForwardArgs, validateSpawnContract } from '../src/spawnContract';
import { backendSupportsBoundedTextSpawn, checkAutonomousSpawnSupport } from '../src/autonomousDispatch';

const PROFILE = 'bounded_text_only';
const NOW = new Date('2026-12-11T12:00:00Z');
const TASK_ID = '11111111-1111-4111-8111-111111111111';
const KEY = 'bounded-profile:task:1';
const invalidProfiles = [null, false, true, 1, '', 'read_only', 'bounded_text_only ', {}, []];
const dispatchTools = [
  ...CONTRACT_TOOL_DEFINITIONS.filter((tool) => ['orgx_spawn', 'delegate_agent_task'].includes(tool.id)),
  ...CHATGPT_TOOL_DEFINITIONS.filter((tool) => ['spawn_agent_task', 'handoff_task'].includes(tool.id)),
  getWorkflowToolContract('orgx_start_agent_task')!,
  getWorkflowToolContract('orgx_handoff_task')!,
];

async function bind(args: Record<string, unknown>) {
  const normalized = normalizeDispatchContract(args, NOW);
  expect(normalized.ok).toBe(true);
  if (!normalized.contract) throw new Error('Expected a valid dispatch contract');
  if (args.execution_profile !== undefined) {
    expect(normalized.contract.execution_profile).toBe(args.execution_profile);
  }
  return applyDispatchContractToArgs(
    args,
    normalized.contract,
    await buildAcceptanceBinding(normalized.contract.acceptance, NOW)
  );
}

describe('bounded execution profile exposure', () => {
  it.each(dispatchTools)('advertises only the optional restrictive profile on $id', (tool) => {
    const field = (tool.inputSchema as Record<string, z.ZodTypeAny>).execution_profile;
    expect(field, `${tool.id} must expose the existing app profile`).toBeDefined();
    expect(field.parse(PROFILE)).toBe(PROFILE);
    expect(field.parse(undefined)).toBeUndefined();
    for (const value of invalidProfiles) expect(field.safeParse(value).success).toBe(false);
  });

  it.each(invalidProfiles.map((value) => ({ value })))('refuses an invalid profile in direct contract normalization: $value', ({ value }) => {
    expect(normalizeDispatchContract({ execution_profile: value }, NOW)).toMatchObject({
      ok: false,
      code: 'invalid_execution_profile',
    });
  });

  it('keeps the named start profile through actual schema, canonical mapping, binding and app forwarding', async () => {
    const tool = getWorkflowToolContract('orgx_start_agent_task')!;
    const parsed = z.object(tool.inputSchema).strict().parse({
      task_id: TASK_ID,
      agent_type: 'engineering',
      instructions: 'Return a short private text response.',
      runtime: 'cloud_openai',
      execution_profile: PROFILE,
      provider: 'openai',
      model_tier: 'standard',
      max_cost_usd: 1,
      budget_mode: 'cheapest_valid',
      max_parallel: 1,
      deadline: '2026-12-11T12:10:00+00:00',
      effects: { allowed: [], approval_required: [] },
      acceptance: [{ id: 'human-review', statement: 'The saved text answers the stated question.',
        verify: { kind: 'manual', reviewer: 'owner' }, must_fail_before: false }],
      idempotency_key: KEY,
    });
    const canonical = tool.toCanonicalArgs(parsed);
    expect(validateSpawnContract(String(canonical.action), canonical)).toEqual({ ok: true });
    const forwarded = buildOrgxSpawnForwardArgs('spawn_agent_task', await bind(canonical));
    expect(forwarded).toMatchObject({
      task_id: TASK_ID,
      agent: 'engineering-agent',
      task: 'Return a short private text response.',
      execution_profile: PROFILE,
      execution_target: 'cloud',
      sdk_backend: 'openai',
      provider: 'openai',
      model_tier: 'standard',
      max_cost_usd: 1,
      budget_mode: 'cheapest_valid',
      max_parallel: 1,
      deadline: '2026-12-11T12:10:00.000Z',
      effects: { allowed: [], approval_required: [] },
      idempotency_key: KEY,
      acceptance_binding: { declared_at: NOW.toISOString(), checks: [
        { id: 'human-review', pre_state: 'unprobed', must_fail_before: false },
      ] },
    });
    expect(forwarded).not.toHaveProperty('runtime');
    expect(forwarded).not.toHaveProperty('managed_runtime');
    expect(forwarded).not.toHaveProperty('acceptance');
  });

  it('preserves the profile and explicit routing through the legacy spawn schema', async () => {
    const tool = CHATGPT_TOOL_DEFINITIONS.find((entry) => entry.id === 'spawn_agent_task')!;
    const parsed = z.object(tool.inputSchema!).strict().parse({
      agent: 'engineering-agent', task: 'Return a short private text response.', task_id: TASK_ID,
      execution_profile: PROFILE, execution_target: 'cloud', sdk_backend: 'openai', max_cost_usd: 1,
      effects: { allowed: [] }, idempotency_key: KEY,
    });
    expect(buildOrgxSpawnForwardArgs('spawn_agent_task', await bind(parsed))).toEqual({
      ...parsed, effects: { allowed: [], approval_required: [] },
    });
  });

  it('preserves the profile when an existing task is handed off through the named route', async () => {
    const tool = getWorkflowToolContract('orgx_handoff_task')!;
    const parsed = z.object(tool.inputSchema).strict().parse({
      task_id: TASK_ID, agent_type: 'engineering', instructions: 'Continue the private text response.',
      runtime: 'cloud_openai', execution_profile: PROFILE, max_cost_usd: 1, idempotency_key: KEY,
    });
    const canonical = tool.toCanonicalArgs(parsed);
    expect(validateSpawnContract(String(canonical.action), canonical)).toEqual({ ok: true });
    expect(buildOrgxSpawnForwardArgs('handoff_task', await bind(canonical))).toEqual({
      task_id: TASK_ID, agent: 'engineering-agent', note: 'Continue the private text response.',
      execution_profile: PROFILE, execution_target: 'cloud', sdk_backend: 'openai', max_cost_usd: 1,
      idempotency_key: KEY,
    });
  });

  it('keeps omission and the existing normal route unchanged', async () => {
    const tool = getWorkflowToolContract('orgx_start_agent_task')!;
    const parsed = z.object(tool.inputSchema).strict().parse({ task_id: TASK_ID, idempotency_key: KEY });
    const canonical = tool.toCanonicalArgs(parsed);
    expect(canonical).toEqual({ task_id: TASK_ID, idempotency_key: KEY, action: 'spawn' });
    expect(buildOrgxSpawnForwardArgs('spawn_agent_task', await bind(canonical))).toEqual({
      task_id: TASK_ID, idempotency_key: KEY, task: `Execute task ${TASK_ID}`,
    });
    expect(normalizeDispatchContract({}, NOW).contract).not.toHaveProperty('execution_profile');
  });

  it('does not expose a dispatch profile on creation, launch, resume or estimates', () => {
    for (const id of ['orgx_create_initiative_hierarchy', 'orgx_launch_initiative', 'orgx_resume_work', 'orgx_estimate_agent_task']) {
      expect(getWorkflowToolContract(id)!.inputSchema).not.toHaveProperty('execution_profile');
    }
  });
});

const profileCatalog = (field: unknown, id = 'chatgpt.spawn_agent_task') => ({ tools: [{ id,
  parameters: { properties: { execution_profile: field, autonomous: { type: 'boolean', enum: [true] } } },
}] });
const profileField = { type: 'string', enum: [PROFILE] };

describe('bounded execution backend witness', () => {
  it.each(['spawn_agent_task', 'handoff_task'] as const)('requires the exact literal on %s', (target) => {
    for (const id of [target, `chatgpt.${target}`]) {
      for (const field of [profileField, { type: 'string', const: PROFILE }]) {
        expect(backendSupportsBoundedTextSpawn(profileCatalog(field, id), target)).toBe(true);
      }
    }
  });

  it.each([
    undefined, { type: 'string' }, { type: 'string', enum: [PROFILE, 'default'] },
    { type: 'string', const: 'default' }, { type: 'boolean', enum: [PROFILE] },
    { type: 'string', const: PROFILE, enum: ['default'] }, { enum: [PROFILE] },
  ].map((value) => ({ value })))('refuses an absent, wider or contradictory contract: $value', ({ value }) => {
    expect(backendSupportsBoundedTextSpawn(profileCatalog(value), 'spawn_agent_task')).toBe(false);
  });

  it.each([null, {}, { tools: [] }, { tools: [{}] }, { tools: [
    ...profileCatalog(profileField).tools, ...profileCatalog(profileField, 'spawn_agent_task').tools,
  ] }])('refuses malformed or ambiguous discovery %j', (catalog) => {
    expect(backendSupportsBoundedTextSpawn(catalog, 'spawn_agent_task')).toBe(false);
  });

  it('requires handoff support instead of accepting a spawn-only witness', async () => {
    expect(await checkAutonomousSpawnSupport({ execution_profile: PROFILE }, async () => profileCatalog(profileField), 'handoff_task'))
      .toMatchObject({ ok: false, details: { code: 'bounded_execution_unsupported', required_backend_tool: 'chatgpt.handoff_task' } });
    expect(await checkAutonomousSpawnSupport({ execution_profile: PROFILE }, async () => profileCatalog(profileField, 'chatgpt.handoff_task'), 'handoff_task'))
      .toEqual({ ok: true });
  });

  it('checks combined narrowings with one fresh catalog read', async () => {
    const load = vi.fn().mockResolvedValue(profileCatalog(profileField));
    expect(await checkAutonomousSpawnSupport({ autonomous: true, execution_profile: PROFILE }, load)).toEqual({ ok: true });
    expect(load).toHaveBeenCalledTimes(1);
    expect(await checkAutonomousSpawnSupport({ autonomous: true, execution_profile: PROFILE }, async () => profileCatalog(undefined)))
      .toMatchObject({ ok: false, details: { code: 'bounded_execution_unsupported' } });
  });

  it('does not reuse support after rollback or discovery failure', async () => {
    const load = vi.fn().mockResolvedValueOnce(profileCatalog(profileField))
      .mockResolvedValueOnce(profileCatalog(undefined)).mockRejectedValueOnce(new Error('unavailable'));
    expect(await checkAutonomousSpawnSupport({ execution_profile: PROFILE }, load)).toEqual({ ok: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await checkAutonomousSpawnSupport({ execution_profile: PROFILE }, load))
        .toMatchObject({ ok: false, details: { code: 'bounded_execution_unsupported' } });
    }
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('preserves omission without discovery and rejects malformed requests before discovery', async () => {
    const load = vi.fn();
    expect(await checkAutonomousSpawnSupport({}, load)).toEqual({ ok: true });
    for (const execution_profile of invalidProfiles) {
      expect(await checkAutonomousSpawnSupport({ execution_profile }, load))
        .toMatchObject({ ok: false, details: { code: 'invalid_execution_profile' } });
    }
    expect(load).not.toHaveBeenCalled();
  });
});
