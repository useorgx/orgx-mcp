import { z } from 'zod';
import { nextTaskSchema } from '../nextTask';

import {
  agentSchema,
  agentTaskSchema,
  artifactSchema,
  artifactSummarySchema,
  visibleArtifactSummarySchema,
  budgetPreflightSchema,
  decisionSchema,
  expectationSetSchema,
  nullableNumber,
  nullableString,
  approvalListProofSchema,
  briefSourceGapSchema,
  humanDecisionReviewShape,
  pendingDecisionsScopeSchema,
  proofHandoffSchema,
  resourceSchema,
  scaffoldContractWarningSchema,
  streamGrantSchema,
  toolCallSchema,
} from './shared';
import {
  activationSchema,
  chronicleSchema,
  relatedContextSchema,
  reviewContractSchema,
  workspaceInfluenceSchema,
} from './presentation';

// Signals contain only advisory state. Keep this branch closed so a malformed
// full row with task or evidence fields cannot pass as a compact response.
const agentSignalSchema = z.object({
  agent_id: z.string().min(1).max(128),
  reconciliation_required: z.boolean(),
  status: z.string().max(128).optional(),
  activity_state: z.string().max(128).optional(),
  observability_state: z.string().max(128).optional(),
  status_source: z.string().max(128).optional(),
  last_heartbeat_at: z.string().max(128).optional(),
  blocked_task_count: z.number().int().nonnegative().optional(),
  pending_task_count: z.number().int().nonnegative().optional(),
}).strict();

// Configuration checks have no task admission and cannot assert readiness.
const taskReadinessSchema = z.object({
  status: z.enum(['unverified', 'blocked']),
  reason: nullableString,
});

const decideActionSchema = z.enum(['approve', 'reject']);
const panelItemKindSchema = z.enum(['decision', 'approval', 'action', 'link']);
const panelReceiptRowSchema = z
  .object({
    id: z.string(),
    at: z.string().nullable(),
    actor: z.string().nullable(),
    summary: z.string(),
    outcome: z.string().nullable(),
    verification: z.string().nullable(),
    accepted: z.string().nullable(),
    work_type: z.string().nullable(),
    area: z.string().nullable(),
    entity_title: z.string().nullable(),
    criteria: z.object({ met: z.number(), unmet: z.number(), unknown: z.number() }).strict(),
    prs: z.array(z.string()),
    confidence: z.number().nullable(),
  })
  .strict();
const panelAskerKindSchema = z.enum(['agent', 'floor', 'unnamed', 'system']);
const panelLevelSchema = z.object({ id: z.string(), title: z.string().nullable() }).strict().nullable();
/** The Outputs view (src/panelInsights.ts). */
const panelOutputsSchema = z
  .object({
    status: z.enum(['ok', 'unavailable']),
    items: z.array(
      z
        .object({
          id: z.string(),
          title: z.string(),
          type: z.string().nullable(),
          family: z.enum(['code', 'writing', 'media', 'routine', 'other']),
          status: z.string(),
          has_preview: z.boolean(),
          external_url: z.string().nullable(),
          initiative_id: z.string().nullable(),
          task_id: z.string().nullable(),
          made_at: z.string().nullable(),
          made_by: z.string().nullable(),
          accepted: z
            .object({
              state: z.enum(['accepted', 'waiting', 'sent_back', 'not_reviewed', 'unknown']),
              at: z.string().nullable(),
              by: z.enum(['you', 'workspace_member']).nullable(),
            })
            .strict(),
          landed: z.object({ label: z.string(), at: z.string() }).strict().nullable(),
          moved: z.object({ objective_id: z.string().nullable(), label: z.string() }).strict().nullable(),
          checks: z.array(z.object({ label: z.string(), met: z.boolean() }).strict()),
          checks_source: z.string().nullable(),
          eval_score: z.number().nullable(),
          decision_id: z.string().nullable(),
          url: z.string(),
        })
        .strict()
    ),
    total: z.number(),
  })
  .strict();
const panelGoalInitiativeSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    status: z.string().nullable(),
    risk: z.string().nullable(),
    milestones_total: z.number(),
    milestones_done: z.number(),
    url: z.string(),
  })
  .strict();
/** The Goals view (src/panelInsights.ts). */
const panelGoalsSchema = z
  .object({
    status: z.enum(['ok', 'unavailable']),
    items: z.array(
      z
        .object({
          id: z.string(),
          title: z.string(),
          status: z.string().nullable(),
          unit: z.string().nullable(),
          due: z.string().nullable(),
          target: z.number().nullable(),
          current: z.number().nullable(),
          baseline: z.number().nullable(),
          history: z.array(z.object({ at: z.string(), value: z.number() }).strict()),
          moves: z.array(
            z
              .object({
                at: z.string(),
                from: z.number(),
                to: z.number(),
                delta: z.number(),
                has_reason: z.boolean(),
                decision_id: z.string().nullable(),
              })
              .strict()
          ),
          initiatives: z.array(panelGoalInitiativeSchema),
          initiative_total: z.number(),
          pace: z
            .object({ per_week: z.number(), direction: z.enum(['up', 'down']), remaining: z.number(), weeks_left: z.number() })
            .strict()
            .nullable(),
          url: z.string(),
        })
        .strict()
    ),
    total: z.number(),
    unlinked: z.array(panelGoalInitiativeSchema),
    unlinked_total: z.number(),
    quality_bars: z
      .array(z.object({ id: z.string(), name: z.string(), domain: z.string(), criteria: z.number() }).strict())
      .nullable(),
    reason: z.string().nullable().optional(),
  })
  .strict();
/** The app's per-item widget_actions contract, as the panel carries it (clipped). */
const panelWidgetActionsSchema = z
  .object({
    kind: panelItemKindSchema,
    actions: z.array(decideActionSchema),
    labels: z.object({ approve: z.string(), reject: z.string() }).strict(),
    reject_requires_reason: z.boolean(),
    answer: z
      .object({ required_for: z.array(decideActionSchema), max_length: z.number(), save_as_precedent: z.boolean(), suggestions: z.array(z.string()).optional() })
      .strict()
      .nullable(),
    selection: z
      .object({
        mode: z.enum(['single', 'multiple']),
        options: z.array(
          z
            .object({
              id: z.string(),
              label: z.string(),
              description: z.string().nullable(),
              implied_action: decideActionSchema.nullable(),
              requires_reason: z.boolean(),
              recommended: z.boolean(),
            })
            .strict()
        ),
        min: z.number(),
        max: z.number(),
        required_for: z.array(decideActionSchema),
      })
      .strict()
      .nullable(),
    questions: z
      .object({
        fields: z.array(
          z
            .object({
              id: z.string(),
              step_title: z.string().nullable(),
              type: z.enum(['text', 'textarea', 'boolean', 'single_select', 'multi_select', 'number']),
              label: z.string(),
              description: z.string().nullable(),
              placeholder: z.string().nullable(),
              required: z.boolean(),
              options: z.array(
                z.object({ id: z.string(), label: z.string(), description: z.string().nullable(), recommended: z.boolean() }).strict()
              ),
              min_select: z.number().nullable(),
              max_select: z.number().nullable(),
              max_length: z.number(),
              number: z
                .object({ min: z.number(), max: z.number(), step: z.number(), unit: z.string().nullable(), recommended: z.number().nullable() })
                .strict()
                .optional(),
              suggestions: z.array(z.string()).optional(),
            })
            .strict()
        ),
      })
      .strict()
      .nullable(),
    items: z
      .object({
        items: z.array(
          z
            .object({
              id: z.string(),
              label: z.string(),
              description: z.string().nullable(),
              url: z.string().nullable(),
              type: z.string().nullable(),
              flagged: z.boolean(),
              flag_note: z.string().nullable(),
            })
            .strict()
        ),
        note_required_for_send_back: z.boolean(),
      })
      .strict()
      .nullable(),
    quality_bar: z.object({ id: z.string(), name: z.string() }).strict().nullable().optional(),
  })
  .strict();

export const WIDGET_OUTPUT_SCHEMAS = {
  approve_decision: z
    .object({
      decision_id: z.string().optional(),
      decision_ids: z.array(z.string()).optional(),
      status: z.string().optional(),
      approved: z.boolean().optional(),
      decision: decisionSchema.optional(),
      option_id: z.string().optional(),
      note: z.string().optional(),
      run_resumed: z.boolean().optional(),
      message: z.string().optional(),
    })
    .strict(),

  reject_decision: z
    .object({
      decision_id: z.string().optional(),
      decision_ids: z.array(z.string()).optional(),
      status: z.string().optional(),
      rejected: z.boolean().optional(),
      decision: decisionSchema.optional(),
      option_id: z.string().optional(),
      reason: z.string().optional(),
      message: z.string().optional(),
    })
    .strict(),

  orgx_widget_decide: z
    .object({
      decision_id: z.string().optional(),
      kind: z.enum(['decision', 'approval', 'action', 'link']).optional(),
      action: z.enum(['approved', 'rejected']).optional(),
      status: z.string().optional(),
      route: z.string().optional(),
      surface: z.string().optional(),
      option_id: z.string().nullable().optional(),
      option_ids: z.array(z.string()).nullable().optional(),
      remembered: z.boolean().optional(),
      /** "Add to the quality bar" on a send-back: proposed in the bar's draft, already there, or not saved. */
      quality_bar_criterion: z.enum(['proposed', 'unchanged', 'failed']).optional(),
      message: z.string().optional(),
    })
    .strict(),

  orgx_command_status: z
    .object({
      kind: z.enum(['decision', 'run', 'command']),
      id: z.string(),
      state: z.enum(['queued', 'held', 'running', 'succeeded', 'failed', 'cancelled', 'not_found']),
      outcome: z.string().nullable().optional(),
      waiting_on: z.enum(['person', 'agent']).nullable().optional(),
      started_at: z.string().nullable().optional(),
      updated_at: z.string().nullable().optional(),
      next_poll_after_ms: z.number().nullable(),
      message: z.string().optional(),
    })
    .strict(),

  orgx_panel_snapshot: z
    .object({
      schema: z.literal('orgx.panel.v1'),
      generated_at: z.string(),
      state: z.enum(['ok', 'no_workspace', 'degraded']),
      workspace: z
        .object({ id: z.string(), name: z.string().nullable() })
        .strict()
        .nullable(),
      attention: z
        .object({
          pending: z.number(),
          oldest_at: z.string().nullable(),
          blocking: z.boolean(),
        })
        .strict(),
      queue: z.array(
        z
          .object({
            id: z.string(),
            version: z.string(),
            title: z.string(),
            urgency: z.enum(['low', 'medium', 'high', 'critical']),
            waiting_since: z.string().nullable(),
            initiative_id: z.string().nullable().optional(),
            initiative_title: z.string().nullable(),
            blocked: z.boolean(),
            decide_in_orgx_reason: z.string().nullable(),
            option_count: z.number(),
            kind: panelItemKindSchema,
            widget_actions: panelWidgetActionsSchema.nullable(),
            asker: z.string().nullable(),
            asker_kind: panelAskerKindSchema.optional(),
            session_label: z.string().nullable().optional(),
            detail: z.string().nullable().optional(),
            agreement: z.boolean().optional(),
            task_id: z.string().nullable().optional(),
            artifact_id: z.string().nullable().optional(),
            artifact_type: z.string().nullable().optional(),
            url: z.string(),
          })
          .strict()
      ),
      focus: z
        .object({
          type: z.literal('decision'),
          id: z.string(),
          kind: panelItemKindSchema,
          version: z.string(),
          question: z.string(),
          urgency: z.enum(['low', 'medium', 'high', 'critical']),
          waiting_since: z.string().nullable(),
          initiative_id: z.string().nullable().optional(),
          initiative_title: z.string().nullable(),
          run_id: z.string().nullable().optional(),
          recommendation: z
            .object({
              status: z.enum(['ready', 'unverified', 'unavailable']),
              action: z.string().nullable(),
            })
            .strict()
            .nullable(),
          evidence: z.array(
            z
              .object({
                title: z.string(),
                source_url: z.string().nullable(),
                pointer: z.string().nullable().optional(),
                confidence: z.number().nullable().optional(),
                freshness: z.string().nullable().optional(),
              })
              .strict()
          ),
          evidence_total: z.number(),
          detail: z.string().nullable().optional(),
          consequence_if_approved: z.string().nullable(),
          consequence_if_rejected: z.string().nullable(),
          consequence_if_deferred: z.string().nullable().optional(),
          consequence_not_covered: z.string().nullable().optional(),
          levels: z
            .object({
              goal: panelLevelSchema,
              initiative: panelLevelSchema,
              workstream: panelLevelSchema,
              milestone: panelLevelSchema,
              task: panelLevelSchema,
            })
            .strict()
            .optional(),
          blocked: z.boolean(),
          decide_in_orgx_reason: z.string().nullable(),
          options: z.array(z.object({ id: z.string(), label: z.string() }).strict()),
          multiselect: z.boolean(),
          widget_actions: panelWidgetActionsSchema.nullable(),
          asker: z.string().nullable(),
          asker_kind: panelAskerKindSchema.optional(),
          session_label: z.string().nullable().optional(),
          why: z
            .object({
              authority: z.string().nullable(),
              policy: z.string().nullable(),
              uncertainty: z.array(z.string()),
              run_url: z.string().nullable(),
              initiative_url: z.string().nullable(),
            })
            .strict()
            .optional(),
          // Only on an "Agree on done" (expectation_agreement) decision.
          expectations: expectationSetSchema.optional(),
          url: z.string(),
        })
        .strict()
        .nullable(),
      selection: z
        .object({
          requested_id: z.string().nullable(),
          status: z.enum(['default', 'selected', 'unavailable']),
        })
        .strict(),
      proof: z
        .object({
          last_accepted: z
            .object({
              artifact_id: z.string(),
              title: z.string(),
              accepted_at: z.string().nullable(),
              accepted_by: z.enum(['you', 'workspace_member']),
              url: z.string(),
            })
            .strict()
            .nullable(),
          completed_unaccepted: z.number(),
        })
        .strict(),
      brief: z
        .object({
          initiative_id: z.string(),
          events: z.array(
            z
              .object({
                at: z.string(),
                kind: z.enum(['run', 'session', 'decision']),
                title: z.string(),
                source: z.string().nullable(),
              })
              .strict()
          ),
          decisions: z.number(),
          precedents: z.number(),
          degraded: z.boolean(),
        })
        .strict()
        .optional(),
      awaiting_acceptance: z
        .array(
          z
            .object({
              artifact_id: z.string(),
              title: z.string(),
              status: z.enum(['in_review', 'eval_passed']),
              updated_at: z.string().nullable(),
              url: z.string(),
            })
            .strict()
        )
        .optional(),
      degraded: z.array(z.string()),
      work: z
        .object({
          status: z.enum(['ok', 'unavailable']),
          items: z.array(
            z
              .object({
                id: z.string(),
                agent: z.string(),
                title: z.string(),
                state: z.enum(['blocked', 'running', 'queued', 'planned', 'held']),
                url: z.string(),
                domain: z.string().nullable().optional(),
                updated_at: z.string().nullable().optional(),
                stale: z.boolean().optional(),
                initiative_id: z.string().nullable().optional(),
                workstream_id: z.string().nullable().optional(),
                milestone_id: z.string().nullable().optional(),
                blocker: z.string().nullable().optional(),
                steps: z
                  .array(z.object({ title: z.string(), state: z.enum(['done', 'live', 'pending']) }).strict())
                  .optional(),
              })
              .strict()
          ),
          total: z.number(),
        })
        .strict()
        .optional(),
      outputs: panelOutputsSchema.optional(),
      goals: panelGoalsSchema.optional(),
      workspaces: z
        .object({
          status: z.enum(['ok', 'unavailable']),
          items: z.array(
            z.object({ id: z.string(), name: z.string(), current: z.boolean() }).strict()
          ),
        })
        .strict()
        .optional(),
      history: z
        .object({
          status: z.enum(['ok', 'unavailable']),
          range: z.enum(['today', '7d', '30d']),
          items: z.array(
            z
              .object({
                id: z.string(),
                title: z.string(),
                outcome: z.enum(['approved', 'declined', 'cancelled', 'superseded']),
                settled_at: z.string().nullable(),
                url: z.string(),
              })
              .strict()
          ),
          reason: z.string().nullable().optional(),
        })
        .strict()
        .optional(),
      // Work Ledger receipts (src/panelReceipts.ts).
      receipts: z
        .object({
          status: z.enum(['ok', 'unavailable']),
          query: z.string(),
          total: z.number(),
          items: z.array(panelReceiptRowSchema),
          reason: z.string().nullable(),
        })
        .strict()
        .optional(),
      receipt: z
        .object({
          status: z.enum(['ok', 'unavailable']),
          id: z.string(),
          row: panelReceiptRowSchema.nullable(),
          objective: z.string().nullable(),
          outcome_summary: z.string().nullable(),
          criteria: z.array(
            z
              .object({
                id: z.string(),
                text: z.string(),
                kind: z.string().nullable(),
                status: z.enum(['met', 'unmet', 'unknown']),
                confidence: z.number().nullable(),
                source: z.enum(['rule', 'artifact_type', 'learned', 'suggested', 'drafted']).nullable().optional(),
                source_label: z.string().nullable().optional(),
              })
              .strict()
          ),
          // The agreed bar this receipt was judged against, when the ledger names it.
          bar: z.object({ agreed_at: z.string().nullable(), agreed_by: z.string().nullable() }).strict().nullable().optional(),
          artifacts: z.array(z.object({ kind: z.string(), name: z.string(), url: z.string().nullable() }).strict()),
          uncertain: z.array(z.string()),
          workstream_title: z.string().nullable(),
          cost_usd: z.number().nullable(),
          completed_at: z.string().nullable(),
          reason: z.string().nullable(),
        })
        .strict()
        .optional(),
      // The panel's own live feed (see src/live/panelFeed.ts).
      live: streamGrantSchema.optional(),
      // The conversation the panel was opened beside (thread entrypoint).
      thread: z
        .object({
          conversation_id: z.string(),
          source: z.enum(['client_context', 'host_session']),
          initiative_id: z.string().nullable(),
          initiative_title: z.string().nullable(),
        })
        .strict()
        .optional(),
    })
    .strict(),

  orgx_widget_receipt_call: z
    .object({
      recorded: z.boolean(),
      receipt_id: z.string(),
      status: z.enum(['succeeded', 'partially_succeeded', 'failed', 'blocked']).nullable(),
      reason: z.string().nullable(),
    })
    .strict(),
  get_agent_status: z
    .object({
      readout: z.object({ view: z.literal('overview'), details_call: z.object({
        tool: z.literal('orgx_get_agent_status'), args: z.object({ view: z.literal('full'),
          workspace_id: z.string().optional(), initiative_id: z.string().optional(), agent_id: z.string().optional(),
          include_idle: z.boolean().optional(),
        }).strict(),
      }).strict() }).strict().optional(),
      agents: z.union([z.array(agentSchema), z.array(agentSignalSchema)]),
      summary: z.object({
        total: z.number().optional(),
        running: z.number().optional(),
        queued: z.number().optional(),
        planned: z.number().optional(),
        blocked: z.number().optional(),
        stalled: z.number().optional(),
        idle: z.number().optional(),
        unknown: z.number().optional(),
        done: z.number().optional(),
        completed: z.number().optional(),
        actionable_tasks: z.number().optional(),
        assigned_tasks: z.number().optional(),
        blocked_tasks: z.number().optional(),
        unassigned_tasks: z.number().optional(),
      }),
      undispatched_tasks: z
        .object({
          total: z.number(),
          assigned: z.number(),
          blocked: z.number(),
          unassigned: z.number(),
          unassigned_examples: z.array(agentTaskSchema),
        })
        .optional(),
      stalled_agents: z.array(
        z.object({
          agent_id: z.string(),
          agent_name: z.string(),
          run_id: nullableString,
          initiative_id: nullableString,
          stalled_minutes: nullableNumber,
          last_heartbeat_at: nullableString,
        })
      ),
      message: z.string(),
      next_steps: z.array(z.string()).optional(),
      live_url: z.string().optional(),
    })
    .strict(),

  get_initiative_pulse: z
    .object({
      initiative_id: z.string(),
      name: z.string(),
      status: z.string(),
      health_score: z.number(),
      progress_pct: z.number(),
      created_at: z.string(),
      milestones: z.array(resourceSchema),
      tasks: z.array(z.object({
        id: z.string(), title: nullableString.optional(), status: nullableString,
        workstream_id: nullableString, milestone_id: nullableString,
      }).strict()).optional(),
      workstreams: z.array(resourceSchema),
      // The initiative API and pulse widget support both blocker text and
      // linked resource details. Preserve either representation on the wire.
      blockers: z.array(z.union([z.string().min(1), resourceSchema])),
      pending_decisions: z.number(),
      // What pending_decisions counted. Null (or absent) from older app
      // versions. When the canonical count fails, newer apps send a labelled
      // fallback scope with unit: 'decision_record' (raw decision rows, which
      // may include duplicates and system items); only unit: 'review_packet'
      // is an exact count, so widgets say a fallback total approximately.
      pending_decisions_scope: pendingDecisionsScopeSchema.nullable().optional(),
      continuity: z
        .object({
          state: z.string().optional(),
          headline: z.string().optional(),
          summary: z.string().optional(),
          progress: z.object({
            completed: nullableNumber.optional(), total: nullableNumber.optional(),
            pct: nullableNumber.optional(), active: nullableNumber.optional(), blocked: nullableNumber.optional(),
          }).optional(),
        })
        .optional(),
      workstream_summary: z.object({
        total: z.number(),
        active: z.number(),
        paused: z.number(),
        completed: z.number(),
        blocked: z.number(),
      }),
      completion_state: z.object({
        all_tasks_complete: z.boolean(),
        all_milestones_complete: z.boolean(),
        all_workstreams_complete: z.boolean(),
        has_pending_decisions: z.boolean(),
        initiative_complete: z.boolean(),
        stale_state_count: z.number(),
        stale_state: z.array(resourceSchema),
      }),
      lifecycle_stage: z.string(),
      initiative_short_id: z.string(),
      recent_artifacts: z.array(artifactSchema),
      artifact_summary: artifactSummarySchema.nullable(),
      visible_artifact_summary: visibleArtifactSummarySchema.optional(),
      resolved_from_name: z.boolean(),
      message: z.string(),
      next_steps: z.array(z.string()),
      live_url: z.string().optional(),
      proof_cards: z.array(artifactSchema).optional(),
      review_items: z.array(artifactSchema).optional(),
      proof_handoff: proofHandoffSchema.optional(),
      widget_state_contract: z
        .object({
          source: z.string(),
          tool_result_mode: z.string(),
          states: resourceSchema,
          visual: resourceSchema,
          constraints: resourceSchema,
        })
        .optional(),
      _relatedContext: relatedContextSchema.optional(),
      _workspaceInfluence: workspaceInfluenceSchema.optional(),
    })
    .strict(),

  scaffold_initiative: z
    .object({
      ok: z.boolean().optional(),
      error_kind: z.string().optional(),
      error: z.string().optional(),
      resolution_hint: z.string().optional(),
      request_id: z.string().optional(),
      identity_warning: z
        .object({ code: z.string(), message: z.string() })
        .optional(),
      billing_url: z.string().optional(),
      pricing_url: z.string().optional(),
      usage: z
        .object({
          scaffoldsUsed: z.number(),
          scaffoldsIncluded: z.number(),
          hasScaffolds: z.boolean(),
        })
        .optional(),
      missing: z.array(z.string()).optional(),
      suggested_next_calls: z.array(toolCallSchema).optional(),
      mode: z.enum(['draft', 'scaffold', 'launch']).optional(),
      response_mode: z.string().optional(),
      summary: z.string().optional(),
      initiative_id: z.string().optional(),
      live_url: z.string().optional(),
      idempotency_key: nullableString.optional(),
      contract_warnings: z.array(scaffoldContractWarningSchema).optional(),
      summary_stats: z
        .object({
          requested_count: z.number().optional(),
          created_count: z.number().optional(),
          failed_count: z.number().optional(),
          created_by_type: z.record(z.string(), z.number()).optional(),
          failed_by_type: z.record(z.string(), z.number()).optional(),
          planned_by_type: z.record(z.string(), z.number()).optional(),
          workstream_count: z.number().optional(),
          milestone_count: z.number().optional(),
          task_count: z.number().optional(),
          inline_task_count: z.number().optional(),
          omitted_task_count: z.number().optional(),
          dependency_edge_count: z.number().optional(),
        })
        .optional(),
      dependency_edges: z.array(resourceSchema).optional(),
      coordination_dependency: resourceSchema.optional(),
      entity_plan_preview: z.array(resourceSchema).optional(),
      entity_plan_count: z.number().optional(),
      entity_plan_preview_count: z.number().optional(),
      first_agent_work: resourceSchema.optional(),
      next_task: nextTaskSchema.optional(),
      external_sync: resourceSchema.optional(),
      benchmark_metrics: resourceSchema.optional(),
      hierarchy: z
        .object({
          initiative: resourceSchema.optional(),
          workstreams: z.array(resourceSchema).optional(),
        })
        .optional(),
      created_preview: z.array(resourceSchema).optional(),
      created_preview_count: z.number().optional(),
      created_count: z.number().optional(),
      failed_preview: z.array(resourceSchema).optional(),
      failed_preview_count: z.number().optional(),
      failed_count: z.number().optional(),
      ref_map: z.record(z.string(), z.string()).optional(),
      ref_map_count: z.number().optional(),
      ref_map_truncated: z.boolean().optional(),
      scaffold_stream_url: z.string().optional(),
      scaffold_session_id: z.string().optional(),
      agent_assignment: resourceSchema.optional(),
      credential_status: resourceSchema.optional(),
      launch: resourceSchema.optional(),
      streams: resourceSchema.optional(),
      billing_usage: resourceSchema.optional(),
      scaffold_usage: resourceSchema.optional(),
      fallback_agent_dispatch: resourceSchema.optional(),
      expectations: expectationSetSchema.optional(),
      result_contract: z
        .object({
          mode: z.string(),
          reason: z.string(),
          do_not_retry_for_full_payload: z.boolean(),
          stable_keys: z.array(z.string()),
          detail_policy: z.string(),
          preferred_next_calls: z.array(toolCallSchema),
          suggested_next_calls: z.array(toolCallSchema),
        })
        .optional(),
      tool_hints: z
        .object({
          do_not_rerun_scaffold_for_more_detail: z.boolean().optional(),
          use_ref_map_or_list_entities_for_ids: z.boolean().optional(),
          large_payloads_are_intentionally_compacted: z.boolean().optional(),
          draft_mode_has_no_side_effects: z.boolean().optional(),
          use_mode_scaffold_to_create_without_launch: z.boolean().optional(),
          use_mode_launch_to_create_and_start_agents: z.boolean().optional(),
        })
        .optional(),
      estimated_time_seconds: z.number().optional(),
      estimated_cost: z.number().optional(),
      client_activation: activationSchema.optional(),
    })
    .strict(),

  handoff_task: z
    .object({
      task_id: z.string(),
      task_short_id: z.string(),
      task_title: z.string(),
      task_summary: z.string(),
      agent_id: z.string(),
      agent_name: z.string(),
      spawned_run_id: z.string().optional(),
      run_id: z.string().optional(),
      run_short_id: z.string().optional(),
      live_url: z.string().optional(),
      message: z.string(),
      next_steps: z.array(z.string()),
      domain: z.string().optional(),
      workspace_id: z.string().optional(),
      command_center_id: z.string().optional(),
      workspace_name: z.string().optional(),
      initiative_id: z.string().optional(),
      initiative_name: z.string().optional(),
      budget_preflight: budgetPreflightSchema.optional(),
    })
    .strict(),

  // action=list returns the pending list; action=approve|reject returns
  // status "needs_human" with the review URL (a person decides, never MCP),
  // so the list fields are optional.
  approve_agent_work: z
    .object({
      decisions: z.array(decisionSchema).optional(),
      // The whole scope's count, not the page's length.
      total_pending: z.number().optional(),
      pending_decisions_scope: pendingDecisionsScopeSchema.optional(),
      summary: z
        .object({
          critical: z.number(),
          high: z.number(),
          medium: z.number(),
          low: z.number(),
        })
        .optional(),
      message: z.string(),
      // The app adds acceptance-ledger proof on the widget read channel.
      proof: approvalListProofSchema.optional(),
      ...humanDecisionReviewShape,
    })
    .strict(),

  review_artifact: z
    .object({
      artifact: artifactSchema.nullable(),
      reviewContract: reviewContractSchema.nullable().optional(),
      reviewContractSource: z
        .enum(['canonical', 'entity_fallback'])
        .optional(),
    })
    .strict(),

  get_morning_brief: z
    .object({
      generated_at: z.string().optional(),
      data_gaps: z.array(z.string()).optional(),
      workspace_id: z.string().optional(),
      artifacts_produced: z.array(artifactSchema).optional(),
      review_items: z.array(artifactSchema).optional(),
      top_priorities: z.array(resourceSchema).optional(),
      metrics: chronicleSchema.shape.metrics.optional(),
      topPriorities: chronicleSchema.shape.topPriorities.optional(),
      rollups: chronicleSchema.shape.rollups.optional(),
      decisionChronology: chronicleSchema.shape.decisionChronology.optional(),
      artifactLedger: chronicleSchema.shape.artifactLedger.optional(),
      continuity: chronicleSchema.shape.continuity.optional(),
      prVelocity: chronicleSchema.shape.prVelocity.optional(),
      initiatives: chronicleSchema.shape.initiatives.optional(),
      message: z.string().optional(),
      session_summary: z
        .object({
          session_id: nullableString.optional(),
          session_type: z.string().optional(),
          status: z.string().optional(),
          started_at: nullableString.optional(),
          ended_at: nullableString.optional(),
          receipts_produced: z.number().optional(),
          completed: z.number().optional(),
          failed: z.number().optional(),
          total_cost: z.number().optional(),
          total_value: z.number().optional(),
          roi: nullableNumber.optional(),
        })
        .nullable()
        .optional(),
      session_id: z.string().optional(),
      receipts: z.array(resourceSchema).optional(),
      top_receipts: z.array(resourceSchema).optional(),
      exceptions: z.array(resourceSchema).optional(),
      trust_events: z.array(resourceSchema).optional(),
      intelligence: z
        .object({
          learnings_total: z.number(),
          learnings_applied: z.number(),
          trust_promotions: z.number(),
          attributed_value: z.number(),
          decisions_resolved_30d: z.number(),
          initiatives_completed_30d: z.number(),
        })
        .optional(),
      source_tool: z.string().optional(),
      chronicle: chronicleSchema.optional(),
      reportingNarrative: chronicleSchema.shape.reportingNarrative.optional(),
      goals: z.array(resourceSchema).optional(),
      dataGaps: z.array(z.string()).optional(),
      brief_markdown: nullableString.optional(),
      // The canonical workspace count (same as get_pending_decisions'
      // total_pending for this scope); null when that count failed to load.
      pending_decisions: nullableNumber.optional(),
      pending_decisions_scope: pendingDecisionsScopeSchema.nullable().optional(),
      // Set only when a named source failed; each one is listed here.
      degraded: z.union([z.boolean(), z.array(z.string())]).optional(),
      degraded_reason: nullableString.optional(),
      degraded_sources: z.array(briefSourceGapSchema).optional(),
      value_dashboard: z.object({
        period: z.literal('30d'),
        value_delivered_usd: z.number(),
        cost_usd: z.number(),
        roi: nullableNumber,
        roi_display: z.string(),
        estimated_time_saved_hours: nullableNumber,
        context_preserved_events: z.number(),
        decisions_resolved: z.number(),
        initiatives_completed: z.number(),
        completed_this_week: z.number(),
        trust_promotions: z.number(),
        learnings_applied: z.number(),
      }),
      outcome_attribution: z
        .object({
          period: z.string().optional(),
          summary: resourceSchema.optional(),
          outcomes: z.array(resourceSchema).optional(),
        })
        .optional(),
      workspace_pulse: z
        .object({ stats: resourceSchema.nullable(), generatedAt: nullableString })
        .optional(),
      client_activation: activationSchema.optional(),
    })
    .strict(),

  get_operator_chronicle: z
    .object({
      chronicle: chronicleSchema,
      headline: z.string().optional(),
      reportingNarrative: z
        .object({
          briefMarkdown: z.string().optional(),
          headline: z.string().optional(),
          whatChanged: z.array(z.string()).optional(),
          proof: z.array(z.string()).optional(),
          risks: z.array(z.string()).optional(),
          nextAction: nullableString.optional(),
        })
        .optional(),
    })
    .strict(),

  check_execution_readiness: z
    .object({
      has_credentials: z.boolean(),
      agent_start: z.object({
        allowed: z.boolean(),
        reason: nullableString,
        message: z.string(),
        pricing_url: nullableString,
      }).optional(),
      ready: z.boolean().optional(),
      missing: z.array(z.string()).optional(),
      unverified: z.array(z.string()).optional(),
      readiness_scope: z.literal('configuration_only').optional(),
      e2b_configuration: z.object({
        configured: z.boolean(),
        reason: nullableString,
        scope: z.literal('service_configuration'),
        execution_verified: z.literal(false),
      }).optional(),
      execution_readiness: z.object({
        schema: z.literal('orgx.execution-readiness.v1'),
        scope: z.object({ ownerId: z.string(), workspaceId: z.string().nullable() }),
        status: z.enum(['ready', 'blocked', 'unverified']), checkedAt: z.string(),
        dispatchAuthorized: z.literal(false),
        capabilities: z.array(z.object({ capabilityId: z.string(),
          status: z.enum(['verified', 'configured', 'blocked', 'unverified']),
          reason: z.string(), evidenceId: z.string().nullable() })),
      }).optional(),
      has_execution_credentials: z.boolean(),
      has_subscription_accounts: z.boolean(),
      providers: z.object({
        openai: z.object({
          configured: z.boolean(),
          available: z.boolean(),
          source: nullableString,
          key_hint: nullableString,
          updated_at: nullableString,
        }),
        anthropic: z.object({
          configured: z.boolean(),
          available: z.boolean(),
          source: nullableString,
          key_hint: nullableString,
          updated_at: nullableString,
        }),
        gemini: z.object({
          configured: z.boolean(),
          available: z.boolean(),
          source: nullableString,
          key_hint: nullableString,
          updated_at: nullableString,
        }),
        cursor: z.object({
          configured: z.boolean(),
          available: z.boolean(),
          source: nullableString,
          key_hint: nullableString,
          updated_at: nullableString,
        }),
      }),
      can_execute: z.boolean(),
      subscription_execution: z.object({
        has_subscription_accounts: z.boolean(),
        has_executable_subscription: z.boolean(),
        has_interactive_route: z.boolean(),
        has_cloud_route: z.boolean(),
        accounts: z.array(resourceSchema.extend({
          reason: nullableString.optional(),
          task_readiness: taskReadinessSchema.optional(),
        })),
      }),
      capabilities: z.object({
        api_sdk: z.boolean(),
        e2b_container: z.boolean(),
        subscription_runner: z.boolean(),
        codex_cloud: z.boolean(),
        claude_max_runner: z.boolean(),
        image_generation: z.boolean(),
        cursor_background_agents: z.boolean(),
      }),
      // Defined and filled by OrgX, passed through as-is: one entry per
      // execution target with configuration availability and separate task evidence. Open by design, so OrgX can add targets and fields
      // without another MCP server change.
      execution_targets: z
        .array(
          z
            .object({
              runtime: z.string(),
              available: z.boolean(),
              task_readiness: taskReadinessSchema.optional(),
              reason: nullableString.optional(),
            })
            .passthrough()
        )
        .optional(),
      setup_url: z.string(),
    })
    .strict(),

  // POST /api/agent-runs/:id/resume (app/api/agent-runs/[id]/resume/route.ts):
  // the already-running no-op, the continue-required park, and the resume.
  resume_agent_run: z
    .object({
      ok: z.boolean().optional(),
      noop: z.boolean().optional(),
      run_id: z.string().optional(),
      status: z.string().optional(),
      prior_status: z.string().optional(),
      was_auto_closed: z.boolean().optional(),
      continue_action: z.enum(['accept', 'continue']).optional(),
      completed_at: z.string().nullable().optional(),
      updated_at: z.string().optional(),
      message: z.string().optional(),
    })
    .strict(),
} as const;
