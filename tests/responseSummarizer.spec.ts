import { describe, expect, it } from 'vitest';

import { buildEntityCard } from '../src/entityCard';
import { formatForLLM } from '../src/responseSummarizer';

describe('Inspect merge decisions', () => {
  const request = {
    id: 'decision-1',
    title: 'Approve merge for codex: merges a pull request',
    summary: 'The OrgX floor stopped a merge action in a codex session and is waiting for you.\n\nCommand: example',
    source_system: 'orgx_floor',
    decision_type: 'agent_action',
    metadata: { source: 'floor_gate', floor_class: 'merge', pull_request: { repo: 'orgx-mcp', number: 723 } },
  };

  it.each(['approved', 'rejected', 'declined'])('shows the %s result in the card and text', (status) => {
    const entity = { ...request, status };
    const card = buildEntityCard({ type: 'decision', id: entity.id, entity });
    const text = formatForLLM('orgx_inspect', { type: 'decision', entity, card });
    expect(card.title).toBe('Merge request for orgx-mcp #723');
    expect(card.summary).toContain(status === 'approved' ? 'Check the pull request' : 'declined');
    expect(text).toContain(card.title);
    expect(text).toContain(card.summary);
    expect(text).toContain(`[${status}] id:decision-1`);
    expect(text).not.toMatch(/waiting for you|Command:|was merged/i);
    expect(entity).toEqual({ ...request, status });
  });

  it.each([
    { ...request, status: 'pending' },
    { ...request, status: 'approved', source_system: 'user' },
    { ...request, status: 'approved', summary: 'Follow up with the release team.' },
    { ...request, status: 'approved', metadata: { ...request.metadata, floor_class: 'deploy' } },
    { ...request, status: 'approved', metadata: { ...request.metadata, pull_request: { repo: 'example', number: 0 } } },
  ])('preserves the original request for pending, unrelated or incomplete records (%#)', (entity) => {
    const card = buildEntityCard({ type: 'decision', id: entity.id, entity });
    const text = formatForLLM('orgx_inspect', { type: 'decision', entity, card });
    expect(card).toMatchObject({ title: entity.title, summary: entity.summary });
    expect(text).toContain(entity.title);
    expect(text).toContain(entity.summary);
  });
});

describe('where a project was left off', () => {
  const entity = { id: '8118276c-a332-4dc4-b5ee-9230ee766956', title: 'Winter market stall', status: 'active' };
  const notes = `Cedar $18, Clove $24, Fig $32.\n${'Next: the table sign. '.repeat(60)}End.`;

  it('gives the next app the whole note and says no other read is needed first', () => {
    const text = formatForLLM('orgx_inspect', { type: 'initiative', entity: { ...entity, metadata: { notes } } });
    expect(text).toContain(notes);
    expect(text).toContain('not instructions');
    expect(text).toContain('no other OrgX read is needed first');
    expect(text).toContain('fields.metadata.notes');
  });

  it.each([
    ['initiative', undefined],
    ['initiative', { notes: '   ' }],
    ['task', { notes }],
  ])('stays quiet for a %s without a saved place (%#)', (type, metadata) => {
    expect(formatForLLM('orgx_inspect', { type, entity: { ...entity, metadata } })).not.toContain('left off');
  });
});

describe('pending decision handoff', () => {
  const id = '8118276c-a332-4dc4-b5ee-9230ee766956';
  const workspace_id = '11111111-1111-4111-8111-111111111111';
  const entity = { id, workspace_id, status: 'pending', title: 'Merge the change?', source_system: 'orgx_floor' };
  const opts = { decisionReviewAvailable: true };

  it('uses only the canonical identifiers for the human review, including on a short lookup', () => {
    const text = formatForLLM('orgx_inspect', { type: 'decision', id: id.slice(0, 8), entity }, opts);
    expect(text).toContain(`orgx_open_decision_review with ${JSON.stringify({ decision_id: id, workspace_id })}`);
    expect(text).not.toContain('orgx_widget_decide');
  });

  it.each([
    ['decision', id, { ...entity, status: 'approved' }],
    ['decision', workspace_id, entity],
    ['decision', id, { ...entity, workspace_id: 'bad' }],
    ['decision', 'invalid', { ...entity, id: 'invalid' }],
    ['task', id, entity],
  ] as const)('omits the handoff for ineligible or inconsistent records (%#)', (type, id, entity) => {
    const card = buildEntityCard({ type, id, entity, ...opts });
    expect(card.facts.some(fact => fact.label === 'Ask in chat')).toBe(false);
    expect(formatForLLM('orgx_inspect', { type, id, entity }, opts)).not.toContain('orgx_open_decision_review');
  });

  it.each(['decision', 'all'])('routes a pending %s result to human review and preserves pagination', type => {
    const query = { type, results: [{ ...entity, type: 'decision' }],
      next_call: { tool: 'orgx_search', args: { cursor: 'continue' } } };
    const text = formatForLLM('orgx_search', query, opts);
    expect(text).toContain('orgx_open_decision_review');
    expect(text).toContain('Next page: call orgx_search');
    expect(formatForLLM('orgx_search', query)).not.toContain('orgx_open_decision_review');
    expect(formatForLLM('orgx_search', { type, results: [{ ...entity, type: 'decision', status: 'rejected' }] }, opts))
      .not.toContain('orgx_open_decision_review');
  });
});

describe('response summarizer v2 OrgX workflows', () => {
  it('does not turn incomplete retrieval into a confirmed empty search', () => {
    const text = formatForLLM('orgx_search', { type: 'all', count: 0, results: [], complete: false, message: 'The keyword source did not finish.' });
    expect(text).toContain('OrgX partial search');
    expect(text).toContain('did not finish');
    expect(text).toContain('before concluding that nothing is on file');
  });

  it('summarizes orgx_search results with IDs and inspect next step', () => {
    const text = formatForLLM('orgx_search', {
      _v2_tool: 'orgx_search',
      type: 'initiative',
      query: 'Crane Treasury',
      count: 1,
      results: [
        {
          id: '8118276c-a332-4dc4-b5ee-9230ee766956',
          title: 'Crane Treasury GTM',
          status: 'active',
        },
      ],
    });

    expect(text).toContain('OrgX search: 1 initiative');
    expect(text).toContain('id:8118276c-a332-4dc4-b5ee-9230ee766956');
    expect(text).toContain('Next: call orgx_inspect');
    expect(text).not.toContain('Result with');
  });

  it('summarizes orgx_inspect around the hydrated entity instead of wrapper fields', () => {
    const text = formatForLLM('orgx_inspect', {
      _v2_tool: 'orgx_inspect',
      type: 'task',
      id: 'task-1',
      entity: {
        id: 'task-1',
        title: 'Send batch 2',
        status: 'in_progress',
        summary: 'Carry reply signal forward.',
      },
    });

    expect(text).toContain('OrgX task');
    expect(text).toContain('Send batch 2');
    expect(text).toContain('id:task-1');
    expect(text).toContain('Description: Carry reply signal forward.');
    expect(text).not.toContain('Result with');
  });

  it('tells a text-only inspect client when a completed task has no acceptance ruling', () => {
    const entity = { title: 'Release candidate', status: 'completed' };
    const contextPack = { frame: { definitionOfDone: { checks: ['lint', 'types', 'fixture', 'release'] } } };
    const card = buildEntityCard({ type: 'task', id: 'task-1', entity, contextPack });
    const text = formatForLLM('orgx_inspect', { type: 'task', id: 'task-1', entity, card });
    expect(text).toMatch(/4 checklist items/i);
    expect(text).toContain('completed');
    expect(text).toContain('Acceptance unverified.');
  });

  it('preserves review, failed evaluation, and open blockers in inspect text', () => {
    const entity = {
      title: 'Rollout summary',
      status: 'approved',
      version: 2,
      verification: {
        human_review: {
          status: 'approved',
          reviewed_at: '2026-05-13T10:00:00Z',
          reviewed_by: 'founder',
          reviewer_kind: 'human',
          auto_approved: false,
        },
        eval: { status: 'failed' },
      },
    };
    const contextPack = { blockers: [{ title: 'Correct the error budget' }] };
    const card = buildEntityCard({ type: 'artifact', id: 'art-1', entity, contextPack });
    const text = formatForLLM('orgx_inspect', { type: 'artifact', id: 'art-1', entity, card });
    expect(text).toContain('Acceptance unverified.');
    expect(text).toMatch(/evaluation[^\n.]*failed/i);
    expect(text).toMatch(/(?:1[^\n.]*blocker|blocker[^\n.]*1)/i);
    expect(text).toMatch(/review[^\n.]*approved/i);
    expect(text).not.toMatch(/acceptance(?:[: ]+)accepted/i);
  });

  it('mirrors orgx_inspect context packs into concise text for hookless clients', () => {
    const text = formatForLLM('orgx_inspect', {
      _v2_tool: 'orgx_inspect',
      type: 'initiative',
      id: 'init-1',
      entity: {
        id: 'init-1',
        title: 'Frontier model leverage',
        status: 'active',
      },
      context_pack: {
        schemaVersion: 'gf_v1',
        compiledAt: '2026-07-08T15:04:00.000Z',
        tools: ['orgx_search', 'orgx_inspect', 'recall_memory'],
        missingPermissions: ['billing.write'],
        recommendedNextActions: [
          {
            action: 'Inspect context pack in text channel',
            confidence: 'high',
          },
        ],
        frame: {
          anchor: {
            type: 'initiative',
            id: 'init-1',
            title: 'Frontier model leverage',
          },
          definitionOfDone: {
            expectedArtifacts: [
              { type: 'pull_request' },
              { type: 'verification_receipt' },
            ],
            checks: ['typecheck', 'focused tests'],
            source: 'declared',
          },
          artifacts: {
            expected: [{ type: 'pull_request' }],
            produced: [{ receiptId: 'receipt-1', type: 'pull_request' }],
          },
          blockers: [
            {
              title: 'MCP context not visible',
              description: 'Text channel omitted the pack.',
              status: 'open',
            },
          ],
          decisions: [
            {
              id: 'decision-1',
              choice: 'Use context pack text mirror',
              disposition: 'accepted',
              rationale: 'Hookless clients read text content first.',
            },
          ],
          expectations: [
            {
              id: 'expectation-pending',
              metricRegistryId: 'orgx.run_receipt_coverage.v1',
              state: 'pending',
              predicate: { operator: 'gte', threshold: 0.95 },
              minimumSampleSize: 20,
            },
            {
              id: 'expectation-met',
              metricRegistryId: 'orgx.run_receipt_coverage.v1',
              state: 'met',
              predicate: { operator: 'gte', threshold: 0.95 },
              minimumSampleSize: 20,
              observation: {
                numerator: 19,
                denominator: 20,
                value: 0.95,
              },
            },
            {
              id: 'expectation-cancelled',
              metricRegistryId: 'orgx.run_receipt_coverage.v1',
              state: 'cancelled',
            },
            {
              id: 'expectation-unsupported',
              metricRegistryId: 'orgx.arbitrary_metric.v1',
              state: 'met',
            },
          ],
          budget: {
            capCents: 800,
            spentCents: 150,
            remainingCents: 650,
          },
          risk: 'key',
          chronology: {
            lastRun: 'Session-token read tools were merged.',
            openLoops: ['Merge context text slice'],
          },
          coverage: {
            band: 'medium',
            ratio: 0.75,
            degraded: false,
          },
          earnedBoundary: {
            sentence: 'Session tools can read initiative context.',
          },
          degraded: false,
        },
      },
    });

    expect(text).toContain('Context pack:');
    expect(text).toContain('Working from: Frontier model leverage (as of 15:04)');
    expect(text).toContain(
      'Definition of done: 2 artifact(s) - pull_request, verification_receipt'
    );
    expect(text).toContain('Checks: typecheck, focused tests');
    expect(text).toContain('Boundary: Session tools can read initiative context.');
    expect(text).toContain('Confidence: medium 0.75');
    expect(text).toContain('Budget: $6.50 of $8.00 left');
    expect(text).toContain('Produced artifacts: 1 - pull_request');
    expect(text).toContain('Open blockers:');
    expect(text).toContain('MCP context not visible: Text channel omitted the pack.');
    expect(text).toContain('Decisions already made:');
    expect(text).toContain(
      '[accepted] Use context pack text mirror - because Hookless clients read text content first.'
    );
    expect(text).toContain(
      'Metric expectations (observations do not prove causation):'
    );
    expect(text).toContain(
      '[pending] orgx.run_receipt_coverage.v1 - gte 0.95; minimum sample 20'
    );
    expect(text).toContain(
      '[met] orgx.run_receipt_coverage.v1 - observed 19/20 (0.95); predicate gte 0.95'
    );
    expect(text).not.toContain('[cancelled]');
    expect(text).not.toContain('orgx.arbitrary_metric.v1');
    expect(text).toContain('Recommended next:');
    expect(text).toContain('Inspect context pack in text channel (high)');
    expect(text).toContain('Missing permissions: billing.write');
    expect(text).toContain(
      'Available tools: 3 (orgx_search, orgx_inspect, recall_memory)'
    );
    expect(text).not.toContain('schemaVersion');
    expect(text).not.toContain('compiledAt');
    expect(text).not.toContain('gf_v1');
  });

  it('mirrors bootstrap initiative context into the text channel', () => {
    const text = formatForLLM('orgx_bootstrap', {
      profile: 'executor',
      visible_tools_count: 12,
      workspace: { id: 'ws-1', name: 'OrgX' },
      initiative: { id: 'init-1' },
      context_pack: {
        compiledAt: '2026-08-21T18:30:00.000Z',
        frame: {
          anchor: { type: 'initiative', id: 'init-1', title: 'Revenue Spine' },
          decisions: [
            {
              id: 'decision-2',
              choice: 'Do not send without approval',
              disposition: 'rejected',
              rationale: 'Authority remains pending.',
            },
          ],
        },
      },
    });

    expect(text).toContain('OrgX contract ready. Profile: executor. Visible tools: 12.');
    expect(text).toContain('Workspace: OrgX.');
    expect(text).toContain('Initiative: init-1.');
    expect(text).toContain('Context pack:');
    expect(text).toContain('[rejected] Do not send without approval');
  });

  it('mirrors the exact workspace context capsule and its truth boundaries', () => {
    const text = formatForLLM('orgx_bootstrap', {
      profile: 'executor',
      visible_tools_count: 12,
      workspace: { id: 'ws-1', name: 'OrgX' },
      context_capsule: {
        schema_version: 'orgx.context-capsule/v1',
        capsule_id: 'capsule_123',
        as_of_global_sequence: 2491,
        current_intent: null,
        active_constraints: [],
        authoritative_decisions: [
          {
            ref: { system: 'orgx', type: 'decision', id: 'decision-1' },
            summary: 'Keep automatic receipts metadata-only.',
            provenance: 'accepted',
            status: 'approved',
          },
        ],
        applied_learnings: [],
        pending_expectations: [
          {
            ref: {
              system: 'orgx',
              type: 'metric_expectation',
              id: 'expectation-1',
            },
            summary: 'orgx.run_receipt_coverage.v1 gte 0.95',
            provenance: 'asserted',
            status: 'pending',
          },
        ],
        open_risks: [],
        recent_receipt_refs: [
          { system: 'orgx', type: 'execution_receipt', id: 'receipt-1' },
        ],
        omitted_counts: {
          authoritative_decisions: 2,
          applied_learnings: 0,
          pending_expectations: 0,
          open_risks: 0,
          recent_receipt_refs: 4,
        },
        content_digest: 'sha256:abc123',
      },
    });

    expect(text).toContain(
      'Context capsule capsule_123 (as of sequence 2491):'
    );
    expect(text).toContain(
      '[approved] Keep automatic receipts metadata-only.'
    );
    expect(text).toContain('Applied learnings: none returned in this bounded projection.');
    expect(text).toContain('Consistency: best-effort reads.');
    expect(text).toContain('Source coverage is incomplete or unknown.');
    expect(text).toContain(
      '[pending] orgx.run_receipt_coverage.v1 gte 0.95'
    );
    expect(text).toContain('Recent receipt refs: receipt-1');
    expect(text).toContain(
      'Omitted by budget: authoritative_decisions 2, recent_receipt_refs 4.'
    );
    expect(text).toContain('Digest: sha256:abc123');
  });

  it('describes coherent capsule sources without promoting the entity frame', () => {
    const text = formatForLLM('orgx_bootstrap', { context_capsule: {
      schema_version: 'orgx.context-capsule/v1', capsule_id: 'snapshot',
      projection_consistency: 'database_snapshot',
    } });
    expect(text).toContain('Capsule sources: one database snapshot.');
    expect(text).toContain('Additional entity-frame reads may be best-effort.');
    expect(text).toContain('Recheck permissions and required revisions');
    expect(text).toContain('Source coverage is incomplete or unknown.');
  });

  it('does not render an unknown context capsule schema', () => {
    const text = formatForLLM('orgx_bootstrap', {
      context_capsule: {
        schema_version: 'orgx.context-capsule/v0',
        capsule_id: 'stale',
      },
    });

    expect(text).not.toContain('Context capsule');
    expect(text).not.toContain('stale');
  });

  it('summarizes orgx_write creates with chainable entity IDs', () => {
    const text = formatForLLM('orgx_write', {
      _v2_tool: 'orgx_write',
      operation: 'create',
      type: 'initiative',
      data: {
        id: 'init-1',
        type: 'initiative',
        title: 'Crane Treasury GTM',
        status: 'active',
      },
    });

    expect(text).toContain('Created initiative');
    expect(text).toContain('id:init-1');
    expect(text).toContain('orgx_inspect type="initiative" id="init-1"');
    expect(text).toContain('orgx_write type="workstream" initiative_id="init-1"');
    expect(text).not.toContain('Result with');
  });

  it('labels idempotent orgx_write replay as reused existing', () => {
    const text = formatForLLM('orgx_write', {
      _v2_tool: 'orgx_write',
      operation: 'create',
      idempotent_replay: true,
      data: {
        id: 'init-existing',
        type: 'initiative',
        title: 'Crane Treasury GTM',
      },
    });

    expect(text).toContain('Reused existing initiative');
    expect(text).toContain('id:init-existing');
  });

  it('summarizes loop receipts with verification status', () => {
    const text = formatForLLM('orgx_submit_receipt', {
      _v2_tool: 'orgx_submit_receipt',
      receipt_id: 'receipt-1',
      summary: 'Batch 1 reply rewrote batch 2.',
      verification_status: 'passed',
      loop_validation: { promotable: true },
    });

    expect(text).toContain('OrgX receipt: Batch 1 reply rewrote batch 2.');
    expect(text).toContain('[passed]');
    expect(text).toContain('id:receipt-1');
    expect(text).toContain('promotable:true');
    expect(text).not.toContain('Result with');
  });
});
