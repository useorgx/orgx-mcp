import { RECEIPT_OPERATION_TOOLS } from './receiptOperationTools';
import { EXTENDED_WORKFLOW_TOOL_ADAPTERS, WORKFLOW_TOOL_ADAPTERS } from './workflowTools';

/**
 * Submitted informational tools whose worker-local session, telemetry, and
 * diagnostic effects are suppressed as defense in depth. This does not imply
 * that every tool is read-only: some upstream execution paths record metered
 * MCP allowance usage and are annotated accordingly. The two internal
 * delegate IDs preserve local suppression when a contract tool calls its
 * narrower implementation. The transport ledger may keep identifiers and
 * codes for them, but never words.
 */
export const SUBMITTED_INFORMATIONAL_TOOL_EXECUTIONS = new Set([
  'orgx_search',
  'orgx_inspect',
  'orgx_recommend',
  'get_agent_status',
  'get_initiative_pulse',
  'review_artifact',
  'get_morning_brief',
  'get_operator_chronicle',
  'check_execution_readiness',
  'recommend_next_action',
  'resume_plan_session',
  // The OrgX panel opens on its own (sidebar, beside a thread); opening it
  // must not touch session context, re-entry state or diagnostics.
  'orgx_panel_snapshot',
  'orgx_command_status',
  'get_pending_decisions',
  ...WORKFLOW_TOOL_ADAPTERS.filter((tool) => tool.annotations.readOnlyHint || ['orgx_get_next_actions', 'orgx_get_agent_status', 'orgx_get_initiative_progress'].includes(tool.id)).map((tool) => tool.id),
  ...EXTENDED_WORKFLOW_TOOL_ADAPTERS.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.id),
  ...RECEIPT_OPERATION_TOOLS.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.id),
]);
