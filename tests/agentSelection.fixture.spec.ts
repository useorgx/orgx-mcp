import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve as resolvePath } from 'node:path';
import { z } from 'zod';
import { selectionFixtureFile } from '../scripts/agent-selection-runner.mjs';
import { WORKFLOW_TOOL_ADAPTERS } from '../src/workflowTools';
import { RECEIPT_OPERATION_TOOLS } from '../src/receiptOperationTools';

import {
  CHATGPT_TOOL_DEFINITIONS,
  CLIENT_INTEGRATION_TOOL_DEFINITIONS,
  PLAN_SESSION_TOOLS,
  STREAM_TOOL_DEFINITIONS,
} from '../src/toolDefinitions';
import { CONTRACT_TOOL_DEFINITIONS } from '../src/contractTools';
import { FLYWHEEL_TOOL_DEFINITIONS } from '../src/flywheelTools';

/**
 * Pass 3 — Agent selection accuracy fixtures.
 *
 * tests/fixtures/agentIntents.json pairs short user utterances with the
 * tool an agent should pick AND the wrong tool we want to avoid. This
 * file runs in two modes:
 *
 *   1. DEFAULT (always on, free): "fixture validation" — every fixture's
 *      `expected_tool` and `forbidden_tool` must reference a tool that is
 *      actually registered. Catches silent fixture rot when a tool is
 *      renamed or removed and the fixture wasn't updated.
 *
 *   2. RUN_AGENT_SELECTION_TESTS=1 (gated, token-costing): "live
 *      selection" — each fixture is run K times against Anthropic +
 *      OpenAI tool-use APIs with the real tools/list manifest injected;
 *      dominant tool must fire ≥ 70% of runs and the forbidden tool
 *      must fire < 10%. Live mode runs out-of-band (e.g. weekly cron
 *      or pre-release) — not in standard CI.
 */

interface IntentFixture {
  id: string;
  prompt: string;
  expected_tool: string;
  expected_arguments?: Record<string, unknown>;
  forbidden_tool: string;
  rationale: string;
  profiles?: string[];
}

interface FixtureFile {
  version: number;
  description: string;
  fixtures: IntentFixture[];
}

function loadFixtures(file = 'agentIntents.json'): FixtureFile {
  const here = dirname(fileURLToPath(import.meta.url));
  const path = resolvePath(here, 'fixtures', file);
  return JSON.parse(readFileSync(path, 'utf8')) as FixtureFile;
}

function collectAllTools(): Map<string, { inputSchema?: Record<string, unknown> }> {
  const ids = new Set<string>();
  const tools = new Map<string, { inputSchema?: Record<string, unknown> }>();
  const sources = [
    CHATGPT_TOOL_DEFINITIONS,
    PLAN_SESSION_TOOLS,
    STREAM_TOOL_DEFINITIONS,
    CLIENT_INTEGRATION_TOOL_DEFINITIONS,
    CONTRACT_TOOL_DEFINITIONS,
    FLYWHEEL_TOOL_DEFINITIONS,
  ] as ReadonlyArray<ReadonlyArray<unknown>>;
  for (const source of sources) {
    for (const tool of source) {
      const t = tool as { id?: string; inputSchema?: Record<string, unknown> };
      if (typeof t.id === 'string') {
        ids.add(t.id);
        tools.set(t.id, t);
      }
    }
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const indexPath = resolvePath(here, '..', 'src', 'index.ts');
  const indexSrc = readFileSync(indexPath, 'utf8');
  const inlineRe = /this\.server\.registerTool\(\s*['"]([a-zA-Z0-9_-]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = inlineRe.exec(indexSrc))) ids.add(match[1]!);
  const appRe = /registerAppTool\(\s*this\.server,\s*['"]([a-zA-Z0-9_-]+)['"]/g;
  while ((match = appRe.exec(indexSrc))) ids.add(match[1]!);
  for (const id of ids) {
    if (!tools.has(id)) tools.set(id, {});
  }
  return tools;
}

describe('agent selection fixtures (validation, free)', () => {
  const fixtures = loadFixtures();
  const allTools = collectAllTools();
  const allToolIds = new Set(allTools.keys());

  it('fixture file has a positive version + non-empty fixtures array', () => {
    expect(fixtures.version).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(fixtures.fixtures)).toBe(true);
    expect(fixtures.fixtures.length).toBeGreaterThanOrEqual(20);
  });

  it('every fixture has the required fields with non-empty strings', () => {
    const broken: string[] = [];
    for (const f of fixtures.fixtures) {
      if (!f.id?.trim()) broken.push(`(missing id) prompt="${f.prompt?.slice(0, 40)}"`);
      if (!f.prompt?.trim()) broken.push(`${f.id}: missing prompt`);
      if (!f.expected_tool?.trim()) broken.push(`${f.id}: missing expected_tool`);
      if (!f.forbidden_tool?.trim()) broken.push(`${f.id}: missing forbidden_tool`);
      if (!f.rationale?.trim()) broken.push(`${f.id}: missing rationale`);
    }
    expect(broken, broken.join('; ')).toEqual([]);
  });

  it('every fixture id is unique', () => {
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const f of fixtures.fixtures) {
      if (seen.has(f.id)) dupes.push(f.id);
      seen.add(f.id);
    }
    expect(dupes).toEqual([]);
  });

  it('profile-specific fixtures declare known non-empty profiles', () => {
    const knownProfiles = new Set([
      'v2',
      'memory',
      'commander',
      'planner',
      'executor',
      'observer',
      'full',
    ]);
    const broken = fixtures.fixtures.flatMap((fixture) =>
      fixture.profiles === undefined
        ? []
        : fixture.profiles.length === 0 ||
          fixture.profiles.some((profile) => !knownProfiles.has(profile))
        ? [fixture.id]
        : []
    );
    expect(broken).toEqual([]);
  });

  it('every fixture references a real registered tool for expected_tool', () => {
    const orphans = fixtures.fixtures
      .filter((f) => !allToolIds.has(f.expected_tool))
      .map((f) => `${f.id} → ${f.expected_tool}`);
    expect(
      orphans,
      `expected_tool not in registered catalog: ${orphans.join(', ')}`
    ).toEqual([]);
  });

  it('every fixture references a real registered tool for forbidden_tool', () => {
    const orphans = fixtures.fixtures
      .filter((f) => !allToolIds.has(f.forbidden_tool))
      .map((f) => `${f.id} → ${f.forbidden_tool}`);
    expect(
      orphans,
      `forbidden_tool not in registered catalog: ${orphans.join(', ')}`
    ).toEqual([]);
  });

  it('expected_tool and forbidden_tool differ within each fixture', () => {
    const broken = fixtures.fixtures
      .filter((f) => f.expected_tool === f.forbidden_tool)
      .map((f) => f.id);
    expect(broken).toEqual([]);
  });

  it('fixtures with expected_arguments validate against the expected tool schema', () => {
    const broken: string[] = [];
    for (const f of fixtures.fixtures) {
      if (!f.expected_arguments) continue;
      const inputSchema = allTools.get(f.expected_tool)?.inputSchema;
      if (!inputSchema) {
        broken.push(`${f.id}: ${f.expected_tool} has no registered input schema`);
        continue;
      }
      const parsed = z.object(inputSchema).safeParse(f.expected_arguments);
      if (!parsed.success) {
        broken.push(`${f.id}: ${parsed.error.issues.map((issue) => issue.message).join(', ')}`);
      }
    }
    expect(broken, broken.join('; ')).toEqual([]);
  });

  it('cost and validation fixtures estimate before dispatching work', () => {
    const estimateFixtures = fixtures.fixtures.filter(
      (f) =>
        f.id.includes('cost') ||
        f.id.includes('budget') ||
        f.id.includes('validation')
    );

    expect(estimateFixtures.length).toBeGreaterThanOrEqual(2);
    for (const f of estimateFixtures) {
      expect(f.expected_tool).toBe('orgx_spawn');
      expect(f.expected_arguments).toMatchObject({
        action: 'estimate',
        budget_mode: 'cheapest_valid',
      });
    }
  });
});

describe('current workflow selection fixtures', () => {
  const workflows = [...WORKFLOW_TOOL_ADAPTERS, ...RECEIPT_OPERATION_TOOLS];
  const { fixtures } = loadFixtures(selectionFixtureFile());
  it('keeps compatibility profiles separate from the current operation catalog', () => {
    expect(selectionFixtureFile('legacy')).toBe('agentIntents.json');
    expect(selectionFixtureFile('chatgpt')).toBe(selectionFixtureFile());
    expect(selectionFixtureFile('claude-directory')).toBe(selectionFixtureFile());
    expect(fixtures.length).toBeGreaterThanOrEqual(31);
    expect(new Set(fixtures.map(f => f.id)).size).toBe(fixtures.length);
  });
  it('grounds dispatch targets and retry keys in the request', () => {
    const dispatches = fixtures.filter(f => f.expected_tool === 'orgx_start_agent_task');
    expect(dispatches.length).toBeGreaterThan(0);
    for (const f of dispatches) {
      for (const key of ['task_id', 'idempotency_key']) {
        const value = f.expected_arguments?.[key];
        expect(typeof value, `${f.id} must check ${key}`).toBe('string');
        expect(f.prompt).toContain(value as string);
      }
    }
  });
  it.each(fixtures)('$id uses public operations with valid arguments', (f) => {
    const tool = workflows.find(t => t.id === f.expected_tool);
    expect(tool).toBeDefined();
    expect(f.expected_tool).not.toBe(f.forbidden_tool);
    expect(workflows.some(t => t.id === f.forbidden_tool)).toBe(true);
    if (f.expected_arguments) z.object(tool!.inputSchema).strict().parse(f.expected_arguments);
  });
});

describe.skipIf(process.env.RUN_AGENT_SELECTION_TESTS !== '1')(
  'agent selection fixtures (live, gated by RUN_AGENT_SELECTION_TESTS=1)',
  () => {
    it(
      'runs the provider-neutral harness against the active profile tools/list',
      async () => {
        const {
          evaluateSelectionThresholds,
          runLiveSelectionFromEnvironment,
        } = await import('../scripts/agent-selection-runner.mjs');
        const report = await runLiveSelectionFromEnvironment({
          fixtures: loadFixtures(selectionFixtureFile(process.env.AGENT_SELECTION_PROFILE)).fixtures,
        });
        const evaluation = evaluateSelectionThresholds(report, {
          expectedToolRate: Number(
            process.env.AGENT_SELECTION_EXPECTED_RATE ?? 0.7
          ),
          forbiddenToolRate: Number(
            process.env.AGENT_SELECTION_FORBIDDEN_RATE ?? 0.1
          ),
          argumentValidityRate: Number(
            process.env.AGENT_SELECTION_ARGUMENT_VALIDITY_RATE ?? 0.9
          ),
        });

        expect(
          evaluation.failures,
          evaluation.failures.join('\n')
        ).toEqual([]);
        expect(report.manifest.tool_count).toBeGreaterThan(0);
        expect(report.metrics.completed_run_count).toBeGreaterThan(0);
      },
      30 * 60 * 1000
    );
  }
);
