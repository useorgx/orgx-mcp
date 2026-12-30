import { createRequestAdmission, type RequestAdmission } from './requestAdmission';
import { recoverSessionlessMcpRequest } from './sessionlessMcpBootstrap';
export { SESSIONLESS_BOOTSTRAP_CLIENT } from './sessionlessMcpBootstrap';
import { refusedArgumentIssues, summarizeValidationIssues, type ValidationTelemetrySummary } from './mcpValidationTelemetry';
import { McpResponseTiming } from './mcpResponseTiming';
import { readOriginTrace, readToolPerformance } from './toolPerformance';
import { workerTimingPerformance } from './workerRequestTiming';
import {
  MCP_COMPATIBILITY_RETIREMENT_POLICY,
  resolveDeprecatedToolCall,
  withDeprecatedToolWarningHeaders,
  type DeprecatedToolWarning,
} from './deprecatedTools';
import {
  captureWorkerPosthogEvent,
  resolveAnonymousDistinctId,
  type PosthogTelemetryEnv,
} from './posthogTelemetry';
import { recordDurableMcpToolInvocation } from './mcpInvocationTelemetry';
import { readMcpCallRecord } from './mcpCallRecord';
import { readMcpRequestContent } from './mcpRequestContent';
import type { OrgxApiEnv } from './orgxApi';
import type { SourceClient } from './cross-pollination';
import {
  getSessionClientInfo,
  parseInitializeClientInfo,
  putSessionClientInfo,
  resolveSessionClientInfoKv,
  type McpHandshakeClientInfo,
} from './sessionClientInfo';
import { resolveToolProfile } from './toolProfiles';
import { attachRequestToolProfile } from './requestToolProfile';
import { resolveRequestSessionToolContract } from './requestSessionToolContract';
import { noteInitializedSession } from './mcpSessionRoundTrips';
import { resolveOperationCompatibilityCall } from './operationCompatibility';
import { boundedMcpCompatibilityToolId, buildMcpCompatibilityMetadata } from './mcpCompatibility';
import {
  validateMcpRequestOrigin,
  type McpOriginValidationEnv,
} from './mcpOriginValidation';

export type ExecutionContextWithProps<Props> = ExecutionContext & {
  props?: Props;
};

export type AgentHandler<Env, Props> = {
  fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContextWithProps<Props>,
    admission?: RequestAdmission
  ): Promise<Response>;
};

export type AuthResult = {
  userId?: string;
  orgxUserId?: string;
  pairingAttemptId?: string;
  telemetryOptOut?: boolean;
  scope?: string;
  email?: string;
  response?: Response;
};

function resolveAuthenticatedOrgxUserId(
  auth: AuthResult,
  existingProps: Record<string, unknown>
): string | undefined {
  if (auth.orgxUserId) return auth.orgxUserId;

  const existingOrgxUserId = pickString(existingProps.orgxUserId);
  const existingUserId = pickString(existingProps.userId);
  if (
    existingOrgxUserId &&
    (!auth.userId || existingUserId === auth.userId)
  ) {
    return existingOrgxUserId;
  }
  return undefined;
}

type McpToolCallTelemetry = {
  jsonrpcId?: string | number;
  toolName: string;
  args: Record<string, unknown>;
  context?: unknown;
  /** Request `_meta`, where hosts name the conversation. */
  requestMeta?: unknown;
  requestedToolName?: string;
  normalizedToolName?: string;
  legacyAction?: unknown;
};

type McpJourneyTimings = {
  requestStartedAt: number;
  authMs: number;
  sessionContractMs: number;
  normalizationMs: number;
  handlerMs: number;
  responseHeadersMs: number;
  profile?: string;
  sessionPresent: boolean;
};

type McpLogicalResult = ValidationTelemetrySummary & {
  isError: boolean;
  errorCode?: string;
  errorKind?: string;
};

type McpResponseObservation = McpLogicalResult & {
  firstByteMs?: number;
  firstResults?: Map<string | number, number>;
  connectionMs?: number;
  fullResponseMs: number;
  responseBytes?: number;
  responseSizeSource: 'body_clone' | 'content_length' | 'unavailable';
  responseReadError: boolean;
  responseParseTruncated: boolean;
  /** Bounded response records stay local; they are never telemetry properties. */
  logicalResponseRecords?: unknown[];
  logicalResultObserved?: boolean;
};

/** Directory review connections are promised no added recording. */
const DIRECTORY_REVIEW_PROFILES = new Set(['claude-directory', 'claude-directory-legacy']);

const MAX_TELEMETRY_RESPONSE_PARSE_BYTES = 2 * 1024 * 1024;
const MAX_TELEMETRY_RESPONSE_READ_MS = 30_000;

export type AuthenticateRequest<Env> = (
  request: Request,
  env: Env
) => Promise<AuthResult>;

type McpTransportExceptionOptions = {
  stage?: string;
  status?: number;
};

/**
 * Normalize tool names by stripping server namespace prefixes.
 * MCP clients may call tools as "ServerName:tool_name" but our tools
 * are registered without prefixes. This strips common patterns:
 * - "Orgx:spawn_agent_task" → "spawn_agent_task"
 * - "orgx-mcp:spawn_agent_task" → "spawn_agent_task"
 * - "OrgX:spawn_agent_task" → "spawn_agent_task"
 */
function normalizeToolName(name: string): string {
  // Strip common server name prefixes (case-insensitive match)
  const prefixPatterns = [
    /^mcp__orgx-mcp__/i, // mcp__orgx-mcp__spawn_agent_task
    /^mcp__orgx__/i, // mcp__orgx__spawn_agent_task
    /^orgx-mcp[._:/-]/i, // orgx-mcp: / orgx-mcp. / orgx-mcp/
    /^orgx-mcp[_:-]/i, // orgx-mcp:, orgx-mcp-
    /^orgx[.:/-]/i, // orgx: / orgx. / orgx/
    /^orgx[:-]/i, // Orgx:, orgx-
    /^OrgX[:-]/, // Exact case OrgX:
  ];

  for (const pattern of prefixPatterns) {
    if (pattern.test(name)) {
      const normalized = name.replace(pattern, '');
      console.info('[mcp] Normalized tool name', {
        original: boundedMcpCompatibilityToolId(name, true),
        normalized: boundedMcpCompatibilityToolId(normalized),
      });
      return normalized;
    }
  }

  return name;
}

/**
 * Normalize MCP request body if it's a tools/call request.
 * This ensures tool names work regardless of namespace prefixes.
 */
async function normalizeRequestBody(request: Request, profile: string, selectedToolIds?: readonly string[] | null, allowMappings = true): Promise<{
  request: Request;
  warnings?: DeprecatedToolWarning[];
  toolCalls?: McpToolCallTelemetry[];
  isBatch?: boolean;
  initializeClientInfo?: McpHandshakeClientInfo;
  setup?: 'resources/read' | 'initialize' | 'tools/list' | 'notifications/initialized';
}> {
  // Only process POST requests with JSON body
  if (request.method !== 'POST') return { request };

  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) return { request };

  try {
    const body: unknown = await request.clone().json();
    const isBatch = Array.isArray(body);

    // The initialize handshake is the one place MCP clients self-identify.
    // Surface clientInfo so the transport can persist it per session.
    const initializeClientInfo = isBatch ? undefined : parseInitializeClientInfo(body) ?? undefined;
    if (initializeClientInfo) {
      return { request, initializeClientInfo, setup: 'initialize' };
    }

    const method = isBatch ? undefined : asRecord(body).method;
    if (method === 'resources/read' || method === 'tools/list' || method === 'notifications/initialized' || method === 'initialize') {
      return { request, setup: method };
    }
    const toolCalls: McpToolCallTelemetry[] = [];
    const warnings: DeprecatedToolWarning[] = [];
    let changed = false;
    const profileVisible = resolveToolProfile(profile).tools;
    const visible = selectedToolIds == null ? profileVisible
      : new Set(selectedToolIds.filter((id) => !profileVisible || profileVisible.has(id)));
    const normalizedMessages = (isBatch ? body : [body]).map((message) => {
      const record = asRecord(message), params = asRecord(record.params);
      if (record.method !== 'tools/call' || typeof params.name !== 'string' || !params.name) return message;
      const originalName = params.name;
      const normalizedName = normalizeToolName(originalName);
      const originalArgs = asRecord(params.arguments);
      const argsValid = params.arguments === undefined ||
        (params.arguments !== null && typeof params.arguments === 'object' && !Array.isArray(params.arguments));
      // Invalid argument shapes must remain invalid. Never turn them into a valid mutation.
      const operation = allowMappings && argsValid ? resolveOperationCompatibilityCall(normalizedName, originalArgs, profile, selectedToolIds) : null;
      const deprecated = allowMappings && argsValid ? resolveDeprecatedToolCall(normalizedName, originalArgs) : null;
      const routeDeprecated = !!deprecated && (!visible || visible.has(deprecated.resolvedToolId));
      const resolvedToolId = !allowMappings ? originalName : operation?.toolId ?? (routeDeprecated ? deprecated!.resolvedToolId : normalizedName);
      const resolvedArgs = operation?.args ?? (routeDeprecated ? deprecated!.resolvedArgs : originalArgs);
      const warning: DeprecatedToolWarning | undefined = operation ? {
        deprecatedToolId: normalizedName, replacementToolId: operation.toolId, routed: true,
      } : deprecated?.warning ? { ...deprecated.warning, routed: routeDeprecated && deprecated.warning.routed } : undefined;
      if (warning) warnings.push(warning);
      const id = typeof record.id === 'string' || typeof record.id === 'number' ? record.id : undefined;
      const toolCall = buildMcpToolCallTelemetry(id, resolvedToolId, resolvedArgs);
      toolCall.requestMeta = params._meta;
      toolCall.requestedToolName = originalName;
      toolCall.normalizedToolName = normalizedName;
      toolCall.legacyAction = originalArgs.action ?? originalArgs.operation;
      toolCalls.push(toolCall);
      if (resolvedToolId === originalName && resolvedArgs === originalArgs) return message;
      changed = true;
      return { ...record, params: { ...params, name: resolvedToolId,
        ...(argsValid ? { arguments: resolvedArgs } : {}),
      } };
    });
    if (!changed) return { request, warnings, toolCalls, isBatch };
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    return {
      request: new Request(request.url, {
        method: request.method,
        headers,
        body: JSON.stringify(isBatch ? normalizedMessages : normalizedMessages[0]),
      }),
      warnings, toolCalls, isBatch,
    };
  } catch {
    // If parsing fails, return original request
    return { request };
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pickString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function buildMcpToolCallTelemetry(
  jsonrpcId: string | number | undefined,
  toolName: string,
  args: Record<string, unknown>
): McpToolCallTelemetry {
  return {
    jsonrpcId,
    toolName,
    args,
    context: args._context,
  };
}

function classifyToolFamily(toolName: string): string {
  if (toolName === 'orgx_emit_activity') return 'activity';
  if (
    toolName === 'orgx_request_attention' ||
    toolName === 'orgx_poll_attention' ||
    toolName === 'orgx_ack_attention' ||
    toolName === 'orgx_request_question' ||
    toolName === 'orgx_poll_question'
  ) {
    return 'decision';
  }
  if (toolName === 'orgx_write') return 'entity_write';
  if (toolName === 'orgx_act' || toolName === 'entity_action') {
    return 'entity_action';
  }
  if (toolName === 'orgx_spawn' || toolName === 'spawn_agent_task') {
    return 'agent_dispatch';
  }
  if (toolName === 'orgx_decide' || toolName.includes('decision')) {
    return 'decision';
  }
  if (toolName === 'orgx_submit_receipt') return 'receipt';
  if (
    toolName.startsWith('get_') ||
    toolName.startsWith('list_') ||
    toolName.startsWith('query_') ||
    toolName.startsWith('recall_') ||
    toolName === 'orgx_search' ||
    toolName === 'orgx_inspect' ||
    toolName === 'orgx_recommend'
  ) {
    return 'read';
  }
  return 'mcp_tool';
}

function extractClientContext(context: unknown): {
  clientName?: string;
  clientPlatform?: string;
  clientVersion?: string;
  conversationId?: string;
  stepId?: string;
  stepIndex?: number;
  previousToolId?: string;
  expectedNextToolId?: string;
  previousExpectedNextToolId?: string;
  workingDirectoryPresent: boolean;
} {
  const record = asRecord(context);
  const client = asRecord(record.client);
  const conversation = asRecord(record.conversation);
  const user = asRecord(record.user);
  const request = asRecord(record.request);
  const journey = asRecord(record.journey);
  const session = asRecord(record.session);
  const stepIndex = [
    journey.stepIndex,
    journey.step_index,
    request.stepIndex,
    request.step_index,
    session.stepIndex,
    session.step_index,
  ].find((value) => typeof value === 'number' && Number.isFinite(value));
  return {
    clientName: pickString(client.name),
    clientPlatform: pickString(client.platform),
    clientVersion: pickString(client.version),
    conversationId: pickString(conversation.id),
    stepId: pickString(
      journey.stepId,
      journey.step_id,
      request.stepId,
      request.step_id,
      session.stepId,
      session.step_id
    ),
    stepIndex: typeof stepIndex === 'number' ? stepIndex : undefined,
    previousToolId: pickString(
      journey.previousTool,
      journey.previous_tool,
      journey.previousToolId,
      journey.previous_tool_id,
      request.previousTool,
      request.previous_tool
    ),
    expectedNextToolId: pickString(
      journey.expectedNextTool,
      journey.expected_next_tool,
      journey.nextTool,
      journey.next_tool
    ),
    previousExpectedNextToolId: pickString(
      journey.previousExpectedNextTool,
      journey.previous_expected_next_tool,
      request.previousExpectedNextTool,
      request.previous_expected_next_tool
    ),
    workingDirectoryPresent: Boolean(pickString(user.workingDirectory)),
  };
}

export function isOrgxApiTelemetryConfigured(env: unknown): env is OrgxApiEnv {
  const record = asRecord(env);
  return Boolean(
    pickString(record.ORGX_API_URL) &&
      pickString(record.ORGX_SERVICE_KEY)?.startsWith('oxk-')
  );
}

function sanitizeToolCallMetadata(toolCall: McpToolCallTelemetry): {
  metadata: Record<string, unknown>;
  workspaceId?: string;
  sourceClient?: SourceClient;
} {
  const args = toolCall.args;
  const context = extractClientContext(toolCall.context);
  const workspaceId = pickString(args.workspace_id, args.workspaceId);
  const initiativeId = pickString(args.initiative_id, args.initiativeId);
  const workstreamId = pickString(args.workstream_id, args.workstreamId);
  const taskId = pickString(args.task_id, args.taskId);
  const entityType = pickString(args.type, args.entity_type, args.entityType);
  const action = pickString(args.action, args.operation, args.phase);
  const sourceClient = normalizeTelemetrySourceClient(
    pickString(
      asRecord(asRecord(toolCall.context).client).name,
      args.source_client,
      args.sourceClient
    )
  );

  return {
    workspaceId,
    sourceClient,
    metadata: {
      tool_family: classifyToolFamily(toolCall.toolName),
      entity_type: entityType,
      action,
      argument_count: Object.keys(args).filter((key) => key !== '_context')
        .length,
      estimated_argument_bytes: JSON.stringify(args).length,
      has_workspace_id: Boolean(workspaceId),
      has_initiative_id: Boolean(initiativeId),
      has_workstream_id: Boolean(workstreamId),
      has_task_id: Boolean(taskId),
      argument_keys: Object.keys(args)
        .filter((key) => key !== '_context')
        .sort()
        .slice(0, 40),
      client_name: context.clientName,
      client_platform: context.clientPlatform,
      client_version: context.clientVersion,
      conversation_id: context.conversationId,
      step_id: pickString(args.step_id, args.stepId, context.stepId),
      step_index: context.stepIndex,
      previous_tool_id: pickString(
        args.previous_tool,
        args.previousTool,
        context.previousToolId
      ),
      expected_next_tool_id: pickString(
        args.expected_next_tool,
        args.expectedNextTool,
        context.expectedNextToolId
      ),
      previous_expected_next_tool_id: context.previousExpectedNextToolId,
      followed_expected_next_tool:
        context.previousExpectedNextToolId === undefined
          ? undefined
          : context.previousExpectedNextToolId === toolCall.toolName,
      has_conversation_id: Boolean(context.conversationId),
      has_working_directory: context.workingDirectoryPresent,
    },
  };
}

function normalizeTelemetryCode(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return undefined;
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_:-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96);
  return normalized || undefined;
}

function logicalResultFromRecord(value: unknown): McpLogicalResult {
  const envelope = asRecord(value);
  const jsonRpcError = asRecord(envelope.error);
  const jsonRpcErrorData = asRecord(jsonRpcError.data);
  const result = Object.keys(asRecord(envelope.result)).length
    ? asRecord(envelope.result)
    : envelope;
  const structured = asRecord(result.structuredContent);
  const structuredErrorValue = structured.error;
  const structuredError = asRecord(structuredErrorValue);
  const hasStructuredError =
    (typeof structuredErrorValue === 'string' &&
      structuredErrorValue.trim().length > 0) ||
    Object.keys(structuredError).length > 0;
  const meta = asRecord(structured.meta);
  const isJsonRpcError = Object.keys(jsonRpcError).length > 0;
  // orgx_validate_work_receipt answers `valid: false` for a receipt that needs
  // changes. That is the answer asked for, not a failed call.
  const isValidationAnswer =
    structured.valid === false && !hasStructuredError && !isJsonRpcError &&
    result.isError !== true && result.is_error !== true;
  if (isValidationAnswer) return { isError: false };
  const isError =
    isJsonRpcError ||
    result.isError === true ||
    result.is_error === true ||
    structured.ok === false ||
    (structured.ok !== true && hasStructuredError);

  if (!isError) return { isError: false };

  const refusedArguments = refusedArgumentIssues(result.content);
  const errorCode = normalizeTelemetryCode(
    jsonRpcErrorData.code ??
      jsonRpcError.code ??
      structuredError.code ??
      structured.error_code ??
      structured.code ??
      meta.error_code ??
      (refusedArguments ? 'invalid_input' : undefined)
  );
  const errorKind = normalizeTelemetryCode(
    jsonRpcErrorData.error_kind ??
      jsonRpcErrorData.kind ??
      structuredError.kind ??
      structuredError.error_kind ??
      structured.error_kind ??
      meta.error_kind ??
      errorCode
  );

  return {
    isError: true,
    ...summarizeValidationIssues(jsonRpcErrorData.issues ?? asRecord(jsonRpcErrorData.details).issues ?? structuredError.issues ?? asRecord(structuredError.details).issues ?? structured.issues ?? refusedArguments),
    errorCode: errorCode ?? (isJsonRpcError ? 'jsonrpc_error' : 'mcp_tool_error'),
    errorKind: errorKind ?? (isJsonRpcError ? 'jsonrpc_error' : 'mcp_tool_error'),
  };
}

function parseLogicalMcpResult(candidates: unknown[]): McpLogicalResult {
  for (const candidate of candidates) {
    const logical = logicalResultFromRecord(candidate);
    if (logical.isError) return logical;
  }
  return { isError: false };
}

async function observeMcpResponse(
  response: Response,
  requestStartedAt: number,
  now: () => number = () => Date.now()
): Promise<McpResponseObservation> {
  const contentLengthValue = response.headers.get('content-length');
  const contentLength = contentLengthValue === null
    ? Number.NaN
    : Number(contentLengthValue);
  const headerBytes = Number.isFinite(contentLength) && contentLength >= 0
    ? contentLength
    : undefined;
  let clone: Response;
  try {
    clone = response.clone();
  } catch {
    return {
      ...logicalResultFromRecord({}),
      fullResponseMs: Math.max(0, now() - requestStartedAt),
      responseBytes: headerBytes,
      responseSizeSource: headerBytes === undefined ? 'unavailable' : 'content_length',
      responseReadError: true,
      responseParseTruncated: false,
      logicalResultObserved: false,
    };
  }

  if (!clone.body) {
    return {
      isError: false,
      fullResponseMs: Math.max(0, now() - requestStartedAt),
      responseBytes: headerBytes ?? 0,
      responseSizeSource: headerBytes === undefined ? 'body_clone' : 'content_length',
      responseReadError: false,
      responseParseTruncated: false,
      logicalResultObserved: false,
    };
  }

  const reader = clone.body.getReader();
  const capture = new McpResponseTiming();
  let connectionMs: number | undefined;
  let responseBytes = 0;
  let capturedBytes = 0;
  let firstByteMs: number | undefined;
  let responseReadError = false;
  const responseReadDeadline = Date.now() + MAX_TELEMETRY_RESPONSE_READ_MS;

  try {
    while (true) {
      const remainingMs = responseReadDeadline - Date.now();
      if (remainingMs <= 0) {
        responseReadError = true;
        // Cancelling a tee waits for the client's branch; telemetry must finish independently.
        void reader.cancel('telemetry response observation timed out').catch(() => undefined);
        break;
      }
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      const read = await Promise.race([
        reader.read(),
        new Promise<null>((resolve) => {
          timeoutHandle = setTimeout(() => resolve(null), remainingMs);
        }),
      ]).finally(() => {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      });
      if (read === null) {
        responseReadError = true;
        void reader.cancel('telemetry response observation timed out').catch(() => undefined);
        break;
      }
      const { done, value } = read;
      if (done) {
        connectionMs = Math.max(0, now() - requestStartedAt);
        break;
      }
      if (!value?.byteLength) continue;
      const elapsed = Math.max(0, now() - requestStartedAt);
      firstByteMs ??= elapsed;
      responseBytes += value.byteLength;
      if (capturedBytes < MAX_TELEMETRY_RESPONSE_PARSE_BYTES) {
        const remaining = MAX_TELEMETRY_RESPONSE_PARSE_BYTES - capturedBytes;
        const captured = value.byteLength > remaining ? value.slice(0, remaining) : value;
        capture.append(captured, elapsed);
        capturedBytes += captured.byteLength;
      }
    }
  } catch {
    responseReadError = true;
  } finally {
    reader.releaseLock();
  }

  const { logicalResponseRecords, firstResults } = capture.finish(
    !responseReadError && responseBytes === capturedBytes
  );
  const logical = parseLogicalMcpResult(logicalResponseRecords);

  return {
    ...logical,
    firstByteMs,
    firstResults,
    connectionMs,
    fullResponseMs: Math.max(0, now() - requestStartedAt),
    responseBytes: responseReadError && responseBytes === 0 ? headerBytes : responseBytes,
    responseSizeSource:
      responseReadError && responseBytes === 0
        ? headerBytes === undefined
          ? 'unavailable'
          : 'content_length'
        : 'body_clone',
    responseReadError,
    responseParseTruncated: responseBytes > capturedBytes,
    logicalResponseRecords,
    logicalResultObserved: logicalResponseRecords.length > 0,
  };
}

function observationForBatchCall(observation: McpResponseObservation, toolCall: McpToolCallTelemetry, responseStatus: number): McpResponseObservation {
  const { isError: _isError, errorCode: _errorCode, errorKind: _errorKind,
    validationIssueCount: _validationIssueCount, validationIssueCodes: _validationIssueCodes,
    validationIssuesTruncated: _validationIssuesTruncated, ...timing } = observation;
  const records = observation.logicalResponseRecords ?? [];
  const matched = toolCall.jsonrpcId === undefined ? undefined : records.find((record) => {
    const id = asRecord(record).id;
    return typeof id === typeof toolCall.jsonrpcId && id === toolCall.jsonrpcId;
  });
  const globalError = records.find((record) => asRecord(record).id === null && Object.keys(asRecord(asRecord(record).error)).length > 0);
  const logical: McpLogicalResult = matched !== undefined ? logicalResultFromRecord(matched)
    : globalError !== undefined ? logicalResultFromRecord(globalError)
      : responseStatus === 202 || responseStatus === 204 ? { isError: false }
      : { isError: true, errorCode: 'mcp_response_missing', errorKind: 'mcp_response_missing' };
  const { validationIssueCount, validationIssueCodes, validationIssuesTruncated, ...outcome } = logical;
  return { ...timing, ...outcome,
    logicalResponseRecords: matched !== undefined ? [matched] : [],
    ...(matched !== undefined ? { validationIssueCount, validationIssueCodes, validationIssuesTruncated } : {}),
    logicalResultObserved: matched !== undefined || globalError !== undefined };
}

function normalizeTelemetrySourceClient(
  value: string | undefined
): SourceClient | undefined {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === 'claude-code' || normalized === 'claude_code')
    return 'claude';
  if (normalized === 'chatgpt' || normalized === 'openai') return 'chatgpt';
  if (normalized === 'codex' || normalized === 'openai-mcp (codex)') return 'codex';
  if (normalized === 'opencode' || normalized === 'open-code') return 'opencode';
  if (normalized === 'openclaw' || normalized === 'openclaw-plugin')
    return 'openclaw';
  if (normalized === 'cursor') return 'cursor';
  if (normalized === 'vscode' || normalized === 'vs-code') return 'vscode';
  if (normalized === 'goose') return 'goose';
  if (normalized === 'api') return 'api';
  if (
    normalized === 'web' ||
    normalized === 'web-ui' ||
    normalized === 'webapp'
  ) {
    return 'webapp';
  }
  return 'other';
}

async function captureMcpToolCallVisibility<Env>(
  env: Env,
  ctx: ExecutionContextWithProps<unknown>,
  auth: AuthResult,
  toolCall: McpToolCallTelemetry | undefined,
  response: Response,
  journey: McpJourneyTimings,
  errorCode?: string | null,
  sessionId?: string | null,
  observedResponse?: McpResponseObservation,
  readHandshake?: () => Promise<McpHandshakeClientInfo | null>
): Promise<void> {
  if (!toolCall) return;

  const observation = observedResponse ?? await observeMcpResponse(
    response,
    journey.requestStartedAt
  );
  const headerErrorKind = normalizeTelemetryCode(
    response.headers.get('x-orgx-mcp-error-kind')
  );
  const headerErrorCode = normalizeTelemetryCode(
    response.headers.get('x-orgx-mcp-error-code')
  );
  const resolvedErrorCode = normalizeTelemetryCode(errorCode) ??
    headerErrorCode ??
    observation.errorCode;
  const resolvedErrorKind = headerErrorKind ?? observation.errorKind ??
    (response.status >= 400 ? `http_${response.status}` : undefined);
  const status =
    resolvedErrorCode || observation.isError || response.status >= 400
      ? 'error'
      : 'success';
  const distinctId = resolveAuthenticatedOrgxUserId(auth, asRecord(ctx.props)) ?? auth.userId ?? resolveAnonymousDistinctId(ctx);
  const { metadata, workspaceId, sourceClient } =
    sanitizeToolCallMetadata(toolCall);

  // Agents rarely repeat their identity in _context, so fall back to the
  // clientInfo captured from this session's initialize handshake. Explicit
  // agent-supplied context always wins.
  let handshakeClientInfo: McpHandshakeClientInfo | null = null;
  if ((!sourceClient || !metadata.client_name) && sessionId) {
    handshakeClientInfo = await readHandshake?.() ?? null;
  }
  const handshakeSourceClient = handshakeClientInfo
    ? normalizeTelemetrySourceClient(handshakeClientInfo.name)
    : undefined;
  const effectiveSourceClient = sourceClient ?? handshakeSourceClient;
  if (handshakeClientInfo && !metadata.client_name) {
    metadata.client_name = handshakeClientInfo.name;
    metadata.client_version =
      metadata.client_version ?? handshakeClientInfo.version;
    metadata.client_name_source = 'initialize_handshake';
  }

  const toolFamily = classifyToolFamily(toolCall.toolName);
  const contentLengthHeader = response.headers.get('content-length');
  const responseSizeHeader =
    contentLengthHeader === null ? null : Number(contentLengthHeader);
  const serverTiming = response.headers.get('server-timing') ?? '';
  const knownServerTimings = new Map(
    serverTiming.split(',').flatMap((entry) => {
      const match = entry
        .trim()
        .match(/^([a-z0-9_-]+)(?:;dur=([0-9]+(?:\.[0-9]+)?))?/i);
      if (!match?.[1] || !match[2]) return [];
      return [[match[1].toLowerCase(), Number(match[2])] as const];
    })
  );
  const rateLimitStrategy = response.headers.get(
    'x-orgx-rate-limit-strategy'
  );
  const optOut = asRecord(ctx.props).telemetryOptOut === true;
  const firstResultMs = optOut || toolCall.jsonrpcId === undefined
    ? undefined : observation.firstResults?.get(toolCall.jsonrpcId);
  const connectionMs = optOut ? undefined : observation.connectionMs;
  const records = observation.logicalResponseRecords ?? [];
  const matchingRecords = records.length <= 1 ? records :
    records.filter((value) => asRecord(value).id === toolCall.jsonrpcId && 'result' in asRecord(value));
  const performanceFields = readToolPerformance(matchingRecords);
  if (firstResultMs === undefined) delete performanceFields.api_upstream_wall_ms;
  const transportMetadata = {
    ...buildMcpCompatibilityMetadata({
      requestedToolId: toolCall.requestedToolName ?? toolCall.toolName,
      normalizedToolId: toolCall.normalizedToolName ?? toolCall.toolName,
      executedToolId: toolCall.toolName,
      profile: journey.profile ?? 'v2', legacyAction: toolCall.legacyAction,
      contractVersion: pickString(asRecord(ctx.props).operationContractVersion),
      outcome: status === 'success' && !observation.logicalResultObserved ? 'attempt' : status,
    }),
    ...metadata,
    pairing_attempt_id: auth.pairingAttemptId,
    request_uuid: response.headers.get('x-orgx-request-id') ?? crypto.randomUUID(),
    trace_id: response.headers.get('x-orgx-trace-id') ?? (optOut ? null : readOriginTrace(matchingRecords) ?? null),
    span_id: response.headers.get('x-orgx-span-id'),
    http_status: response.status,
    journey_phase: 'complete',
    auth_ms: journey.authMs,
    session_contract_ms: journey.sessionContractMs,
    session_ms: knownServerTimings.get('session'),
    request_normalization_ms: journey.normalizationMs,
    handler_ms: journey.handlerMs,
    ...performanceFields,
    response_headers_ms: journey.responseHeadersMs,
    response_shaping_ms:
      knownServerTimings.get('response_shaping') ??
      knownServerTimings.get('response_build'),
    first_response_byte_ms: observation.firstByteMs,
    first_result_ms: firstResultMs,
    connection_ms: connectionMs,
    full_response_ms: observation.fullResponseMs,
    ...workerTimingPerformance(journey.requestStartedAt, journey.responseHeadersMs,
      observation.fullResponseMs, observation.firstByteMs, firstResultMs, connectionMs),
    response_size_bytes: observation.responseBytes,
    response_size_source: observation.responseSizeSource,
    response_read_error: observation.responseReadError,
    response_parse_truncated: observation.responseParseTruncated,
    mcp_logical_error: observation.isError,
    validation_issue_count: observation.validationIssueCount,
    validation_issue_codes: observation.validationIssueCodes,
    validation_issues_truncated: observation.validationIssuesTruncated,
    mcp_response_observed: observation.logicalResultObserved ?? false,
    error_kind: resolvedErrorKind,
    session_present: journey.sessionPresent,
    response_measurement_point: 'worker_response_clone',
    response_size_header_bytes:
      responseSizeHeader !== null && Number.isFinite(responseSizeHeader)
        ? responseSizeHeader
        : undefined,
    edge_rate_limit_ms: knownServerTimings.get('edge_rate_limit'),
    edge_rate_limit_source: response.headers.get('x-ratelimit-source') ?? undefined,
    edge_rate_limit_degraded: response.headers.get('x-ratelimit-degraded') ?? undefined,
    edge_rate_limit_backend_ms:
      knownServerTimings.get('rate_limit_backend'),
    edge_rate_limit_identity_ms:
      knownServerTimings.get('rate_limit_identity'),
    edge_rate_limit_billing_ms:
      knownServerTimings.get('rate_limit_billing'),
    edge_rate_limit_strategy:
      rateLimitStrategy && /^[a-z_]+$/.test(rateLimitStrategy)
        ? rateLimitStrategy
        : undefined,
  };
  const requestId =
    typeof toolCall.jsonrpcId === 'string' ||
    typeof toolCall.jsonrpcId === 'number'
      ? String(toolCall.jsonrpcId)
      : undefined;

  const deliveries: Promise<unknown>[] = [];
  captureWorkerPosthogEvent({
    env: env as PosthogTelemetryEnv,
    ctx: {
      waitUntil(promise) {
        deliveries.push(Promise.resolve(promise));
      },
    },
    event: 'mcp_tool_invocation',
    queueOwner: ctx,
    optOut,
    distinctId,
    workspaceId: pickString(asRecord(ctx.props).workspace_id),
    properties: {
      ...transportMetadata,
      tool_id: toolCall.toolName,
      status,
      latency_ms: observation.fullResponseMs,
      tool_family: toolFamily,
      auth_scope: auth.scope,
      error_code: resolvedErrorCode,
      error_kind: resolvedErrorKind,
      has_user_id: Boolean(auth.userId),
      workspace_id: workspaceId,
      source_client: effectiveSourceClient,
      request_id: requestId,
    },
  });

  if (isOrgxApiTelemetryConfigured(env)) {
    // Goes to OrgX's own ledger only. PostHog above keeps labels and timings.
    const skipRecord = optOut || DIRECTORY_REVIEW_PROFILES.has(journey.profile ?? '');
    const reply = matchingRecords[0] ?? records[0];
    const record = skipRecord
      ? null
      : readMcpCallRecord({
          toolName: toolCall.toolName, args: toolCall.args, context: toolCall.context,
          requestMeta: toolCall.requestMeta,
          response: reply, isError: status === 'error',
        });
    const content = skipRecord ? null : readMcpRequestContent({
      setting: (env as { MCP_KEEP_REQUEST_CONTENT?: string }).MCP_KEEP_REQUEST_CONTENT,
      toolName: toolCall.toolName, args: toolCall.args, response: reply,
    });
    deliveries.push(recordDurableMcpToolInvocation({
      env,
      toolId: toolCall.toolName,
      status,
      latencyMs: observation.fullResponseMs,
      metadata: record ? { ...transportMetadata, ...record.metadata } : transportMetadata,
      conversationId: record?.conversationId ?? null,
      model: record?.model ?? null,
      content,
      userId: auth.userId ?? null,
      workspaceId: workspaceId ?? null,
      sourceClient: effectiveSourceClient ?? null,
      context: toolCall.context,
      fallbackClient: handshakeClientInfo,
      errorCode: resolvedErrorCode ??
        (status === 'error' ? resolvedErrorKind ?? `http_${response.status}` : null),
      isWidgetTool: false,
      toolFamily,
      requestId,
      mcpSessionId: sessionId ?? null,
    }));
  }

  await Promise.allSettled(deliveries);
}

async function captureMcpToolCallsVisibility<Env>(
  env: Env, ctx: ExecutionContextWithProps<unknown>, auth: AuthResult,
  toolCalls: McpToolCallTelemetry[], response: Response, journey: McpJourneyTimings,
  isBatch: boolean, errorCode?: string | null, sessionId?: string | null,
): Promise<void> {
  if (!toolCalls.length) return;
  // Read one bounded clone per response, then correlate each result by the original
  // JSON-RPC id. One failing sibling must not turn successful siblings into errors.
  const observation = await observeMcpResponse(response, journey.requestStartedAt);
  // One handshake per response. Preserve per-call context, outcomes and metering.
  let handshake: Promise<McpHandshakeClientInfo | null> | undefined;
  const readHandshake = () => {
    const kv = sessionId && resolveSessionClientInfoKv(env);
    return handshake ??= kv && sessionId ? getSessionClientInfo(kv, sessionId) : Promise.resolve(null);
  };
  await Promise.allSettled(toolCalls.map((toolCall) => captureMcpToolCallVisibility(
    env, ctx, auth, toolCall, response, journey, errorCode, sessionId,
    isBatch ? observationForBatchCall(observation, toolCall, response.status) : observation,
    readHandshake,
  )));
}

function captureDeprecatedToolTelemetry<Env>(
  env: Env,
  ctx: ExecutionContextWithProps<unknown>,
  auth: AuthResult,
  warning?: DeprecatedToolWarning
): void {
  if (!warning) return;

  const distinctId = resolveAuthenticatedOrgxUserId(auth, asRecord(ctx.props)) ?? auth.userId ?? resolveAnonymousDistinctId(ctx);
  captureWorkerPosthogEvent({
    env: env as PosthogTelemetryEnv,
    ctx,
    event: 'mcp_deprecated_tool_called',
    distinctId,
    properties: {
      deprecated_tool_id: warning.deprecatedToolId,
      replacement_tool_id: warning.replacementToolId,
      replacement_action: warning.replacementAction,
      routed: warning.routed,
      auth_scope: auth.scope,
      has_user_id: Boolean(auth.userId),
      deprecation_retirement_policy: MCP_COMPATIBILITY_RETIREMENT_POLICY,
    },
  });
}

function classifyMcpToolError(error: unknown): string {
  if (!(error instanceof Error) || !error.name) return 'exception';
  const normalized = error.name
    .toLowerCase()
    .replace(/[^a-z0-9_:-]+/g, '_')
    .slice(0, 64);
  return normalized ? `exception_${normalized}` : 'exception';
}

async function readJsonRpcId(request: Request): Promise<string | number | null> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) return null;

  try {
    const body = (await request.clone().json()) as { id?: unknown };
    if (typeof body.id === 'string' || typeof body.id === 'number') {
      return body.id;
    }
  } catch {
    // If the request body cannot be read, return a valid JSON-RPC error id.
  }

  return null;
}

export async function buildMcpTransportExceptionResponse(
  request: Request,
  error: unknown,
  options: McpTransportExceptionOptions = {}
): Promise<Response> {
  const status = options.status ?? 200;
  const errorKind = classifyMcpToolError(error);
  const url = new URL(request.url);
  const healthCheckUrl = new URL('/healthz?check=upstream', url.origin);
  const id = await readJsonRpcId(request);
  const stage = options.stage ?? 'mcp_transport';

  const payload = {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32603,
      message:
        'OrgX MCP hit a transport failure before the tool could return a structured result.',
      data: {
        code: 'mcp_transport_exception',
        error_kind: errorKind,
        stage,
        retryable: false,
        health_check_url: healthCheckUrl.toString(),
        next_steps: [
          'Check the existing operation status or OrgX record before retrying; the write may already have committed.',
          'Reuse its supported idempotency key after reconciliation. Do not submit a second mutation under another tool name.',
          'Reconnect the OrgX MCP OAuth session if the transport remains unavailable.',
          'Check /healthz?check=upstream to separate upstream health from an authenticated-session failure.',
        ],
      },
    },
  };

  return Response.json(payload, {
    status,
    headers: {
      'x-orgx-mcp-error-code': 'mcp_transport_exception',
      'x-orgx-mcp-error-kind': errorKind,
      'x-orgx-mcp-error-stage': stage,
      'x-orgx-retryable': 'false',
    },
  });
}

export async function handleMcpRequest<Env, Props>(
  request: Request,
  env: Env,
  ctx: ExecutionContextWithProps<Props>,
  handler: AgentHandler<Env, Props>,
  authenticateRequest: AuthenticateRequest<Env>,
  admission: RequestAdmission = createRequestAdmission()
) {
  const invalidOrigin = validateMcpRequestOrigin(
    request,
    env as McpOriginValidationEnv
  );
  if (invalidOrigin) return invalidOrigin;

  const requestStartedAt = Date.now();
  // Apply the same query/header/persisted-profile policy as the OAuth wrapper.
  // In particular, a raw full selector cannot undo its external-access clamp.
  attachRequestToolProfile(request, ctx);
  let connectionProfile = String(asRecord(ctx.props).profile);
  if (request.method === 'OPTIONS') {
    return withCors(
      new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS,DELETE',
          'Access-Control-Allow-Headers':
            'Content-Type, Authorization, X-Access-Token, Mcp-Session-Id, X-Orgx-Tool-Profile',
        },
      }),
      request
    );
  }
  const authStartedAt = Date.now();
  const auth = await authenticateRequest(request, env);
  const authMs = Math.max(0, Date.now() - authStartedAt);
  if ('response' in auth && auth.response) {
    if (auth.userId) {
      const rejected = await normalizeRequestBody(request, connectionProfile, undefined, false);
      const rejectedCtx = { ...ctx, props: { ...asRecord(ctx.props), userId: auth.userId, ...(request.headers.get('dnt') === '1' || auth.telemetryOptOut ? { telemetryOptOut: true } : {}), operationContractVersion: 'unknown' } };
      ctx.waitUntil?.(captureMcpToolCallsVisibility(env, rejectedCtx as ExecutionContextWithProps<unknown>, auth,
        rejected.toolCalls ?? [], auth.response, { requestStartedAt, authMs, sessionContractMs: 0, normalizationMs: 0, handlerMs: 0,
          responseHeadersMs: Math.max(0, Date.now() - requestStartedAt), profile: connectionProfile,
          sessionPresent: Boolean(request.headers.get('mcp-session-id') || new URL(request.url).searchParams.get('sessionId')) },
        rejected.isBatch ?? false, 'authentication_required',
        request.headers.get('mcp-session-id') || new URL(request.url).searchParams.get('sessionId')));
    }
    return withCors(auth.response, request);
  }
  const existingProps = asRecord(ctx.props);
  const orgxUserId = resolveAuthenticatedOrgxUserId(auth, existingProps);
  const nextProps: Record<string, unknown> = {
    ...existingProps,
    userId: auth.userId,
    ...(request.headers.get('dnt') === '1' || auth.telemetryOptOut ? { telemetryOptOut: true } : {}),
    scope: auth.scope,
    email: auth.email,
    profile: connectionProfile,
  };
  if (request.headers.get('dnt') !== '1' && !auth.telemetryOptOut) delete nextProps.telemetryOptOut;
  if (orgxUserId) nextProps.orgxUserId = orgxUserId;
  else delete nextProps.orgxUserId;
  // Reject stale sessions before dispatch; fresh sessions import the current catalog.
  const sessionContractStartedAt = Date.now();
  try {
    const binding = await resolveRequestSessionToolContract(request, env as { MCP_OBJECT?: unknown }, nextProps,
      undefined, (sessionId) => noteInitializedSession(ctx, sessionId));
    if (binding) {
      connectionProfile = binding.profile;
      nextProps.profile = binding.profile;
      nextProps.operationContractVersion = binding.contract_version;
    }
  } catch (error) {
    const sessionContractMs = Math.max(0, Date.now() - sessionContractStartedAt);
    const identityConflict = error instanceof Error && error.name === 'McpSessionIdentityConflictError';
    const response = Response.json({
      jsonrpc: '2.0', id: null,
      error: { code: -32001, message: identityConflict
        ? 'This MCP session belongs to another authenticated identity. Reconnect without a session ID.'
        : 'Unable to use this MCP session contract. Reconnect without a session ID.' },
    }, { status: identityConflict ? 403 : 409 });
    const rejected = await normalizeRequestBody(request, connectionProfile, undefined, false);
    const rejectedCtx = { ...ctx, props: { ...nextProps, operationContractVersion: 'unknown' } };
    ctx.waitUntil?.(captureMcpToolCallsVisibility(env, rejectedCtx as ExecutionContextWithProps<unknown>, auth,
      rejected.toolCalls ?? [], response, { requestStartedAt, authMs,
        sessionContractMs, normalizationMs: 0, handlerMs: 0,
        responseHeadersMs: Math.max(0, Date.now() - requestStartedAt), profile: connectionProfile,
        sessionPresent: true }, rejected.isBatch ?? false, identityConflict ? 'permission_denied' : 'invalid_request',
      request.headers.get('mcp-session-id') || new URL(request.url).searchParams.get('sessionId')));
    return withCors(response, request);
  }
  const sessionContractMs = Math.max(0, Date.now() - sessionContractStartedAt);
  (ctx as ExecutionContextWithProps<Props>).props = nextProps as unknown as Props;

  // Normalize tool names in the request body (strips server prefixes like "Orgx:")
  const normalizationStartedAt = Date.now();
  const { request: normalizedRequest, warnings = [], toolCalls = [], isBatch = false, initializeClientInfo, setup } =
    await normalizeRequestBody(request, connectionProfile);
  const normalizationMs = Math.max(0, Date.now() - normalizationStartedAt);
  for (const warning of warnings) captureDeprecatedToolTelemetry(env, ctx as ExecutionContextWithProps<unknown>, auth, warning);

  const requestSessionId = request.headers.get('mcp-session-id')?.trim() || new URL(request.url).searchParams.get('sessionId')?.trim() || null;
  // A session-less tool call (ChatGPT scheduled tasks send one first every
  // day) is refused by the agent transport. Keep a copy so it can be replayed
  // on a session this server opens for the same authenticated identity.
  const sessionlessReplay = !requestSessionId && setup !== 'initialize' && setup !== 'notifications/initialized' && normalizedRequest.method === 'POST'
    ? (normalizedRequest.clone() as Request) : null;
  const startedAt = Date.now();
  let response: Response;
  try {
    const dispatch = (next: Request) => handler.fetch(next, env, ctx, admission);
    let upstream = await dispatch(normalizedRequest);
    if (sessionlessReplay) {
      upstream = await recoverSessionlessMcpRequest(sessionlessReplay, upstream, dispatch);
    }
    response = withCorsAndHeaders(upstream, {
      'Server-Timing': `mcp_session_contract;dur=${sessionContractMs}`,
    }, normalizedRequest);
  } catch (error) {
    const handlerMs = Math.max(0, Date.now() - startedAt);
    ctx.waitUntil?.(captureMcpToolCallsVisibility(
      env,
      ctx as ExecutionContextWithProps<unknown>,
      auth,
      toolCalls,
      new Response(null, { status: 500 }),
      {
        requestStartedAt,
        authMs,
        sessionContractMs,
        normalizationMs,
        handlerMs,
        responseHeadersMs: Math.max(0, Date.now() - requestStartedAt),
        profile: connectionProfile,
        sessionPresent: Boolean(requestSessionId),
      },
      isBatch,
      classifyMcpToolError(error),
      requestSessionId
    ));
    throw error;
  }
  const handlerMs = Math.max(0, Date.now() - startedAt);

  // Separate host setup from the subsequent tool invocation. Fixed phase
  // labels only. Never log a body, client identifier or session key.
  if (setup && !nextProps.telemetryOptOut) {
    console.info('[mcp:setup]', {
      phase: setup, auth_ms: authMs, session_contract_ms: sessionContractMs,
      handler_ms: handlerMs, headers_ms: Math.max(0, Date.now() - requestStartedAt),
      status: response.status,
    });
  }

  // Persist the handshake identity per MCP session. The server assigns the
  // session id on the initialize response, so prefer the response header.
  if (initializeClientInfo) {
    const kv = resolveSessionClientInfoKv(env);
    const sessionId =
      response.headers.get('mcp-session-id')?.trim() || requestSessionId;
    if (kv && sessionId) {
      ctx.waitUntil?.(
        putSessionClientInfo(kv, sessionId, initializeClientInfo)
      );
    }
  }

  ctx.waitUntil?.(captureMcpToolCallsVisibility(
    env,
    ctx as ExecutionContextWithProps<unknown>,
    auth,
    toolCalls,
    response,
    {
      requestStartedAt,
      authMs,
      sessionContractMs,
      normalizationMs,
      handlerMs,
      responseHeadersMs: Math.max(0, Date.now() - requestStartedAt),
      profile: connectionProfile,
      sessionPresent: Boolean(requestSessionId),
    },
    isBatch,
    undefined,
    requestSessionId
  ));
  return withCors(
    withDeprecatedToolWarningHeaders(response, warnings),
    request
  );
}

export function withSseKeepAlive(
  response: Response,
  intervalMs = 15000
): Response {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream') || !response.body)
    return response;

  const encoder = new TextEncoder();
  const reader = response.body.getReader();
  let timer: ReturnType<typeof setInterval> | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Send an initial comment so clients see data immediately.
      controller.enqueue(encoder.encode(':\n\n'));

      timer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(':\n\n'));
        } catch {
          // ignore
        }
      }, intervalMs);

      const pump = async () => {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) controller.enqueue(value);
          }
        } catch {
          // ignore stream errors (client disconnects, etc.)
        } finally {
          if (timer !== undefined) clearInterval(timer);
          try {
            controller.close();
          } catch {
            // ignore
          }
        }
      };

      void pump();
    },
    cancel() {
      if (timer !== undefined) clearInterval(timer);
      void reader.cancel().catch(() => undefined);
    },
  });

  return new Response(stream, response);
}

export async function handleMcpWebSocket<Env, Props>(
  request: Request,
  env: Env,
  ctx: ExecutionContextWithProps<Props>,
  handler: AgentHandler<Env, Props>,
  authenticateRequest: AuthenticateRequest<Env>
) {
  const invalidOrigin = validateMcpRequestOrigin(
    request,
    env as McpOriginValidationEnv
  );
  if (invalidOrigin) return invalidOrigin;

  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('Upgrade Required', { status: 426 });
  }

  const auth = await authenticateRequest(request, env);
  if ('response' in auth && auth.response) {
    return withCors(auth.response, request);
  }

  const pair = new WebSocketPair();
  const client = pair[0];
  const server = pair[1];
  const existingProps = asRecord(ctx.props);
  const orgxUserId = resolveAuthenticatedOrgxUserId(auth, existingProps);
  const props: Record<string, unknown> = {
    ...existingProps,
    userId: auth.userId,
    ...(request.headers.get('dnt') === '1' || auth.telemetryOptOut ? { telemetryOptOut: true } : {}),
    scope: auth.scope,
    email: auth.email,
  };
  if (request.headers.get('dnt') !== '1' && !auth.telemetryOptOut) delete props.telemetryOptOut;
  if (orgxUserId) props.orgxUserId = orgxUserId;
  else delete props.orgxUserId;
  const ctxWithProps = ctx as ExecutionContextWithProps<Props>;
  ctxWithProps.props = props as Props;
  // Preserve existing session IDs from reconnecting clients so auth/context
  // survives transient disconnects (deploys, network blips).
  const sessionHeader = request.headers.get('mcp-session-id');
  const session: { id: string | null } = {
    id:
      typeof sessionHeader === 'string' && sessionHeader.trim().length > 0
        ? sessionHeader.trim()
        : new URL(request.url).searchParams.get('sessionId')?.trim() || null,
  };
  const socketState = { closed: false };

  server.accept();

  server.addEventListener('message', (event) => {
    const data =
      typeof event.data === 'string'
        ? event.data
        : new TextDecoder().decode(event.data as ArrayBuffer);
    ctx.waitUntil(
      forwardMcpMessage(
        data,
        request,
        env,
        ctxWithProps,
        handler,
        auth,
        session,
        server,
        socketState
      ).catch((error) => {
        if (!socketState.closed) {
          console.error('[mcp] websocket bridge error', error);
        }
      })
    );
  });

  // Intentionally no auto-DELETE on close: clients may reconnect and resume
  // the same MCP session ID after transient disconnects.
  server.addEventListener('close', () => {
    socketState.closed = true;
  });
  server.addEventListener('error', (error) => {
    socketState.closed = true;
    console.error('[mcp] websocket error', error);
  });

  return new Response(null, { status: 101, webSocket: client });
}

function setCorsOrigin(headers: Headers, request?: Request) {
  const rawOrigin = request?.headers.get('origin');
  let allowOrigin = '*';
  if (rawOrigin) {
    try {
      allowOrigin = new URL(rawOrigin).origin;
    } catch {
      allowOrigin = 'null';
    }
  }
  headers.set('Access-Control-Allow-Origin', allowOrigin);
  if (rawOrigin) {
    const vary = headers.get('Vary');
    const values = (vary ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!values.some((value) => value.toLowerCase() === 'origin')) {
      values.push('Origin');
    }
    headers.set('Vary', values.join(', '));
  }
}

function withCors(response: Response, request?: Request) {
  const headers = new Headers(response.headers);
  setCorsOrigin(headers, request);
  headers.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS,DELETE');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Access-Token, Mcp-Session-Id, X-Orgx-Tool-Profile'
  );
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Apply CORS headers and additional headers (e.g., rate limit headers)
 */
export function withCorsAndHeaders(
  response: Response,
  extraHeaders: Record<string, string>,
  request?: Request
) {
  const headers = new Headers(response.headers);
  setCorsOrigin(headers, request);
  headers.set('Access-Control-Allow-Methods', 'GET,POST,OPTIONS,DELETE');
  headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, X-Access-Token, Mcp-Session-Id, X-Orgx-Tool-Profile'
  );

  // Add extra headers (rate limit info)
  for (const [key, value] of Object.entries(extraHeaders)) {
    if (key.toLowerCase() === 'server-timing' && headers.has(key)) {
      headers.append(key, value);
    } else {
      headers.set(key, value);
    }
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export { withCors };

async function forwardMcpMessage<Env, Props>(
  body: string,
  originalRequest: Request,
  env: Env,
  ctx: ExecutionContextWithProps<Props>,
  handler: AgentHandler<Env, Props>,
  auth: AuthResult,
  session: { id: string | null },
  ws: WebSocket,
  socketState: { closed: boolean }
) {
  try {
    JSON.parse(body);
  } catch {
    sendWebSocketPayload(
      ws,
      socketState,
      JSON.stringify({
        event: 'error',
        data: { message: 'Invalid JSON-RPC payload' },
      })
    );
    return;
  }

  const headers = new Headers({
    Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json',
  });
  for (const key of ['authorization', 'x-access-token', 'x-orgx-tool-profile',
    'mcp-protocol-version', 'origin', 'user-agent']) {
    const value = originalRequest.headers.get(key);
    if (value) headers.set(key, value);
  }
  if (session.id) {
    headers.set('mcp-session-id', session.id);
  }

  const target = new URL(originalRequest.url);
  target.pathname = '/mcp';
  // Reuse the authenticated HTTP path for every frame. Original tool names,
  // batch IDs, profile selection and auth identity remain visible to telemetry.
  // The successful WebSocket handshake authenticated this identity; this is
  // not a retry or an alternate authorization route.
  const response = await handleMcpRequest(
    new Request(target.toString(), {
      method: 'POST',
      headers,
      body,
    }),
    env,
    ctx,
    handler,
    async () => auth,
  );

  if (response.status >= 400) {
    const text = await response
      .text()
      .catch(() => 'Failed to execute MCP request');
    sendWebSocketPayload(
      ws,
      socketState,
      JSON.stringify({
        event: 'error',
        data: { status: response.status, message: text },
      })
    );
    return;
  }

  const returnedSession = response.headers.get('mcp-session-id');
  if (returnedSession) {
    session.id = returnedSession;
  }

  if (!response.body) {
    return;
  }

  if (response.headers.get('content-type')?.includes('application/json')) {
    const text = await response.text();
    let data: unknown = text;
    try { data = JSON.parse(text); } catch { /* preserve the transport response */ }
    sendWebSocketPayload(ws, socketState, JSON.stringify({ event: 'message', data }));
    return;
  }

  await pumpSseToWebSocket(response, ws, socketState);
}

async function pumpSseToWebSocket(
  response: Response,
  ws: WebSocket,
  socketState: { closed: boolean }
) {
  const reader = response.body?.getReader();
  if (!reader) return;

  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    if (socketState.closed) {
      await reader.cancel().catch(() => undefined);
      return;
    }

    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let separatorIndex = buffer.indexOf('\n\n');
    while (separatorIndex !== -1) {
      const rawEvent = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);
      const eventName =
        rawEvent
          .split('\n')
          .find((line) => line.startsWith('event:'))
          ?.slice(6)
          ?.trim() ?? 'message';
      const dataLines = rawEvent
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
      if (dataLines.length > 0) {
        const payloadText = dataLines.join('\n');
        let data: unknown = payloadText;
        try {
          data = JSON.parse(payloadText);
        } catch {
          // keep as string
        }
        if (
          !sendWebSocketPayload(
            ws,
            socketState,
            JSON.stringify({ event: eventName, data })
          )
        ) {
          await reader.cancel().catch(() => undefined);
          return;
        }
      }
      separatorIndex = buffer.indexOf('\n\n');
    }
  }
}

function sendWebSocketPayload(
  ws: WebSocket,
  socketState: { closed: boolean },
  payload: string
) {
  if (socketState.closed) {
    return false;
  }

  try {
    ws.send(payload);
    return true;
  } catch {
    socketState.closed = true;
    return false;
  }
}
