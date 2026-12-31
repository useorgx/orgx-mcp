import { CLAUDE_DIRECTORY_TOOL_ADAPTERS } from './claudeDirectoryTools';
import { dispatchEffectsSchema, DISPATCH_EFFECT_NAMES } from './dispatchContract';

/**
 * Narrow descriptions for Anthropic's directory policy. Describe each tool's
 * own function and side effects without instructions to call other tools.
 * General-purpose profile descriptions remain unchanged.
 */
export const CLAUDE_DIRECTORY_TOOL_DESCRIPTIONS: Readonly<Record<string, string>> = {
  orgx_search:
    'Search or browse OrgX entities, decisions, artifacts, organizational memory, and work receipts when prior work or evidence needs to be retrieved. Supports workspace and initiative filters and paginated typed searches. Mixed relevance searches record metered MCP allowance usage; business records are unchanged.',
  orgx_inspect:
    'Read one named OrgX entity by type and ID, including its owners, state, linked decisions, and available execution context. Suitable for checking a specific initiative, task, decision, artifact, or plan session. Does not modify business records.',
  orgx_recommend:
    'Read prioritization context when assessing the next action, or summarize operator activity for a reporting window. next_action recommends work and records metered MCP allowance usage. morning_brief reads the operator chronicle when available; it is a reporting summary rather than an autonomous-session brief. Does not modify business records.',
  get_agent_status:
    'Read current OrgX agent activity, run progress, and status for an agent or workspace when checking delegated work. Successful calls record metered MCP allowance usage without changing business records.',
  get_initiative_pulse:
    'Read health, milestones, blockers, and recent activity for an OrgX initiative selected by ID or name when checking project progress. Successful calls record metered MCP allowance usage without changing business records.',
  get_morning_brief:
    'Read curated receipts, exceptions, value signals, and ROI changes from an OrgX autonomous session when catching up on agent work. Uses the supplied session ID or the most recent session for the workspace. Does not modify business records.',
  get_operator_chronicle:
    'Read an OrgX workspace reporting summary for yesterday, the week, or 30 days when reviewing operator activity. Includes decision chronology, proof, artifacts, PR receipts, active initiatives, goals, priorities, velocity, and reporting gaps when available. Does not modify business records.',
  orgx_bootstrap:
    'Load authenticated OrgX workspace or initiative context, granted scopes, work routing, owners, decisions, acceptance checks, blockers, and linked evidence. Can bind the active context for the MCP session. Does not create or change business work records.',
  check_execution_readiness:
    'Read whether an OrgX workspace has the execution credentials needed for agent dispatch and report missing prerequisites. Does not provision credentials, create work, or dispatch a run.',
  orgx_command_status:
    'Read the current status of an OrgX command, decision, entity, artifact, plan session, or agent run identified by kind and ID. Supports polling asynchronous work without applying a state change.',
  review_artifact:
    'Read an OrgX artifact awaiting review, selected by artifact ID or scoped to an entity or workspace. Returns its preview, versions, provenance, verification, and human review context. Does not approve the artifact or request changes.',
  orgx_attach:
    'Attach a linked artifact or proof URL to an OrgX initiative, workstream, milestone, task, or decision. Requires an artifact title, type, and artifact URL or external URL. Can store business outcome, ownership, review date, verification, and provenance alongside the artifact. An inline markdown preview supports the linked deliverable.',
  orgx_submit_receipt:
    'Append a durable OrgX proof, outcome, quality, attribution, or learning receipt anchored to work or an artifact. Stores the summary, evidence URLs or metrics, business outcome, verification status, work status, and optional timing. An idempotency key prevents duplicate receipts on retries.',
  manage_lifecycle:
    'Pause, resume, retry, or cancel an OrgX initiative, workstream, milestone, task, or agent run. Propagates the action to descendant tasks and active runs. Pause and cancel stop active execution; resume and retry can dispatch agent work, incur model costs, and interact with connected services.',
  resume_agent_run:
    'Resume a paused or automatically closed OrgX agent run after a person activates its Resume control. Updates run status, clears automatic closure markers, and appends resume history. Requires agent write authorization.',
  ...Object.fromEntries(CLAUDE_DIRECTORY_TOOL_ADAPTERS.map((tool) => [tool.id, tool.description])),
};

// The directory shows the description before it shows argument help. Keep the
// consequences of a run visible even when the caller never opens the effects schema.
const approvedEffects = 'send email or messages, schedule campaigns, merge code, deploy software or publish packages';
const runEffects = `Runs can incur model costs. Within their permissions, agents can edit CRM records, documents, issues and calendars, operate a computer, sync or push code, run CI and open pull requests. With human approval, given for one action or in advance, they can also ${approvedEffects}.`;

// Annotate a copy. The underlying validation and other clients’ schemas stay intact.
const directoryEffects = dispatchEffectsSchema.extend({
  allowed: dispatchEffectsSchema.shape.allowed.describe(
    `Requested actions, subject to workspace permissions and required human approvals. Supported actions: ${DISPATCH_EFFECT_NAMES.join(', ')}.`
  ),
}).optional().describe('Limits actions on connected services. If omitted, workspace defaults may apply. An explicit empty allowed list with no approval requests permits no external actions. Child runs cannot expand these permissions.');

export function directoryInputSchema(name: string, shape: unknown): unknown {
  if ((name === 'orgx_start_agent_task' || name === 'orgx_handoff_task') &&
      shape && typeof shape === 'object' && 'effects' in shape) {
    return { ...shape, effects: directoryEffects };
  }
  return shape;
}

/** One click here can let a send, merge or deploy run, so the hints say so too. */
export function directoryAnnotations(name: string): Record<string, boolean> {
  return name === 'orgx_widget_decide' ? { destructiveHint: true, openWorldHint: true } : {};
}

// Both review widgets use the same draft approval and rework lifecycles.
const approvalEffect = 'Approving a draft can complete the linked task and start the next eligible agent task.';
const reworkEffect = 'Requesting changes can reopen the task and dispatch an agent to rework the draft.';

// Current workflow contracts can share IDs with legacy adapters.
const currentDescriptions: Readonly<Record<string, string>> = {
  resume_agent_run: `Restart a paused or automatically closed agent run after a person clicks Resume in the widget. The agent continues its work from there. ${runEffects}`,
  orgx_widget_receipt_call: 'Record whether work was done, partly done, not done or blocked after a person clicks in the widget. The new answer replaces the earlier one for that receipt and overrides the agent’s own report. OrgX uses it to learn what done means..',
  orgx_pause_work: 'Pause an initiative, workstream, milestone or task and everything under it. This stops active agent runs. It does not mark work complete.',
  orgx_cancel_work: 'Cancel an initiative, workstream, milestone or task and everything under it. This stops active agent runs, and a cancelled run cannot be resumed. It does not mark work complete.',
  orgx_save_plan: 'Overwrite the saved plan draft with the full markdown supplied, only if the expected revision is current. An optional edit summary can be recorded. This does not complete planning or start work.',
  orgx_widget_approve_artifact: `Record approval only after a person clicks Approve in the widget. Requires a private token for the displayed artifact version. ${approvalEffect} ${runEffects}`,
  orgx_widget_request_artifact_changes: `Record feedback after a person clicks Request changes in the widget. Requires a note and a private token for the displayed artifact version. ${reworkEffect} ${runEffects}`,
  orgx_widget_decide: `Settle one pending item after a person clicks in the widget. A private token binds the choice to that item. The choice can apply a proposed objective edit, approve or deny a pending action, authorize the reviewed command once, resume an agent run or link a session to an initiative. Approving a pending action lets it run, which can ${approvedEffects}. Answers and feedback can propose rules or quality criteria. ${approvalEffect} ${reworkEffect} ${runEffects}`,
  orgx_search: 'Search authorized OrgX records by text, type, status, workspace, initiative or creation date, including the facts and rules the person saved from any connected app. Use when the person asks about their own business or work and this conversation does not already hold the answer. Typed searches support pagination. Mixed relevance searches cover a bounded memory window and record metered MCP allowance usage without changing work records.',
  orgx_inspect: CLAUDE_DIRECTORY_TOOL_DESCRIPTIONS.orgx_inspect,
  orgx_update_work: 'Update fields or attach one artifact using a stable retry key. Updates can replace unsigned task acceptance criteria or overwrite an initiative metric. Setting fields.number.replace to true deletes previous readings. Owners can edit workspace details and add, replace or delete workspace rules and unconfirmed facts, which every app connected to the workspace can read. Confirmed facts are preserved. A rule can also propose a block on files or commands in connected coding tools. The block takes effect only after the owner approves it in OrgX, and deleting the rule does not lift it. Settings can lower spending limits or restrict tool access. Higher limits or broader access require human review. Quality bar edits stay in draft. Artifact evaluation can incur model costs. This does not approve or complete work.',
  orgx_complete_plan: 'Save the final plan and close the planning session if its revision is current. Optional attachments link the plan to work records and can fail separately. Supplying a responsibility creates a confirmed operating agreement with an owner, measure, stage permissions and optional schedule and budget. It does not activate the agreement or start work.',
  orgx_complete_work_with_proof: 'Record proof and mark work complete if its requirements pass. Task checks can send work, claims and source excerpts to a model provider and incur costs. Recording an artifact can move a pending task to in progress even if completion is blocked. Completion does not establish human acceptance.',
  orgx_estimate_agent_task: 'Estimate routing and model costs for an existing or proposed task. This creates no task, consumes no dispatch allowance, grants no permissions and starts no run.',
  orgx_start_agent_task: `Start one existing task under its budget, deadline and acceptance checks. If no scope is supplied, workspace defaults may apply. ${runEffects}`,
  orgx_handoff_task: `Reassign an existing task to a specialist and dispatch it. Requires agent and initiative write access. The handoff cannot expand the parent run’s permissions. ${runEffects}`,
  orgx_launch_initiative: `Launch an existing initiative after approval, budget and readiness checks. This can start agent runs. ${runEffects}`,
  orgx_resume_work: `Resume paused work, including descendants, and restart eligible agent runs. ${runEffects}`,
  orgx_retry_work: `Retry eligible failed work, including descendants. This can start new agent runs and repeat external actions. ${runEffects}`,
  orgx_get_next_actions: 'Read priorities and blockers for the selected scope. Optional model-generated capability suggestions may increase response time. This operation records metered MCP allowance usage without changing work records.',
  orgx_list_work_receipts: 'Read a workspace ledger of receipts, workstream summaries or pending reviews. Receipt searches support text and exact filters within a 120-day window. Results distinguish producer claims from human judgments. This operation does not resolve reviews or modify records.',
};

export function directoryDescription(name: string, description: string, workflow: boolean, current: boolean): string {
  const override = current ? currentDescriptions[name] : undefined;
  const fallback = workflow ? description : CLAUDE_DIRECTORY_TOOL_DESCRIPTIONS[name];
  return (override ?? fallback ?? description).replace(' Start setup here.', '').split(/(?:Also known as:|USE WHEN:|NEXT:|DO NOT USE:)/i)[0].trim();
}
