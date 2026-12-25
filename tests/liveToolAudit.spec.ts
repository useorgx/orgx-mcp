import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { enrichAgentStatusWithDurableEvidence, normalizeAgentStatusPayload } from '../src/agentStatusPayload';
import { enrichAgentStatusWithArtifacts } from '../src/widgetArtifactProof';
import { buildMorningBriefValueDashboard } from '../src/morningBriefValue';
import { installToolResultGuidanceWrapper } from '../src/toolResultRegistration';
import { projectExecutionReadiness } from '../src/executionReadinessOutput';

describe('2026-09-21 live tool regressions', () => {
  it('accepts backend morning brief fields through SDK output validation', async () => {
    const payload = {
      workspace_id: 'workspace-fixture',
      session_summary: { session_id: null, roi: null },
      artifacts_produced: [{ id: 'artifact-1', title: 'Proof', status: 'in_review' }],
      review_items: [{ id: 'artifact-1', title: 'Proof', status: 'in_review' }],
      top_priorities: [{ domain: 'engineering', title: 'Review proof', reason: 'Needs review' }],
      metrics: {
        decisionsResolved: 0, pendingDecisions: 0, artifactsProduced: 1,
        prReceipts: 0, activeInitiatives: 1, blockedWork: 0, goalsTracked: 1,
        completedRuns: 0, failedRuns: 0, receiptsProduced: 0,
        valueCreatedUsd: 0, avgQualityScore: null,
      },
      continuity: {
        headline: 'Continuity', summary: 'No client evidence',
        metrics: {
          linkedClients: 0, observedClients: 0, verifiedClients: 0,
          silentLinkedClients: 0, crossClientSessions: 0, records: 0,
        },
        clients: [], events: [],
      },
      prVelocity: { receipts: [], source: 'orgx_pr_receipts', coverage: 'missing' },
      topPriorities: [], rollups: [], decisionChronology: [], artifactLedger: [],
      initiatives: [], message: 'No completed autonomous session found',
      value_dashboard: buildMorningBriefValueDashboard({ brief: {} }),
    };
    const server = new McpServer({ name: 'audit', version: '1' });
    installToolResultGuidanceWrapper(server, null);
    server.registerTool('get_morning_brief', { inputSchema: {} }, async () => ({
      content: [{ type: 'text' as const, text: payload.message }],
      structuredContent: payload,
    }));
    const client = new Client({ name: 'audit', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: 'get_morning_brief', arguments: {} });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual(payload);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it.each(['orgx_check_execution_readiness', 'check_execution_readiness'])(
    'returns configuration-only E2B evidence through the advertised %s contract', async (name) => {
      const provider = { configured: false, available: false, source: null, key_hint: null, updated_at: null };
      const payload = {
        has_credentials: false, has_execution_credentials: true,
        has_subscription_accounts: true, can_execute: true,
        e2b_configuration: { configured: false, reason: 'e2b_key_missing', scope: 'service_configuration', execution_verified: false },
        providers: { openai: provider, anthropic: provider, gemini: provider, cursor: provider },
        subscription_execution: {
          has_subscription_accounts: true, has_executable_subscription: true,
          has_interactive_route: true, has_cloud_route: false,
          accounts: [{ provider: 'openai', status: 'connected', reason: null }],
        },
        capabilities: {
          api_sdk: false, e2b_container: false, subscription_runner: true,
          codex_cloud: false, claude_max_runner: false, image_generation: false,
          cursor_background_agents: false,
        },
        setup_url: 'https://useorgx.com/settings',
      };
      const server = new McpServer({ name: 'readiness-audit', version: '1' });
      installToolResultGuidanceWrapper(server, null);
      server.registerTool(name, { inputSchema: {} }, async () => ({
        content: [{ type: 'text' as const, text: 'Execution configuration' }],
        structuredContent: projectExecutionReadiness({ ...payload, future_internal_diagnostic: 'private' }),
      }));
      const client = new Client({ name: 'audit', version: '1' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      try {
        const listing = await client.listTools();
        expect(listing.tools[0].outputSchema?.properties).toHaveProperty('e2b_configuration');
        const result = await client.callTool({ name, arguments: {} });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toEqual(payload);
      } finally {
        await client.close();
        await server.close();
      }
    }
  );

  it('reconciles narrative, stalled list, workload, and bounded evidence', () => {
    const result = normalizeAgentStatusPayload({
      message: '4 agents blocked and waiting on input.',
      stalled_agents: [],
      agents: [{
        agent_id: 'design-agent', agent_name: 'Dana', status: 'running',
        last_heartbeat_at: '2020-01-01T00:00:00Z',
        current_tasks: [{ id: 'task-1', status: 'in_progress' }, { task_id: 'task-1', status: 'in_progress' }],
        workload: { tasks_in_progress: 19, blocked_count: 0, stream_count: 0 },
        artifacts: Array.from({ length: 12 }, (_, n) => ({
          id: `artifact-${n}`, title: 'Proof', artifact_url: `https://example.com/proof/${n}`,
          metadata: { content: 'x'.repeat(100_000) },
        })),
      }],
    });
    expect(result.message).toBe('Agent status: 1 stalled.');
    expect(result.summary).toMatchObject({ stalled: 1, blocked: 0 });
    expect(result.stalled_agents).toHaveLength(1);
    const agent = (result.agents as Array<Record<string, unknown>>)[0];
    expect(agent.workload).toMatchObject({ tasks_in_progress: 1 });
    expect(agent.artifact_count).toBe(12);
    expect(agent.artifact_preview_count).toBe(6);
    expect(agent.artifacts).toHaveLength(6);
    expect((agent.artifacts as Array<Record<string, unknown>>)[0]).toMatchObject({
      id: 'artifact-0', artifact_url: 'https://example.com/proof/0',
      primary_url: 'https://example.com/proof/0',
    });
    expect(JSON.stringify(result).length).toBeLessThan(10_000);
  });
});

describe('Agent Status evidence reconciliation', () => {
  it('reads owner fields once per evidence row, independent of fleet size', () => {
    let reads = 0;
    const tasks = Array.from({ length: 100 }, (_, i) => ({
      id: `task-${i}`, status: 'blocked',
      get assigned_agent_id() { reads++; return 'other'; },
    }));
    const artifacts = Array.from({ length: 100 }, (_, i) => ({
      id: `artifact-${i}`,
      get producer_id() { reads++; return 'other'; },
    }));
    const agents = Array.from({ length: 128 }, (_, i) => ({ agent_id: `agent-${i}` }));
    const result = enrichAgentStatusWithDurableEvidence({ agents }, tasks, artifacts);
    expect(result.agents).toHaveLength(agents.length);
    expect(reads).toBe(tasks.length + artifacts.length);
  });

  it('keeps input order and counts a row once across aliases and task links', () => {
    const data = { agents: [
      { agent_id: 'design-agent', agent_name: 'Dana',
        current_tasks: [{ id: 'T', status: 'stalled', stored_status: 'in_progress' }] },
      { agent_id: 't' },
    ] };
    const task = { id: 'T', status: 'in_progress', metadata: { assignee: 'DANA' } };
    const both = { id: 'both', task_id: 'T', metadata: { agent_name: 'Dana', agent_id: 'design-agent' } };
    const artifacts = [
      { id: 'by-task', entity_type: 'task', entity_id: 'T' },
      { id: 'wrong-case', task_id: 't' },
      both, both,
      { id: 'by-domain', artifact_type: 'design.document' },
      { id: 'widget-link', task_id: 'alternate', entity_type: 'task', entity_id: 'T' },
    ];
    const widget = enrichAgentStatusWithArtifacts(data, artifacts);
    expect(widget.agents).toMatchObject([
      { artifact_count: 4, artifacts: [{ id: 'by-task' }, { id: 'both' }, { id: 'both' }] },
      { artifact_count: 0 },
    ]);
    const durable = enrichAgentStatusWithDurableEvidence(widget, [task], artifacts);
    expect(durable.agents).toMatchObject([
      { status: 'stalled', active_tasks: [], artifact_count: 4, latest_artifact: { id: 'by-task' },
        artifacts: [{ id: 'by-task' }, { id: 'both' }, { id: 'both' }, { id: 'by-domain' }] },
      { artifact_count: 0 },
    ]);
    expect(enrichAgentStatusWithDurableEvidence(data, [], []).agents).toMatchObject([
      { artifact_count: 0 }, { artifact_count: 0 },
    ]);
  });
});
