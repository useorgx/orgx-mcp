import { describe, expect, it } from 'vitest';
import { projectExecutionReadiness, summarizeExecutionReadiness } from '../src/executionReadinessOutput';
import { WIDGET_OUTPUT_SCHEMAS } from '../src/openaiOutputSchemas/widgets';

const provider = { configured: true, available: true, source: 'byok', key_hint: null, updated_at: null };
const readiness = {
  has_credentials: true,
  has_execution_credentials: true,
  has_subscription_accounts: false,
  providers: { openai: provider, anthropic: provider, gemini: provider, cursor: provider },
  can_execute: true,
  subscription_execution: {
    has_subscription_accounts: false,
    has_executable_subscription: false,
    has_interactive_route: false,
    has_cloud_route: false,
    accounts: [],
  },
  capabilities: {
    api_sdk: true,
    e2b_container: true,
    subscription_runner: false,
    codex_cloud: false,
    claude_max_runner: false,
    image_generation: true,
    cursor_background_agents: false,
  },
  setup_url: '/settings/execution',
};

describe('orgx_check_execution_readiness execution targets', () => {
  const schema = WIDGET_OUTPUT_SCHEMAS.check_execution_readiness;

  it('keeps task evidence through projection and validation without granting dispatch', () => {
    const task_readiness = { status: 'unverified', reason: 'authority_unknown' };
    const payload = {
      ...readiness,
      subscription_execution: {
        ...readiness.subscription_execution,
        accounts: [{ status: 'connected', task_readiness }],
      },
      execution_targets: [{ runtime: 'local', available: true, task_readiness }],
    };
    expect(schema.parse(projectExecutionReadiness(payload))).toEqual(payload);
    task_readiness.status = 'ready';
    expect(schema.safeParse(projectExecutionReadiness(payload)).success).toBe(false);
  });

  it('accepts the per-runtime availability the app reports', () => {
    const parsed = schema.safeParse({
      ...readiness,
      execution_targets: [
        { runtime: 'cloud_openai', label: 'OrgX cloud, OpenAI Responses', available: true, reason: null, default_model: null, may_fall_back_to: null },
        { runtime: 'cloud_claude', label: 'OrgX cloud, Claude Agent SDK', available: true, reason: null, default_model: null, may_fall_back_to: 'cloud_openai' },
        { runtime: 'managed_openai', label: 'OpenAI Agents API', available: false, reason: 'managed_runtime_disabled', default_model: 'gpt-5.6-sol', may_fall_back_to: null },
        {
          runtime: 'local', label: 'Paired local runner', available: true, reason: null, default_model: null, may_fall_back_to: null,
          runners: [{ provider: 'anthropic', label: 'Claude Code', driver: 'claude_code', last_heartbeat_at: '2026-11-07T22:00:00Z' }],
        },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('still accepts an app that does not report targets yet', () => {
    expect(schema.safeParse(readiness).success).toBe(true);
  });

  it('keeps a configured sandbox distinct from verified execution', () => {
    const configured = { configured: true, scope: 'service_configuration', execution_verified: false, reason: null };
    expect(schema.parse({ ...readiness, e2b_configuration: configured }).e2b_configuration).toEqual(configured);
    expect(schema.safeParse({
      ...readiness, e2b_configuration: { ...configured, execution_verified: true },
    }).success).toBe(false);
  });

  it('passes through targets and fields OrgX adds later, without an MCP change', () => {
    const parsed = schema.safeParse({
      ...readiness,
      execution_targets: [
        { runtime: 'sandbox_e2b', available: false, reason: 'not_selectable_yet', harnesses: ['claude_code', 'codex'] },
      ],
    });
    expect(parsed.success).toBe(true);
  });

  it('still requires each target to say whether it can run', () => {
    expect(schema.safeParse({ ...readiness, execution_targets: [{ runtime: 'cloud_openai' }] }).success).toBe(false);
  });

  it('leads with the plan limit and next step, and keeps them through projection', () => {
    const agent_start = {
      allowed: false, reason: 'plan_restricted', pricing_url: 'https://useorgx.com/pricing',
      message: 'A paid plan is required. You can still do this task in this client.',
    };
    const projected = projectExecutionReadiness({ ...readiness, ready: false, agent_start });
    expect(schema.parse(projected).agent_start).toEqual(agent_start);
    expect(summarizeExecutionReadiness(projected)).toMatch(
      /^OrgX cannot run an agent here yet\. A paid plan is required\. You can still do this task in this client\./
    );
  });

  it('claims nothing about starting an agent when the app does not say', () => {
    expect(summarizeExecutionReadiness(readiness)).toBe(JSON.stringify(readiness, null, 2));
  });
});
