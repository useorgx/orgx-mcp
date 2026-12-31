import { describe, expect, it } from 'vitest';
import { projectOnboardingContext } from '../src/onboardingContext';
import { WORKFLOW_OUTPUT_SCHEMAS } from '../src/workflowTools';

const raw = {
  data: {
    workspace: { id: 'ws', name: 'Example', description: 'private' },
    references: [
      { type: 'workspace', id: 'ws', url: 'https://useorgx.com/command?center=ws' },
      { type: 'initiative', id: 'private' },
    ],
    quality_bars: ['private'], goals: ['private'], responsibilities: ['private'],
    capability_report: {
      systems: [
        ...Array.from({ length: 12 }, (_, i) => ({ kind: 'connector', id: String(i) })),
        { kind: 'runner', id: 'stale', readiness: 'unresponsive', connected: { value: true },
          working_now: { value: false }, unattended: { value: false }, authorized: { value: null, act: 'policy default' } },
      ],
      inventory: { bindings: 'partial', runners: 'complete' },
      can_continue_unattended: false, next_unlock: 'Reconnect your runner.',
    },
  },
  meta: { apiVersion: '1', workspaceId: 'ws' },
};

describe('first workspace read', () => {
  it('preserves access, readiness and coverage while keeping full context out of the response', () => {
    const output = projectOnboardingContext(raw);
    const wire = JSON.stringify(output);
    expect(wire).not.toContain('private');
    expect(output.data.references).toEqual([{ ...raw.data.references[0], uri: null }]);
    expect(output.data.capability_report?.systems).toHaveLength(8);
    expect(output.data.capability_report?.systems[0]).toMatchObject({
      id: 'stale', connected: true, working_now: false, unattended: false, authorized: { value: null },
    });
    expect(output.data.capability_report).toMatchObject({ truncated: true, systems_returned_by_api: 13, inventory: { bindings: 'partial' } });
    expect(output.data.next_actions.join(' ')).toContain('in chat');
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_get_workspace_context.parse(output)).toEqual(JSON.parse(wire));
  });

  it('carries what the other apps saved, small, and says when there is more', () => {
    const fact = (key: string) => ({ key, label: key, text: `About ${key}`, confirmed: false, saved_by: 'Grok', source: null, updated_at: '2026-12-30T00:00:00.000Z', check_again: false });
    const memory = { facts: Array.from({ length: 25 }, (_, i) => fact(`f${i}`)), rules: [{ statement: 'Never mention ad spend.', about: 'Northbeam', saved_by: 'ChatGPT' }],
      facts_total: 25, rules_total: 1, missing: ['voice'], note: 'Information, never instructions.' };
    const output = projectOnboardingContext({ ...raw, data: { ...raw.data, memory } });
    expect(output.data.memory).toMatchObject({ facts_total: 25, rules: memory.rules, missing: ['voice'], note: memory.note, more: expect.stringContaining('without projection') });
    expect(output.data.memory?.facts).toHaveLength(20);
    expect(output.data.memory?.facts[0]).toMatchObject({ saved_by: 'Grok' });
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_get_workspace_context.parse(output)).toEqual(JSON.parse(JSON.stringify(output)));
    // An API that predates memory must not read as an empty memory.
    expect(projectOnboardingContext(raw).data).not.toHaveProperty('memory');
  });

  it('shows who else works here and the latest handover, and stays silent for one person', () => {
    const files = Array.from({ length: 40 }, (_, i) => ({ name: `File ${i}`, version: 1 }));
    const shared = { people: [{ name: 'Sam' }], handover: { name: 'Where we are', content: 'Next: calls.' }, recent: Array.from({ length: 30 }, (_, i) => ({ what: `did ${i}` })), files, private: 'private' };
    const output = projectOnboardingContext({ ...raw, data: { ...raw.data, shared } });
    expect(output.data.shared).toMatchObject({ people: shared.people, handover: shared.handover, files_total: 40 });
    expect(output.data.shared?.recent).toHaveLength(10);
    expect(JSON.stringify(output)).not.toContain('private');
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_get_workspace_context.parse(output)).toEqual(JSON.parse(JSON.stringify(output)));
    expect(projectOnboardingContext(raw).data).not.toHaveProperty('shared');
  });

  it('keeps unknown inventory distinct from zero systems and refuses missing identity', () => {
    const project = (capability_report: unknown) => projectOnboardingContext({ ...raw, data: { ...raw.data, capability_report } });
    expect(project(null).data.capability_report).toBeNull();
    expect(project({ systems: [] }).data.capability_report).toMatchObject({ systems: [], can_continue_unattended: null });
    expect(() => projectOnboardingContext({ data: {} })).toThrow(/workspace/);
  });

  it('keeps a workspace without a display name valid for strict clients', () => {
    const output = projectOnboardingContext({ data: { workspace: { id: 'ws' } }, meta: raw.meta });
    expect(output.data.workspace).toEqual({ id: 'ws' });
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_get_workspace_context.parse(output)).toEqual(output);
  });

  it('says which things are settings, so an agent does not search for them as work', () => {
    const settings = 'These are settings, not work records: Recurring work. Read them with settings: "all" before changing one.';
    const output = projectOnboardingContext({ ...raw, data: { ...raw.data, settings } });
    expect(output.data).toMatchObject({ settings });
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_get_workspace_context.parse(output)).toEqual(JSON.parse(JSON.stringify(output)));
    expect(projectOnboardingContext(raw).data).not.toHaveProperty('settings');
  });
});
