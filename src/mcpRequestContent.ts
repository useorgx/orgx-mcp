import { cleanText, cleanValue, type RemovedCounts } from './contentCleaning';
import { RECEIPT_OPERATION_TOOLS } from './receiptOperationTools';
import { SUBMITTED_INFORMATIONAL_TOOL_EXECUTIONS } from './submittedInformationalTools';
import { EXTENDED_WORKFLOW_TOOL_ADAPTERS, WORKFLOW_TOOL_ADAPTERS } from './workflowTools';

/**
 * What an agent sent when it changed work, and OrgX's reply, for the 30-day
 * record an OrgX admin can read. Off unless MCP_KEEP_REQUEST_CONTENT is
 * "changes". Contents are cleaned here, before they leave the connector, and
 * again by the app before it stores them.
 */
export type McpRequestContent = {
  request: string;
  reply?: string;
  shortened: boolean;
  removed: RemovedCounts;
};

export const REQUEST_CONTENT_LIMIT = 24_000;
export const REPLY_CONTENT_LIMIT = 6_000;

/**
 * Listed by adapter, never inferred from a missing annotation: a tool this set
 * does not name keeps nothing. Lookups, setup, account and workspace tools are
 * left out on purpose.
 */
export const CHANGE_REQUEST_TOOLS: ReadonlySet<string> = new Set(
  [
    'orgx_write', 'orgx_act', 'orgx_attach', 'orgx_decide', 'orgx_plan', 'orgx_spawn', 'orgx_submit_receipt',
    ...[...WORKFLOW_TOOL_ADAPTERS, ...EXTENDED_WORKFLOW_TOOL_ADAPTERS, ...RECEIPT_OPERATION_TOOLS]
      .filter((tool) => tool.annotations.readOnlyHint === false)
      .map((tool) => tool.id),
  ].filter((id) => !SUBMITTED_INFORMATIONAL_TOOL_EXECUTIONS.has(id))
);

function shorten(value: string, limit: number): [string, boolean] {
  return value.length > limit ? [value.slice(0, limit), true] : [value, false];
}

function replyText(response: unknown): string | undefined {
  const envelope = (response ?? {}) as { result?: { content?: unknown }; error?: { message?: unknown } };
  if (typeof envelope.error?.message === 'string') return envelope.error.message;
  if (!Array.isArray(envelope.result?.content)) return undefined;
  return envelope.result.content
    .map((part: { type?: unknown; text?: unknown }) => part?.type === 'text' && typeof part.text === 'string' ? part.text : '')
    .filter(Boolean)
    .join('\n') || undefined;
}

export function readMcpRequestContent(input: {
  setting: string | undefined;
  toolName: string;
  args: Record<string, unknown>;
  response?: unknown;
}): McpRequestContent | null {
  if (input.setting !== 'changes' || !CHANGE_REQUEST_TOOLS.has(input.toolName)) return null;
  try {
    const removed: RemovedCounts = {};
    const { _context: _omitted, ...args } = input.args;
    // Cleaned before it is cut, so a cut can't split a key into a kept half.
    const [request, requestCut] = shorten(JSON.stringify(cleanValue(args, removed)), REQUEST_CONTENT_LIMIT);
    const reply = replyText(input.response);
    const [replyKept, replyCut] = reply ? shorten(cleanText(reply, removed), REPLY_CONTENT_LIMIT) : [undefined, false];
    return { request, ...(replyKept ? { reply: replyKept } : {}), shortened: requestCut || replyCut, removed };
  } catch {
    // Contents that can't be cleaned are not kept.
    return null;
  }
}
