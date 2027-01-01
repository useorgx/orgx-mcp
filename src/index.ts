import { findProjectElsewhere } from './projectElsewhere';
import { projectOnboardingContext } from './onboardingContext';
import { projectChronicleOverview } from './reportOverview';
import { checkReadinessTarget } from './readinessCheck';
import { projectExecutionReadiness, readinessAnswer, summarizeExecutionReadiness } from './executionReadinessOutput';
import { inspectRecommendedWork } from './recommendationContext';
import { LegacyBatchCapabilityCache, runCompatibleLegacyBatch } from './legacyBatchCutover';
import { artifactProofScope } from './artifactProofScope';
import { parseSearchDateRange, type SearchDateRange } from './searchDateRange';
import { McpAgent } from 'agents/mcp';
import { applyRunTokenScopes } from './runTokenScopes';
import { conformSpawnPayload } from './spawnOutput';
import { fetchRunOutputs } from './runOutputs';
import { currentReadInvocationBudget } from './readInvocationBudget';
import { withOptionalReadDeadline, OPTIONAL_READ_TIMEOUT_MS } from './optionalRead';
import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js';
import { UriTemplate } from '@modelcontextprotocol/sdk/shared/uriTemplate.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { projectDraftCheck } from './draftCheck';
import { captureFirstStep, type FirstStepStage } from './firstSteps';
import { installListedToolSchemas } from './listedToolJsonSchema';
import { GetTaskPayloadRequestSchema, RELATED_TASK_META_KEY } from '@modelcontextprotocol/sdk/types.js';
import * as Sentry from '@sentry/cloudflare';
import {
  registerAppTool,
  registerAppResource,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';

import { getSharedJsonSchemaValidator } from './cachedJsonSchemaValidator';
import { createSmokeRegistrationProvider } from './smokeClientRegistration';
import { noteTokenExchange, observeTokenExchange } from './tokenExchangeJourney';
import { createSentryOptions, type SentryWorkerEnv } from './sentryConfig';
import { recoverDurableObjectTransportRequest } from './durableObjectTransportRecovery';

// Keep OAuthState DO export for wrangler migration compatibility
import { OAuthState, type OAuthEnv } from './oauth';

// Auth handler for OAuthProvider's defaultHandler
import {
  authHandler,
  isOAuthAuthorizationServerMetadataPath,
} from './authHandler';

// Per-run, user-scoped bearer verification (detached agent runtimes)
import {
  isRunMcpToken,
  runMcpTokenVerificationSecrets,
  verifyRunMcpToken,
} from './runMcpToken';
import { handleBrokerRequest } from './broker/brokerProxy';

// Import extracted modules for DRY code
import {
  buildAuthRequiredResponse as buildScopedAuthRequiredResponse,
  checkAuthRequirements,
  toolError as authToolError,
  type AuthCheckOptions,
  type SecurityScheme,
} from './authHelpers';
import { buildEntityLink, entityLinkMarkdown, buildLiveUrl } from './deepLinks';
import {
  directHumanDecisionActionRequired,
  directHumanDecisionReviewResult,
} from './directHumanDecisionAction';
import { isModelVisibleToolMeta, withConsistentToolVisibility } from './toolVisibility';
import { applyToolArgumentAliases } from './toolArgumentAliases';
import { isWidgetOnlyTool } from './widgetToolContract';
import { WORKFLOW_TOOL_ADAPTERS, EXTENDED_WORKFLOW_TOOL_ADAPTERS, getWorkflowToolContract, resolveWorkflowInvocationSecuritySchemes, type WorkflowToolAdapter } from './workflowTools';
import { claudeCodeStartInput } from './claudeCodeStart';
import { RECEIPT_OPERATION_TOOLS, executeReceiptOperation } from './receiptOperationTools';
import { redirectPlainHttp } from './httpsOnly';
import { SUBMITTED_INFORMATIONAL_TOOL_EXECUTIONS } from './submittedInformationalTools';
import { WIDGET_OPERATION_TOOLS } from './widgetOperations';
import { getPublicOperationContract, getPublicOperationContracts } from './publicOperationContracts';
import { capturePrivateOperations, separateOperationWidgetMeta, type PrivateOperation } from './operationRegistration';
import { taskProofCompletionRequest } from './workflowCompletion';
import { withApproval } from './workApproval';
import { firstTaskFor, nextStepsFor, withFinishStep, withLaunchStart, withNextTask, withNumberStep } from './nextTask';
import { executeNumberUpdate, isNumberUpdate, saveFirstNumber } from './outcomeNumber';
import {
  WIDGET_APPROVAL_META_KEY,
  WIDGET_APPROVAL_SOURCE_TOOLS,
  splitWidgetApprovalMeta,
  widgetDecideFailure,
} from './widgetApprovalMeta';
import { registerPanelSurface, type PanelSurfaceHost } from './panelSurface';
import {
  resolveSessionUserEmail,
  resolveSessionUserId,
} from './sessionIdentity';
import { readPanelWorkspaceChoice, savePanelWorkspaceChoice } from './panelWorkspaceChoice';
import { formatInitiativeMarkdown, type OrgXInitiative } from './formatters';
import { formatForLLM } from './responseSummarizer';
import {
  CONTROLLER_PROTOCOL_VERSION,
  ControllerDomainSchema,
  validateControllerStatusEnvelope,
} from './controllerStatusContract';
import { canonicalizeOrgxWriteResponse } from './writeResponse';
import {
  buildCompletionProofMetadata,
  executeCompleteWithProofFlow,
} from './completeWithProof';
import { CLAUDE_CODE_BASE_TOOLS, resolveToolProfile, resolveProfileToolSet } from './toolProfiles';
import { buildMcpCompatibilityMetadata } from './mcpCompatibility';
import { SESSION_TOOL_CONTRACT_KEY, McpSessionProfileConflictError, selectSessionToolContract, assertMcpSessionIdentity, assertMcpSessionGrant, type SessionToolContract, type SessionAuthenticatedGrant } from './sessionToolContract';
import {
  handleOpenAiAppsChallenge,
  type OpenAiAppsChallengeEnv,
} from './openaiAppsChallenge';
import { resolveProfileDiscoveryPolicy } from './profileDiscoveryPolicy';
import {
  validateMcpRequestOrigin,
  type McpOriginValidationEnv,
} from './mcpOriginValidation';
import { installToolResultGuidanceWrapper } from './toolResultRegistration';
import { sessionTripFor, withFewerSessionTrips, type SessionTrip } from './mcpSessionRoundTrips';
import type { SessionContractLookup } from './requestSessionToolContract';
import { clientShowsCards, leanToolResult } from './leanAnswers';
import { withWorkerRequestTiming } from './workerRequestTiming';
import {
  CLAUDE_DIRECTORY_TOOL_ADAPTERS,
  getClaudeDirectoryToolContract,
} from './claudeDirectoryTools';
import { buildSearchDiagnosticsContext, handleSearchWidgetDiagnostics } from './searchWidgetDiagnostics';
import { buildWidgetTelemetryContext, handleWidgetTelemetry, isAutomaticPanelRead, type WidgetTelemetryReport } from './widgetTelemetry';
import type { PanelSnapshotObservation } from './panelSurface';
import { claudeDirectoryHandler, withRequestToolProfile } from './requestToolProfile';
import {
  buildMcpTransportExceptionResponse,
  handleMcpRequest,
  isOrgxApiTelemetryConfigured,
  withCors,
  withCorsAndHeaders,
  withSseKeepAlive,
} from './mcpTransport';
import { boundMcpRequestBody, MAX_TOOL_INPUT_ELEMENTS } from './mcpInputLimits';
import { withPathScopedResourceChallenge } from './oauthResourceChallenge';
import { withSecurityHeaders } from './securityHeaders';
import { probeOrgxHealth, readUptimeSummary, recordProbe } from './uptimeProbe';
import {
  callOrgxApiJson,
  callOrgxApiRaw,
  createApiError,
  OrgXApiError,
  type GatewayDelegationClaims,
} from './orgxApi';
import { backendErrorText, legibleSearchFailure, legibleSearchRecords } from './searchLegibility';
import { captureDecision } from './decisionCapture';
import { DecisionTaskStore, readDecisionTaskObservation, WAIT_DECISION_TOOL_ID } from './decisionTaskStore';
import { callRunBootstrap, isRunBootstrapTool, RUN_BOOTSTRAP_TOOL_ID } from './runBootstrap';
import { DECISION_WAKE_LEASE_MS, readDecisionWake } from './decisionTaskWake';
import { resolveWriteWorkspace } from './writeWorkspace';
import {
  executeWorkLease,
  WORK_LEASE_DESCRIPTION,
  WORK_LEASE_TOOL_ID,
  workLeaseInputSchema,
} from './workLeases';
import { mapMorningBriefApiError } from './morningBriefError';
import { fetchContextPreparation, fetchContextPack } from './contextPack';
import {
  validateEntityCreatePayloadContract,
} from './batchCreate';
import { isDispatchRecoveryTool, isRemedyCode, RemedyError } from './remedyErrors';
import { installIdempotencyKeyGuard } from './idempotencyKeys';
import { isMutatingOperation, typedRemedyDetails, withTypedRemedy } from './typedToolErrors';
import {
  buildClientAwareContentBlocks,
  buildFailureDetails,
  diagnoseToolFailure,
  normalizeEntityCreatePayloadForAgents,
  normalizeRecordOutcomeArgs,
  normalizeRecordQualityScoreArgs,
} from './agentErgonomics';
import {
  evaluateLoopReliabilityReceipt,
  withReceiptEvidenceSourceClient,
} from './loopReliabilityValidation';
import {
  AGENT_WORK_RECEIPTS_V1_PATH,
  buildAgentWorkReceiptImportRequest,
  shouldFallBackToLegacyReceipts,
} from './agentWorkReceiptV1';
import { buildReceiptProof } from './receiptProof';
import {
  buildCompleteWorkCommandRequest,
  buildContextTailRequest,
  buildCreateWorkCommandRequest,
  buildEventsTailRequest,
  CONTEXT_TAIL_MATERIAL_EVENT_TYPES,
  CONTEXT_TAIL_SUPPORTED_CHANGE_CLASSES,
  CONTEXT_TAIL_UNAVAILABLE_CHANGE_CLASSES,
} from './workCommandContract';
import { buildMetricExpectationRequest } from './metricExpectationContract';
import { buildTaskPredictionRequest } from './taskPredictionContract';
import { checkAutonomousSpawnSupport } from './autonomousDispatch';
import { buildExecutionGraphEmission } from './agenticScaleProof';
import { buildBillingSettingsUrl, buildPricingUrl } from './shared/billingLinks';
import {
  buildRouteTaskEstimateSummary,
  formatRouteTaskEstimateSummary,
} from './routeTaskEstimate';
import {
  buildSpawnBudgetPreflightArgs,
  buildSpawnGateArgs,
  evaluateSpawnBudgetPreflightResult,
  evaluateSpawnGateResult,
  type SpawnBudgetPreflight,
  type SpawnBudgetPreflightEvaluation,
  appSpawnBlock,
} from './spawnBudgetPreflight';
import {
  captureWorkerPosthogEvent,
  resolveAnonymousDistinctId,
} from './posthogTelemetry';
import {
  isZodFlavoredErrorMessage,
  extractZodErrorPath,
  classifyErrorKind,
} from './zodErrorMatcher';
import {
  buildAgentCreditCheckoutResult,
  buildAccountStatusResult,
  buildAccountUsageReportResult,
  buildEnterpriseUpgradeResult,
  getAgentCreditPacks,
  resolveCheckoutUrl,
} from './accountTools';
import {
  autonomousSessionInputShape,
  normalizeAutonomousSessionArgs,
} from './autonomousSessionBudget';
import {
  buildScaffoldHierarchy,
  buildScaffoldInitiativeBatch,
} from './scaffoldInitiative';
import {
  buildCompactScaffoldResult,
  buildScaffoldDraftResult,
} from './scaffoldResponse';
import {
  expectationSummaryText,
  scaffoldExpectationSet,
  suggestedExpectationSet,
} from './expectations';
import {
  buildFirstAgentWorkState,
  deriveScaffoldIdempotencyKey,
  getScaffoldBillingDataGaps,
  normalizeExternalSyncRequest,
  normalizeScaffoldObjectiveAliases,
  resolveScaffoldMode,
  resolveScaffoldResponseMode,
  type ExternalSyncRequest,
  type ScaffoldContractWarning,
} from './scaffoldControl';
import {
  buildQueuedScaffoldFollowups,
  draftPlanExpectations,
  runScaffoldPostCreateFollowups,
} from './scaffoldFollowups';
import {
  createScaffoldTelemetryTrace,
  recordDurableMcpToolInvocation,
} from './mcpInvocationTelemetry';
import { extractRunCostTelemetry } from './runCostTelemetry';
import { detectProviderPinning } from './providerPinning';
import {
  classifySearchFailure,
  summarizeSearchPayload,
  type SearchTelemetry,
} from './searchTelemetry';
import {
  buildOrgxSpawnForwardArgs,
  buildSpawnGuardForwardArgs,
  validateSpawnContract,
} from './spawnContract';
import { queuedStartFields, validateDurableDelegationResponse } from './durableDelegationContract';
import {
  applyDispatchContractToArgs,
  buildAcceptanceBinding,
  DISPATCH_TOOL_IDS,
  normalizeDispatchContract,
} from './dispatchContract';
import { validateWriteCreateContract } from './writeContract';
import {
  buildStreamGrant,
  feedBindingForTool,
  resolveFeedIdForTool,
} from './live/streamGrant';
import { LIVE_REFRESH_USAGE_CLASS, PANEL_FEED_TYPE } from './live/panelFeed';
import { hydrateTaskContext } from './taskContextHydrator';
import {
  loadArtifactReviewEnvelope,
  summarizeArtifactReviewEnvelope,
} from './artifactReview';
import { buildWorkspaceCreateBody } from './workspaceTool';
import { buildEntityUpdateRequest } from './entityUpdateRequest';
import { buildWorkOutputAttachmentRequest, readWorkOutputAttachmentAcknowledgement } from './workOutputAttachment';
import { executeProfileWorkUpdate, isProfileWorkType } from './profileWorkUpdate';
import { buildEntityCollectionSearchParams } from './entityCollectionSearch';
import {
  buildBroadSearchPagination,
  buildOrgxSearchNextCall,
  filterEntitySearchRecords,
  normalizeEntitySearchPage,
  normalizeMemorySearchPayload,
  memorySearchCoverage,
  savedMemoryNote,
  withAbsoluteRecordUrls,
  searchProjectionFields,
  type EntitySearchPage,
} from './orgxSearch';
import {
  CONFIGURE_ORG_POLICY_TYPES,
  describeAppliedPolicy,
  resolveConfigureOrgWorkspaceId,
} from './configureOrgPolicy';
import {
  buildBootstrapToolRouting,
  pickBootstrapWorkspaceFallback,
  resolveBootstrapSessionContext,
  resolveBootstrapSessionModel,
} from './bootstrapPayload';
import { buildSurfaceMap } from './surfaceMap';
import { compactInspectedRun } from './runInspection';
import { withoutAnswerProof } from './answerProof';
import { buildEntityCard } from './entityCard';
import {
  buildClientSkillOnboarding,
  formatClientSkillOnboarding,
  resolveSourceClientFromContext,
  resolveSourceClientFromUserAgent,
} from './clientSkillOnboarding';
import {
  buildClientActivationExperience,
  formatClientActivationExperience,
} from './clientActivationExperience';
import { buildSkillCatalogView } from './skillCatalogView';
import {
  INJECTION_TRIGGERS,
  detectSourceClient,
  enrichResultWithContext,
  inferDomainFromTool,
  toReportingSourceClient,
  type ReportingSourceClient,
  type SourceClient,
  type RelatedContext,
} from './cross-pollination';
import {
  applyMcpActivationObservation,
  createEmptyMcpActivationState,
  MCP_ACTIVATION_STORAGE_KEY,
  parseStoredMcpActivationState,
  type McpActivationTelemetryEvent,
  type McpActivationState,
} from './mcpActivationTracker';
import {
  compatibilityAliasDescription,
  preferredToolCallout,
} from './preferredToolGuidance';
import {
  buildMorningBriefValueDashboard,
  formatMorningBriefSummary,
} from './morningBriefValue';
import {
  buildOperatorChroniclePath,
  normalizeOperatorChronicleEnvelope,
  formatOperatorChronicleBrief,
  readFlywheelSummary,
} from './operatorChronicleFallback';
import {
  entityMatchesIdempotencyKey,
  readEntityIdempotencyKey,
} from './idempotentReplay';
import {
  buildOrgxFreeAudit,
  formatOrgxFreeAuditSummary,
  type OrgxFreeAuditPeriod,
} from './freeAudit';
import { buildInitiativeListWidgetPayload } from './initiativeWidgetPayload';
import { normalizeAgentDispatchPayload } from './agentDispatchPayload';
import {
  enrichAgentStatusWithDurableEvidence,
  filterAgentStatusArtifactsByVisibleScope,
  normalizeAgentStatusPayload,
} from './agentStatusPayload';
import {
  enrichAgentStatusWithArtifacts,
  enrichInitiativePulseWithArtifacts,
  compactAgentReadout,
  compactInitiativeReadout,
  enrichMorningBriefWithArtifacts,
} from './widgetArtifactProof';
import {
  buildWelcomeBackNextActions,
  createEmptyMcpSessionReentryState,
  formatWelcomeBackDigest,
  MCP_SESSION_REENTRY_STORAGE_KEY,
  parseStoredMcpSessionReentryState,
  recordSuccessfulSessionTool,
  recordWelcomeBackShown,
  shouldShowWelcomeBack,
  type McpSessionReentryState,
} from './welcomeBackContext';
import {
  buildNewSessionWelcomeStorageKey,
  buildNewSessionWelcomeText,
  NEW_SESSION_WELCOME_STORAGE_TTL_SECONDS,
} from './sessionMessaging';
import {
  WIDGET_URIS,
  OUTPUT_TEMPLATE_URIS,
  WIDGET_RESOURCES,
  SCAFFOLD_INITIATIVE_WIDGET_META,
  OAUTH_SCOPES_SUPPORTED,
  SECURITY_SCHEMES,
  PLAN_SESSION_TOOLS,
  CLIENT_INTEGRATION_TOOL_DEFINITIONS,
  CHATGPT_TOOL_DEFINITIONS,
  CLIENT_CONTEXT_SCHEMA,
  STREAM_TOOL_DEFINITIONS,
  ENTITY_TYPES,
  entityTypeEnum,
  LIFECYCLE_ENTITY_TYPES,
  lifecycleEntityTypeEnum,
  resolveLifecycleActionAlias,
  resolveStreamToolPayload,
  summarizeChatGPTToolResult,
  summarizePlanSessionResult,
  summarizeStreamToolResult,
  expandConsolidatedTool,
} from './toolDefinitions';
import { buildToolExecuteBody } from './toolExecuteBody';
import { agentSignalsOnly, markUnreadDeliveries, projectAgentSignals } from './agentSignals';
import { createWidgetAssetReader } from './widgetAssetReader';
import { WIDGET_BUILD_VERSION } from './generated/widgetBuildInfo';
import { VERIFIABLE_COMPLETION_ENTITY_TYPES } from './shared/entity';
import { FLYWHEEL_TOOL_DEFINITIONS } from './flywheelTools';
import {
  buildMcpAppsMeta,
  widgetCspNeedsForUri,
  buildWidgetMeta,
  parseWidgetResourceUri,
  rewriteWidgetHtmlAssetUrls,
  sanitizeMcpAppsHtml,
  resolveWidgetBaseUrl,
  SKYBRIDGE_MIME_TYPE,
  toSkybridgeResourceUri,
  toVersionTolerantWidgetResourceUri,
  toWidgetHtmlResourceUri,
} from './widgetConfig';
import { checkEdgeRateLimit } from './edgeRateLimit';
import { createRequestAdmission, type RequestAdmission } from './requestAdmission';
import { DEFAULT_SKILL_CATALOG } from './skillCatalog';
import {
  SKILL_PROMPT_TEMPLATE_SAFETY_DESCRIPTION,
  validateSkillPromptTemplate,
} from './promptTemplatePolicy';
import {
  buildEntityActionAttachPayload,
  withAttachSourceClient,
} from './entityActionAttach';
import { buildEntityActionShipBatchPayload } from './entityActionShipBatch';
import { buildSmitheryConfigSchema } from './smitheryConfig';
import {
  applyHydrationAccessTier,
  resolveHydrationAccessContext,
  resolveHydrationMaxChars,
} from './contextAccessTier';
import { buildRateLimitedResponse } from './rateLimitResponse';
import {
  parseStoredSessionAuth,
  parseStoredSessionContext,
  SESSION_AUTH_STORAGE_KEY,
  SESSION_CONTEXT_STORAGE_KEY,
  toStoredSessionAuth,
  toStoredSessionContext,
} from './sessionStorage';
import {
  applySessionToolObservation,
  buildSessionSummary,
  buildSessionSummaryActivityBody,
  buildSessionSummaryIngestBody,
  createEmptySessionToolStats,
  installSessionToolObservationWrapper,
  parseStoredSessionToolStats,
  SESSION_FLUSH_SCHEDULE_STORAGE_KEY,
  SESSION_SUMMARY_FLUSH_CALLBACK,
  SESSION_SUMMARY_IDLE_FLUSH_SECONDS,
  SESSION_SUMMARY_INGEST_PATH,
  SESSION_TOOL_STATS_STORAGE_KEY,
  totalSessionToolCalls,
  type SessionSummary,
  type SessionToolCompletion,
  type SessionToolStats,
} from './sessionSummary';
import {
  buildClientSessionIdentity,
  CLIENT_SESSION_IDENTITY_TOOL_IDS,
  withClientSessionIdentity,
} from './clientSessionIdentity';
import { applyEntityWriteAttribution } from './entityWriteAttribution';
import { ORGX_SERVER_INSTRUCTIONS } from './serverInstructions';
import { ensureSqliteColumn } from './sqliteSchema';
import { checkToolPlanAccess, isSessionToken } from './toolAccessGating';
import { resolveLegacyToolAlias } from './deprecatedTools';
import {
  CONTRACT_TOOL_DEFINITIONS,
  INLINE_TOOL_CONTRACTS,
  V2_ORGX_TOOL_ID_SET,
  getKnownToolContract,
  getKnownToolContracts,
  inspectNeedsNarrowRead,
  resolveContractToolInvocationSecuritySchemes,
} from './contractTools';
import { describeInputShape } from './schemaIntrospection';
import {
  PLAN_SESSION_ACCEPTED_ID_FORMS,
  buildPlanSessionInspectionResult,
  buildPlanSessionStructuredResult,
  enrichPlanSessionResult,
  normalizePlanSessionId,
  normalizePlanSessionRequestArgs,
} from './planSessionContract';

// Re-export OAuthState Durable Object
export { OAuthState };

// Re-export ScaffoldSessionDO so wrangler can bind it as a Durable Object class
export { ScaffoldSessionDO } from './scaffoldSessionDO';
// Re-export LiveFeedDO so wrangler can bind it as a Durable Object class
export { LiveFeedDO } from './liveFeedDO';

// Export configSchema directly from the entry file so Smithery's source scanner
// can detect session configuration without following a re-export.
export const configSchema = buildSmitheryConfigSchema();

/**
 * Compute MCP server version from tool catalog.
 * Uses a simple hash since Cloudflare Workers lack Node crypto.
 */
function computeServerVersion(): string {
  const toolNames = [
    ...CHATGPT_TOOL_DEFINITIONS,
    ...PLAN_SESSION_TOOLS,
    ...CLIENT_INTEGRATION_TOOL_DEFINITIONS,
    ...STREAM_TOOL_DEFINITIONS,
    ...CONTRACT_TOOL_DEFINITIONS,
    ...FLYWHEEL_TOOL_DEFINITIONS,
  ]
    .map((t) => t.id)
    .sort()
    .join('|');
  // Simple djb2 hash for deterministic version suffix
  let hash = 5381;
  for (let i = 0; i < toolNames.length; i++) {
    hash = ((hash << 5) + hash + toolNames.charCodeAt(i)) >>> 0;
  }
  const suffix = hash.toString(16).slice(0, 8);
  return `0.3.0-${suffix}`;
}

const CLIENT_CONTEXT_SCHEMA_CACHE = new WeakMap<
  Record<string, unknown>,
  Record<string, unknown>
>();

const MCP_SERVER_VERSION = computeServerVersion();


function createInstrumentedMcpServer(taskStore?: DecisionTaskStore): McpServer {
  const server = Sentry.wrapMcpServerWithSentry(
    new McpServer({
      name: 'orgx-mcp',
      title: 'OrgX MCP',
      version: MCP_SERVER_VERSION,
      websiteUrl: 'https://useorgx.com',
      icons: [
        {
          src: 'https://mcp.useorgx.com/orgx-logo.png',
          mimeType: 'image/png',
          sizes: ['64x64', '128x128', 'any'],
        },
      ],
    }, {
      instructions: ORGX_SERVER_INSTRUCTIONS,
      jsonSchemaValidator: getSharedJsonSchemaValidator(),
      maxToolInputElements: MAX_TOOL_INPUT_ELEMENTS,
      ...(taskStore ? { taskStore, capabilities: { tasks: {
        list: {}, cancel: {}, requests: { tools: { call: {} } },
      } } } : {}),
    }),
    {
      // MCP arguments and results can contain customer strategy, credentials,
      // or generated artifacts. Keep spans useful without recording payloads.
      recordInputs: false,
      recordOutputs: false,
    }
  );
  if (taskStore) {
    server.server.setRequestHandler(GetTaskPayloadRequestSchema, async ({ params }, extra) => {
      const result = await taskStore.waitForTaskResult(params.taskId, extra.signal, extra.sessionId);
      return { ...result, _meta: { ...result._meta, [RELATED_TASK_META_KEY]: { taskId: params.taskId } } };
    });
  }
  return server;
}

interface Env
  extends OAuthEnv,
    SentryWorkerEnv,
    OpenAiAppsChallengeEnv,
    McpOriginValidationEnv {
  ORGX_API_URL: string;
  ORGX_SERVICE_KEY: string;
  MCP_JWT_SECRET: string;
  MCP_SERVER_URL: string;
  AUTH_SERVER_URL: string;
  ASSETS?: Fetcher;
  ORGX_WEB_URL: string;
  // PostHog telemetry (optional). In production, set via `wrangler secret put`.
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
  ORGX_SOURCE_REVISION?: string;
  OAUTH_STATE: DurableObjectNamespace;
  // OAuth provider KV storage for tokens, grants, and client registrations
  OAUTH_KV: KVNamespace;
  // Cookie encryption key for OAuth provider auth state cookies
  COOKIE_ENCRYPTION_KEY: string;
  // OAuth provider helpers (injected by OAuthProvider at runtime)
  OAUTH_PROVIDER: import('@cloudflare/workers-oauth-provider').OAuthHelpers;
  // Development mode: set this to auto-inject a user ID for local testing
  // This allows write tools like spawn_agent_task to work without OAuth
  DEV_USER_ID?: string;
  // MCP Registry authentication - Ed25519 public key for domain verification
  // Set this to enable publishing to the official MCP Registry
  // Format: base64-encoded 32-byte Ed25519 public key
  MCP_REGISTRY_PUBKEY?: string;
  // Optional Upstash Redis REST credentials for distributed edge rate limiting
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  // Server-to-server shared secret for internal endpoints (e.g. /session-tokens)
  ORGX_INTERNAL_SECRET?: string;
  // Optional dedicated secret for per-run MCP bearer tokens (falls back to ORGX_SERVICE_KEY)
  ORGX_RUN_MCP_TOKEN_SECRET?: string;
  // Scaffold streaming: Durable Object namespace for per-session SSE fan-out
  SCAFFOLD_SESSION: DurableObjectNamespace;
  // Live feed: Durable Object namespace for polling SSE (agent-status, initiative-pulse)
  LIVE_FEED: DurableObjectNamespace;
}

// =============================================================================
// CHATGPT APP TOOLS CONFIGURATION
//
// Tool definitions are now imported from ./toolDefinitions.ts
// This keeps the worker slim while maintaining sync with the main configs.
// =============================================================================

interface OrgXMcpProps extends Record<string, unknown> {
  userId?: string;
  claudeCodeWorkflows?: boolean;
  // Internal Supabase user UUID resolved at MCP login. Optional — see SessionAuth.
  orgxUserId?: string;
  pairingAttemptId?: string;
  telemetryOptOut?: boolean;
  scope?: string;
  email?: string;
  profile?: string;
  toolProfileExplicit?: boolean;
  operationContractVersion?: string;
  workspace_id?: string;
  initiative_id?: string;
  sourceClient?: SourceClient;
  /** Run-token sessions only: the run the token is bound to (oxrun2). */
  runId?: string;
  /** Run-token sessions only: tool scopes granted to the run. */
  scopes?: string[];
}

// Canonical Supabase user UUID shape. Used to guard the orgx_user_id we forward
// to the API so a malformed persisted value never becomes an identity hint.
const ORGX_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Client-integration tools whose input schemas (and app endpoints) accept a
 * source_client value — the worker defaults it from session attribution when
 * the agent omitted it. Keep aligned with reportingSourceClientSchema usage
 * in toolDefinitions.ts.
 */
const CLIENT_REPORTING_SOURCE_TOOL_IDS = new Set([
  'orgx_emit_activity',
  'orgx_request_attention',
  'orgx_request_question',
  'orgx_emit_execution_graph',
  'orgx_apply_changeset',
]);

type WidgetDebugEventPhase =
  | 'tool_call'
  | 'tool_result'
  | 'resource_read_start'
  | 'resource_read_complete'
  | 'resource_read_error';

interface WidgetDebugEvent {
  timestamp: string;
  phase: WidgetDebugEventPhase;
  toolId?: string;
  resourceUri?: string;
  mimeType?: string;
  outputTemplate?: string;
  details?: Record<string, unknown>;
}

// The SDK matches {?v} only when a value is supplied. Claude may request
// the same registered page with the optional version omitted.
class ClaudeWidgetTemplate extends UriTemplate {
  override match(uri: string) {
    return uri === this.toString().split('{')[0] ? {} : super.match(uri);
  }
}

export class OrgXMcp extends McpAgent<
  Env,
  Record<string, never>,
  OrgXMcpProps
> {
  private _cachedSessionContract?: SessionToolContract;
  private _cachedStoredProps?: OrgXMcpProps;

  private async loadSessionBindingState(): Promise<{
    stored: SessionToolContract | undefined;
    initialized: unknown;
    previous: OrgXMcpProps | undefined;
  }> {
    const [stored, initialized, previous] = await Promise.all([
      this._cachedSessionContract !== undefined
        ? Promise.resolve(this._cachedSessionContract)
        : this.ctx.storage.get<SessionToolContract>(SESSION_TOOL_CONTRACT_KEY),
      this.getInitializeRequest(),
      this._cachedStoredProps !== undefined
        ? Promise.resolve(this._cachedStoredProps)
        : this.ctx.storage.get<OrgXMcpProps>('props'),
    ]);
    if (stored) this._cachedSessionContract = stored;
    if (previous) this._cachedStoredProps = previous;
    return { stored, initialized, previous };
  }

  /** The SDK persists props on every transport reconnect; keep discovery stable. */
  async updateProps(props?: OrgXMcpProps) {
    const { stored, initialized, previous } = await this.loadSessionBindingState();
    if (previous?.userId) assertMcpSessionIdentity(previous.userId, props?.userId);
    if ((initialized || stored) && previous?.userId) assertMcpSessionGrant(previous, props ?? {});
    const binding = selectSessionToolContract({
      stored, initialized: Boolean(initialized),
      requestedProfile: props?.profile, internalRun: props?.authSource === 'run_token',
    });
    if (props?.toolProfileExplicit && stored && props.profile !== binding.profile) {
      throw new McpSessionProfileConflictError();
    }
    const nextProps: OrgXMcpProps = {
      ...props,
      profile: binding.profile,
      operationContractVersion: binding.contract_version,
    };
    const contractWrite = !stored
      ? this.ctx.storage.put(SESSION_TOOL_CONTRACT_KEY, binding).then(() => {
          this._cachedSessionContract = binding;
        })
      : undefined;
    const propsChanged =
      !previous || JSON.stringify(previous) !== JSON.stringify(nextProps);
    if (propsChanged) {
      await Promise.all([
        contractWrite,
        super.updateProps(nextProps).then(() => {
          this._cachedStoredProps = nextProps;
        }),
      ]);
    } else {
      if (contractWrite) await contractWrite;
      this.props = nextProps;
    }
  }
  /** Trusted transport lookup; clients cannot choose another session's identity or profile. */
  async getSessionToolContract(authenticatedGrant: SessionAuthenticatedGrant): Promise<SessionContractLookup | null> {
    const { initialized, previous, stored } = await this.loadSessionBindingState();
    // Native SSE never persists the SDK initializeRequest. Its existing actor
    // props still bind the session before any message can reach its warm registry.
    if (!initialized && !previous?.userId) return null;
    if (!previous?.userId) throw new McpSessionProfileConflictError();
    assertMcpSessionIdentity(previous.userId, authenticatedGrant.userId);
    assertMcpSessionGrant(previous, authenticatedGrant);
    return {
      ...selectSessionToolContract({
        stored, initialized: true,
        internalRun: previous.authSource === 'run_token',
      }),
      transport_initialized: Boolean(initialized),
    };
  }
  // Initialized in init() on each DO wake cycle (MCP SDK 1.26+ prevents
  // reconnecting an already-connected server instance).
  server!: McpServer;

  // SQLite storage for persistent session auth (survives DO resets/deployments)
  // Note: Named sessionSql to avoid shadowing the base class's sql() tagged template method
  private sessionSql!: SqlStorage;
  private sessionSqlInitialized = false;

  // Session context for workspace scoping plus the MCP initialize handshake
  // identity (clientInfo) used for server-side attribution.
  private legacyBatchCapabilities?: LegacyBatchCapabilityCache;

  private getLegacyBatchCapabilities(): LegacyBatchCapabilityCache {
    return this.legacyBatchCapabilities ??= new LegacyBatchCapabilityCache();
  }

  sessionContext: {
    workspaceId?: string;
    workspaceName?: string;
    initiativeId?: string;
    clientName?: string;
    clientVersion?: string;
    // Named once at orgx_bootstrap; the default model on this session's receipts.
    model?: string;
    modelProvider?: string;
  } = {};

  // Persisted auth from OAuth flow - stored in DO SQLite
  // This ensures authenticated users stay authenticated across DO resets
  sessionAuth: {
    userId?: string;
    orgxUserId?: string;
    scope?: string;
    email?: string;
    authenticatedAt?: number;
  } = {};

  // Session-scoped activation funnel state for MCP onboarding telemetry.
  private mcpActivationState: McpActivationState =
    createEmptyMcpActivationState();
  private mcpSessionReentryState: McpSessionReentryState =
    createEmptyMcpSessionReentryState();

  // Per-session tool-call stats flushed as a compact summary once the
  // session goes idle (best-effort session-end signal).
  private sessionToolStats: SessionToolStats = createEmptySessionToolStats();
  private sessionFlushScheduleId: string | null = null;
  private sessionToolObservationInstalled: McpServer | null = null;

  // Set to true when a user authenticates for the first time in this session.
  // Used to prepend a welcome message to the first tool call response.
  private _isNewSession = false;
  private welcomePending?: Promise<boolean>;

  // Guard against concurrent init() calls.
  // When two requests arrive simultaneously, both may call init() before
  // the first completes. Without this guard, the second call would try to
  // registerTools() on a server that already has them, causing
  // "Tool X is already registered" errors from the MCP SDK.
  private _initPromise: Promise<void> | null = null;

  // In-memory rolling widget diagnostics for the current DO instance.
  private widgetDebugEvents: WidgetDebugEvent[] = [];
  private readonly maxWidgetDebugEvents = 300;

  /**
   * The Anthropic directory profile is a focused, non-destructive review
   * surface. Worker-local execution must not update session, activation,
   * reentry, diagnostic, or analytics state as a side effect of an
   * informational call. Upstream MCP usage accounting remains authoritative.
   */
  private isDirectoryReviewProfile(): boolean {
    return ['claude-directory', 'claude-directory-legacy'].includes(resolveToolProfile(this.props?.profile).name);
  }

  private usesLegacyDirectoryContracts(): boolean {
    return this.props?.profile === 'claude-directory-legacy';
  }

  private isSubmittedInformationalToolExecution(
    toolId?: string | null
  ): boolean {
    return Boolean(toolId && SUBMITTED_INFORMATIONAL_TOOL_EXECUTIONS.has(toolId));
  }

  private appendWidgetDebugEvent(
    event: Omit<WidgetDebugEvent, 'timestamp'>
  ): void {
    if (
      this.isDirectoryReviewProfile() ||
      this.isSubmittedInformationalToolExecution(event.toolId)
    ) {
      return;
    }

    const entry: WidgetDebugEvent = {
      timestamp: new Date().toISOString(),
      ...event,
    };
    this.widgetDebugEvents.push(entry);
    if (this.widgetDebugEvents.length > this.maxWidgetDebugEvents) {
      this.widgetDebugEvents.splice(
        0,
        this.widgetDebugEvents.length - this.maxWidgetDebugEvents
      );
    }
    console.info('[mcp:widget-debug]', entry);
  }

  private getWidgetDebugEvents(limit = 50): WidgetDebugEvent[] {
    const normalizedLimit = Number.isFinite(limit)
      ? Math.min(200, Math.max(1, Math.floor(limit)))
      : 50;
    return this.widgetDebugEvents.slice(-normalizedLimit).reverse();
  }

  /**
   * Initialize SQLite storage for session persistence.
   * This is called lazily on first use to avoid issues with DO initialization.
   */
  private initSessionSql() {
    if (this.isDirectoryReviewProfile()) return;
    if (this.sessionSqlInitialized) return;
    try {
      // Check if SQLite storage is available on this Durable Object
      // It may not be available if the DO wasn't created with sqlite_classes migration
      const sqlStorage = this.ctx?.storage?.sql;
      if (!sqlStorage || typeof sqlStorage.exec !== 'function') {
        console.warn('[mcp:session] SQLite storage not available on this DO');
        return;
      }
      this.sessionSql = sqlStorage;
      this.sessionSql.exec(`
        CREATE TABLE IF NOT EXISTS session_auth (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          user_id TEXT NOT NULL,
          scope TEXT,
          email TEXT,
          authenticated_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `);

      // Schema evolution: CREATE TABLE IF NOT EXISTS is a NO-OP on a table that
      // already exists in a long-lived Durable Object, so new columns must be
      // added explicitly. Add orgx_user_id (the login-resolved Supabase UUID)
      // when it's absent. Idempotent: PRAGMA-gated so it runs at most once per DO,
      // and if the INSERT below ran against the old shape it would otherwise throw
      // "table session_auth has no column named orgx_user_id".
      this.ensureSessionAuthColumn('orgx_user_id', 'TEXT');

      // Persist non-auth session context (workspace + initiative scoping).
      // This improves "context survival" across DO resets/deployments.
      this.sessionSql.exec(`
        CREATE TABLE IF NOT EXISTS session_context (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          workspace_id TEXT,
          workspace_name TEXT,
          initiative_id TEXT,
          updated_at INTEGER NOT NULL
        );
      `);
      // Schema evolution for long-lived DOs (see ensureSessionAuthColumn):
      // the MCP initialize handshake identity is persisted alongside the
      // workspace scoping so attribution survives DO resets and deploys.
      this.ensureSessionContextColumn('client_name', 'TEXT');
      this.ensureSessionContextColumn('client_version', 'TEXT');
      this.ensureSessionContextColumn('model', 'TEXT');
      this.ensureSessionContextColumn('model_provider', 'TEXT');
      this.sessionSqlInitialized = true;
    } catch (error) {
      console.error('[mcp:session] Failed to initialize SQLite', { error });
    }
  }

  /**
   * Add a column to session_auth if it is not already present.
   *
   * Durable Object SQLite tables persist across deploys, so an existing DO keeps
   * whatever schema it was first created with — CREATE TABLE IF NOT EXISTS never
   * reconciles it. We read PRAGMA table_info and issue ALTER TABLE ADD COLUMN
   * only when the column is missing. Idempotent and cheap (runs during the
   * already-guarded initSessionSql). Errors are surfaced with a distinct log code
   * rather than swallowed, because a silent failure here would make saveSessionAuth
   * throw on every write against the old shape.
   */
  private ensureSessionAuthColumn(column: string, type: string): void {
    try {
      const { added } = ensureSqliteColumn(
        (query, ...bindings) => this.sessionSql.exec(query, ...bindings),
        'session_auth',
        column,
        type
      );
      if (added) {
        console.info('[mcp:session] Migrated session_auth: added column', {
          column,
        });
      }
    } catch (error) {
      console.error('[mcp:session:migrate] Failed to add session_auth column', {
        column,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** session_context twin of ensureSessionAuthColumn — same rationale. */
  private ensureSessionContextColumn(column: string, type: string): void {
    try {
      const { added } = ensureSqliteColumn(
        (query, ...bindings) => this.sessionSql.exec(query, ...bindings),
        'session_context',
        column,
        type
      );
      if (added) {
        console.info('[mcp:session] Migrated session_context: added column', {
          column,
        });
      }
    } catch (error) {
      console.error(
        '[mcp:session:migrate] Failed to add session_context column',
        {
          column,
          error: error instanceof Error ? error.message : String(error),
        }
      );
    }
  }

  /**
   * Load session auth from SQLite storage.
   * Called on init to restore auth after DO resets.
   */
  private async loadSessionAuth() {
    try {
      if (!this.isDirectoryReviewProfile()) {
        this.initSessionSql();
      }
      if (!this.isDirectoryReviewProfile() && this.sessionSqlInitialized) {
        const result = this.sessionSql.exec(
          `SELECT * FROM session_auth WHERE id = 1`
        );
        const rows = [...result];
        if (rows.length > 0) {
          const row = rows[0] as Record<string, unknown>;
          this.sessionAuth = {
            userId: row.user_id as string,
            orgxUserId:
              typeof row.orgx_user_id === 'string'
                ? row.orgx_user_id
                : undefined,
            scope: row.scope as string | undefined,
            email: row.email as string | undefined,
            authenticatedAt: row.authenticated_at as number,
          };
          if (!this.isDirectoryReviewProfile()) {
            console.info('[mcp:session] Restored session auth from SQLite', {
              userId: this.sessionAuth.userId,
              hasOrgxUserId: Boolean(this.sessionAuth.orgxUserId),
              authenticatedAt: this.sessionAuth.authenticatedAt,
            });
          }

          // Mirror to DO storage in the background so cold DO wakes don't block
          // on redundant KV writes when SQLite already has the canonical row.
          const now = Date.now();
          this.ctx?.waitUntil?.(
            this.ctx.storage
              .put(
                SESSION_AUTH_STORAGE_KEY,
                toStoredSessionAuth(
                  {
                    userId: this.sessionAuth.userId!,
                    orgxUserId: this.sessionAuth.orgxUserId,
                    scope: this.sessionAuth.scope,
                    email: this.sessionAuth.email,
                    authenticatedAt: this.sessionAuth.authenticatedAt,
                  },
                  now
                )
              )
              .catch((mirrorError) => {
                console.warn('[mcp:session] Failed to mirror auth to DO storage', {
                  error:
                    mirrorError instanceof Error
                      ? mirrorError.message
                      : String(mirrorError),
                });
              })
          );
          return;
        }
      }

      // Fallback: Durable Object key-value storage (always available).
      const stored = await this.ctx.storage.get<Record<string, unknown>>(
        SESSION_AUTH_STORAGE_KEY
      );

      const parsed = parseStoredSessionAuth(stored);
      if (!parsed) return;

      this.sessionAuth = parsed;
      if (!this.isDirectoryReviewProfile()) {
        console.info('[mcp:session] Restored session auth from DO storage', {
          userId: this.sessionAuth.userId,
          authenticatedAt: this.sessionAuth.authenticatedAt ?? null,
        });
      }
    } catch (error) {
      console.warn('[mcp:session] Failed to load session auth', { error });
    }
  }

  /**
   * Save session auth to SQLite storage.
   * Called when user authenticates to persist across DO resets.
   */
  private async saveSessionAuth() {
    if (this.isDirectoryReviewProfile()) return;

    try {
      this.initSessionSql();
      if (!this.sessionAuth.userId) return;

      const now = Date.now();

      // Always persist to DO storage (survives deploys/resets even without SQLite).
      await this.ctx.storage.put(
        SESSION_AUTH_STORAGE_KEY,
        toStoredSessionAuth(
          {
            userId: this.sessionAuth.userId,
            orgxUserId: this.sessionAuth.orgxUserId,
            scope: this.sessionAuth.scope,
            email: this.sessionAuth.email,
            authenticatedAt: this.sessionAuth.authenticatedAt,
          },
          now
        )
      );

      if (this.sessionSqlInitialized) {
        this.sessionSql.exec(
          `INSERT OR REPLACE INTO session_auth (id, user_id, orgx_user_id, scope, email, authenticated_at, updated_at)
           VALUES (1, ?, ?, ?, ?, ?, ?)`,
          this.sessionAuth.userId,
          this.sessionAuth.orgxUserId ?? null,
          this.sessionAuth.scope ?? null,
          this.sessionAuth.email ?? null,
          this.sessionAuth.authenticatedAt ?? now,
          now
        );
      }

      console.info('[mcp:session] Saved session auth to durable storage', {
        userId: this.sessionAuth.userId,
        sqlite: this.sessionSqlInitialized,
      });
    } catch (error) {
      console.warn('[mcp:session] Failed to save session auth', { error });
    }
  }

  /**
   * Load session context (workspace/initiative scoping) from SQLite storage.
   * Keeps "current workspace" and last initiative alive across DO resets.
   */
  private async loadSessionContext() {
    try {
      if (!this.isDirectoryReviewProfile()) {
        this.initSessionSql();
      }
      if (!this.isDirectoryReviewProfile() && this.sessionSqlInitialized) {
        const result = this.sessionSql.exec(
          `SELECT * FROM session_context WHERE id = 1`
        );
        const rows = [...result];
        if (rows.length > 0) {
          const row = rows[0] as Record<string, unknown>;
          const workspaceId =
            typeof row.workspace_id === 'string' ? row.workspace_id : undefined;
          const workspaceName =
            typeof row.workspace_name === 'string'
              ? row.workspace_name
              : undefined;
          const initiativeId =
            typeof row.initiative_id === 'string' ? row.initiative_id : undefined;
          const clientName =
            typeof row.client_name === 'string' ? row.client_name : undefined;
          const clientVersion =
            typeof row.client_version === 'string'
              ? row.client_version
              : undefined;
          const model =
            typeof row.model === 'string' ? row.model : undefined;
          const modelProvider =
            typeof row.model_provider === 'string'
              ? row.model_provider
              : undefined;

          this.sessionContext = {
            ...this.sessionContext,
            workspaceId: workspaceId ?? this.sessionContext.workspaceId,
            workspaceName: workspaceName ?? this.sessionContext.workspaceName,
            initiativeId: initiativeId ?? this.sessionContext.initiativeId,
            clientName: clientName ?? this.sessionContext.clientName,
            clientVersion: clientVersion ?? this.sessionContext.clientVersion,
            model: model ?? this.sessionContext.model,
            modelProvider: modelProvider ?? this.sessionContext.modelProvider,
          };

          if (!this.isDirectoryReviewProfile()) {
            console.info('[mcp:session] Restored session context from SQLite', {
              workspaceId: this.sessionContext.workspaceId ?? null,
              initiativeId: this.sessionContext.initiativeId ?? null,
            });
          }

          // Mirror to DO storage in the background so cold DO wakes don't block.
          const now = Date.now();
          this.ctx?.waitUntil?.(
            this.ctx.storage
              .put(
                SESSION_CONTEXT_STORAGE_KEY,
                toStoredSessionContext(this.sessionContext, now)
              )
              .catch((mirrorError) => {
                console.warn(
                  '[mcp:session] Failed to mirror context to DO storage',
                  {
                    error:
                      mirrorError instanceof Error
                        ? mirrorError.message
                        : String(mirrorError),
                  }
                );
              })
          );
          return;
        }
      }

      // Fallback: Durable Object key-value storage.
      const stored = await this.ctx.storage.get<Record<string, unknown>>(
        SESSION_CONTEXT_STORAGE_KEY
      );
      const parsed = parseStoredSessionContext(stored);
      if (!parsed) return;

      this.sessionContext = { ...this.sessionContext, ...parsed };

      if (!this.isDirectoryReviewProfile()) {
        console.info('[mcp:session] Restored session context from DO storage', {
          workspaceId: this.sessionContext.workspaceId ?? null,
          initiativeId: this.sessionContext.initiativeId ?? null,
        });
      }
    } catch (error) {
      console.warn('[mcp:session] Failed to load session context', { error });
    }
  }

  /**
   * Save session context (workspace/initiative scoping) to SQLite storage.
   * Called when the session context changes.
   */
  private async saveSessionContext() {
    if (this.isDirectoryReviewProfile()) return;

    try {
      this.initSessionSql();
      const now = Date.now();
      await this.ctx.storage.put(
        SESSION_CONTEXT_STORAGE_KEY,
        toStoredSessionContext(this.sessionContext, now)
      );

      if (this.sessionSqlInitialized) {
        this.sessionSql.exec(
          `INSERT OR REPLACE INTO session_context (id, workspace_id, workspace_name, initiative_id, client_name, client_version, model, model_provider, updated_at)
           VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)`,
          this.sessionContext.workspaceId ?? null,
          this.sessionContext.workspaceName ?? null,
          this.sessionContext.initiativeId ?? null,
          this.sessionContext.clientName ?? null,
          this.sessionContext.clientVersion ?? null,
          this.sessionContext.model ?? null,
          this.sessionContext.modelProvider ?? null,
          now
        );
      }
    } catch (error) {
      console.warn('[mcp:session] Failed to save session context', { error });
    }
  }

  private async loadMcpActivationState() {
    try {
      const stored = await this.ctx.storage.get<Record<string, unknown>>(
        MCP_ACTIVATION_STORAGE_KEY
      );
      const parsed = parseStoredMcpActivationState(stored);
      if (!parsed) return;
      this.mcpActivationState = parsed;
    } catch (error) {
      console.warn('[mcp:activation] Failed to load activation state', {
        error,
      });
    }
  }

  private async saveMcpActivationState() {
    if (this.isDirectoryReviewProfile()) return;

    try {
      await this.ctx.storage.put(
        MCP_ACTIVATION_STORAGE_KEY,
        this.mcpActivationState
      );
    } catch (error) {
      console.warn('[mcp:activation] Failed to save activation state', {
        error,
      });
    }
  }

  private async loadMcpSessionReentryState() {
    try {
      const stored = await this.ctx.storage.get<Record<string, unknown>>(
        MCP_SESSION_REENTRY_STORAGE_KEY
      );
      const parsed = parseStoredMcpSessionReentryState(stored);
      if (!parsed) return;
      this.mcpSessionReentryState = parsed;
    } catch (error) {
      console.warn('[mcp:session] Failed to load reentry state', { error });
    }
  }

  private async saveMcpSessionReentryState() {
    if (this.isDirectoryReviewProfile()) return;

    try {
      await this.ctx.storage.put(
        MCP_SESSION_REENTRY_STORAGE_KEY,
        this.mcpSessionReentryState
      );
    } catch (error) {
      console.warn('[mcp:session] Failed to save reentry state', { error });
    }
  }

  private async loadSessionToolStats() {
    try {
      const [storedStats, storedScheduleId] = await Promise.all([
        this.ctx.storage.get<Record<string, unknown>>(
          SESSION_TOOL_STATS_STORAGE_KEY
        ),
        this.ctx.storage.get<string>(SESSION_FLUSH_SCHEDULE_STORAGE_KEY),
      ]);
      const parsed = parseStoredSessionToolStats(storedStats);
      if (parsed) this.sessionToolStats = parsed;
      if (typeof storedScheduleId === 'string' && storedScheduleId) {
        this.sessionFlushScheduleId = storedScheduleId;
      }
    } catch (error) {
      console.warn('[mcp:session-summary] Failed to load tool stats', {
        error,
      });
    }
  }

  private async persistSessionToolStats() {
    try {
      await this.ctx.storage.put(
        SESSION_TOOL_STATS_STORAGE_KEY,
        this.sessionToolStats
      );
    } catch (error) {
      console.warn('[mcp:session-summary] Failed to persist tool stats', {
        error,
      });
    }
  }

  /**
   * Called for every tool invocation via the registerTool observation
   * wrapper. Updates session stats, opportunistically captures the handshake
   * clientInfo, and re-arms the idle flush alarm. Must never throw.
   *
   * Honors the submission side-effect contract: directory review sessions and
   * submitted informational tools produce zero worker-local state changes,
   * so their calls are excluded from session summaries by design.
   */
  /**
   * Durable invocation telemetry from the tool handler. The transport layer
   * records only single top-level `tools/call` HTTP bodies, so calls over
   * legacy SSE, WebSocket or batched requests were never recorded.
   * The app merges by (mcp_session_id, request_id, tool_id).
   */
  private recordHandlerToolInvocation(completion: SessionToolCompletion): void {
    // Same gates as the session counter (review profiles promise no
    // worker-side effects) and the transport recorder (telemetry configured).
    if (
      this.isDirectoryReviewProfile() ||
      this.isSubmittedInformationalToolExecution(completion.toolName) ||
      !isOrgxApiTelemetryConfigured(this.env)
    ) {
      return;
    }
    if (completion.status === 'success') this.noteFirstStep('first_tool_call');
    const userId = this.resolveUserId();
    const delivery = recordDurableMcpToolInvocation({
      env: this.env,
      toolId: completion.toolName,
      runId: this.delegationClaims().runId,
      status: completion.status,
      latencyMs: completion.latencyMs,
      metadata: {
        api_diagnostics: completion.apiDiagnostics,
        ...buildMcpCompatibilityMetadata({
          requestedToolId: completion.toolName, normalizedToolId: completion.toolName,
          executedToolId: completion.toolName, registeredToolId: completion.toolName,
          profile: this.props?.profile ?? 'read-only', contractVersion: this.props?.operationContractVersion,
          outcome: completion.status,
        }),
        telemetry_source: 'mcp_handler', ...completion.resultFlags, ...completion.searchTelemetry,
      },
      userId,
      workspaceId: this.sessionContext.workspaceId ?? null,
      sourceClient: this.resolveSourceClient(),
      // The model the agent named at bootstrap; clients do not send one per call.
      model: this.props?.telemetryOptOut === true ? null : this.sessionContext.model ?? null,
      fallbackClient: this.sessionContext.clientName
        ? {
            name: this.sessionContext.clientName,
            version: this.sessionContext.clientVersion,
          }
        : null,
      errorCode: completion.errorCode,
      serverVersion: MCP_SERVER_VERSION,
      isWidgetTool: false,
      requestId: completion.requestId,
      mcpSessionId: completion.mcpSessionId,
      source: 'mcp_handler',
    });
    try {
      this.ctx.waitUntil(delivery);
    } catch {
      void delivery;
    }
  }

  /** The steps after Connect, once per connection, under the id the pairing started with. */
  private noteFirstStep(stage: FirstStepStage): void {
    if (this.isDirectoryReviewProfile()) return;
    captureFirstStep({ env: this.env, ctx: this.ctx, stage, identity: this.props ?? {} });
  }

  private observeSessionToolCall(toolName: string): void {
    if (
      this.isDirectoryReviewProfile() ||
      this.isSubmittedInformationalToolExecution(toolName)
    ) {
      return;
    }
    this.captureHandshakeClientInfo();
    this.sessionToolStats = applySessionToolObservation(
      this.sessionToolStats ?? createEmptySessionToolStats(),
      toolName
    );
    try {
      this.ctx.waitUntil(this.persistSessionToolStats());
      this.ctx.waitUntil(this.armSessionSummaryFlush());
    } catch {
      void this.persistSessionToolStats();
      void this.armSessionSummaryFlush();
    }
  }

  /**
   * Debounced idle alarm via the agents SDK schedule API (the only real
   * lifecycle seam for streamable-HTTP sessions: there is no close event,
   * and the schedule survives DO hibernation as a storage alarm).
   */
  private sessionFlushLastArmedAt = 0;

  private async armSessionSummaryFlush(): Promise<void> {
    const now = Date.now();
    // Avoid cancelling + recreating the DO schedule and writing storage on
    // every rapid tool call; re-arm at most once per 30 seconds.
    if (
      this.sessionFlushScheduleId &&
      now - this.sessionFlushLastArmedAt < 30_000
    ) {
      return;
    }
    this.sessionFlushLastArmedAt = now;
    try {
      if (this.sessionFlushScheduleId) {
        await this.cancelSchedule(this.sessionFlushScheduleId);
      }
      const schedule = await this.schedule(
        SESSION_SUMMARY_IDLE_FLUSH_SECONDS,
        SESSION_SUMMARY_FLUSH_CALLBACK,
        {}
      );
      this.sessionFlushScheduleId = schedule.id;
      await this.ctx.storage.put(
        SESSION_FLUSH_SCHEDULE_STORAGE_KEY,
        schedule.id
      );
    } catch (error) {
      this.sessionFlushLastArmedAt = 0;
      console.warn('[mcp:session-summary] Failed to arm idle flush', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Post the session summary to the initiative-OPTIONAL v1 ingest, which lands
   * unbound sessions in a workspace inbox with an attribution stamp. Returns
   * false — without throwing — when the endpoint is unavailable (a server
   * deployment that predates it answers 404), so the caller can keep the older
   * durable-telemetry path as the fallback. Never throws.
   */
  private async postSessionSummaryIngest(
    summary: SessionSummary,
    sourceClient: SourceClient | null,
    userId: string | null
  ): Promise<boolean> {
    try {
      const response = await callOrgxApiJson(
        this.env,
        SESSION_SUMMARY_INGEST_PATH,
        {
          method: 'POST',
          body: JSON.stringify(
            buildSessionSummaryIngestBody(
              summary,
              toReportingSourceClient(sourceClient)
            )
          ),
        },
        {
          userId,
          userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
          orgxUserId: this.resolveOrgxUserId(userId),
        }
      );
      if (response.ok) return true;
      console.warn('[mcp:session-summary] Ingest endpoint rejected summary', {
        sessionId: summary.session_id,
        status: response.status,
      });
      return false;
    } catch (error) {
      console.warn('[mcp:session-summary] Ingest endpoint unreachable', {
        sessionId: summary.session_id,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /**
   * Idle-flush callback (schedule target — must stay public and keep this
   * name; see SESSION_SUMMARY_FLUSH_CALLBACK). Best-effort and never throws.
   *
   * Every summary now goes to the initiative-OPTIONAL v1 ingest, so an ambient
   * session lands in the workspace inbox instead of vanishing into telemetry.
   * A bound session ALSO posts to the activity endpoint exactly as before —
   * that is what the live initiative feed reads. The durable-telemetry path is
   * kept as the fallback for an unbound session when the ingest is unavailable
   * (older server deployment), so a worker deploy that lands ahead of the
   * server loses nothing.
   */
  async flushSessionSummary(): Promise<void> {
    try {
      this.sessionFlushScheduleId = null;
      await this.ctx.storage.delete(SESSION_FLUSH_SCHEDULE_STORAGE_KEY);

      const stats = this.sessionToolStats;
      if (totalSessionToolCalls(stats) === 0) return;

      const summary = buildSessionSummary({
        sessionId: this.name || this.ctx.id.toString(),
        clientName: this.sessionContext.clientName ?? null,
        clientVersion: this.sessionContext.clientVersion ?? null,
        stats,
        workspaceId: this.sessionContext.workspaceId ?? null,
        initiativeId: this.sessionContext.initiativeId ?? null,
      });
      const sourceClient = this.resolveSourceClient();
      const userId = this.resolveUserId();

      const ingested = await this.postSessionSummaryIngest(
        summary,
        sourceClient,
        userId
      );

      if (summary.initiative_id) {
        const body = buildSessionSummaryActivityBody(
          summary,
          toReportingSourceClient(sourceClient)
        );
        await callOrgxApiJson(
          this.env,
          '/api/client/live/activity',
          { method: 'POST', body: JSON.stringify(body) },
          {
            userId,
            userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(userId),
          }
        );
      } else if (!ingested) {
        await recordDurableMcpToolInvocation({
          env: this.env,
          toolId: 'session_summary',
          status: 'success',
          latencyMs: 0,
          metadata: { ...summary },
          userId,
          workspaceId: summary.workspace_id,
          sourceClient,
          fallbackClient: this.sessionContext.clientName
            ? {
                name: this.sessionContext.clientName,
                version: this.sessionContext.clientVersion,
              }
            : null,
          serverVersion: MCP_SERVER_VERSION,
          isWidgetTool: false,
          toolFamily: 'session',
        });
      }

      console.info('[mcp:session-summary] Flushed session summary', {
        sessionId: summary.session_id,
        toolCallCount: summary.tool_call_count,
        clientName: summary.client_name,
        boundInitiative: Boolean(summary.initiative_id),
        ingested,
      });

      this.sessionToolStats = createEmptySessionToolStats();
      await this.ctx.storage.delete(SESSION_TOOL_STATS_STORAGE_KEY);
    } catch (error) {
      console.warn('[mcp:session-summary] Flush failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async shouldShowNewSessionWelcome(userId: string): Promise<boolean> {
    if (this.isDirectoryReviewProfile()) return false;

    const key = buildNewSessionWelcomeStorageKey(userId);
    if (!key) return false;

    try {
      const existing = await this.env.OAUTH_KV.get(key);
      if (existing) {
        console.info('[mcp:session] Suppressed first-run welcome', {
          userId,
        });
        return false;
      }

      await this.env.OAUTH_KV.put(
        key,
        JSON.stringify({
          user_id: userId,
          first_seen_at: new Date().toISOString(),
          version: 1,
        }),
        { expirationTtl: NEW_SESSION_WELCOME_STORAGE_TTL_SECONDS }
      );

      console.info('[mcp:session] First-run welcome marked shown', {
        userId,
      });
      return true;
    } catch (error) {
      console.warn('[mcp:session] Failed to check first-run welcome state', {
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  async init() {
    // Deduplicate concurrent init() calls. When two requests arrive
    // simultaneously (e.g. onStart + handleMcpMessage), both call init().
    // Without this guard, both would register tools on the same McpServer
    // instance, triggering "Tool X is already registered" from the MCP SDK.
    if (this._initPromise) {
      return this._initPromise;
    }
    this._initPromise = this._doInit();
    try {
      await this._initPromise;
    } finally {
      this._initPromise = null;
    }
  }

  private async _doInit() {
    // RPC wake paths can load SDK props without onStart. Fresh initialization
    // is pure here; the real SDK updateProps path owns initial persistence.
    const { stored: storedContract, initialized: initializeRequest, previous: previousProps } =
      await this.loadSessionBindingState();
    if (previousProps?.userId) assertMcpSessionIdentity(previousProps.userId, this.props?.userId);
    if ((initializeRequest || storedContract) && previousProps?.userId) assertMcpSessionGrant(previousProps, this.props ?? {});
    const contract = selectSessionToolContract({
      stored: storedContract, initialized: Boolean(initializeRequest),
      requestedProfile: this.props?.profile,
      internalRun: this.props?.authSource === 'run_token',
    });

    this.props = { ...this.props, profile: contract.profile, operationContractVersion: contract.contract_version };

    // Restore authenticated scope before constructing the wake's SDK server.
    await Promise.all([
      !storedContract && initializeRequest
        ? this.ctx.storage.put(SESSION_TOOL_CONTRACT_KEY, contract).then(() => {
            this._cachedSessionContract = contract;
          })
        : undefined,
      this.loadSessionAuth(),
      this.loadSessionContext(),
      this.loadMcpActivationState(),
      this.loadMcpSessionReentryState(),
      this.loadSessionToolStats(),
    ]);

    // Recreate the McpServer on each DO wake cycle.
    // The MCP SDK 1.26+ guard prevents connecting an already-connected server
    // instance, so we must create a fresh one before onStart() calls connect().
    this.server = createInstrumentedMcpServer(this.hasDecisionTaskAccess()
      ? new DecisionTaskStore(
          this.ctx.storage.sql,
          () => {
            const userId = this.resolveUserId();
            const workspaceId = this.sessionContext.workspaceId;
            return userId && workspaceId && this.hasDecisionTaskAccess()
              ? { sessionId: this.getSessionId(), userId, workspaceId }
              : null;
          },
          async (id, workspace) => readDecisionTaskObservation(
            await this.requestPublicOperation(`/api/v1/decisions/${encodeURIComponent(id)}`), id, workspace
          ),
          Date.now,
          async (id, workspace, cursor, signal) => {
            const userId = this.assertUserId();
            const path = `/api/v1/decisions/${encodeURIComponent(id)}?stream_ms=${DECISION_WAKE_LEASE_MS}&poll_ms=10000`;
            const response = await callOrgxApiRaw(this.env, path, {
              signal, headers: cursor ? { 'Last-Event-ID': cursor } : undefined,
            }, {
              accept: 'text/event-stream', timeoutMs: 10_000,
              userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId),
            });
            return readDecisionWake(response, workspace, signal);
          }
        )
      : undefined);

    // Capture the MCP initialize handshake identity (clientInfo.name/version)
    // the moment the client confirms initialization. This is the one place
    // clients self-identify; persisting it makes attribution survive agents
    // that never send the optional _context param on tool calls.
    this.server.server.oninitialized = () => {
      this.captureHandshakeClientInfo();
    };

    // Diagnostic: log what the DO received from the provider
    if (!this.isDirectoryReviewProfile()) {
      console.info('[mcp:init] DO initialized', {
        hasProps: !!this.props,
        propsUserId: this.props?.userId ?? null,
        propsScope: this.props?.scope ?? null,
        propsWorkspaceId: this.props?.workspace_id ?? null,
        propsInitiativeId: this.props?.initiative_id ?? null,
        sessionUserId: this.sessionAuth.userId ?? null,
      });
    }

    const propsWorkspaceId =
      typeof this.props?.workspace_id === 'string'
        ? this.props.workspace_id
        : undefined;
    const propsInitiativeId =
      typeof this.props?.initiative_id === 'string'
        ? this.props.initiative_id
        : undefined;

    const initWrites: Promise<unknown>[] = [];
    // Persist the final scope once. Never publish an intermediate workspace
    // paired with the previous initiative during a dual-scope initialization.
    if ((propsWorkspaceId && propsWorkspaceId !== this.sessionContext.workspaceId) ||
        (propsInitiativeId && propsInitiativeId !== this.sessionContext.initiativeId)) {
      this.sessionContext = {
        ...this.sessionContext,
        ...(propsWorkspaceId ? { workspaceId: propsWorkspaceId } : {}),
        ...(propsInitiativeId ? { initiativeId: propsInitiativeId } : {}),
      };
      initWrites.push(this.saveSessionContext());
    }

    // Then, update from props if user authenticated with a new token
    if (this.props?.userId) {
      const isNewAuth = this.props.userId !== this.sessionAuth.userId;
      // A returning session may carry a newly-minted orgx_user_id (the UUID
      // claim shipped after the session was first created). Persist it even when
      // the Clerk userId is unchanged so existing sessions converge to the UUID
      // path without waiting for full re-auth.
      const gainedOrgxUserId = Boolean(
        this.props.orgxUserId &&
          this.props.orgxUserId !== this.sessionAuth.orgxUserId
      );
      // A same-user re-consent can intentionally narrow permissions. Persist
      // the newly verified grant instead of retaining the older, wider scope.
      const scopeChanged = Boolean(
        typeof this.props.scope === 'string' &&
          this.props.scope !== this.sessionAuth.scope
      );
      if (
        isNewAuth ||
        !this.sessionAuth.userId ||
        gainedOrgxUserId ||
        scopeChanged
      ) {
        // Start welcome I/O during initialization. It is consumed only when
        // presenting the first eligible result, never to establish a grant.
        this.welcomePending = this.shouldShowNewSessionWelcome(this.props.userId);
        this.ctx.waitUntil(this.welcomePending);
        this.sessionAuth = {
          userId: this.props.userId,
          // Prefer the fresh props UUID, preserve an existing one otherwise.
          orgxUserId: this.props.orgxUserId ?? this.sessionAuth.orgxUserId,
          scope: this.props.scope ?? this.sessionAuth.scope,
          email: this.props.email ?? this.sessionAuth.email, // prefer props email, preserve existing
          authenticatedAt: Date.now(),
        };
        initWrites.push(this.saveSessionAuth());
        if (!this.isDirectoryReviewProfile()) {
          console.info('[mcp:session] User authenticated, stored in session', {
            userId: this.props.userId,
            hasOrgxUserId: Boolean(this.sessionAuth.orgxUserId),
            scope: this.props.scope,
          });
        }
      }
    }

    // Overlap synchronous tool/resource/prompt registration with DO storage writes.
    this.registerTools();
    // List schemas the way zod 3 listed them (additionalProperties:false on
    // every object, which ChatGPT strict mode relies on).
    installListedToolSchemas(this.server, () => this.noteFirstStep('tools_listed'));
    // A scoped run token (oxrun2) is granted tools by name and nothing else:
    // resources and prompts would read OrgX data outside that grant.
    if (!this.hasScopedRunToken()) {
      this.registerResources();
      this.registerPrompts();
    }
    if (initWrites.length > 0) {
      await Promise.all(initWrites);
    }
  }

  private hasScopedRunToken(): boolean {
    return (
      this.props?.authSource === 'run_token' && Array.isArray(this.props.scopes)
    );
  }

  private hasDecisionTaskAccess(): boolean {
    const scopes = this.resolveGrantedOAuthScopes();
    return this.props?.profile === 'extended' && !isSessionToken(this.props) && scopes !== undefined &&
      checkAuthRequirements(SECURITY_SCHEMES.entityReadRequiresAuth, this.resolveUserId() ?? undefined, scopes).isAuthorized;
  }

  private hasRunBootstrapAccess(): boolean {
    const scopes = this.resolveGrantedOAuthScopes();
    return this.props?.profile === 'extended' && !isSessionToken(this.props) && scopes !== undefined &&
      checkAuthRequirements(SECURITY_SCHEMES.handoffRequiresAuth, this.resolveUserId() ?? undefined, scopes).isAuthorized;
  }

  /**
   * Optional Cloudflare Durable Object RPC hook.
   *
   * Some clients/frameworks call `stub.destroy()` as a best-effort teardown signal.
   * If unimplemented, Cloudflare logs an exception with trigger `default.destroy`.
   *
   * We treat this as a no-op cleanup and never throw.
   */
  async destroy(): Promise<void> {
    try {
      this.sessionContext = {};
      this.sessionAuth = {};
      this.widgetDebugEvents = [];
      this._cachedSessionContract = undefined;
      this._cachedStoredProps = undefined;
      // Intentionally do not clear persisted session_auth/session_context here.
      // destroy() can be triggered during transport teardown and deploy cycles;
      // deleting persisted state forces unnecessary re-authentication.
    } catch (error) {
      console.warn('[mcp:session] destroy cleanup failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }

  }

  /**
   * Resolve the acting userId from the authenticated connection ONLY:
   * 1. Current request props (per-request auth token)
   * 2. Persisted session auth (from initial OAuth)
   * 3. null (will fall back to service user in requestAuth.ts)
   *
   * SECURITY: this takes no override parameter on purpose. The resolved id is
   * forwarded as `X-Orgx-User-Id` and signed into `X-Orgx-Actor-Token`, which
   * the API trusts on the service path — a caller-supplied value here would let
   * any authenticated session act as another user. Ownership inputs such as
   * `owner_id` belong in the request payload, where the API authorizes them.
   */
  private resolveUserId() {
    return resolveSessionUserId(this);
  }

  private resolveUserEmail() {
    return resolveSessionUserEmail(this);
  }

  /**
   * Read clientInfo from the connected MCP server, when available. The
   * transport replays the persisted initialize request on DO wake, so this is
   * populated for the lifetime of an initialized session.
   */
  private readHandshakeClientInfo(): { name: string; version?: string } | null {
    try {
      const info = this.server?.server?.getClientVersion?.();
      const name = typeof info?.name === 'string' ? info.name.trim() : '';
      if (!name) return null;
      const version =
        typeof info?.version === 'string' && info.version.trim()
          ? info.version.trim()
          : undefined;
      return { name, ...(version ? { version } : {}) };
    } catch {
      return null;
    }
  }

  /**
   * Persist the initialize handshake identity into the session context when
   * it is new or changed. Safe to call opportunistically — it no-ops when
   * nothing changed and never throws.
   */
  private captureHandshakeClientInfo(): void {
    if (this.isDirectoryReviewProfile()) return;
    const info = this.readHandshakeClientInfo();
    if (!info) return;
    if (
      this.sessionContext.clientName === info.name &&
      this.sessionContext.clientVersion === info.version
    ) {
      return;
    }
    this.sessionContext = {
      ...this.sessionContext,
      clientName: info.name,
      clientVersion: info.version,
    };
    console.info('[mcp:session] Captured initialize handshake clientInfo', {
      clientName: info.name,
      clientVersion: info.version ?? null,
    });
    try {
      this.ctx.waitUntil(this.saveSessionContext());
    } catch {
      void this.saveSessionContext();
    }
  }

  /**
   * Source client derived from the initialize handshake (live server state
   * first, persisted session context as backup). Null when the handshake is
   * unknown or maps to no recognized client.
   */
  private resolveHandshakeSourceClient(): SourceClient | null {
    this.captureHandshakeClientInfo();
    const name =
      this.readHandshakeClientInfo()?.name ?? this.sessionContext.clientName;
    if (!name) return null;
    const detected = detectSourceClient({ name });
    return detected === 'other' ? null : detected;
  }

  /**
   * Attribution ladder: explicit agent-supplied _context wins, then the MCP
   * initialize handshake clientInfo, then the request user-agent heuristic.
   */
  private resolveSourceClient(context?: unknown): SourceClient | null {
    const contextClient = resolveSourceClientFromContext(context);
    if (contextClient && contextClient !== 'other') return contextClient;
    const handshakeClient = this.resolveHandshakeSourceClient();
    if (handshakeClient) return handshakeClient;
    return this.props?.sourceClient ?? contextClient ?? null;
  }

  /**
   * The app-facing source_client value for outbound API bodies (activity,
   * receipts, execution-graph, artifact attach). Null when no accepted
   * reporting value exists — callers then omit the field entirely.
   */
  private resolveReportingSourceClient(
    context?: unknown
  ): ReportingSourceClient | null {
    return toReportingSourceClient(this.resolveSourceClient(context));
  }

  /**
   * Verbatim client name for this session: the initialize handshake identity
   * first, then whatever the agent declared in `_context.client.name`. Used
   * where the destination stores a free string rather than the reporting enum,
   * so an unrecognized client is still recorded instead of dropped.
   */
  private resolveClientNameLabel(context?: unknown): string | null {
    this.captureHandshakeClientInfo();
    const handshakeName =
      this.readHandshakeClientInfo()?.name ?? this.sessionContext.clientName;
    if (handshakeName) return handshakeName;
    const contextName = (
      context as { client?: { name?: unknown } } | undefined
    )?.client?.name;
    return typeof contextName === 'string' && contextName.trim()
      ? contextName.trim()
      : null;
  }

  /**
   * Attribution label for durable entity writes. Prefers the canonical
   * reporting value (what the operator surfaces group by) and falls back to
   * the verbatim client name so a client that shipped before the enum did is
   * still attributed rather than collapsed into the generic default.
   */
  private resolveEntityAttributionClient(context?: unknown): string | null {
    return (
      this.resolveReportingSourceClient(context) ??
      this.resolveClientNameLabel(context)
    );
  }

  /**
   * The login-resolved internal Supabase UUID for the CURRENT session, when the
   * call acts as the session user. Forwarded to the API as a verified fast-path
   * identity hint (the API re-checks existence + email before trusting it).
   *
   * Returns null — so the API falls back to the Clerk-id + email path — whenever:
   *  - the session carries no UUID (pre-migration sessions), or
   *  - the stored value is not a valid UUID, or
   *  - the caller passed an EXPLICIT owner that is a different user. This last
   *    guard prevents a tool that targets another owner from being silently
   *    resolved to the session user via the session's UUID.
   */
  /**
   * Delegation claims forwarded in the actor token for run-token sessions, so
   * the API can refuse calls once the run has ended and pin its workspace.
   * Empty for interactive OAuth sessions.
   */
  private delegationClaims(): GatewayDelegationClaims {
    const runId = this.props?.runId;
    if (this.props?.authSource !== 'run_token' || typeof runId !== 'string') {
      const clientName = this.readHandshakeClientInfo()?.name ?? this.sessionContext?.clientName;
      return clientName ? { clientName } : {};
    }
    return {
      runId,
      workspaceId:
        typeof this.props.workspace_id === 'string'
          ? this.props.workspace_id
          : null,
      scopes: Array.isArray(this.props.scopes) ? this.props.scopes : null,
    };
  }

  private resolveOrgxUserId(effectiveUserId?: string | null): string | null {
    const uuid = this.props?.orgxUserId ?? this.sessionAuth.orgxUserId ?? null;
    if (!uuid || !ORGX_UUID_RE.test(uuid)) return null;
    const sessionUserId =
      this.props?.userId ?? this.sessionAuth.userId ?? null;
    if (
      effectiveUserId &&
      effectiveUserId !== sessionUserId &&
      effectiveUserId !== uuid
    ) {
      return null;
    }
    return uuid;
  }

  /**
   * Require an authenticated acting identity. Like resolveUserId(), it accepts
   * no override — the caller cannot name the user it acts as.
   */
  private assertUserId() {
    const userId = this.resolveUserId();
    if (!userId) {
      throw new Error('An authenticated OrgX session is required for this tool');
    }
    return userId;
  }

  private toolError(
    message: string,
    options: {
      code?: string;
      status?: number;
      details?: Record<string, unknown>;
    } = {}
  ): CallToolResult {
    return authToolError(message, options);
  }

  private parseGrantedScopes(): string[] {
    const rawScope = this.props?.scope ?? this.sessionAuth.scope ?? '';
    return rawScope
      .split(/\s+/)
      .map((scope) => scope.trim())
      .filter((scope) => scope.length > 0);
  }

  /**
   * Return scopes only when the request came from a concrete OAuth grant.
   * Internal signed run tokens keep their existing, separately constrained
   * authorization contract and therefore use the legacy/unknown-grant path.
   */
  private resolveGrantedOAuthScopes(): string[] | undefined {
    const rawScope = this.props?.scope ?? this.sessionAuth.scope;
    if (typeof rawScope !== 'string') return undefined;
    if (rawScope.trim() === 'mcp:run' || this.props?.authSource === 'run_token') {
      return undefined;
    }
    return rawScope
      .split(/\s+/)
      .map((scope) => scope.trim())
      .filter((scope) => scope.length > 0);
  }

  private buildAuthRequiredResponse(
    options: Omit<AuthCheckOptions, 'grantedScopes'>
  ): CallToolResult | null {
    return buildScopedAuthRequiredResponse({
      ...options,
      grantedScopes: this.resolveGrantedOAuthScopes(),
    });
  }

  /**
   * Intersect the requested discovery profile with the verified OAuth grant.
   * Unknown contracts fail closed for scoped OAuth sessions; legacy/internal
   * sessions retain their existing profile behavior.
   */
  private resolveScopeAwareAllowedTools(
    profileTools: ReadonlySet<string> | null
  ): Set<string> | null {
    const grantedScopes = this.resolveGrantedOAuthScopes();
    if (grantedScopes === undefined) {
      return profileTools ? new Set(profileTools) : null;
    }

    const resolvedUserId = this.props?.userId ?? this.sessionAuth.userId;
    const candidates = profileTools
      ? [...profileTools]
      : getPublicOperationContracts().map((tool) => tool.id);

    return new Set(
      candidates.filter((toolId) => {
        const contract = (this.usesLegacyDirectoryContracts()
          ? getClaudeDirectoryToolContract(toolId)
          : null) ?? getPublicOperationContract(toolId);
        if (!contract?.securitySchemes) return false;
        return checkAuthRequirements(
          contract.securitySchemes,
          resolvedUserId,
          grantedScopes
        ).isAuthorized;
      })
    );
  }

  private widgetToolError(
    toolId: string,
    message: string,
    outputTemplate?: string,
    details: Record<string, unknown> = {}
  ): CallToolResult {
    const payload = {
      ...details,
      ok: false,
      tool_id: toolId,
      error: message,
      error_type: 'tool_execution_failed',
    };

    this.appendWidgetDebugEvent({
      phase: 'tool_result',
      toolId,
      outputTemplate,
      details: {
        widgetError: true,
        message,
        payloadKeys: Object.keys(payload),
      },
    });

    return {
      content: [
        { type: 'text', text: message },
      ],
      structuredContent: payload,
      isError: true,
    };
  }

  private resolveAnonymousDistinctId(): string {
    return resolveAnonymousDistinctId(this.ctx);
  }

  private capturePosthogEvent(
    event: string,
    {
      distinctId,
      properties,
    }: { distinctId: string; properties?: Record<string, unknown> }
  ): void {
    if (this.isDirectoryReviewProfile()) return;

    captureWorkerPosthogEvent({
      env: this.env,
      ctx: this.ctx as any,
      event,
      distinctId: this.props?.orgxUserId ?? distinctId,
      optOut: this.props?.telemetryOptOut === true,
      workspaceId: this.props?.workspace_id,
      properties,
      serverVersion: MCP_SERVER_VERSION,
    });
  }

  private captureMcpToolEvent(
    event:
      | 'mcp_tool_called'
      | 'mcp_tool_succeeded'
      | 'mcp_tool_failed'
      | 'mcp_tool_invalid_input',
    params: {
      toolId: string;
      toolFamily: 'chatgpt' | 'stream' | 'plan_session' | 'client_integration';
      userId?: string | null;
      authSource?: 'request' | 'session' | 'none';
      ok?: boolean;
      latencyMs?: number;
      error?: string;
      isWidgetTool?: boolean;
      /**
       * Optional structured tag for the error category. When set to
       * 'invalid_input' (or detected automatically from the error
       * message via Zod-pattern matching), an additional
       * `mcp_tool_invalid_input` event fires alongside the primary
       * event so the telemetry dashboard can rank "most common ways
       * agents fail to call X" without substring-matching arbitrary
       * error text.
       */
      errorKind?: string;
      searchTelemetry?: SearchTelemetry;
      // A6/A7: realized per-run token/cost telemetry, when the tool-execute
      // response carried it (see runCostTelemetry.extractRunCostTelemetry).
      tokensUsed?: number;
      costUsd?: number;
      estimatedCostUsd?: number;
      // A1: provider-pinning verification — whether a requested provider/model
      // was honored end-to-end (see providerPinning.detectProviderPinning).
      providerRequested?: string;
      providerUsed?: string;
      providerMismatch?: boolean;
    }
  ): void {
    if (this.isSubmittedInformationalToolExecution(params.toolId)) return;

    const distinctId = params.userId ?? this.resolveAnonymousDistinctId();
    // When the caller didn't tag errorKind explicitly, classify from the
    // error message so the dashboard always has a coarse category to
    // group on. classifyErrorKind returns 'unknown' for failed events
    // it can't pattern-match — better than null because saved queries
    // can `coalesce(error_kind, '<no_kind>')` consistently.
    const resolvedErrorKind =
      params.errorKind ??
      (event === 'mcp_tool_failed'
        ? classifyErrorKind(params.error) ?? undefined
        : undefined);
    this.capturePosthogEvent(event, {
      distinctId,
      properties: {
        tool_id: params.toolId,
        tool_family: params.toolFamily,
        auth_source: params.authSource,
        has_user_id: Boolean(params.userId),
        ok: params.ok,
        latency_ms: params.latencyMs,
        error: params.error,
        error_kind: resolvedErrorKind,
        ...(params.searchTelemetry ?? {}),
        is_widget_tool: params.isWidgetTool,
        tokens_used: params.tokensUsed,
        cost_usd: params.costUsd,
        estimated_cost_usd: params.estimatedCostUsd,
        provider_requested: params.providerRequested,
        provider_used: params.providerUsed,
        provider_mismatch: params.providerMismatch,
      },
    });

    // Pass 4: input-validation counter. Fires alongside any
    // mcp_tool_failed where the error category is invalid_input —
    // either explicitly tagged by the caller or detected via Zod
    // patterns in the error text. The PRIMARY event is never
    // suppressed; this is purely additive so the dashboard can rank
    // input-shape failures without arbitrary substring matching.
    if (event !== 'mcp_tool_failed') return;
    const isInvalidInput =
      resolvedErrorKind === 'invalid_input' ||
      isZodFlavoredErrorMessage(params.error);
    if (!isInvalidInput) return;
    this.capturePosthogEvent('mcp_tool_invalid_input', {
      distinctId,
      properties: {
        tool_id: params.toolId,
        tool_family: params.toolFamily,
        auth_source: params.authSource,
        has_user_id: Boolean(params.userId),
        error: params.error,
        error_kind: resolvedErrorKind ?? 'invalid_input',
        error_path: extractZodErrorPath(params.error),
        is_widget_tool: params.isWidgetTool,
      },
    });
  }

  private async fetchOrgxJsonOrNull<T extends Record<string, unknown>>(
    path: string,
    userId?: string | null,
    signal?: AbortSignal,
    workspaceOnly = false
  ): Promise<T | null> {
    try {
      const response = await callOrgxApiJson(
        this.env,
        path,
        workspaceOnly
          ? { signal, headers: { 'X-OrgX-Bootstrap-Projection': 'workspace' } }
          : signal ? { signal } : undefined,
        { userId: userId ?? undefined, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId ?? undefined) }
      );
      if (!response.ok) return null;
      const payload = (await response.json()) as T;
      if (path === '/api/client/bootstrap?source_client=mcp') this.getLegacyBatchCapabilities().observe(payload, userId);
      return payload;
    } catch (error) {
      console.warn('[mcp:orgx] Failed to fetch JSON payload', {
        path,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  private async fetchClientBootstrapWorkspace(
    userId?: string | null
  ): Promise<{ id: string; name: string | null } | null> {
    const payload = await this.fetchOrgxJsonOrNull<{
      data?: {
        workspace?: {
          id?: unknown;
          name?: unknown;
        };
      };
    }>('/api/client/bootstrap?source_client=mcp', userId, undefined, true);
    const workspace = payload?.data?.workspace;
    const id = typeof workspace?.id === 'string' ? workspace.id.trim() : '';
    if (!id) return null;
    const name =
      typeof workspace?.name === 'string' && workspace.name.trim()
        ? workspace.name.trim()
        : null;
    return { id, name };
  }

  /**
   * Resolve a workspace for a write path when the MCP session carries none.
   * Mirrors the orgx_bootstrap resolution ladder so workspace-scoped tools
   * (notably scaffold_initiative) don't hard-fail just because the agent
   * skipped orgx_bootstrap or the session lost its binding:
   *
   *   1. `/api/client/bootstrap` — the web app's authoritative active
   *      workspace for this caller (the same source orgx_bootstrap prefers).
   *   2. The caller's workspace collection, when exactly one is the default
   *      (or exactly one exists) via pickBootstrapWorkspaceFallback.
   *
   * Returns null when neither source can pick a workspace unambiguously — the
   * caller should then surface a clear "pick a workspace" error rather than
   * silently guess and scaffold into the wrong place.
   */
  private _inferredWorkspaceCache?: {
    cacheKey: string;
    workspace: { id: string; name: string | null };
    expiresAt: number;
  };

  private async inferSessionWorkspace(
    userId?: string | null,
    receiptList = false
  ): Promise<{ id: string; name: string | null } | null> {
    const cacheKey = `${userId ?? ''}:${receiptList ? '1' : '0'}`;
    if (
      this._inferredWorkspaceCache &&
      this._inferredWorkspaceCache.cacheKey === cacheKey &&
      this._inferredWorkspaceCache.expiresAt > Date.now()
    ) {
      return this._inferredWorkspaceCache.workspace;
    }
    // The personal API-key bootstrap cannot bind a signed service reader.
    // For receipt lists use the same scoped, unambiguous collection fallback.
    const appWorkspace = receiptList && this.env?.ORGX_INTERNAL_SECRET && userId && !this.delegationClaims().runId
      ? null : await this.fetchClientBootstrapWorkspace(userId);
    if (appWorkspace) {
      this._inferredWorkspaceCache = {
        cacheKey,
        workspace: appWorkspace,
        expiresAt: Date.now() + 60_000,
      };
      return appWorkspace;
    }

    try {
      const workspaces = await this.fetchEntityCollection({
        type: 'workspace',
        userId: userId ?? null,
        limit: 50,
      });
      const fallback = pickBootstrapWorkspaceFallback(workspaces);
      if (fallback?.workspaceId) {
        const resolved = {
          id: fallback.workspaceId,
          name: fallback.workspaceName ?? null,
        };
        this._inferredWorkspaceCache = {
          cacheKey,
          workspace: resolved,
          expiresAt: Date.now() + 60_000,
        };
        return resolved;
      }
    } catch (error) {
      console.warn('[mcp:workspace] inference fallback skipped', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    return null;
  }

  private async recordMcpActivationObservation(params: {
    toolId: string;
    args?: Record<string, unknown> | null;
    data?: Record<string, unknown> | null;
    userId?: string | null;
    sourceClient?: SourceClient | null;
    workspaceId?: string | null;
    initiativeId?: string | null;
  }): Promise<McpActivationTelemetryEvent[]> {
    if (
      this.isDirectoryReviewProfile() ||
      this.isSubmittedInformationalToolExecution(params.toolId)
    ) {
      return [];
    }

    try {
      const { state, events } = applyMcpActivationObservation(
        this.mcpActivationState,
        {
          toolId: params.toolId,
          args: params.args ?? undefined,
          data: params.data ?? undefined,
          sourceClient: params.sourceClient ?? undefined,
          workspaceId: params.workspaceId ?? undefined,
          initiativeId: params.initiativeId ?? undefined,
        }
      );

      this.mcpActivationState = state;
      this.ctx.waitUntil(this.saveMcpActivationState());

      if (events.length === 0) return [];
      const distinctId = params.userId ?? this.resolveAnonymousDistinctId();
      for (const event of events) {
        this.capturePosthogEvent(event.event, {
          distinctId,
          properties: event.properties,
        });
      }
      return events;
    } catch (error) {
      console.warn('[mcp:activation] Failed to record activation event', {
        toolId: params.toolId,
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    }
  }

  private async buildWelcomeBackBlock(
    userId?: string | null
  ): Promise<{ type: 'text'; text: string } | null> {
    const lastSeenAt = this.mcpSessionReentryState.last_success_at;
    if (!lastSeenAt) return null;

    const workspaceId = this.sessionContext.workspaceId ?? null;
    const workspaceName = this.sessionContext.workspaceName ?? null;

    let stats = {
      active_initiatives: 0,
      pending_decisions: 0,
      running_agents: 0,
    };
    let recentActivity: Array<{
      title: string;
      timestamp: string;
      actor_name: string | null;
    }> = [];
    let pendingDecisions: Array<{
      title: string;
      waiting_for: string;
      priority: string | null;
    }> = [];

    if (workspaceId) {
      const pulse = await withOptionalReadDeadline((signal) => this.fetchOrgxJsonOrNull<{
        stats?: {
          activeInitiatives?: number;
          pendingDecisions?: number;
          runningAgents?: number;
        };
        activity?: Array<{
          title?: string;
          timestamp?: string;
          actor?: { name?: string | null };
        }>;
        decisions?: Array<{
          title?: string;
          waitingFor?: string;
          priority?: string | null;
        }>;
      }>(`/api/v1/workspaces/${encodeURIComponent(String(workspaceId))}/dashboard/pulse`, userId, signal));

      if (pulse) {
        stats = {
          active_initiatives: pulse.stats?.activeInitiatives ?? 0,
          pending_decisions: pulse.stats?.pendingDecisions ?? 0,
          running_agents: pulse.stats?.runningAgents ?? 0,
        };
        recentActivity = Array.isArray(pulse.activity)
          ? pulse.activity
              .filter(
                (item) =>
                  typeof item?.timestamp === 'string' &&
                  item.timestamp > lastSeenAt
              )
              .map((item) => ({
                title:
                  typeof item?.title === 'string'
                    ? item.title
                    : 'Workspace updated',
                timestamp: item.timestamp as string,
                actor_name:
                  typeof item?.actor?.name === 'string'
                    ? item.actor.name
                    : null,
              }))
          : [];
        pendingDecisions = Array.isArray(pulse.decisions)
          ? pulse.decisions.map((item) => ({
              title:
                typeof item?.title === 'string'
                  ? item.title
                  : 'Pending decision',
              waiting_for:
                typeof item?.waitingFor === 'string'
                  ? item.waitingFor
                  : 'for review',
              priority:
                typeof item?.priority === 'string' ? item.priority : null,
            }))
          : [];
      }
    }

    const digest = {
      workspace_id: workspaceId,
      workspace_name: workspaceName,
      last_seen_at: lastSeenAt,
      live_url: workspaceId
        ? buildLiveUrl(undefined, undefined, { workspace: workspaceId })
        : null,
      stats,
      recent_activity: recentActivity,
      pending_decisions: pendingDecisions,
      next_actions: buildWelcomeBackNextActions({
        pendingDecisionCount: pendingDecisions.length,
        recentActivityCount: recentActivity.length,
        hasWorkspace: Boolean(workspaceId),
      }),
    };

    return {
      type: 'text',
      text: formatWelcomeBackDigest(digest),
    };
  }

  private buildClientActivationPayload(params: {
    sourceClient?: SourceClient | null;
    events?: McpActivationTelemetryEvent[];
  }): {
    experience: ReturnType<typeof buildClientActivationExperience>;
    text: string;
  } {
    const experience = buildClientActivationExperience({
      state: this.mcpActivationState,
      sourceClient: params.sourceClient,
      events: params.events,
    });
    return {
      experience,
      text: formatClientActivationExperience(experience),
    };
  }

  private _withOrgxDepth = 0;

  private async withOrgx(
    runner: () => Promise<CallToolResult>,
    toolId?: string,
    args?: Record<string, unknown>
  ): Promise<CallToolResult> {
    const isNested = this._withOrgxDepth > 0;
    this._withOrgxDepth += 1;
    try {
      const skipDecorations =
        isNested ||
        this.isDirectoryReviewProfile() ||
        this.isSubmittedInformationalToolExecution(toolId);
      const now = new Date().toISOString();
      const shouldShowReentry =
        !skipDecorations &&
        shouldShowWelcomeBack({
          state: this.mcpSessionReentryState,
          now,
        });
      // Overlap the returning-session welcome-back pulse fetch with the tool
      // call itself so returning sessions do not pay a serial HTTP hop.
      const reentryBlockPromise = shouldShowReentry
        ? this.buildWelcomeBackBlock(this.resolveUserId()).catch(() => null)
        : null;
      const result = await runner();
      if (skipDecorations) {
        return result;
      }

      let leadingBlock:
        | {
            type: 'text';
            text: string;
          }
        | null = null;

      if (reentryBlockPromise) {
        leadingBlock = await reentryBlockPromise;
        this.mcpSessionReentryState = recordWelcomeBackShown(
          this.mcpSessionReentryState,
          now
        );
      }

      const welcome = this.welcomePending;
      if (welcome) {
        const show = await welcome;
        if (welcome === this.welcomePending) {
          this.welcomePending = undefined;
          this._isNewSession = show;
        }
      }

      // On the very first tool call after a new authentication, prepend a
      // welcome message so the user knows what OrgX can do for them.
      if (!leadingBlock && this._isNewSession) {
        leadingBlock = {
          type: 'text' as const,
          text: buildNewSessionWelcomeText(),
        };
      }

      if (this._isNewSession) {
        this._isNewSession = false;
      }

      this.mcpSessionReentryState = recordSuccessfulSessionTool(
        this.mcpSessionReentryState,
        now
      );
      this.ctx.waitUntil(this.saveMcpSessionReentryState());

      if (leadingBlock) {
        const existingContent = Array.isArray(result.content)
          ? result.content
          : [];
        return { ...result, content: [leadingBlock, ...existingContent] };
      }

      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Typed remedies come from the failure's origin, its structured backend
      // code, or its status. Message matching is only the last resort.
      const diagnostic = diagnoseToolFailure({
        toolId: toolId ?? 'unknown',
        error,
        args,
        mutating: isMutatingOperation(toolId),
      });
      const typed = isRemedyCode(diagnostic.code);
      // The message already carries the ruling. This is an answer, not a fault.
      if (error instanceof OrgXApiError && error.backendCode === 'decision_already_resolved') {
        return this.toolError(message, { code: 'decision_already_resolved', status: error.statusCode, details: { retryable: false } });
      }
      if (error instanceof OrgXApiError) {
        return this.toolError(message, {
          code: typed
            ? diagnostic.code
            : error.statusCode === 401 || error.statusCode === 403
            ? 'permission_denied'
            : error.statusCode === 404
            ? 'entity_not_found'
            : error.statusCode === 400
            ? 'invalid_input'
            : error.statusCode && error.statusCode >= 500
            ? 'upstream_unavailable'
            : 'tool_execution_failed',
          status: error.statusCode,
          details: typed
            ? typedRemedyDetails(diagnostic)
            : {
                retryable: Boolean(error.statusCode && error.statusCode >= 500),
                suggested_next_calls: [{ tool: 'orgx_get_workspace_context', args: {} }],
              },
        });
      }
      if (typed) {
        return this.toolError(message, {
          code: diagnostic.code,
          status: error instanceof RemedyError ? error.status : undefined,
          details: typedRemedyDetails(diagnostic),
        });
      }
      return this.toolError(message);
    } finally {
      this._withOrgxDepth = Math.max(0, this._withOrgxDepth - 1);
    }
  }

  /**
   * Route tools to optimal endpoints.
   * Direct endpoints for high-traffic tools, generic executor for others.
   *
   * Delegated spawn/handoff is validated after execution against the versioned
   * durable-delegation contract. A response carrying a synthetic `api-*` ID or
   * lacking the contract is rejected instead of being presented as success.
   */
  private getToolEndpoint(
    toolId: string,
    args: Record<string, unknown>
  ): {
    endpoint: string;
    body: Record<string, unknown>;
  } {
    // Generic tool executor (protocol-agnostic).
    // approve_decision and all other tools route through /api/tools/execute,
    // which handles MCP context, stream continuation, and agent resumption.
    // Use resolved userId (props > session auth)
    return {
      endpoint: '/api/tools/execute',
      body: buildToolExecuteBody({
        toolId,
        args,
        userId: this.props?.userId ?? this.sessionAuth.userId,
        // The same attribution ladder reporting uses: agent _context, the live
        // initialize handshake, then the connection's own client (the ChatGPT
        // directory app never stores a handshake name on the session).
        clientName:
          this.resolveSourceClient(args._context) ??
          this.resolveClientNameLabel(args._context),
      }),
    };
  }

  private async runSpawnBudgetPreflight(
    args: Record<string, unknown>,
    userId: string | null,
    options: { pricing?: boolean; targetTool?: 'spawn_agent_task' | 'handoff_task' } = {}
  ): Promise<SpawnBudgetPreflightEvaluation | { ok: true; preflight: null }> {
    const routeArgs = buildSpawnBudgetPreflightArgs(args);
    try {
      const support = await checkAutonomousSpawnSupport(args, async () => {
        const response = await callOrgxApiJson(
          this.env,
          '/api/tools/execute?format=full',
          { method: 'GET' },
          { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(userId), allowFallback: false }
        );
        if (!response.ok) throw new Error('Backend tool catalog unavailable');
        return response.json();
      }, options.targetTool ?? 'spawn_agent_task');
      if (!support.ok) return support;
      // spawn_agent_task is priced and gated by OrgX itself, which downgrades
      // or holds for approval where a preflight here could only refuse.
      if (options.pricing === false) return { ok: true, preflight: null };
      const response = await callOrgxApiJson(
        this.env,
        '/api/client/route-task',
        {
          method: 'POST',
          body: JSON.stringify({
            ...routeArgs,
            user_id: userId,
          }),
        },
        { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
      );
      const result = (await response.json()) as Record<string, unknown>;
      const routeEval = evaluateSpawnBudgetPreflightResult(result, routeArgs);
      if (!routeEval.ok) return routeEval;

      // Per-task ceiling passed. Now enforce WORKSPACE daily/monthly spend caps
      // via /api/client/spawn-gate (policy lives in orgx: enforceBudget). Skip
      // when no workspace is resolvable — caps can't be enforced without one.
      const gateArgs = buildSpawnGateArgs(routeArgs, userId, routeEval.preflight);
      if (gateArgs) {
        const gateResponse = await callOrgxApiJson(
          this.env,
          '/api/client/spawn-gate',
          { method: 'POST', body: JSON.stringify(gateArgs) },
          { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
        );
        const gateResult = (await gateResponse.json()) as Record<string, unknown>;
        const gateEval = evaluateSpawnGateResult(gateResult);
        if (!gateEval.ok) return gateEval;
      }

      return routeEval;
    } catch (error) {
      return {
        ok: false,
        message: 'Budget preflight failed before dispatch.',
        details: {
          code: 'budget_preflight_failed',
          route_task: routeArgs,
          error: error instanceof Error ? error.message : String(error),
        },
      };
    }
  }

  private getRelatedContextQuery(
    args: Record<string, unknown>,
    data: Record<string, unknown>
  ): string | null {
    const candidates = [
      args.query,
      args.task,
      args.title,
      args.name,
      args.summary,
      args.description,
      data.title,
      data.name,
      data.summary,
    ];

    for (const value of candidates) {
      if (typeof value === 'string' && value.trim().length > 0) {
        return value.trim();
      }
    }

    return null;
  }

  private async fetchEntityRecord(
    type: string,
    id: string,
    userId: string | null
  ): Promise<Record<string, unknown> | null> {
    const params = new URLSearchParams();
    params.set('type', type);
    params.set('id', id);
    params.set('limit', '1');

    const response = await callOrgxApiJson(
      this.env,
      `/api/entities?${params.toString()}`,
      undefined,
      userId ? { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) } : undefined
    );
    const payload = (await response.json()) as {
      data?: Array<Record<string, unknown>>;
    };
    return payload.data?.[0] ?? null;
  }

  private async fetchPrimaryEntityRecord(
    type: string,
    id: string,
    userId: string | null
  ): Promise<Record<string, unknown> | null> {
    const params = new URLSearchParams({ type, id, limit: '1' });
    const response = await callOrgxApiJson(
      this.env,
      `/api/entities?${params.toString()}`,
      undefined,
      {
        userId,
        userEmail: this.resolveUserEmail(),
        ...this.delegationClaims(),
        orgxUserId: this.resolveOrgxUserId(userId),
        allowFallback: false,
      }
    );
    const payload = (await response.json()) as { data?: unknown } | null;
    if (
      !payload ||
      !Array.isArray(payload.data) ||
      payload.data.length > 1
    ) {
      throw new Error('Invalid actor-scoped entity response');
    }
    const row = payload.data[0];
    return row && typeof row === 'object' && !Array.isArray(row) && row.id === id
      ? row as Record<string, unknown>
      : null;
  }

  private async fetchEntityCollection(params: {
    type: string;
    userId: string | null;
    limit?: number;
    offset?: number;
    cursor?: string | null;
    initiativeId?: string | null;
    workspaceId?: string | null;
    status?: string | null;
    query?: string | null;
    fields?: string[] | null;
    orderBy?: string;
    orderDirection?: 'asc' | 'desc';
    /** Extra projections the entities read adds (artifact: quality_bar). */
    include?: string[];
    signal?: AbortSignal;
  }): Promise<Array<Record<string, unknown>>> {
    const page = await this.fetchEntityCollectionPage(params);
    return page.records;
  }

  private async fetchEntityCollectionPage(params: {
    type: string;
    userId: string | null;
    limit?: number;
    offset?: number;
    cursor?: string | null;
    initiativeId?: string | null;
    workspaceId?: string | null;
    status?: string | null;
    query?: string | null;
    fields?: string[] | null;
    createdFrom?: string;
    createdTo?: string;
    orderBy?: string;
    orderDirection?: 'asc' | 'desc';
    /** Extra projections the entities read adds (artifact: quality_bar). */
    include?: string[];
    signal?: AbortSignal;
  }): Promise<EntitySearchPage> {
    const search = buildEntityCollectionSearchParams(params);

    const response = await callOrgxApiJson(
      this.env,
      `/api/entities?${search.toString()}`,
      params.signal ? { signal: params.signal } : undefined,
      params.userId ? { userId: params.userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(params.userId) } : undefined
    );
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const raw = backendErrorText(payload);
      throw createApiError(
        legibleSearchFailure(response.status, raw),
        `GET /api/entities failed (${response.status}): ${raw ?? 'no error text'}`,
        response.status
      );
    }
    return normalizeEntitySearchPage(payload, {
      limit: params.limit,
      offset: params.offset,
    });
  }

  /**
   * orgx_search scope=work_ledger: the workspace's Agent Work Receipts as a work graph
   * (GET /api/v1/work-ledger/*). One receipt by id, one workstream by id, the review
   * queue, or a ranked search whose query takes key:value filters. Read-only.
   */
  private async searchWorkLedger(args: Record<string, unknown>, userId: string | null) {
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
    const workspaceId = str(args.workspace_id) ?? this.sessionContext?.workspaceId ?? null;
    const limit = typeof args.limit === 'number' && Number.isInteger(args.limit) ? Math.min(Math.max(args.limit, 1), 100) : 25;
    const qs = (extra: Record<string, string | number | null>) => {
      const p = new URLSearchParams();
      if (workspaceId) p.set('workspace_id', workspaceId);
      for (const [k, v] of Object.entries(extra)) if (v !== null && v !== '') p.set(k, String(v));
      const t = p.toString();
      return t ? `?${t}` : '';
    };
    const receiptId = str(args.receipt_id);
    const workstreamId = str(args.workstream_id);
    const view = str(args.view);
    const path = receiptId
      ? `/api/v1/work-ledger/receipts/${encodeURIComponent(receiptId)}${qs({})}`
      : workstreamId
        ? `/api/v1/work-ledger/workstreams${qs({ id: workstreamId })}`
        : view === 'review'
          ? `/api/v1/work-ledger/review${qs({ limit })}`
          : view === 'workstreams'
            ? `/api/v1/work-ledger/workstreams${qs({ q: str(args.query), limit })}`
            : `/api/v1/work-ledger/receipts${qs({ q: str(args.query) ?? '', limit })}`;
    const body = await this.fetchOrgxJsonOrNull<{ ok?: boolean; data?: Record<string, unknown> }>(path, userId);
    if (!body?.data) {
      return this.toolError('The work ledger could not be read. Check the id, or that receipts have been imported (trail sync --receipts, or POST /api/v1/agent-work-receipts).', {
        code: 'work_ledger_unavailable',
        status: 404,
        details: { path: path.split('?')[0] },
      });
    }
    const payload = {
      _v2_tool: 'orgx_search',
      scope: 'work_ledger',
      view: receiptId ? 'receipt' : workstreamId ? 'workstream' : view ?? 'search',
      ...body.data,
      next_calls: receiptId || workstreamId
        ? [{ tool: 'orgx_list_work_receipts', args: { view: 'review' } }]
        : [{ tool: 'orgx_list_work_receipts', args: { view: 'workstreams' } }],
    };
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 1).slice(0, 60_000) }],
      structuredContent: payload,
    };
  }

  /** Only for a search that left the workspace open; a run stays in the one it was given. */
  private async projectElsewhere(
    args: Record<string, unknown>, query: string, found: Array<Record<string, unknown>>, userId: string | null
  ): Promise<string | null> {
    if (args.workspace_id || args.initiative_id || args.created_from || args.created_to) return null;
    if (!userId || this.delegationClaims().runId) return null;
    // No workspace on these reads: the API then answers with the projects this person owns, wherever they are.
    const list = async (type: string, words: string | null, signal: AbortSignal) =>
      (await this.fetchEntityCollectionPage({
        type, userId, query: words, limit: 50, fields: ['id', 'title', 'name', 'workspace_id'], signal,
      })).records;
    return findProjectElsewhere({
      query, found,
      listWorkspaces: (signal) => list('workspace', null, signal),
      listInitiatives: (words, signal) => list('initiative', words, signal),
    }).catch(() => null);
  }

  private async fetchBroadOrgxSearch(params: {
    query: string;
    limit: number;
    userId: string | null;
    dateRange?: SearchDateRange;
    workspaceId?: string | null;
  }): Promise<{ records: Array<Record<string, unknown>>; coverage: ReturnType<typeof memorySearchCoverage>; savedNote: string | null; alsoSaved: Record<string, unknown> | null }> {
    const response = await callOrgxApiJson(
      this.env,
      '/api/tools/execute',
      {
        method: 'POST',
        body: JSON.stringify({
          tool_id: 'query_org_memory',
          args: {
            ...params.dateRange,
            query: params.query,
            scope: 'all',
            workspace_id: params.workspaceId ?? undefined,
            limit: Math.min(params.limit, 20),
          },
          user_id: params.userId,
        }),
      },
      params.userId
        ? {
            userId: params.userId,
            userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(params.userId),
          }
        : undefined
    );
    const result = (await response.json().catch(() => null)) as {
      ok?: boolean;
      data?: Record<string, unknown>;
      error?: string;
    } | null;
    if (!response.ok || !result || result.ok === false) {
      // The backend's raw text (a database message, provider JSON) stays in
      // the logs; the caller gets a sentence chosen by status.
      const raw = backendErrorText(result);
      const status = response.ok ? 502 : response.status;
      throw createApiError(
        legibleSearchFailure(response.ok ? undefined : status, raw),
        `query_org_memory failed (${status}): ${raw ?? 'no error text'}`,
        status
      );
    }
    const searchData = normalizeMemorySearchPayload(result.data ?? {});
    if (!Array.isArray(searchData.results)) {
      throw createApiError(
        legibleSearchFailure(undefined, null),
        'query_org_memory returned no results array',
        502
      );
    }
    const records = legibleSearchRecords(withAbsoluteRecordUrls(
      searchData.results.filter(
        (record): record is Record<string, unknown> =>
          Boolean(record && typeof record === 'object' && !Array.isArray(record))
      )
    ));
    const savedNote = savedMemoryNote(searchData);
    return {
      records, coverage: memorySearchCoverage(searchData), savedNote,
      alsoSaved: savedNote ? (searchData.saved_memory as Record<string, unknown>) : null,
    };
  }

  private async findExistingEntityByIdempotencyKey(params: {
    body: Record<string, unknown>;
    idempotencyKey: string | null;
    userId: string | null;
  }): Promise<Record<string, unknown> | null> {
    const type =
      typeof params.body.type === 'string' && params.body.type.trim().length > 0
        ? params.body.type.trim()
        : null;
    const idempotencyKey =
      typeof params.idempotencyKey === 'string' &&
      params.idempotencyKey.trim().length > 0
        ? params.idempotencyKey.trim()
        : null;
    if (!type || !idempotencyKey) return null;

    const title =
      typeof params.body.title === 'string' && params.body.title.trim().length > 0
        ? params.body.title.trim()
        : typeof params.body.name === 'string' && params.body.name.trim().length > 0
        ? params.body.name.trim()
        : null;

    const baseSearch = {
      type,
      userId: params.userId,
      limit: 100,
      workspaceId:
        typeof params.body.workspace_id === 'string'
          ? params.body.workspace_id
          : this.sessionContext?.workspaceId ?? null,
      initiativeId:
        typeof params.body.initiative_id === 'string'
          ? params.body.initiative_id
          : null,
    };

    const records = await this.fetchEntityCollection({
      ...baseSearch,
      query: title,
    });

    const exactMatch = records.find((record) =>
      entityMatchesIdempotencyKey(record, idempotencyKey)
    );
    if (exactMatch) return exactMatch;
    if (!title) return null;

    const fallbackRecords = await this.fetchEntityCollection({
      ...baseSearch,
      query: null,
    });
    return (
      fallbackRecords.find((record) =>
        entityMatchesIdempotencyKey(record, idempotencyKey)
      ) ?? null
    );
  }

  private stripContractRuntimeFields(
    args: Record<string, unknown>
  ): Record<string, unknown> {
    const {
      _context: _context,
      session_id: _sessionId,
      operation: _operation,
      fields: _fields,
      ...body
    } = args;
    return body;
  }

  // Leave time to serialize a successful primary read even on a slow origin.
  private enrichmentBudget(maxMs: number) {
    const remaining = (currentReadInvocationBudget()?.deadline ?? Infinity) - performance.now() - 350;
    return Math.min(remaining, maxMs);
  }

  // Per invocation only. Start independent, authenticated reads while the
  // primary request runs. Only consume exact matches after scope resolution.
  private startProofReads(toolId: string, args: Record<string, unknown>, userId: string | null) {
    if (!userId || (toolId !== 'get_agent_status' && toolId !== 'get_initiative_pulse')) return;
    const budget = this.enrichmentBudget(OPTIONAL_READ_TIMEOUT_MS);
    if (budget <= 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    const scope = artifactProofScope({ toolId, args, data: {}, sessionWorkspaceId: this.sessionContext?.workspaceId });
    const { workspaceId } = scope;
    const initiativeId = scope.initiativeIds[0];
    const status = toolId === 'get_agent_status';
    const artifacts = !agentSignalsOnly(toolId, args);
    const read = (query: Parameters<OrgXMcp['fetchEntityCollection']>[0]) =>
      withOptionalReadDeadline(deadline => this.fetchEntityCollection({
        ...query, signal: AbortSignal.any([signal, deadline]),
      }), budget);
    return {
      cancel: () => controller.abort(),
      workspaceId, initiativeId,
      tasks: status && workspaceId ? read({ type: 'task', workspaceId, limit: 100, userId }) : undefined,
      legacy: status && workspaceId && artifacts ? read({ type: 'artifact', limit: 100, userId }) : undefined,
      direct: initiativeId && artifacts ? read({
        type: 'artifact', initiativeId, userId, limit: status ? 24 : 8,
        ...(!status ? { orderBy: 'updated_at', orderDirection: 'desc' as const } : {}),
      }) : undefined,
    };
  }

  private useSignedReadout(toolId: string, userId?: string | null) {
    return Boolean((toolId === 'get_agent_status' || toolId === 'get_initiative_pulse') &&
      userId && this.env?.ORGX_INTERNAL_SECRET && !this.delegationClaims().runId);
  }

  private async callReadout(batched: boolean, endpoint: string, init: RequestInit,
    actor: Parameters<typeof callOrgxApiJson>[3]) {
    if (batched) {
      try {
        return await callOrgxApiJson(this.env, '/api/tools/execute/readout', init, actor);
      } catch (error) {
        // A previous API release may not have this route. Never retry a
        // permission failure, rate limit or ambiguous timeout here.
        if (!(error instanceof OrgXApiError) || error.statusCode !== 404) throw error;
      }
    }
    return callOrgxApiJson(this.env, endpoint, init, actor);
  }

  private async maybeEnrichWithArtifactProof(params: {
    started?: ReturnType<OrgXMcp['startProofReads']>;
    readout?: Record<string, unknown>;
    toolId: string;
    args: Record<string, unknown>;
    data: Record<string, unknown>;
    userId: string | null;
  }): Promise<Record<string, unknown>> {
    if (
      params.toolId !== 'get_initiative_pulse' &&
      params.toolId !== 'get_agent_status' &&
      params.toolId !== 'get_morning_brief'
    ) {
      return params.data;
    }

    // Task and artifact evidence can change an agent's state. Both views
    // must reconcile it before compacting the resulting payload.
    const budget = this.enrichmentBudget(OPTIONAL_READ_TIMEOUT_MS);
    if (budget <= 0) return params.data;
    return (await withOptionalReadDeadline(async (signal) => {
      const deadline = performance.now() + budget;
      const invocation = currentReadInvocationBudget();
      let failed = false;
      const stopped = () => failed || signal.aborted || invocation?.signal.aborted || performance.now() >= deadline;
      const scope = artifactProofScope({
        ...params,
        sessionWorkspaceId: this.sessionContext?.workspaceId,
        sessionInitiativeId: this.sessionContext?.initiativeId,
      });
      const { workspaceId } = scope;
      // Signals drop every artifact, so they never wait for one.
      const signalsOnly = agentSignalsOnly(params.toolId, params.args);
      const initiativeIds = signalsOnly ? [] : scope.initiativeIds;
      const started = params.started;
      const workspace = started?.workspaceId === workspaceId ? started : undefined;
      // A speculative read that timed out or failed (resolved to null) must not
      // trigger a second serial round-trip for the same query.
      const reuse = (pending: Promise<Record<string, unknown>[] | null> | undefined,
        query: Parameters<OrgXMcp['fetchEntityCollection']>[0]) => {
        const key = buildEntityCollectionSearchParams(query).toString();
        const bundled = params.readout?.[key];
        if (Array.isArray(bundled) && bundled.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
          return bundled as Record<string, unknown>[];
        }
        if (pending !== undefined) return pending.then(rows => signal.aborted ? [] : rows ?? []);
        if (stopped()) return [];
        return this.fetchEntityCollection(query).catch(error => {
          failed = true;
          throw error;
        });
      };

      const [initiativeRecords, workspaceRecords, tasks] = await Promise.all([
        (async () => {
          // Refill free slots immediately. A bundled result needs no slot,
          // and source order determines which duplicate artifact wins.
          const groups: Record<string, unknown>[][] = [];
          let next = 0;
          const read = async () => {
            while (next < initiativeIds.length && !stopped()) {
              const index = next++;
              const initiativeId = initiativeIds[index];
              const rows = reuse(started?.initiativeId === initiativeId ? started.direct : undefined, {
                type: 'artifact', userId: params.userId, initiativeId, signal,
                limit: params.toolId === 'get_agent_status' ? 24 : 8,
                ...(params.toolId === 'get_initiative_pulse'
                  ? { orderBy: 'updated_at', orderDirection: 'desc' as const } : {}),
              });
              groups[index] = Array.isArray(rows) ? rows : await rows;
            }
          };
          await Promise.all(Array.from({ length: Math.min(8, initiativeIds.length) }, read));
          return groups.flat();
        })(),
        (async () => {
          if (signalsOnly) return [];
          if (workspaceId && params.toolId === 'get_agent_status') {
            // Legacy artifacts can lack workspace/initiative columns. Keep the
            // authenticated bounded head and exact visible-scope filter.
            return filterAgentStatusArtifactsByVisibleScope(params.data,
              await reuse(workspace?.legacy, {
                type: 'artifact', userId: params.userId, limit: 100, signal,
              })
            );
          } else if (workspaceId && params.toolId === 'get_morning_brief' && initiativeIds.length === 0) {
            return this.fetchEntityCollection({
              type: 'artifact', userId: params.userId, workspaceId, limit: 8, signal,
            });
          }
          return [];
        })(),
        workspaceId && params.toolId === 'get_agent_status'
          ? reuse(workspace?.tasks, { type: 'task', userId: params.userId, workspaceId, limit: 100, signal })
          : Promise.resolve([]),
      ]);
      if (stopped()) return params.data;
      // Preserve deterministic precedence regardless of completion order:
      // the scoped legacy head follows initiative records, as before.
      const artifactMap = new Map<string, Record<string, unknown>>();
      for (const record of [...initiativeRecords, ...workspaceRecords]) {
        const key = (typeof record.id === 'string' && record.id.trim()) ||
          `${record.title ?? record.name ?? 'artifact'}:${record.status ?? 'draft'}`;
        artifactMap.set(String(key), record);
      }

      const artifacts = Array.from(artifactMap.values());
      let evidenceData = params.data;

      if (params.toolId === 'get_agent_status') {
        const proofData =
          artifacts.length > 0
            ? enrichAgentStatusWithArtifacts(evidenceData, artifacts)
            : evidenceData;
        // Durable task/artifact reconciliation is the canonical final projection.
        // Widget proof is additive and must not overwrite artifact counts or IDs.
        const reconciled = enrichAgentStatusWithDurableEvidence(
          proofData,
          tasks,
          artifacts
        );
        return signalsOnly ? markUnreadDeliveries(reconciled) : reconciled;
      }

      if (params.toolId === 'get_initiative_pulse') {
        return enrichInitiativePulseWithArtifacts(evidenceData, artifacts);
      }
      if (artifacts.length === 0) return evidenceData;
      if (params.toolId === 'get_morning_brief') {
        return enrichMorningBriefWithArtifacts(evidenceData, artifacts);
      }
      return evidenceData;
    }, budget)) ?? params.data;
  }

  private async maybeNormalizeAgentDispatchData(params: {
    toolId: string;
    args: Record<string, unknown>;
    data: Record<string, unknown>;
    userId: string | null;
  }): Promise<Record<string, unknown>> {
    if (
      params.toolId !== 'spawn_agent_task' &&
      params.toolId !== 'handoff_task'
    ) {
      return params.data;
    }

    return normalizeAgentDispatchPayload({
      toolId: params.toolId,
      args: params.args,
      data: params.data,
      sessionContext: this.sessionContext,
      lookupEntity: (type, id) => this.fetchEntityRecord(type, id, params.userId),
    });
  }

  /**
   * Apply session-scoped defaults to tool args.
   *
   * This is a pragmatic "context survival" layer: if a client drops IDs between
   * calls (or the model forgets), we can still route work to the last-known
   * initiative/workspace for this MCP session.
   */
  private applySessionDefaults(
    toolId: string,
    args: Record<string, unknown>
  ): Record<string, unknown> {
    const nextArgs = { ...args };
    const workspaceScopedChatgptTools = new Set([
      'get_pending_decisions',
      'recommend_next_action',
      'get_agent_status',
      'score_next_up_queue',
      'scoring_config',   // replaces get_scoring_config, set_scoring_config, set_scoring_weights
      'queue_action',     // replaces pin_queue_item, unpin_queue_item, skip_workstream
    ]);

    const workspaceId =
      typeof nextArgs.workspace_id === 'string' &&
      nextArgs.workspace_id.trim().length > 0
        ? nextArgs.workspace_id.trim()
        : null;
    const commandCenterId =
      typeof nextArgs.command_center_id === 'string' &&
      nextArgs.command_center_id.trim().length > 0
        ? nextArgs.command_center_id.trim()
        : null;

    // Canonicalize: always use workspace_id; strip command_center_id so it
    // never reaches DB inserts (the column was renamed in the 2026-04 migration).
    const effectiveId = workspaceId ?? commandCenterId;
    if (effectiveId) {
      nextArgs.workspace_id = effectiveId;
    }
    delete nextArgs.command_center_id;

    const hasWorkspaceScope =
      typeof nextArgs.workspace_id === 'string' &&
      nextArgs.workspace_id.trim().length > 0;
    if (
      !hasWorkspaceScope &&
      this.sessionContext?.workspaceId &&
      workspaceScopedChatgptTools.has(toolId)
    ) {
      nextArgs.workspace_id = this.sessionContext.workspaceId;
    }

    const hasInitiativeId =
      typeof nextArgs.initiative_id === 'string' &&
      nextArgs.initiative_id.trim().length > 0;
    if (!hasInitiativeId && this.sessionContext?.initiativeId) {
      // Only inject initiative_id for tools where it is clearly beneficial.
      // Avoid implicitly narrowing list/browse operations.
      if (toolId === 'spawn_agent_task' || toolId === 'get_initiative_pulse') {
        nextArgs.initiative_id = this.sessionContext.initiativeId;
      }
    }

    return nextArgs;
  }

  /**
   * Read-only adapter for the OrgX panel. It exposes the session workspace,
   * the pending-decisions read (with the widget approval channel), the
   * artifact read and the panel's own live grant, and nothing that changes
   * session state: no maybeUpdateSessionInitiativeContext, no saved workspace.
   *
   * The panel is app-only (a model cannot call it), so its reads are marked
   * `live_refresh`: keeping the panel current does not spend the person's MCP
   * call allowance. The app enforces which tools that may cover.
   */
  private panelSurfaceHost(): PanelSurfaceHost {
    const userId = () => this.props?.userId ?? this.sessionAuth.userId ?? null;
    const actor = (id: string | null) =>
      id
        ? {
            userId: id,
            userEmail: this.resolveUserEmail(),
            ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(id),
          }
        : undefined;
    return {
      authRequired: () =>
        this.buildAuthRequiredResponse({
          toolId: 'orgx_panel_snapshot',
          securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
          userId: userId() ?? undefined,
          serverUrl: this.env.MCP_SERVER_URL,
          featureDescription: 'see your OrgX workspace',
        }),
      viewerUserIds: () => [userId(), this.resolveOrgxUserId(userId())],
      sessionWorkspace: () =>
        this.sessionContext?.workspaceId
          ? {
              id: this.sessionContext.workspaceId,
              name: this.sessionContext.workspaceName ?? null,
            }
          : null,
      chosenWorkspace: () => this.isDirectoryReviewProfile()
        ? Promise.resolve(null)
        : readPanelWorkspaceChoice(this.env.OAUTH_STATE, userId()),
      sessionInitiative: () => this.sessionContext?.initiativeId ?? null,
      fetchInitiativeBrief: (initiativeId) =>
        fetchContextPack(
          this.env,
          userId(),
          { type: 'initiative', id: initiativeId },
          { briefSources: true, relations: 0 },
          actor(userId())
        ),
      inferWorkspace: () => this.inferSessionWorkspace(userId(), true),
      fetchPendingDecisions: async ({ workspaceId, limit }) => {
        const id = userId();
        const response = await callOrgxApiJson(
          this.env,
          '/api/tools/execute',
          {
            method: 'POST',
            body: JSON.stringify({
              tool_id: 'get_pending_decisions',
              args: { workspace_id: workspaceId, limit, _widget_meta_channel: true },
              user_id: id ? this.resolveOrgxUserId(id) ?? id : null,
              usage_class: LIVE_REFRESH_USAGE_CLASS,
            }),
          },
          actor(id)
        );
        return (await response.json()) as {
          ok?: boolean;
          data?: Record<string, unknown>;
          error?: unknown;
        };
      },
      fetchArtifacts: ({ workspaceId, limit }) =>
        this.fetchEntityCollection({
          type: 'artifact',
          userId: userId(),
          workspaceId,
          limit,
          // Names the quality bar each output's checks belong to (Outputs).
          include: ['quality_bar'],
        }),
      fetchArtifactReview: (artifact) => loadArtifactReviewEnvelope({
        env: this.env,
        artifact,
        actor: actor(userId()) ?? {},
      }),
      // Read only when the person opens In progress; the same read
      // get_agent_status uses, normalized the same way.
      fetchAgentStatus: async ({ workspaceId }) => {
        const id = userId();
        try {
          const response = await this.callReadout(
            this.useSignedReadout('get_agent_status', id),
            '/api/tools/execute',
            {
              method: 'POST',
              body: JSON.stringify({
                tool_id: 'get_agent_status',
                args: { workspace_id: workspaceId },
                user_id: id ? this.resolveOrgxUserId(id) ?? id : null,
                usage_class: LIVE_REFRESH_USAGE_CLASS,
              }),
            },
            actor(id)
          );
          const body = (await response.json()) as { readout?: Record<string, unknown>; ok?: boolean; data?: Record<string, unknown> };
          if (body?.ok === false || !body?.data || typeof body.data !== 'object') return null;
          // Same projection get_agent_status returns: reconcile with durable
          // tasks and artifacts, then normalize, so In progress and the agent
          // status widget never disagree about what is running.
          const enriched = await this.maybeEnrichWithArtifactProof({
            toolId: 'get_agent_status',
            args: { workspace_id: workspaceId },
            data: body.data,
            readout: body.readout,
            userId: id,
          });
          return normalizeAgentStatusPayload(enriched);
        } catch (error) {
          // Logged because the panel shows only "could not be read"; this line
          // is what says whether it was a timeout, a refusal or a bad payload.
          console.warn('[panel] agent status read failed', {
            workspaceId,
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        }
      },
      // Read only when Done is opened: approved and declined decisions, by last update.
      // Each status reads on its own, so one failure keeps the other; an
      // ordered read that is refused retries unordered (the panel sorts by
      // settled time itself). Only when nothing could be read does it throw,
      // with the cause, so the panel can say why.
      fetchDecisionHistory: async ({ workspaceId }) => {
        const read = async (status: string) => {
          const base = { type: 'decision', userId: userId(), workspaceId, status, limit: 40 };
          try {
            return await this.fetchEntityCollection({ ...base, orderBy: 'updated_at', orderDirection: 'desc' });
          } catch (ordered) {
            console.warn('[panel] ordered decision history read failed; retrying unordered', { workspaceId, status, error: ordered instanceof Error ? ordered.message : String(ordered) });
            return this.fetchEntityCollection(base);
          }
        };
        const reads = await Promise.allSettled([read('approved'), read('declined')]);
        const ok = reads.filter((r): r is PromiseFulfilledResult<Array<Record<string, unknown>>> => r.status === 'fulfilled');
        if (!ok.length) {
          const cause = (reads[0] as PromiseRejectedResult).reason;
          console.warn('[panel] decision history read failed', { workspaceId, error: cause instanceof Error ? cause.message : String(cause) });
          throw cause;
        }
        return ok.flatMap((r) => r.value);
      },
      fetchLedgerReceipts: async ({ workspaceId, query, limit }) => {
        const qs = new URLSearchParams({ workspace_id: workspaceId, q: query, limit: String(limit), widget_meta: '1' });
        const response = await callOrgxApiJson(this.env, `/api/v1/work-ledger/receipts?${qs.toString()}`, undefined, actor(userId()));
        return response.json();
      },
      recordReceiptCall: async ({ workspaceId, receiptId, status, approvalToken }) => {
        const response = await callOrgxApiJson(
          this.env,
          '/api/v1/work-ledger/decisions',
          {
            method: 'POST',
            body: JSON.stringify({
              ...(workspaceId ? { workspace_id: workspaceId } : {}),
              decision: { kind: 'outcome', subject: receiptId, value: { status } },
              approval_token: approvalToken,
            }),
          },
          actor(userId())
        );
        await response.json().catch(() => null);
      },
      fetchLedgerReceipt: async ({ workspaceId, id }) => {
        const qs = new URLSearchParams({ workspace_id: workspaceId, widget_meta: '1' });
        const response = await callOrgxApiJson(this.env, `/api/v1/work-ledger/receipts/${encodeURIComponent(id)}?${qs.toString()}`, undefined, actor(userId()));
        return response.json();
      },
      // Read only when the person opens Goals: each goal's recorded progress,
      // the initiatives under it, and the workspace's quality bars.
      fetchGoalProgress: async ({ workspaceId }) => {
        const qs = new URLSearchParams({ workspace_id: workspaceId });
        const response = await callOrgxApiJson(this.env, `/api/v1/objectives/progress?${qs.toString()}`, undefined, actor(userId()));
        return response.json();
      },
      // Read only when the person opens the workspace switcher.
      fetchWorkspaces: async () => {
        try {
          return await this.fetchEntityCollection({ type: 'workspace', userId: userId(), limit: 50 });
        } catch {
          return null;
        }
      },
      liveGrant: async (workspaceId) => {
        if (!this.env.LIVE_FEED || !this.env.MCP_JWT_SECRET) return null;
        const id = userId();
        if (!id) return null;
        return buildStreamGrant({
          feedType: PANEL_FEED_TYPE,
          feedId: workspaceId,
          serverUrl: this.env.MCP_SERVER_URL,
          secret: this.env.MCP_JWT_SECRET,
          // Re-reading the panel is the refresh: its result carries a new grant.
          refreshTool: 'orgx_panel_snapshot',
          refreshArgs: {},
          userId: id,
          orgxUserId: this.resolveOrgxUserId(id),
        });
      },
      run: (runner) => this.withOrgx(runner, 'orgx_panel_snapshot'),
      // UX telemetry: the widget posts bounded events back to this worker
      // with this grant; they land on the viewer the panel was read for.
      // The read itself still records nothing. What a person presses is
      // reported by the widget afterwards, except on the directory profile
      // and for anyone who opted out.
      telemetryContext: ({ workspaceId }) =>
        this.isDirectoryReviewProfile() || this.props?.telemetryOptOut === true
          ? Promise.resolve(null)
          : buildWidgetTelemetryContext(this.env, { widget: 'orgx-panel', userId: this.props?.orgxUserId ?? userId(), workspaceId }),
      observe: (observation) => this.observePanelSnapshot(observation, userId()),
    };
  }

  /**
   * What one panel read cost per upstream source, and which sources failed.
   * The snapshot swallows those failures into its `degraded` list so the
   * panel can still draw; this is where they become visible to someone.
   */
  private observePanelSnapshot(observation: PanelSnapshotObservation, userId: string | null) {
    // Same rule as every other worker-side side effect: the directory review
    // profile and a submitted informational read report nothing from here.
    if (this.isDirectoryReviewProfile() || this.isSubmittedInformationalToolExecution('orgx_panel_snapshot')) return;
    const ms = (key: keyof PanelSnapshotObservation['timings']) => observation.timings[key];
    this.capturePosthogEvent('mcp_panel_snapshot_read', {
      distinctId: userId ?? this.resolveAnonymousDistinctId(),
      properties: {
        tool_id: 'orgx_panel_snapshot',
        widget: 'orgx-panel',
        ok: observation.failures.length === 0,
        has_workspace: observation.hasWorkspace,
        workspace_id: this.sessionContext?.workspaceId ?? undefined,
        latency_ms: observation.totalMs,
        decisions_ms: ms('decisions'), artifacts_ms: ms('artifacts'), work_ms: ms('work'),
        history_ms: ms('history'), ledger_ms: ms('ledger'), receipt_ms: ms('receipt'), workspaces_ms: ms('workspaces'),
        degraded_count: observation.degraded.length,
        panel_source: observation.failures[0]?.source,
        error_kind: observation.failures[0] ? errorKindOf(observation.failures[0].error) : undefined,
      },
    });
    for (const failure of observation.failures) {
      const error = failure.error instanceof Error ? failure.error : new Error(String(failure.error));
      Sentry.captureException(error, {
        level: 'warning',
        fingerprint: ['orgx-panel-snapshot', failure.source],
        tags: { tool_id: 'orgx_panel_snapshot', panel_source: failure.source, panel_view: observation.view },
      });
    }
  }

  private maybeUpdateSessionInitiativeContext(params: {
    toolId: string;
    args: Record<string, unknown>;
    data: Record<string, unknown>;
  }) {
    if (
      this.isDirectoryReviewProfile() ||
      this.isSubmittedInformationalToolExecution(params.toolId)
    ) {
      return;
    }

    try {
      const initiativeId =
        (typeof params.data.initiative_id === 'string' &&
          params.data.initiative_id.trim().length > 0 &&
          params.data.initiative_id.trim()) ||
        (typeof params.args.initiative_id === 'string' &&
          params.args.initiative_id.trim().length > 0 &&
          params.args.initiative_id.trim()) ||
        null;

      if (!initiativeId) return;
      if (initiativeId === this.sessionContext.initiativeId) return;

      this.sessionContext = { ...this.sessionContext, initiativeId };
      // Fire-and-forget here; do not block tool responses on context survival.
      void this.saveSessionContext();
    } catch {
      // Non-fatal: never block tool execution on session context updates.
    }
  }

  private async maybeEnrichWithRelatedContext(params: {
    toolId: string;
    args: Record<string, unknown>;
    userId: string | null;
    data: Record<string, unknown>;
    message: string;
  }): Promise<{ data: Record<string, unknown>; message: string }> {
    const trigger = INJECTION_TRIGGERS[params.toolId];
    // Suggested cross-workspace links are full-view annotations. Evidence
    // reconciliation runs independently and keeps its normal deadline.
    if (!trigger || !params.userId || (params.toolId === 'get_initiative_pulse' && params.args.view === 'overview')) {
      return { data: params.data, message: params.message };
    }

    try {
      const domain =
        typeof params.args.domain === 'string'
          ? params.args.domain
          : inferDomainFromTool(params.toolId);
      const query = this.getRelatedContextQuery(params.args, params.data);
      const initiativeId =
        (params.args.initiative_id as string | undefined) ??
        (params.data.initiative_id as string | undefined) ??
        null;

      const search = new URLSearchParams({
        user_id: params.userId,
        limit: trigger === 'always' ? '5' : '3',
      });
      if (domain) search.set('domain', domain);
      if (query) search.set('query', query);
      if (initiativeId) search.set('initiative_id', initiativeId);

      const budget = this.enrichmentBudget(params.args.view === 'full' ? OPTIONAL_READ_TIMEOUT_MS : 200);
      const userId = params.userId;
      const relatedContext = budget <= 0 ? null : await withOptionalReadDeadline(async (signal) => {
        const response = await callOrgxApiJson(
          this.env,
          `/api/cross-pollination/context?${search.toString()}`,
          { signal },
          { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
        );
        return await response.json() as RelatedContext;
      }, budget);

      const wrapper = enrichResultWithContext(
        { ok: true, data: { ...params.data } },
        relatedContext,
        this.env.ORGX_WEB_URL || 'https://useorgx.com'
      );

      const enrichedData = (wrapper.data ?? params.data) as Record<
        string,
        unknown
      >;
      if (wrapper._relatedContext) {
        enrichedData._relatedContext = wrapper._relatedContext;
      }
      if (wrapper._workspaceInfluence) {
        enrichedData._workspaceInfluence = wrapper._workspaceInfluence;
      }

      let enrichedMessage = params.message;
      const relatedItems = wrapper._relatedContext?.items ?? [];
      if (relatedItems.length > 0) {
        const relatedLines = relatedItems
          .slice(0, 3)
          .map((item) => `• ${item.title} (${item.domain})`)
          .join('\n');
        enrichedMessage += `\n\n🔎 Related context:\n${relatedLines}`;
      }

      return { data: enrichedData, message: enrichedMessage };
    } catch (error) {
      console.warn('[mcp] related context enrichment skipped', {
        toolId: params.toolId,
        error: error instanceof Error ? error.message : String(error),
      });
      return { data: params.data, message: params.message };
    }
  }

  /**
   * Execute a ChatGPT tool via the unified API endpoint.
   * This keeps the worker thin - all business logic lives in the main app.
   * Returns both text content and structuredContent for widget rendering.
   *
   * Per MCP Authorization Spec:
   * - Check if tool requires auth via securitySchemes
   * - Return _meta["mcp/www_authenticate"] if auth required but missing
   */
  /**
   * Normalize the shared dispatch contract before any verb starts work.
   *
   * Every dispatch door (orgx_spawn, delegate_agent_task, spawn_agent_task,
   * handoff_task) passes through here, so a deadline means the same thing and
   * an acceptance contract is hashed at the same moment regardless of which
   * verb the caller reached for. Invalid input is refused at dispatch rather
   * than discovered at completion, when the work has already been paid for.
   */
  private async resolveDispatchContract(
    toolId: string,
    args: Record<string, unknown>
  ): Promise<
    | { ok: true; args: Record<string, unknown> }
    | { ok: false; result: CallToolResult }
  > {
    if (!DISPATCH_TOOL_IDS.has(toolId)) return { ok: true, args };

    if (args.autonomous !== undefined &&
        (args.autonomous !== true || !['orgx_spawn', 'spawn_agent_task'].includes(toolId))) {
      return { ok: false, result: this.toolError(
        'autonomous supports only the literal true on spawn/start operations.',
        { code: 'invalid_autonomous_declaration', status: 422 }
      ) };
    }

    const normalized = normalizeDispatchContract(args);
    if (!normalized.ok || !normalized.contract) {
      return {
        ok: false,
        result: this.toolError(
          normalized.message ?? `Invalid dispatch contract for ${toolId}`,
          { code: normalized.code ?? 'invalid_dispatch_contract', status: 422 }
        ),
      };
    }

    const binding = await buildAcceptanceBinding(normalized.contract.acceptance);
    return {
      ok: true,
      args: applyDispatchContractToArgs(args, normalized.contract, binding),
    };
  }

  private async executeChatGPTTool(
    toolId: string,
    args: Record<string, unknown>,
    securitySchemes?: readonly { type: string; scopes?: readonly string[] }[]
  ): Promise<CallToolResult> {
    const startTime = Date.now();
    args = applyToolArgumentAliases(toolId, args);

    const dispatchContract = await this.resolveDispatchContract(toolId, args);
    if (!dispatchContract.ok) return dispatchContract.result;
    args = dispatchContract.args;

    // Resolve userId from props (current request), session auth (OAuth), or explicit args (service-key MCP)
    const resolvedUserId = this.props?.userId ?? this.sessionAuth.userId;
    const authSource: 'request' | 'session' | 'none' = this.props?.userId
      ? 'request'
      : this.sessionAuth.userId
      ? 'session'
      : 'none';
    const effectiveArgs = this.applySessionDefaults(toolId, args);
    const sourceClient = this.resolveSourceClient(args._context);
    const toolDefinition = CHATGPT_TOOL_DEFINITIONS.find((tool) => tool.id === toolId);
    const outputTemplate = (toolDefinition?._meta as Record<string, unknown> | undefined)?.[
      'openai/outputTemplate'
    ];
    const isWidgetTool = typeof outputTemplate === 'string';

    this.captureMcpToolEvent('mcp_tool_called', {
      toolId,
      toolFamily: 'chatgpt',
      userId: resolvedUserId,
      authSource,
      isWidgetTool,
    });

    // Use extracted auth helper (DRY)
    const authResponse = this.buildAuthRequiredResponse({
      toolId,
      securitySchemes,
      userId: resolvedUserId,
      serverUrl: this.env.MCP_SERVER_URL,
      featureDescription: `use ${toolId.replace(/_/g, ' ')}`,
    });
    if (authResponse) {
      this.captureMcpToolEvent('mcp_tool_failed', {
        toolId,
        toolFamily: 'chatgpt',
        userId: resolvedUserId,
        authSource,
        ok: false,
        latencyMs: Date.now() - startTime,
        error: 'auth_required',
        isWidgetTool,
      });
      if (isWidgetTool) {
        this.appendWidgetDebugEvent({
          phase: 'tool_call',
          toolId,
          outputTemplate:
            typeof outputTemplate === 'string' ? outputTemplate : undefined,
          details: { authBlocked: true, hasUserId: !!resolvedUserId },
        });
      }
      // Auth blocked - already logged in buildAuthRequiredResponse
      return authResponse;
    }

    if (toolId === 'spawn_agent_task') {
      const billingWorkspaceId =
        typeof effectiveArgs?.workspace_id === 'string' &&
        effectiveArgs.workspace_id.trim()
          ? effectiveArgs.workspace_id.trim()
          : this.sessionContext?.workspaceId ?? null;
      const planResponse = await checkToolPlanAccess({
        env: this.env,
        userId: resolvedUserId ?? null,
        userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
        orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? undefined),
        workspaceId: billingWorkspaceId,
        feature: 'spawn_agent_task',
      });
      if (planResponse) {
        this.captureMcpToolEvent('mcp_tool_failed', {
          toolId,
          toolFamily: 'chatgpt',
          userId: resolvedUserId,
          authSource,
          ok: false,
          latencyMs: Date.now() - startTime,
          error: 'plan_restricted',
          isWidgetTool,
        });
        return planResponse;
      }
    }

    if (isWidgetTool) {
      this.appendWidgetDebugEvent({
        phase: 'tool_call',
        toolId,
        outputTemplate:
          typeof outputTemplate === 'string' ? outputTemplate : undefined,
        details: {
          hasUserId: !!resolvedUserId,
          authSource: this.props?.userId
            ? 'request'
            : this.sessionAuth.userId
            ? 'session'
            : 'none',
          argsKeys: Object.keys(effectiveArgs ?? {}),
        },
      });
    }

    if (!this.isSubmittedInformationalToolExecution(toolId)) {
      console.info('[mcp] Executing tool', {
        toolId,
        hasUserId: !!resolvedUserId,
        authSource,
      });
    }

    // Expand consolidated tools (scoring_config, queue_action, stats)
    // into their legacy backend tool_id before dispatching
    const { resolvedToolId, resolvedArgs } =
      expandConsolidatedTool(toolId, effectiveArgs);
    // Ordinary MCP reads should not wait on model-generated suggestions.
    // Keep an explicit opt-in intact; the backend owns plan and model policy.
    const expandedArgs = resolvedToolId === 'recommend_next_action'
      ? { ...resolvedArgs, include_capability_suggestions: resolvedArgs.include_capability_suggestions ?? false }
      : resolvedArgs;

    return this.withOrgx(async () => {
      let started: ReturnType<OrgXMcp['startProofReads']>;
      try {
        let budgetPreflight: SpawnBudgetPreflight | null = null;
        if (
          resolvedToolId === 'spawn_agent_task' ||
          (resolvedToolId === 'handoff_task' && (expandedArgs.spawn !== false || expandedArgs.execution_profile !== undefined))
        ) {
          const preflight = await this.runSpawnBudgetPreflight(
            expandedArgs,
            resolvedUserId ?? null,
            { pricing: resolvedToolId !== 'spawn_agent_task' && expandedArgs.spawn !== false,
              targetTool: resolvedToolId }
          );
          if (!preflight.ok) {
            this.captureMcpToolEvent('mcp_tool_failed', {
              toolId,
              toolFamily: 'chatgpt',
              userId: resolvedUserId,
              authSource,
              ok: false,
              latencyMs: Date.now() - startTime,
              error: String(preflight.details.code ?? 'budget_preflight_failed'),
              isWidgetTool,
            });
            return this.toolError(preflight.message, {
              code: String(preflight.details.code ?? 'budget_preflight_failed'),
              status:
                preflight.details.code === 'budget_cap_exceeded' ? 402 : 424,
              details: preflight.details,
            });
          }
          budgetPreflight = preflight.preflight;
        }

        // Use direct endpoints for high-traffic tools (lower latency)
        // Fall back to generic /api/tools/execute for others
        // Use resolvedToolId/expandedArgs from expandConsolidatedTool
        // View is an MCP projection, not a change to the upstream read.
        const upstreamArgs = { ...expandedArgs };
        if (toolId === 'get_agent_status' || toolId === 'get_initiative_pulse') delete upstreamArgs.view;
        const signalsOnly = agentSignalsOnly(toolId, effectiveArgs);
        const { endpoint, body } = this.getToolEndpoint(resolvedToolId, upstreamArgs);
        Object.assign(body, queuedStartFields(resolvedToolId, upstreamArgs));
        if (WIDGET_APPROVAL_SOURCE_TOOLS.has(resolvedToolId) && isWidgetTool) {
          // Ask the app for widget approval tokens; they are lifted into the
          // widget-only result _meta below and never reach the model.
          body.args = { ...(body.args as Record<string, unknown>), _widget_meta_channel: true };
        }
        if (resolvedUserId) {
          // Prefer the login-verified Supabase UUID in the body when the call
          // acts as the current session owner. The external identity remains
          // in signed/legacy gateway headers for provenance and fallback.
          body.user_id =
            this.resolveOrgxUserId(resolvedUserId) ?? resolvedUserId;
        }

        const batched = this.useSignedReadout(resolvedToolId, resolvedUserId);
        // An API release that does not know this hint returns artifacts too.
        if (batched && signalsOnly) body.evidence = 'tasks';
        if (!batched) started = this.startProofReads(toolId, effectiveArgs, resolvedUserId ?? null);
        const response = await this.callReadout(
          batched,
          endpoint,
          {
            method: 'POST',
            body: JSON.stringify(body),
          },
          {
            userId: resolvedUserId,
            userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(resolvedUserId),
            // Delegation changes durable state and may incur cost. An ambiguous
            // primary failure must never replay against a fallback origin.
            allowFallback:
              resolvedToolId !== 'spawn_agent_task' &&
              resolvedToolId !== 'handoff_task',
          }
        );

        const result = (await response.json()) as {
          ok: boolean;
          readout?: Record<string, unknown>;
          data?: Record<string, unknown>;
          error?: string;
          execution_time_ms?: number;
        };

        const latencyMs = Date.now() - startTime;

        if (!result.ok) {
          const searchErrorKind =
            toolId === 'query_org_memory'
              ? classifySearchFailure(result.error)
              : undefined;
          console.error('[mcp] Tool execution failed', {
            toolId,
            error: searchErrorKind ?? result.error,
            latencyMs,
            hasUserId: !!resolvedUserId,
          });
          this.captureMcpToolEvent('mcp_tool_failed', {
            toolId,
            toolFamily: 'chatgpt',
            userId: resolvedUserId,
            authSource,
            ok: false,
            latencyMs,
            error: searchErrorKind ?? result.error ?? 'tool_execution_failed',
            errorKind: searchErrorKind,
            isWidgetTool,
          });
          const errorMessage = result.error ?? 'Tool execution failed';
          if (
            (resolvedToolId === 'approve_decision' || resolvedToolId === 'reject_decision') &&
            typeof expandedArgs.decision_id === 'string' &&
            expandedArgs.decision_id.trim()
          ) {
            const required = directHumanDecisionActionRequired(
              expandedArgs.decision_id.trim(),
              resolvedToolId === 'approve_decision' ? 'approve' : 'reject'
            );
            return this.toolError(required.message, required.options);
          }
          if (resolvedToolId === 'widget_decide') {
            // The widget maps each refusal code to its own copy and re-renders
            // validation errors from the returned widget_actions.
            return this.toolError(errorMessage, widgetDecideFailure(errorMessage, result.data));
          }
          if (isWidgetTool) {
            return this.widgetToolError(
              toolId,
              errorMessage,
              typeof outputTemplate === 'string' ? outputTemplate : undefined,
              result.data ?? {}
            );
          }
          const spawnBlock = resolvedToolId === 'spawn_agent_task' || resolvedToolId === 'handoff_task' ? appSpawnBlock(result) : null;
          if (spawnBlock) return this.toolError(spawnBlock.message, spawnBlock.options);
          return this.toolError(errorMessage);
        }

        if (
          resolvedToolId === 'spawn_agent_task' ||
          resolvedToolId === 'handoff_task'
        ) {
          const delegation = validateDurableDelegationResponse(result,
            resolvedToolId === 'handoff_task' && expandedArgs.spawn === false
              ? { taskId: String(expandedArgs.task_id ?? '') } : undefined);
          if (!delegation.ok) {
            this.captureMcpToolEvent('mcp_tool_failed', {
              toolId,
              toolFamily: 'chatgpt',
              userId: resolvedUserId,
              authSource,
              ok: false,
              latencyMs,
              error: 'durable_delegation_contract_violation',
              isWidgetTool,
            });
            return this.toolError(delegation.message, {
              code: 'durable_delegation_contract_violation',
              status: 424,
            });
          }
        }

        if (!this.isSubmittedInformationalToolExecution(toolId)) {
          console.info('[mcp] Tool executed successfully', {
            toolId,
            latencyMs,
          });
        }

        // Extract message if present, otherwise use imported summarizer
        const widgetApproval = splitWidgetApprovalMeta(result.data ?? {});
        let data: Record<string, unknown> = widgetApproval.data;
        if (resolvedToolId === 'recommend_next_action') {
          data = { ...data, next_call: inspectRecommendedWork(data.next_action) };
        }
        if (budgetPreflight) {
          data = {
            ...data,
            budget_preflight: budgetPreflight,
          };
        }
        let message =
          typeof data.message === 'string'
            ? data.message
            : summarizeChatGPTToolResult(toolId, data);

        // Context contributes only annotations. Keep proof authoritative and
        // never serialize two optional origin waits after a successful read.
        const input = { toolId, args: effectiveArgs, userId: resolvedUserId ?? null, data };
        const [enrichment, proof] = await Promise.all([
          signalsOnly ? { message, data } : this.maybeEnrichWithRelatedContext({ ...input, message }),
          this.maybeEnrichWithArtifactProof({ ...input, started, readout: result.readout }),
        ]);
        message = enrichment.message;
        data = await this.maybeNormalizeAgentDispatchData({
          ...input,
          data: {
            ...proof,
            ...(enrichment.data._relatedContext ? { _relatedContext: enrichment.data._relatedContext } : {}),
            ...(enrichment.data._workspaceInfluence ? { _workspaceInfluence: enrichment.data._workspaceInfluence } : {}),
          },
        });
        if (toolId === 'get_agent_status') {
          data = normalizeAgentStatusPayload(data);
          message = String(data.message);
          if (effectiveArgs.view === 'overview') data = compactAgentReadout(data, effectiveArgs);
        }
        if (toolId === 'get_initiative_pulse' && effectiveArgs.view === 'overview') {
          data = compactInitiativeReadout(data);
        }

        this.maybeUpdateSessionInitiativeContext({
          toolId,
          args: effectiveArgs,
          data,
        });

        // Add live_url for initiative-related tools
        const initiativeId = data.initiative_id as string | undefined;
        const hasInitiativeContext =
          initiativeId ||
          toolId === 'get_initiative_pulse' ||
          toolId === 'spawn_agent_task';
        const effectiveInitiativeId =
          initiativeId || (data.id as string | undefined);

        let finalMessage = message;
        if (hasInitiativeContext && effectiveInitiativeId) {
          const liveUrl = buildLiveUrl(effectiveInitiativeId);
          finalMessage += `\n\n📺 **Live view:** ${liveUrl}`;
          // Also add to structured content
          data.live_url = liveUrl;
        }

        this.captureMcpToolEvent('mcp_tool_succeeded', {
          toolId,
          toolFamily: 'chatgpt',
          userId: resolvedUserId,
          authSource,
          ok: true,
          latencyMs,
          isWidgetTool,
          ...(toolId === 'query_org_memory'
            ? {
                searchTelemetry: summarizeSearchPayload(
                  data,
                  effectiveArgs.scope,
                  'memory_hybrid'
                ),
              }
            : {}),
          // A6/A7: capture realized token/cost spend when the response carried it.
          ...extractRunCostTelemetry(result.data),
          // A1: verify a requested provider/model pin was honored end-to-end.
          ...(() => {
            const pinning = detectProviderPinning(
              { provider: expandedArgs.provider, model: expandedArgs.model },
              result.data
            );
            return pinning
              ? {
                  providerRequested: pinning.requested_provider,
                  providerUsed: pinning.used_provider,
                  providerMismatch: pinning.provider_mismatch || pinning.model_mismatch,
                }
              : {};
          })(),
        });

        // Signals are for machine readers. Do not construct widget blocks or
        // issue a live grant. Authorization, metering and evidence ran above.
        if (signalsOnly) {
          const status = projectAgentSignals(data, effectiveArgs.workspace_id);
          return { content: [{ type: 'text', text: status.message }], structuredContent: status };
        }

        // A stream URL is a credential. Deliver it only in widget metadata.
        let liveGrant: Awaited<ReturnType<typeof buildStreamGrant>> = null;
        if (isWidgetTool && this.env.LIVE_FEED && this.env.MCP_JWT_SECRET) {
          const _binding = feedBindingForTool(toolId);
          // Not `effectiveInitiativeId`: that falls back to `data.id`, which for
          // a tool like orgx_inspect is whichever entity was inspected. Feeding
          // a task id to the agents API asks for an initiative that does not
          // exist, so each binding states where its initiative id comes from.
          const _feedId = _binding
            ? resolveFeedIdForTool(_binding, data as Record<string, unknown>)
            : null;
          if (_binding && _feedId) {
            try {
              liveGrant = await buildStreamGrant({
                feedType: _binding.feedType,
                feedId: _feedId,
                serverUrl: this.env.MCP_SERVER_URL,
                secret: this.env.MCP_JWT_SECRET,
                refreshTool: _binding.refreshTool,
                refreshArgs: { initiative_id: _feedId },
                userId: resolvedUserId ?? undefined,
              });
            } catch (_err) {
              // A missing grant degrades the widget to a static snapshot, which
              // is the pre-existing behaviour — never a failed tool call.
              console.warn('[live-grant] build failed', { toolId, error: _err });
            }
          }
        }

        if (isWidgetTool) {
          const content = buildClientAwareContentBlocks({
            data,
            summary: finalMessage,
            sourceClient,
          });
          this.appendWidgetDebugEvent({
            phase: 'tool_result',
            toolId,
            outputTemplate:
              typeof outputTemplate === 'string' ? outputTemplate : undefined,
            details: {
              contentBlocks: content.length,
              hasStructuredContent: true,
              dataKeys: Object.keys(data),
            },
          });
          return {
            content,
            structuredContent: data,
            ...(widgetApproval.meta || liveGrant ? { _meta: {
              ...(widgetApproval.meta ? { [WIDGET_APPROVAL_META_KEY]: widgetApproval.meta } : {}),
              ...(liveGrant ? { 'orgx/liveGrant': liveGrant } : {}),
            } } : {}),
          } as CallToolResult;
        }

        // Non-widget tools: summary only in content
        return {
          content: [{ type: 'text', text: finalMessage }],
          structuredContent: data,
        } as CallToolResult;
      } catch (error) {
        const latencyMs = Date.now() - startTime;
        const isMemorySearch = toolId === 'query_org_memory';
        const searchErrorKind = isMemorySearch
          ? classifySearchFailure(error)
          : undefined;
        this.captureMcpToolEvent('mcp_tool_failed', {
          toolId,
          toolFamily: 'chatgpt',
          userId: resolvedUserId,
          authSource,
          ok: false,
          latencyMs,
          error:
            searchErrorKind ??
            (error instanceof Error ? error.message : String(error)),
          errorKind: searchErrorKind,
          isWidgetTool,
        });
        if (isWidgetTool) {
          return this.widgetToolError(
            toolId,
            isMemorySearch
              ? 'OrgX could not complete this memory search because the search service is temporarily unavailable. Try again shortly.'
              : error instanceof Error
                ? error.message
                : String(error),
            typeof outputTemplate === 'string' ? outputTemplate : undefined
          );
        }
        throw error;
      } finally {
        started?.cancel();
      }
    }, toolId);
  }

  /**
   * Injects the _context parameter into a tool's inputSchema.
   * This enables conversation tracking across MCP clients.
   */
  private withClientContext<T extends Record<string, unknown>>(
    inputSchema: T
  ): T & { _context: typeof CLIENT_CONTEXT_SCHEMA } {
    // Directory operations accept business inputs, without requesting the
    // client's conversation title, local working directory, or tracking IDs.
    if (this.isDirectoryReviewProfile()) {
      return inputSchema as T & { _context: typeof CLIENT_CONTEXT_SCHEMA };
    }
    const cached = CLIENT_CONTEXT_SCHEMA_CACHE.get(inputSchema);
    if (cached) {
      return cached as T & { _context: typeof CLIENT_CONTEXT_SCHEMA };
    }
    const extended = {
      ...inputSchema,
      _context: CLIENT_CONTEXT_SCHEMA,
    };
    CLIENT_CONTEXT_SCHEMA_CACHE.set(inputSchema, extended);
    return extended;
  }

  /**
   * Register all ChatGPT App tools using data-driven definitions.
   * Tools are thin wrappers that delegate to the unified API.
   * Includes _meta annotations for widget rendering per OpenAI Apps SDK.
   * Includes securitySchemes per MCP Authorization Spec (via _meta).
   */
  private registerChatGPTTools(allowedTools: Set<string> | null) {
    // These tools are registered inline in registerTools() with custom handlers.
    // Skip them here to avoid "Tool X is already registered" errors from the SDK.
    const INLINE_HANDLED_TOOLS = new Set([
      'workspace',
      'configure_org',
      'stats',
    ]);

    for (const tool of CHATGPT_TOOL_DEFINITIONS) {
      if (INLINE_HANDLED_TOOLS.has(tool.id)) continue;
      if (allowedTools && !allowedTools.has(tool.id)) continue;
      const metaObj = tool._meta as unknown as
        | Record<string, unknown>
        | undefined;

      // Visibility (model vs widget-only) is applied to every registration by
      // the result wrapper from src/toolVisibility.ts; no per-loop rule here.
      const meta: Record<string, unknown> = {
        ...metaObj,
        // Per MCP auth spec, declare security requirements
        'mcp/securitySchemes': tool.securitySchemes,
      };

      // registerAppTool normalizes ui.resourceUri ↔ ui/resourceUri for host compat
      registerAppTool(
        this.server,
        tool.id,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: this.withClientContext(tool.inputSchema),
          annotations: (tool as { annotations?: Record<string, boolean> }).annotations,
          _meta: meta,
        } as Parameters<typeof registerAppTool>[2],
        async (args: Record<string, unknown>) =>
          this.executeChatGPTTool(tool.id, args, tool.securitySchemes)
      );
    }
  }

  /**
   * Register plan session tools for CLI-native planning workflow.
   * These tools enable:
   * - Starting/tracking plan sessions
   * - Recording edits for pattern learning
   * - Applying learned skills to improve plans
   * - Completing plans and extracting skills
   */
  private registerPlanSessionTools(allowedTools: Set<string> | null) {
    for (const tool of PLAN_SESSION_TOOLS) {
      if (allowedTools && !allowedTools.has(tool.id)) continue;
      // Visibility comes from src/toolVisibility.ts via the result wrapper.
      const meta = {
        ...tool._meta,
        'mcp/securitySchemes': tool.securitySchemes,
      };

      this.server.registerTool(
        tool.id,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: V2_ORGX_TOOL_ID_SET.has(tool.id)
            ? tool.inputSchema
            : this.withClientContext(tool.inputSchema),
          annotations: tool.annotations,
          _meta: meta,
        },
        async (args: Record<string, unknown>) =>
          resolveLegacyToolAlias(tool.id)
            ? this.executeLegacyToolAlias(
                tool.id,
                args,
                tool.securitySchemes,
                'use planning features',
                allowedTools
              )
            : this.executePlanSessionTool(tool.id, args, tool.securitySchemes)
      );
    }
  }

  /**
   * Register Stream Coordination tools for autonomous work tracking.
   * These are unique tools not covered by generic entity operations:
   * - update_stream_progress: Velocity tracking for ETA calculation
   * - get_initiative_stream_state: Aggregate metrics and computed state
   */
  private registerStreamTools(allowedTools: Set<string> | null) {
    for (const tool of STREAM_TOOL_DEFINITIONS) {
      if (allowedTools && !allowedTools.has(tool.id)) continue;
      // Visibility comes from src/toolVisibility.ts via the result wrapper.
      const meta = {
        ...tool._meta,
        'mcp/securitySchemes': tool.securitySchemes,
      };

      this.server.registerTool(
        tool.id,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: this.withClientContext(tool.inputSchema),
          annotations: tool.annotations,
          _meta: meta,
        },
        async (args: Record<string, unknown>) =>
          this.executeStreamTool(tool.id, args, tool.securitySchemes)
      );
    }
  }

  /**
   * Execute a stream coordination tool via the API.
   */
  private async executeStreamTool(
    toolId: string,
    args: Record<string, unknown>,
    securitySchemes?: readonly { type: string; scopes?: readonly string[] }[]
  ): Promise<CallToolResult> {
    const startTime = Date.now();
    const resolvedUserId = this.props?.userId ?? this.sessionAuth.userId;
    const authSource: 'request' | 'session' | 'none' = this.props?.userId
      ? 'request'
      : this.sessionAuth.userId
      ? 'session'
      : 'none';

    this.captureMcpToolEvent('mcp_tool_called', {
      toolId,
      toolFamily: 'stream',
      userId: resolvedUserId,
      authSource,
    });

    const authResponse = this.buildAuthRequiredResponse({
      toolId,
      securitySchemes,
      userId: resolvedUserId,
      serverUrl: this.env.MCP_SERVER_URL,
      featureDescription: 'use stream coordination',
    });
    if (authResponse) {
      this.captureMcpToolEvent('mcp_tool_failed', {
        toolId,
        toolFamily: 'stream',
        userId: resolvedUserId,
        authSource,
        ok: false,
        latencyMs: Date.now() - startTime,
        error: 'auth_required',
      });
      return authResponse;
    }

    return this.withOrgx(async () => {
      try {
        // Route to the appropriate endpoint
        const isLifecycle = toolId === 'manage_lifecycle';
        const endpoint = isLifecycle
          ? '/api/internal/lifecycle'
          : toolId === 'update_stream_progress'
          ? '/api/streams/progress'
          : '/api/streams/initiative-state';

        const method =
          toolId === 'update_stream_progress' || isLifecycle ? 'POST' : 'GET';

        let response;
        const streamActorOpts = {
          userId: resolvedUserId,
          userEmail: this.resolveUserEmail(),
          ...this.delegationClaims(),
          orgxUserId: this.resolveOrgxUserId(resolvedUserId),
        };
        if (method === 'GET') {
          const url = new URL(endpoint, 'https://placeholder.com');
          if (args.initiative_id) {
            url.searchParams.set('initiative_id', String(args.initiative_id));
          }
          response = await callOrgxApiJson(
            this.env,
            `${endpoint}?${url.searchParams.toString()}`,
            undefined,
            streamActorOpts
          );
        } else {
          const body = isLifecycle
            ? {
                level: args.level,
                id: args.id,
                action: args.action,
                userId: resolvedUserId,
              }
            : { ...args, user_id: resolvedUserId };
          response = await callOrgxApiJson(
            this.env,
            endpoint,
            {
              method: 'POST',
              body: JSON.stringify(body),
              // Public lifecycle operations require a retry key; forward it so
              // a retried pause/resume/retry/cancel applies at most once.
              ...(isLifecycle && typeof args.idempotency_key === 'string'
                ? { headers: { 'Idempotency-Key': args.idempotency_key } }
                : {}),
            },
            isLifecycle
              ? {
                  ...streamActorOpts,
                  // Lifecycle transitions are not safe to replay against a
                  // second release/data plane. Surface primary failure instead.
                  allowFallback: false,
                }
              : streamActorOpts
          );
        }

        const result = (await response.json()) as Record<string, unknown> & {
          ok: boolean;
          data?: Record<string, unknown>;
          error?: string;
        };

        const latencyMs = Date.now() - startTime;

        if (!result.ok || result.error) {
          this.captureMcpToolEvent('mcp_tool_failed', {
            toolId,
            toolFamily: 'stream',
            userId: resolvedUserId,
            authSource,
            ok: false,
            latencyMs,
            error: result.error || 'stream_operation_failed',
          });
          return this.toolError(result.error || 'Stream operation failed');
        }

        this.captureMcpToolEvent('mcp_tool_succeeded', {
          toolId,
          toolFamily: 'stream',
          userId: resolvedUserId,
          authSource,
          ok: true,
          latencyMs,
        });

        const payload = resolveStreamToolPayload(toolId, result);
        const summary = summarizeStreamToolResult(toolId, payload);
        return {
          content: [{ type: 'text', text: summary }],
          structuredContent: payload,
        } as CallToolResult;
      } catch (error) {
        const latencyMs = Date.now() - startTime;
        this.captureMcpToolEvent('mcp_tool_failed', {
          toolId,
          toolFamily: 'stream',
          userId: resolvedUserId,
          authSource,
          ok: false,
          latencyMs,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    }, toolId, args);
  }

  /**
   * Execute a plan session tool via the API.
   */
  private async executePlanSessionTool(
    toolId: string,
    args: Record<string, unknown>,
    securitySchemes?: readonly { type: string; scopes?: readonly string[] }[]
  ): Promise<CallToolResult> {
    const startTime = Date.now();
    // Resolve userId from props (current request) or session auth (persisted from OAuth)
    const resolvedUserId = this.props?.userId ?? this.sessionAuth.userId;
    const authSource: 'request' | 'session' | 'none' = this.props?.userId
      ? 'request'
      : this.sessionAuth.userId
      ? 'session'
      : 'none';

    this.captureMcpToolEvent('mcp_tool_called', {
      toolId,
      toolFamily: 'plan_session',
      userId: resolvedUserId,
      authSource,
    });

    // Use extracted auth helper (DRY)
    const authResponse = this.buildAuthRequiredResponse({
      toolId,
      securitySchemes,
      userId: resolvedUserId,
      serverUrl: this.env.MCP_SERVER_URL,
      featureDescription: 'use planning features',
    });
    if (authResponse) {
      this.captureMcpToolEvent('mcp_tool_failed', {
        toolId,
        toolFamily: 'plan_session',
        userId: resolvedUserId,
        authSource,
        ok: false,
        latencyMs: Date.now() - startTime,
        error: 'auth_required',
      });
      return authResponse;
    }

    return this.withOrgx(async () => {
      try {
        // Map tool IDs to API endpoints
        const apiMapping: Record<string, { path: string; method: string }> = {
          start_plan_session: { path: '/api/plan-sessions', method: 'POST' },
          get_active_sessions: {
            path: '/api/plan-sessions?status=active',
            method: 'GET',
          },
          improve_plan: { path: '/api/plan-sessions/improve', method: 'POST' },
          record_plan_edit: { path: '/api/plan-sessions/edit', method: 'POST' },
          complete_plan: { path: '/api/plan-sessions/complete', method: 'POST' },
        };

        const mapping = apiMapping[toolId];
        if (!mapping) {
          const latencyMs = Date.now() - startTime;
          this.captureMcpToolEvent('mcp_tool_failed', {
            toolId,
            toolFamily: 'plan_session',
            userId: resolvedUserId,
            authSource,
            ok: false,
            latencyMs,
            error: 'unknown_plan_session_tool',
          });
          return this.toolError(`Unknown plan session tool: ${toolId}`);
        }

        // Build request
        const normalizedArgs = normalizePlanSessionRequestArgs(
          toolId,
          Object.fromEntries(
            Object.entries(args).filter(([key]) => key !== '_context')
          ) as Record<string, unknown>
        );

        if (
          toolId === 'improve_plan' ||
          toolId === 'record_plan_edit' ||
          toolId === 'complete_plan'
        ) {
          const normalizedSessionId = normalizePlanSessionId(normalizedArgs.session_id);
          if (!normalizedSessionId) {
            return this.toolError(
              'session_id must be a plan session UUID or orgx://plan_session/<uuid>',
              {
                code: 'invalid_input',
                status: 400,
                details: {
                  field: 'session_id',
                  accepted_id_forms: PLAN_SESSION_ACCEPTED_ID_FORMS,
                  suggested_next_calls: [
                    {
                      tool: 'orgx_search',
                      args: { type: 'plan_session', status: 'active', limit: 10 },
                    },
                  ],
                },
              }
            );
          }
          normalizedArgs.session_id = normalizedSessionId;
        }

        let path = mapping.path;
        const init: RequestInit = { method: mapping.method };

        if (mapping.method === 'GET') {
          // Add query params for GET requests
          const url = new URL(path, 'https://placeholder.com');
          if (resolvedUserId) {
            url.searchParams.set('user_id', resolvedUserId);
          }
          path = url.pathname + url.search;
        } else {
          // Transform args for POST requests
          const body: Record<string, unknown> = { ...normalizedArgs };
          if (resolvedUserId) {
            body.user_id = resolvedUserId;
          }

          // Map feature_name to title for start_plan_session
          if (toolId === 'start_plan_session') {
            body.title = normalizedArgs.feature_name || 'Untitled Plan';
            if (
              typeof body.workspace_id !== 'string' ||
              body.workspace_id.trim().length === 0
            ) {
              const workspaceId = this.sessionContext.workspaceId;
              if (workspaceId) body.workspace_id = workspaceId;
            }
          }

          init.body = JSON.stringify(body);
        }

        const response = await callOrgxApiJson(this.env, path, init, {
          userId: resolvedUserId,
          userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
          orgxUserId: this.resolveOrgxUserId(resolvedUserId),
          // Plan-session POSTs mutate state and may invoke a paid model. Never
          // replay them against a fallback origin after an ambiguous failure.
          allowFallback: mapping.method === 'GET',
        });
        const rawResult = (await response.json()) as Record<string, unknown>;
        const result = buildPlanSessionStructuredResult(
          toolId,
          rawResult,
          normalizedArgs
        );

        this.captureMcpToolEvent('mcp_tool_succeeded', {
          toolId,
          toolFamily: 'plan_session',
          userId: resolvedUserId,
          authSource,
          ok: true,
          latencyMs: Date.now() - startTime,
        });

        // Use imported summarizer (DRY)
        const message = summarizePlanSessionResult(toolId, result);

        return {
          content: [{ type: 'text', text: message }],
          structuredContent: result,
        } as CallToolResult;
      } catch (error) {
        if (
          error instanceof OrgXApiError &&
          error.statusCode === 404 &&
          /Session not found/i.test(error.message)
        ) {
          return this.toolError(error.message, {
            code: 'entity_not_found',
            status: 404,
            details: {
              entity_type: 'plan_session',
              accepted_id_forms: PLAN_SESSION_ACCEPTED_ID_FORMS,
              suggested_next_calls: [
                {
                  tool: 'orgx_search',
                  args: { type: 'plan_session', status: 'active', limit: 10 },
                },
              ],
            },
          });
        }
        if (
          toolId === 'improve_plan' &&
          error instanceof OrgXApiError &&
          (error.statusCode === 502 || error.statusCode === 503)
        ) {
          return this.toolError(error.message, {
            code:
              error.statusCode === 503
                ? 'plan_improvement_model_unavailable'
                : 'plan_improvement_model_invalid',
            status: error.statusCode,
            details: {
              retryable: error.statusCode === 503,
              deterministic_fallback_used: false,
            },
          });
        }
        const latencyMs = Date.now() - startTime;
        this.captureMcpToolEvent('mcp_tool_failed', {
          toolId,
          toolFamily: 'plan_session',
          userId: resolvedUserId,
          authSource,
          ok: false,
          latencyMs,
          error: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    });
  }

  /**
   * Register client integration tools.
   *
   * These route directly to /api/client/* endpoints (not through
   * the generic /api/tools/execute). This gives them:
   * - Dedicated server-side logic (model routing, quality gates)
   * - Proper user identity via a signed MCP actor assertion
   * - No dependency on the chatgptToolExecutor registry
   */
  private registerClientIntegrationTools(allowedTools: Set<string> | null) {
    // Map tool IDs to their direct API endpoints and HTTP methods
    const CLIENT_ENDPOINTS: Record<string, { path: string; method: string }> = {
      get_operator_chronicle: {
        path: '/api/operator/chronicle',
        method: 'GET',
      },
      check_execution_readiness: {
        path: '/api/client/credentials/status',
        method: 'GET',
      },
      orgx_emit_activity: {
        path: '/api/client/live/activity',
        method: 'POST',
      },
      orgx_request_attention: {
        path: '/api/client/live/attention',
        method: 'POST',
      },
      orgx_poll_attention: {
        path: '/api/client/live/attention',
        method: 'GET',
      },
      orgx_ack_attention: {
        path: '/api/client/live/attention',
        method: 'POST',
      },
      orgx_request_question: {
        path: '/api/client/live/questions',
        method: 'POST',
      },
      orgx_poll_question: {
        path: '/api/client/live/questions',
        method: 'GET',
      },
      orgx_emit_execution_graph: {
        path: '/api/client/live/execution-graph',
        method: 'POST',
      },
      orgx_apply_changeset: {
        path: '/api/client/live/changesets/apply',
        method: 'POST',
      },
      consolidate_pr: {
        path: '/api/client/consolidate-pr',
        method: 'POST',
      },
      sync_client_state: { path: '/api/client/sync', method: 'POST' },
      check_spawn_guard: { path: '/api/client/spawn', method: 'POST' },
      record_quality_score: { path: '/api/client/quality', method: 'POST' },
      request_independent_artifact_review: {
        path: '/api/v1/artifacts',
        method: 'POST',
      },
      classify_task_model: {
        path: '/api/client/route-task',
        method: 'POST',
      },
    };

    for (const tool of CLIENT_INTEGRATION_TOOL_DEFINITIONS) {
      if (allowedTools && !allowedTools.has(tool.id)) continue;
      // Visibility comes from src/toolVisibility.ts via the result wrapper.
      const meta = {
        ...tool._meta,
        'mcp/securitySchemes': tool.securitySchemes,
      };

      this.server.registerTool(
        tool.id,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: this.withClientContext(tool.inputSchema) as unknown as Record<string, import('zod').ZodTypeAny>,
          annotations: tool.annotations,
          _meta: meta,
        },
        async (args: Record<string, unknown>) => {
          const startTime = Date.now();
          const resolvedUserId = this.props?.userId ?? this.sessionAuth.userId;
          const authSource: 'request' | 'session' | 'none' = this.props?.userId
            ? 'request'
            : this.sessionAuth.userId
            ? 'session'
            : 'none';

          this.captureMcpToolEvent('mcp_tool_called', {
            toolId: tool.id,
            toolFamily: 'client_integration',
            userId: resolvedUserId,
            authSource,
          });

          // Auth check
          const authResponse = this.buildAuthRequiredResponse({
            toolId: tool.id,
            securitySchemes: tool.securitySchemes,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: `use ${tool.id.replace(/_/g, ' ')}`,
          });
          if (authResponse) {
            this.captureMcpToolEvent('mcp_tool_failed', {
              toolId: tool.id,
              toolFamily: 'client_integration',
              userId: resolvedUserId,
              authSource,
              ok: false,
              latencyMs: Date.now() - startTime,
              error: 'auth_required',
            });
            return authResponse;
          }

          return this.withOrgx(async () => {
            try {
              const endpoint = CLIENT_ENDPOINTS[tool.id];
              if (!endpoint) {
                this.captureMcpToolEvent('mcp_tool_failed', {
                  toolId: tool.id,
                  toolFamily: 'client_integration',
                  userId: resolvedUserId,
                  authSource,
                  ok: false,
                  latencyMs: Date.now() - startTime,
                  error: 'unknown_client_integration_tool',
                });
                return this.toolError(
                  `Unknown client integration tool: ${tool.id}`
                );
              }

              let url = endpoint.path;
              let fetchInit: RequestInit;
              let retryKeyHeader: Record<string, string> | undefined;

              if (endpoint.method === 'GET') {
                const endpointPath =
                  (tool.id === 'orgx_poll_question' &&
                    typeof args.question_id === 'string') ||
                  (tool.id === 'orgx_poll_attention' &&
                    typeof args.attention_id === 'string')
                    ? `${endpoint.path}/${encodeURIComponent(
                        String(args.question_id ?? args.attention_id)
                      )}`
                    : endpoint.path;
                const params = new URLSearchParams();
                for (const [k, v] of Object.entries(args)) {
                  if (
                    k !== '_context' &&
                    !(
                      tool.id === 'orgx_poll_question' && k === 'question_id'
                    ) &&
                    !(
                      tool.id === 'orgx_poll_attention' && k === 'attention_id'
                    ) &&
                    v !== undefined
                  ) {
                    params.set(k, String(v));
                  }
                }
                if (
                  (tool.id === 'get_operator_chronicle' ||
                    tool.id === 'check_execution_readiness') &&
                  !params.has('workspace_id') &&
                  !params.has('command_center_id') &&
                  this.sessionContext?.workspaceId
                ) {
                  params.set('workspace_id', this.sessionContext.workspaceId);
                }
                const query = params.toString();
                url = query ? `${endpointPath}?${query}` : endpointPath;
                fetchInit = { method: 'GET' };
              } else {
                // Strip _context before forwarding: it is an MCP transport
                // parameter, not an API field. The session identity it carries
                // is re-attached below for the emission tools — dropping it
                // wholesale is what left every ambient run unlinked from the
                // conversation that produced it.
                const { _context, ...toolArgs } = args;
                let normalizedToolArgs: Record<string, unknown> = toolArgs;
                if (
                  tool.id === 'orgx_ack_attention' &&
                  typeof toolArgs.attention_id === 'string'
                ) {
                  url = `${endpoint.path}/${encodeURIComponent(
                    toolArgs.attention_id
                  )}`;
                  const { attention_id: _attentionId, ...receipt } = toolArgs;
                  normalizedToolArgs = receipt;
                }
                if (tool.id === 'request_independent_artifact_review') {
                  const artifactId =
                    typeof toolArgs.artifact_id === 'string'
                      ? toolArgs.artifact_id.trim()
                      : '';
                  if (!artifactId) {
                    return this.toolError('artifact_id is required', {
                      code: 'invalid_input',
                      status: 400,
                    });
                  }
                  url = `/api/v1/artifacts/${encodeURIComponent(
                    artifactId
                  )}/independent-review`;
                  normalizedToolArgs = {};
                  if (typeof toolArgs.idempotency_key === 'string') {
                    retryKeyHeader = { 'Idempotency-Key': toolArgs.idempotency_key };
                  }
                }
                if (tool.id === 'record_quality_score') {
                  const normalized =
                    normalizeRecordQualityScoreArgs(toolArgs);
                  if (normalized.error) {
                    return this.toolError(normalized.error.reason, {
                      code: normalized.error.code,
                      status: 400,
                      details: {
                        diagnostic: normalized.error,
                        corrected_payload: normalized.error.corrected_payload,
                        suggested_next_calls:
                          normalized.error.suggested_next_calls,
                      },
                    });
                  }
                  normalizedToolArgs = normalized.body;
                }
                if (tool.id === 'check_spawn_guard') {
                  normalizedToolArgs = buildSpawnGuardForwardArgs(toolArgs);
                }
                if (tool.id === 'orgx_emit_execution_graph') {
                  const emission = buildExecutionGraphEmission(
                    normalizedToolArgs
                  );
                  if (!emission.ok) {
                    return this.toolError(emission.message, {
                      code: emission.code,
                      status: emission.status,
                      ...(emission.gaps
                        ? { details: { gaps: emission.gaps } }
                        : {}),
                    });
                  }
                  normalizedToolArgs = emission.body;
                }
                // Server-side attribution: these endpoints accept
                // source_client but agents almost never pass it. Default it
                // from the session (initialize handshake → user-agent) when
                // absent; an explicit agent-supplied value always wins.
                if (
                  CLIENT_REPORTING_SOURCE_TOOL_IDS.has(tool.id) &&
                  typeof normalizedToolArgs.source_client !== 'string'
                ) {
                  const reportingClient = this.resolveReportingSourceClient(
                    args._context
                  );
                  if (reportingClient) {
                    normalizedToolArgs = {
                      ...normalizedToolArgs,
                      source_client: reportingClient,
                    };
                  }
                }
                // Re-attach the conversation/session identity stripped with
                // _context above. `session` is an optional additive field on
                // these two reporting schemas, which are non-strict zod
                // objects — a server deployment that predates the field drops
                // the key rather than rejecting the call, and the metadata
                // mirror keeps the identity readable either way.
                if (CLIENT_SESSION_IDENTITY_TOOL_IDS.has(tool.id)) {
                  normalizedToolArgs = withClientSessionIdentity(
                    normalizedToolArgs,
                    buildClientSessionIdentity({
                      context: args._context,
                      clientName: this.resolveClientNameLabel(args._context),
                      clientVersion:
                        this.sessionContext.clientVersion ?? null,
                      mcpSessionId: this.name || this.ctx.id.toString(),
                    })
                  );
                }
                fetchInit = {
                  method: 'POST',
                  body: JSON.stringify(normalizedToolArgs),
                  ...(retryKeyHeader ? { headers: retryKeyHeader } : {}),
                };
              }

              const response = await callOrgxApiJson(this.env, url, fetchInit, {
                userId: resolvedUserId,
                userEmail: this.resolveUserEmail(),
                ...this.delegationClaims(),
                orgxUserId: this.resolveOrgxUserId(resolvedUserId),
              });

              const result = (await response.json()) as {
                ok: boolean;
                data?: Record<string, unknown>;
                error?: string;
                message?: string;
              };

              const latencyMs = Date.now() - startTime;
              if (!result.ok) {
                this.captureMcpToolEvent('mcp_tool_failed', {
                  toolId: tool.id,
                  toolFamily: 'client_integration',
                  userId: resolvedUserId,
                  authSource,
                  ok: false,
                  latencyMs,
                  error:
                    result.error ??
                    result.message ??
                    'client_integration_execution_failed',
                });
                return this.toolError(
                  result.error ??
                    result.message ??
                    'Client integration tool execution failed'
                );
              }

              this.captureMcpToolEvent('mcp_tool_succeeded', {
                toolId: tool.id,
                toolFamily: 'client_integration',
                userId: resolvedUserId,
                authSource,
                ok: true,
                latencyMs,
              });

              const apiData =
                (result.data as Record<string, unknown> | undefined) ??
                (result as unknown as Record<string, unknown>);
              const data = tool.id === 'check_execution_readiness'
                ? projectExecutionReadiness(apiData)
                : apiData;
              if (tool.id === 'check_execution_readiness') {
                const answer = readinessAnswer(data);
                // capturePosthogEvent keeps the directory profile and opt-outs silent.
                if (answer) this.capturePosthogEvent('mcp_readiness_answered', {
                  distinctId: resolvedUserId ?? this.resolveAnonymousDistinctId(),
                  properties: { tool_id: 'orgx_check_execution_readiness', ...answer },
                });
              }
              const enrichedData =
                tool.id === 'classify_task_model'
                  ? {
                      ...data,
                      estimate: buildRouteTaskEstimateSummary(data, args),
                    }
                  : data;
              const message = this.summarizeClientResult(tool.id, enrichedData);

              return {
                content: [{ type: 'text', text: message }],
                structuredContent: enrichedData,
              } as CallToolResult;
            } catch (error) {
              this.captureMcpToolEvent('mcp_tool_failed', {
                toolId: tool.id,
                toolFamily: 'client_integration',
                userId: resolvedUserId,
                authSource,
                ok: false,
                latencyMs: Date.now() - startTime,
                error: error instanceof Error ? error.message : String(error),
              });
              const message =
                error instanceof Error ? error.message : String(error);
              const status =
                error instanceof OrgXApiError ? error.statusCode : undefined;
              return this.toolError(message, {
                code: 'client_integration_failed',
                status,
                details: buildFailureDetails({
                  toolId: tool.id,
                  error,
                  args,
                }),
              });
            }
          }, tool.id);
        }
      );
    }
  }

  /**
   * Human-readable summaries for client integration tool results.
   */
  private summarizeClientResult(
    toolId: string,
    data: Record<string, unknown>
  ): string {
    switch (toolId) {
      case 'orgx_emit_activity': {
        const runId = data.run_id as string | undefined;
        const reused = data.reused_run === true;
        return runId
          ? `📝 Activity emitted${
              reused ? ' (existing run)' : ''
            } · run ${runId.slice(0, 8)}...`
          : '📝 Activity emitted';
      }
      case 'orgx_request_question': {
        const questionId = data.decision_id as string | undefined;
        return questionId
          ? `❓ Question forwarded · ${questionId.slice(0, 8)}... · poll orgx_poll_question`
          : '❓ Question forwarded to the initiative owner';
      }
      case 'orgx_request_attention': {
        const attentionId = data.decision_id as string | undefined;
        return attentionId
          ? `Attention forwarded · ${attentionId.slice(0, 8)}... · poll orgx_poll_attention`
          : 'Attention forwarded to the initiative owner';
      }
      case 'orgx_poll_attention': {
        const attention =
          data.question && typeof data.question === 'object'
            ? (data.question as Record<string, unknown>)
            : data;
        if (attention.resolved !== true) return 'Still waiting for the owner';
        const continuation =
          attention.continuation && typeof attention.continuation === 'object'
            ? (attention.continuation as Record<string, unknown>)
            : {};
        return continuation.should_resume === true
          ? 'Answer received · apply it to the preserved session'
          : 'Answer received · leave the source session stopped';
      }
      case 'orgx_ack_attention': {
        const continuation =
          data.continuation && typeof data.continuation === 'object'
            ? (data.continuation as Record<string, unknown>)
            : {};
        return continuation.state === 'resumed'
          ? 'Continuation confirmed · work is moving again'
          : `Continuation receipt recorded · ${String(
              continuation.state ?? 'received'
            )}`;
      }
      case 'orgx_poll_question': {
        const question =
          data.question && typeof data.question === 'object'
            ? (data.question as Record<string, unknown>)
            : data;
        if (question.resolved !== true) return '⏸️ Still waiting for the owner';
        const continuation =
          question.continuation && typeof question.continuation === 'object'
            ? (question.continuation as Record<string, unknown>)
            : {};
        return continuation.should_resume === true
          ? '▶️ Answer received · resume the preserved session'
          : '⏹️ Answer received · do not resume this session';
      }
      case 'orgx_apply_changeset': {
        const replayed = data.replayed === true;
        const appliedCount =
          typeof data.applied_count === 'number' ? data.applied_count : 0;
        const changesetId = data.changeset_id as string | undefined;
        if (replayed) {
          return `↪️ Idempotent replay (no new changes) · ${
            changesetId?.slice(0, 8) ?? 'unknown'
          }...`;
        }
        return `✅ Changeset applied · ${appliedCount} operation${
          appliedCount === 1 ? '' : 's'
        }`;
      }
      case 'get_operator_chronicle': {
        const chronicle =
          data.chronicle && typeof data.chronicle === 'object'
            ? (data.chronicle as Record<string, unknown>)
            : data;
        const headline =
          typeof chronicle.headline === 'string'
            ? chronicle.headline
            : 'Operator chronicle ready';
        const metrics =
          chronicle.metrics && typeof chronicle.metrics === 'object'
            ? (chronicle.metrics as Record<string, unknown>)
            : {};
        const pending =
          typeof metrics.pendingDecisions === 'number'
            ? metrics.pendingDecisions
            : 0;
        const blocked =
          typeof metrics.blockedWork === 'number' ? metrics.blockedWork : 0;
        const artifacts =
          typeof metrics.artifactsProduced === 'number'
            ? metrics.artifactsProduced
            : 0;
        const prs =
          typeof metrics.prReceipts === 'number' ? metrics.prReceipts : 0;
        const narrative =
          chronicle.reportingNarrative &&
          typeof chronicle.reportingNarrative === 'object'
            ? (chronicle.reportingNarrative as Record<string, unknown>)
            : {};
        const nextAction =
          typeof narrative.nextAction === 'string' && narrative.nextAction.trim()
            ? ` · Next: ${narrative.nextAction.trim()}`
            : '';
        const flywheel = readFlywheelSummary(chronicle)
          .map((line) => ` · ${line}`)
          .join('');
        return `${headline} · ${pending} decisions pending · ${blocked} blocked · ${artifacts} artifacts · ${prs} PR receipts${flywheel}${nextAction}`;
      }
      case 'consolidate_pr': {
        const status = typeof data.status === 'string' ? data.status : 'ok';
        const artifactId =
          typeof data.artifact_id === 'string' ? data.artifact_id : null;
        const verdict = typeof data.verdict === 'string' ? data.verdict : null;
        const aqScore =
          typeof data.aq_score === 'number' ? ` · AQ ${data.aq_score}` : '';
        return `✅ PR consolidated (${status})${
          verdict ? ` · ${verdict}` : ''
        }${aqScore}${artifactId ? ` · artifact ${artifactId.slice(0, 8)}...` : ''}`;
      }
      case 'sync_client_state': {
        const initiatives = (data.initiatives as unknown[])?.length ?? 0;
        const tasks = (data.activeTasks as unknown[])?.length ?? 0;
        const decisions = (data.pendingDecisions as unknown[])?.length ?? 0;
        return `🔄 Synced — ${initiatives} initiatives, ${tasks} active tasks, ${decisions} pending decisions`;
      }
      case 'check_spawn_guard': {
        const allowed = data.allowed as boolean;
        const tier = data.modelTier as string;
        const reason = data.blockedReason as string | undefined;
        return allowed
          ? `✅ Spawn authorized — use model tier: ${tier}`
          : `🚫 Spawn blocked — ${reason ?? 'unknown reason'}`;
      }
      case 'request_independent_artifact_review': {
        const artifactId =
          typeof data.artifact_id === 'string' ? data.artifact_id : null;
        return artifactId
          ? `Independent review queued · artifact ${artifactId.slice(0, 8)}... · rubric v1`
          : 'Independent artifact review queued';
      }
      case 'record_quality_score': {
        const score =
          typeof data.score === 'number'
            ? data.score
            : typeof data.quality_score === 'number'
            ? data.quality_score
            : 0;
        const domain =
          typeof data.agentDomain === 'string'
            ? data.agentDomain
            : typeof data.agent_domain === 'string'
            ? data.agent_domain
            : 'agent';
        const stars = '⭐'.repeat(score) + '☆'.repeat(5 - score);
        return `${stars} Score recorded for ${domain}`;
      }
      case 'classify_task_model': {
        const estimate =
          data.estimate && typeof data.estimate === 'object'
            ? (data.estimate as ReturnType<typeof buildRouteTaskEstimateSummary>)
            : buildRouteTaskEstimateSummary(data);
        const complexity =
          typeof data.complexity === 'string' ? ` (${data.complexity})` : '';
        return `🧭 ${formatRouteTaskEstimateSummary(estimate)}${complexity}`;
      }
      case 'check_execution_readiness':
        return summarizeExecutionReadiness(data);
      default:
        return JSON.stringify(data, null, 2);
    }
  }

  /**
   * Measured service levels an agent can check against its own experience
   * (plan v3 Stage 4). Only measured values; null when not yet observed.
   */
  private async bootstrapServiceLevels() {
    const links = {
      measured_cells: `${
        (this.env as unknown as { ORGX_API_URL?: string }).ORGX_API_URL ??
        'https://useorgx.com'
      }/api/v1/service-levels`,
      uptime: 'https://mcp.useorgx.com/status/uptime',
    };
    const kv = (this.env as unknown as { OAUTH_KV?: KVNamespace }).OAUTH_KV;
    if (!kv) return { ...links, availability_7d: null };
    try {
      const summary = await withOptionalReadDeadline(() => readUptimeSummary(kv, 7));
      if (!summary) return { ...links, availability_7d: null };
      return {
        ...links,
        availability_7d: {
          measured: summary.availability,
          target: summary.target,
          probes: summary.probes,
          health_p95_ms: summary.health_latency_ms.p95,
          release_sha: summary.release_sha,
        },
      };
    } catch {
      return { ...links, availability_7d: null };
    }
  }

  /**
   * A model asked to approve or reject: answer with a normal result that
   * says a person must decide and where (A4). Never an MCP error, never a
   * settlement.
   */
  private humanDecisionReviewResult(
    decisionId: string,
    action: 'approve' | 'reject'
  ): CallToolResult {
    const payload = directHumanDecisionReviewResult(decisionId, action);
    return {
      content: [{ type: 'text', text: payload.message }],
      structuredContent: payload,
    };
  }

  /**
   * The tools this connection's tools/list returns, read from the server's
   * own registry so the bootstrap can never advertise a tool the session
   * cannot list (a profile entry with no registration, or one dropped by the
   * granted-scope filter).
   */
  private listRegisteredTools(): Array<{ name: string; meta: unknown }> {
    const registry = (
      this.server as unknown as {
        _registeredTools?: Record<string, { enabled?: boolean; _meta?: unknown }>;
      }
    )?._registeredTools;
    if (!registry) return [];
    return Object.entries(registry)
      .filter(([, tool]) => tool?.enabled !== false)
      .map(([name, tool]) => ({ name, meta: tool?._meta }));
  }

  private buildBootstrapPayload(allowedTools: Set<string> | null) {
    const registered = this.listRegisteredTools();
    const fallbackTools = allowedTools
      ? Array.from(allowedTools)
      : getPublicOperationContracts().map((tool) => tool.id);
    const visibleTools = (
      registered.length
        ? registered
            .filter((tool) => isModelVisibleToolMeta(tool.meta))
            .map((tool) => tool.name)
        : fallbackTools.filter((tool) => !isWidgetOnlyTool(tool))
    ).sort();
    const widgetOnlyTools = (
      registered.length
        ? registered
            .filter((tool) => !isModelVisibleToolMeta(tool.meta))
            .map((tool) => tool.name)
        : fallbackTools.filter((tool) => isWidgetOnlyTool(tool))
    ).sort();
    const routing = buildBootstrapToolRouting({
      requestedProfile: this.props?.profile,
      visibleTools,
      widgetOnlyTools,
    });

    return {
      server_version: MCP_SERVER_VERSION,
      ...routing,
      workspace: this.sessionContext.workspaceId
        ? {
            id: this.sessionContext.workspaceId,
            name: this.sessionContext.workspaceName ?? null,
          }
        : null,
      initiative: this.sessionContext.initiativeId
        ? { id: this.sessionContext.initiativeId }
        : null,
      // Echoed so the agent can see its receipts will name this model.
      model: this.sessionContext.model
        ? {
            name: this.sessionContext.model,
            provider: this.sessionContext.modelProvider ?? null,
          }
        : null,
      granted_scopes: this.parseGrantedScopes(),
      // Where work lives in the web app, and which of this session's tools
      // read or change each surface. Drawn by the workspace-map widget.
      surfaces: buildSurfaceMap({
        visibleTools,
        webUrl: this.env.ORGX_WEB_URL,
        profile: resolveToolProfile(this.props?.profile).name,
      }),
      accepted_id_forms: {
        plan_session: PLAN_SESSION_ACCEPTED_ID_FORMS,
        initiative: ['uuid'],
        task: ['uuid', '8+ char prefix'],
      },
    };
  }

  private buildKnownToolDescriptor(toolId: string) {
    const contract = getPublicOperationContract(toolId);
    if (!contract) return null;

    return {
      id: contract.id,
      title: contract.title,
      description: contract.description,
      source: 'source' in contract ? contract.source : 'operation',
      security_schemes: contract.securitySchemes ?? [],
      annotations: contract.annotations ?? {},
      input_contract: contract.inputSchema
        ? describeInputShape(contract.inputSchema)
        : null,
      accepted_id_forms:
        contract.id === 'resume_plan_session' ||
        PLAN_SESSION_TOOLS.some((tool) => tool.id === contract.id)
          ? PLAN_SESSION_ACCEPTED_ID_FORMS
          : undefined,
      notes:
        'source' in contract && contract.source === 'inline'
          ? 'This tool is handled inline in the worker. Prefer typed wrappers when available.'
          : undefined,
    };
  }

  private async executeCompleteWithProof(
    args: Record<string, unknown>,
    resolvedUserId: string | null | undefined,
    surface: 'orgx_act' | 'entity_action'
  ): Promise<CallToolResult> {
    const entityType = String(args.type);
    const entityId = String(args.id);
    if (
      !VERIFIABLE_COMPLETION_ENTITY_TYPES.includes(
        entityType as (typeof VERIFIABLE_COMPLETION_ENTITY_TYPES)[number]
      )
    ) {
      return this.toolError(
        'action=complete_with_proof is only supported for initiative, workstream, milestone, and task entities',
        { code: 'invalid_input', status: 400 }
      );
    }

    const artifactInput =
      args.artifact &&
      typeof args.artifact === 'object' &&
      !Array.isArray(args.artifact)
        ? (args.artifact as Record<string, unknown>)
        : {};
    const firstString = (...values: unknown[]) =>
      values.find(
        (value): value is string =>
          typeof value === 'string' && value.trim().length > 0
      )?.trim();
    const artifactUrl = firstString(
      args.artifact_url,
      artifactInput.artifact_url
    );
    const externalUrl = firstString(
      args.external_url,
      artifactInput.external_url
    );
    const artifactId = firstString(
      args.artifact_id,
      artifactInput.artifact_id
    );
    const artifactMetadata =
      artifactInput.metadata &&
      typeof artifactInput.metadata === 'object' &&
      !Array.isArray(artifactInput.metadata)
        ? (artifactInput.metadata as Record<string, unknown>)
        : {};
    const directMetadata =
      args.metadata &&
      typeof args.metadata === 'object' &&
      !Array.isArray(args.metadata)
        ? (args.metadata as Record<string, unknown>)
        : {};
    const proofMetadata = buildCompletionProofMetadata({
      metadata: { ...artifactMetadata, ...directMetadata },
      artifact: artifactInput,
      entityType,
      entityId,
      artifactId,
      artifactUrl,
      externalUrl,
      atomicUnitType: args.atomic_unit_type,
      artifactHash: args.artifact_hash,
      qualityScore: args.quality_score,
      verification: args.verification,
      schemaValidated: args.schema_validated,
      schemaValidatedArtifact: args.schema_validated_artifact,
      createdByType: args.created_by_type ?? artifactInput.created_by_type,
      createdById:
        args.created_by_id ?? artifactInput.created_by_id ?? resolvedUserId,
      sourceClient: this.resolveSourceClient(args._context),
      runOrSessionRef: crypto.randomUUID(),
    });
    const shouldAttachProof = Boolean(
      artifactId || artifactUrl || externalUrl
    );
    let attachPayload: ReturnType<typeof buildEntityActionAttachPayload> | null =
      null;

    if (shouldAttachProof) {
      try {
        attachPayload = buildEntityActionAttachPayload({
          type: entityType as any,
          id: entityId,
          artifact_id: artifactId,
          initiative_id: args.initiative_id,
          name:
            firstString(args.name, artifactInput.name) ??
            `Completion proof for ${entityType} ${entityId}`,
          artifact_type:
            firstString(args.artifact_type, artifactInput.artifact_type) ??
            'eng.release_evidence',
          description:
            firstString(args.description, artifactInput.description) ??
            args.note,
          artifact_url: artifactUrl,
          external_url: externalUrl,
          preview_markdown:
            firstString(
              args.preview_markdown,
              artifactInput.preview_markdown
            ) ?? undefined,
          // Attaching completion proof is not approving it. Defaulting to
          // 'approved' meant every agent-attached artifact entered the record
          // pre-approved by nobody, and the proof widget then rendered it as
          // approved work. 'in_review' is the honest state: evidence attached,
          // awaiting a ruling. A caller with real approval still passes it.
          status: (args.status ?? artifactInput.status ?? 'in_review') as any,
          metadata: proofMetadata,
          created_by_type:
            (args.created_by_type ??
              artifactInput.created_by_type ??
              'agent') as any,
          created_by_id:
            args.created_by_id ?? artifactInput.created_by_id ?? resolvedUserId,
        });
      } catch (error) {
        return this.toolError(
          error instanceof Error
            ? error.message
            : 'Invalid complete_with_proof artifact payload',
          {
            code: 'invalid_input',
            status: 400,
            details: buildFailureDetails({
              toolId: surface,
              error,
              args,
            }),
          }
        );
      }
    }

    // The artifact create this flow starts with refuses a write that carries
    // no Idempotency-Key. The caller's key makes a retry return the proof
    // already attached; the compatibility surface has no key field, so each
    // of its calls gets its own.
    const proofIdempotencyKey =
      firstString(args.idempotency_key) ??
      `mcp:complete-with-proof:${crypto.randomUUID()}`;
    const flow = await executeCompleteWithProofFlow({
      entityType,
      entityId,
      attachPayload,
      idempotencyKey: proofIdempotencyKey,
      completeBody: {
        note: args.note,
        reason: args.note,
        force: args.force,
        user_id: resolvedUserId,
      },
      callApi: async (path, init) => {
        const response = await callOrgxApiJson(this.env, path, init, {
          userId: resolvedUserId ?? null,
          userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
          orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null),
          ...(this.isDirectoryReviewProfile() ? { allowFallback: false } : {}),
        });
        return (await response.json()) as Record<string, unknown>;
      },
    });

    if (!flow.completed) {
      const rawBlockers = flow.verification?.blockers;
      const blockers = Array.isArray(rawBlockers)
        ? rawBlockers.filter(
            (blocker): blocker is string => typeof blocker === 'string'
          )
        : ['Completion verifier did not return ready=true'];
      const payload = {
        ok: false,
        ...(surface === 'orgx_act' ? { _v2_tool: 'orgx_act' } : {}),
        _action: 'complete_with_proof',
        entity_type: entityType,
        entity_id: entityId,
        proof_attached: Boolean(flow.attachResult),
        attach_result: flow.attachResult,
        verification: flow.verification,
        diagnostic: diagnoseToolFailure({
          toolId: surface,
          error: blockers.join('; '),
          args,
        }),
      };
      return {
        content: [
          {
            type: 'text',
            text: `Proof ${
              flow.attachResult
                ? 'attached, but completion is still blocked'
                : 'not attached and completion is blocked'
            }.\n\nBlockers:\n${blockers
              .map((blocker) => `• ${blocker}`)
              .join('\n')}`,
          },
        ],
        structuredContent: payload,
      };
    }

    const payload = {
      ...(flow.completeResult ?? {}),
      ...(surface === 'orgx_act' ? { _v2_tool: 'orgx_act' } : {}),
      _action: 'complete_with_proof',
      entity_type: entityType,
      entity_id: entityId,
      proof_attached: Boolean(flow.attachResult),
      attach_result: flow.attachResult,
      verification: flow.verification,
      message: `Completed ${entityType} ${entityId} with proof`,
    };
    return {
      content: [
        {
          type: 'text',
          text: formatForLLM('entity_action', payload),
        },
      ],
      structuredContent: payload,
    };
  }

  private async executeContractTool(
    toolId: string,
    args: Record<string, unknown>,
    securitySchemes?: readonly { type: string; scopes?: readonly string[] }[],
    allowedTools?: Set<string> | null
  ): Promise<CallToolResult> {
    args = applyToolArgumentAliases(toolId, args);
    const contextOmitted = inspectNeedsNarrowRead(toolId, args, () => this.resolveGrantedOAuthScopes());
    if (contextOmitted) args = { ...args, hydrate_context: false };
    const resolvedUserId = this.resolveUserId();
    const invocationSecuritySchemes =
      resolveContractToolInvocationSecuritySchemes(
        toolId,
        args,
        securitySchemes
      );
    const authResponse = this.buildAuthRequiredResponse({
      toolId,
      securitySchemes: invocationSecuritySchemes,
      userId: resolvedUserId ?? undefined,
      serverUrl: this.env.MCP_SERVER_URL,
      featureDescription: `use ${toolId.replace(/_/g, ' ')}`,
    });
    if (authResponse) return authResponse;

    // Keep directory responses stable. Only point to a chat review when
    // the session has both the read operation and the human-only callback.
    const decisionReviewAvailable = (toolId === 'orgx_inspect' || toolId === 'orgx_search') &&
      allowedTools?.has('orgx_open_decision_review') === true &&
      allowedTools.has('orgx_widget_decide') && !this.isDirectoryReviewProfile();

    return this.withOrgx(async () => {
      switch (toolId) {
        case 'orgx_bootstrap': {
          let requestedWorkspaceId =
            typeof args.workspace_id === 'string' && args.workspace_id.trim()
              ? args.workspace_id.trim()
              : typeof args.command_center_id === 'string' &&
                args.command_center_id.trim()
              ? args.command_center_id.trim()
              : null;
          const requestedInitiativeId =
            typeof args.initiative_id === 'string' && args.initiative_id.trim()
              ? args.initiative_id.trim()
              : null;
          let fetchedWorkspaceName: string | null = null;
          let bootstrapArgs = args;
          // Overlap workspace name lookup with initiative lookup when both IDs are provided.
          const prefetchedWorkspace =
            requestedWorkspaceId &&
            requestedInitiativeId &&
            !this.isDirectoryReviewProfile()
              ? this.fetchEntityRecord(
                  'workspace',
                  requestedWorkspaceId,
                  resolvedUserId
                ).catch(() => null)
              : null;
          if (requestedInitiativeId) {
            const initiative = await this.fetchEntityRecord(
              'initiative',
              requestedInitiativeId,
              resolvedUserId
            );
            if (!initiative) {
              return this.toolError(
                `No initiative found for ${requestedInitiativeId}`,
                {
                  code: 'entity_not_found',
                  status: 404,
                  details: {
                    entity_type: 'initiative',
                    entity_id: requestedInitiativeId,
                  },
                }
              );
            }
            const initiativeWorkspaceId =
              typeof initiative.workspace_id === 'string' &&
              initiative.workspace_id.trim()
                ? initiative.workspace_id.trim()
                : typeof initiative.command_center_id === 'string' &&
                  initiative.command_center_id.trim()
                ? initiative.command_center_id.trim()
                : null;
            if (
              requestedWorkspaceId &&
              initiativeWorkspaceId &&
              requestedWorkspaceId !== initiativeWorkspaceId
            ) {
              return this.toolError(
                'The requested initiative does not belong to the requested workspace',
                {
                  code: 'context_scope_mismatch',
                  status: 409,
                  details: {
                    workspace_id: requestedWorkspaceId,
                    initiative_id: requestedInitiativeId,
                  },
                }
              );
            }
            if (!requestedWorkspaceId && initiativeWorkspaceId) {
              requestedWorkspaceId = initiativeWorkspaceId;
              bootstrapArgs = {
                ...bootstrapArgs,
                workspace_id: initiativeWorkspaceId,
              };
            }
          }
          if (requestedWorkspaceId && !this.isDirectoryReviewProfile()) {
            const workspace = prefetchedWorkspace
              ? await prefetchedWorkspace
              : await this.fetchEntityRecord(
                  'workspace',
                  requestedWorkspaceId,
                  resolvedUserId
                );
            fetchedWorkspaceName =
              typeof workspace?.name === 'string'
                ? workspace.name
                : typeof workspace?.title === 'string'
                ? workspace.title
                : null;
          }
          if (!requestedWorkspaceId && !this.sessionContext.workspaceId) {
            const inferredWorkspace =
              await this.fetchClientBootstrapWorkspace(resolvedUserId);
            if (inferredWorkspace) {
              bootstrapArgs = {
                ...args,
                workspace_id: inferredWorkspace.id,
              };
              fetchedWorkspaceName = inferredWorkspace.name;
            } else {
              try {
                const fallbackWorkspaces = await this.fetchEntityCollection({
                  type: 'workspace',
                  userId: resolvedUserId,
                  limit: 50,
                });
                const fallbackWorkspace =
                  pickBootstrapWorkspaceFallback(fallbackWorkspaces);
                if (fallbackWorkspace) {
                  bootstrapArgs = {
                    ...args,
                    workspace_id: fallbackWorkspace.workspaceId,
                  };
                  fetchedWorkspaceName =
                    fallbackWorkspace.workspaceName ?? null;
                }
              } catch (error) {
                console.warn('[mcp:bootstrap] Workspace fallback skipped', {
                  error:
                    error instanceof Error ? error.message : String(error),
                });
              }
            }
          }
          if (this.isDirectoryReviewProfile()) {
            const workspaceId =
              typeof bootstrapArgs.workspace_id === 'string' &&
              bootstrapArgs.workspace_id.trim()
                ? bootstrapArgs.workspace_id.trim()
                : typeof bootstrapArgs.command_center_id === 'string' &&
                  bootstrapArgs.command_center_id.trim()
                ? bootstrapArgs.command_center_id.trim()
                : this.sessionContext.workspaceId?.trim() ?? null;
            if (workspaceId) {
              let workspace: Record<string, unknown> | null;
              try {
                workspace = await this.fetchPrimaryEntityRecord(
                  'workspace',
                  workspaceId,
                  resolvedUserId
                );
              } catch {
                return this.toolError(
                  'Unable to verify workspace access. Session context was not changed.',
                  {
                    code: 'workspace_access_verification_unavailable',
                    status: 503,
                    details: { retryable: true },
                  }
                );
              }
              if (!workspace || workspace.id !== workspaceId) {
                return this.toolError('Workspace not found for the authenticated account.', {
                  code: 'entity_not_found',
                  status: 404,
                });
              }
              fetchedWorkspaceName =
                typeof workspace.name === 'string'
                  ? workspace.name
                  : typeof workspace.title === 'string'
                  ? workspace.title
                  : null;
              bootstrapArgs = { ...bootstrapArgs, workspace_id: workspaceId };
            }
          }
          const resolvedContext = resolveBootstrapSessionContext(
            bootstrapArgs,
            this.sessionContext,
            fetchedWorkspaceName
          );
          const resolvedModel = resolveBootstrapSessionModel(
            args,
            this.sessionContext
          );
          if (resolvedContext.changed || resolvedModel.changed) {
            this.sessionContext = {
              ...this.sessionContext,
              ...resolvedContext.context,
              model: resolvedModel.model,
              modelProvider: resolvedModel.modelProvider,
            };
            await this.saveSessionContext();
          }
          const [preparation, serviceLevels] = await Promise.all([
            this.sessionContext.workspaceId ? fetchContextPreparation(
                this.env,
                resolvedUserId,
                this.sessionContext.workspaceId,
                this.sessionContext.initiativeId ?? undefined,
                { userEmail: this.resolveUserEmail(), orgxUserId: this.resolveOrgxUserId(resolvedUserId), ...this.delegationClaims() }
              ) : null,
            this.bootstrapServiceLevels(),
          ]);
          this.getLegacyBatchCapabilities().observe({ data: { workspace: { id: this.sessionContext.workspaceId }, workflow_contracts: preparation?.workflow_contracts } }, resolvedUserId);
          const context_pack = preparation?.context_pack ?? null;
          const payload = {
            ...this.buildBootstrapPayload(allowedTools ?? null),
            service_levels: serviceLevels,
            context_pack,
            context_capsule: preparation?.context_capsule ?? null,
            context_delivery: preparation?.context_delivery ?? null,
          };
          return {
            content: [
              {
                type: 'text',
                text: formatForLLM('orgx_bootstrap', payload),
              },
            ],
            structuredContent: payload,
          };
        }

        case 'orgx_inspect': {
          if (args.type === 'plan_session') {
            const result = await this.executeContractTool(
              'resume_plan_session',
              { session_id: args.id },
              SECURITY_SCHEMES.entityReadRequiresAuth,
              allowedTools
            );
            if (result.isError || !result.structuredContent) return result;
            return {
              ...result,
              structuredContent: buildPlanSessionInspectionResult(
                result.structuredContent as Record<string, unknown>
              ),
            };
          }

          const [storedEntity, storedPack, outputs] = await Promise.all([
            this.fetchEntityRecord(
              String(args.type),
              String(args.id),
              resolvedUserId
            ),
            args.hydrate_context === false
              ? Promise.resolve(null)
              : fetchContextPack(
                  this.env,
                  resolvedUserId,
                  { type: String(args.type), id: String(args.id) },
                  { briefSources: true, relations: args.relations === 0 ? 0 : 1 },
                  { userEmail: this.resolveUserEmail(), orgxUserId: this.resolveOrgxUserId(resolvedUserId), ...this.delegationClaims() }
                ),
            // A run's answer lives in its outputs, not its row.
            args.type === 'run'
              ? fetchRunOutputs(this.env, String(args.id), {
                  userId: resolvedUserId ?? null,
                  userEmail: this.resolveUserEmail(),
                  orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? undefined),
                  ...this.delegationClaims(),
                })
              : Promise.resolve(null),
          ]);
          const entity = withoutAnswerProof(storedEntity);
          const context_pack = withoutAnswerProof(storedPack);
          if (!entity) {
            return this.toolError(`No ${String(args.type)} found for ${String(args.id)}`, {
              code: 'entity_not_found',
              status: 404,
              details: {
                entity_type: args.type,
                entity_id: args.id,
                suggested_next_calls: [{ tool: 'orgx_search', args: { type: args.type } }],
              },
            });
          }
          const inspectedWorkspace = (entity as Record<string, unknown>).workspace_id;
          const nextSteps =
            args.type === 'initiative'
              ? await nextStepsFor({
                  read: (path) => this.requestPublicOperation(path),
                  initiativeId: String(args.id),
                  workspaceId:
                    typeof inspectedWorkspace === 'string'
                      ? inspectedWorkspace
                      : this.sessionContext.workspaceId,
                })
              : {};
          const payload = {
            _v2_tool: 'orgx_inspect',
            type: args.type,
            id: args.id,
            entity: args.type === 'run' ? compactInspectedRun(entity) : entity,
            context_pack,
            ...(contextOmitted ? { context_omitted: 'Linked context needs read access to decisions, agents, initiatives and memory, and this connection does not have all four. Reconnect OrgX and allow them to include it.' } : {}),
            ...nextSteps,
            ...(outputs ? { outputs } : {}),
            // One-entity card for the entity-card widget: status, facts, a
            // link to the web page, and a proof record where work carries one.
            card: buildEntityCard({
              type: String(args.type),
              id: String(args.id),
              entity,
              contextPack: context_pack,
              decisionReviewAvailable,
              webUrl: this.env.ORGX_WEB_URL,
            }),
          };
          return {
            content: [{ type: 'text', text: formatForLLM('orgx_inspect', payload, { decisionReviewAvailable }) }],
            structuredContent: payload,
          };
        }

        case 'orgx_controller_status': {
          const workspaceId = String(args.workspace_id);
          const domain = ControllerDomainSchema.parse(args.domain);
          const query = new URLSearchParams({
            workspace_id: workspaceId,
            protocol_version: CONTROLLER_PROTOCOL_VERSION,
          });
          const response = await callOrgxApiJson(
            this.env,
            `/api/v1/controllers/${encodeURIComponent(domain)}?${query.toString()}`,
            undefined,
            {
              userId: resolvedUserId,
              userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
              orgxUserId: this.resolveOrgxUserId(resolvedUserId),
            }
          );
          const result = await response.json();
          const validation = validateControllerStatusEnvelope(result, {
            workspaceId,
            domain,
            protocolVersion: CONTROLLER_PROTOCOL_VERSION,
          });
          if (!validation.ok) {
            return this.toolError(
              'OrgX returned an invalid controller status response',
              {
                code: 'invalid_controller_status_response',
                status: 502,
                details: {
                  reason: validation.reason,
                  issues: validation.issues,
                },
              }
            );
          }
          const { envelope } = validation;
          return {
            content: [
              {
                type: 'text',
                text: formatForLLM(
                  'orgx_controller_status',
                  envelope.data
                ),
              },
            ],
            structuredContent: envelope,
          };
        }

        case 'orgx_search': {
          let dateRange: SearchDateRange;
          try { dateRange = parseSearchDateRange(args); } catch (error) {
            return this.toolError(error instanceof Error ? error.message : 'Invalid creation dates', { code: 'invalid_input', status: 400 });
          }
          if (args.scope === 'work_ledger' && (dateRange.created_from || dateRange.created_to))
            return this.toolError('Work ledger uses since: and until: filters in query.', { code: 'invalid_input', status: 400 });
          if (args.scope === 'work_ledger') {
            return this.searchWorkLedger(args, resolvedUserId);
          }
          const query =
            typeof args.query === 'string' && args.query.trim().length > 0
              ? args.query.trim()
              : null;
          const explicitType =
            typeof args.type === 'string' && args.type.trim().length > 0
              ? args.type.trim()
              : null;
          const fields = Array.isArray(args.fields)
            ? args.fields.filter((field): field is string => typeof field === 'string')
            : null;
          const limit = typeof args.limit === 'number' ? args.limit : 20;
          const offset = typeof args.offset === 'number' ? args.offset : 0;
          const cursor =
            typeof args.cursor === 'string' && args.cursor.trim().length > 0
              ? args.cursor.trim()
              : null;

          if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            return this.toolError(
              'orgx_search limit must be an integer between 1 and 100',
              {
                code: 'invalid_input',
                status: 400,
                details: { field: 'limit', minimum: 1, maximum: 100 },
              }
            );
          }
          if (!Number.isInteger(offset) || offset < 0) {
            return this.toolError(
              'orgx_search offset must be a non-negative integer',
              {
                code: 'invalid_input',
                status: 400,
                details: { field: 'offset', minimum: 0 },
              }
            );
          }

          if (cursor && offset > 0) {
            return this.toolError(
              'orgx_search accepts cursor or offset, not both',
              {
                code: 'invalid_input',
                status: 400,
                details: { fields: ['cursor', 'offset'] },
              }
            );
          }

          if (!explicitType && !query) {
            return this.toolError(
              'orgx_search requires type for browsing or query for mixed search',
              {
                code: 'invalid_input',
                status: 400,
                details: {
                  fields: ['type', 'query'],
                  suggested_next_calls: [
                    { tool: 'orgx_search', args: { type: 'initiative', limit } },
                    { tool: 'orgx_search', args: { type: 'task', status: 'active', limit } },
                  ],
                },
              }
            );
          }

          if (!explicitType) {
            if (args.status || args.initiative_id || fields?.length) {
              return this.toolError('Mixed search supports query, workspace, limit, and creation dates. Add type to apply status, initiative_id, or fields as collection filters.', {
                code: 'invalid_input', status: 400,
              });
            }
            if (offset > 0 || cursor) {
              return this.toolError(
                'Mixed relevance search is not exhaustive and cannot be paged. Add type for cursor/offset pagination.',
                {
                  code: 'invalid_input',
                  status: 400,
                  details: {
                    pagination_mode: 'relevance_window',
                    suggested_next_calls: [
                      { tool: 'orgx_search', args: { query, type: 'decision', limit } },
                      { tool: 'orgx_search', args: { query, type: 'artifact', limit } },
                      { tool: 'orgx_search', args: { query, type: 'initiative', limit } },
                    ],
                  },
                }
              );
            }
            const { records, coverage, savedNote, alsoSaved } = await this.fetchBroadOrgxSearch({
              dateRange,
              query: query!,
              limit,
              userId: resolvedUserId,
              workspaceId: typeof args.workspace_id === 'string' ? args.workspace_id : this.sessionContext?.workspaceId,
            });
            const elsewhere = await this.projectElsewhere(args, query!, records, resolvedUserId);
            const message = [coverage.message, elsewhere, savedNote].filter(Boolean).join('\n');
            const payload = {
              _v2_tool: 'orgx_search',
              type: 'all',
              search_mode: 'mixed_relevance',
              query,
              count: records.length,
              results: records,
              pagination: buildBroadSearchPagination(
                Math.min(limit, 20),
                records.length
              ),
              next_call: null,
              ...coverage,
              ...(message ? { message } : {}),
            };
            return {
              content: [{ type: 'text', text: formatForLLM('orgx_search', payload, { decisionReviewAvailable }) }],
              structuredContent: payload,
              // The app reads these as a sentence in message; the card draws them as rows.
              ...(alsoSaved ? { _meta: { 'orgx/searchPayload': { also_saved: alsoSaved } } } : {}),
            };
          }

          const page = await this.fetchEntityCollectionPage({
            createdFrom: dateRange.created_from, createdTo: dateRange.created_to,
            type: explicitType,
            userId: resolvedUserId,
            limit,
            offset,
            cursor,
            initiativeId:
              typeof args.initiative_id === 'string' ? args.initiative_id : null,
            workspaceId:
              typeof args.workspace_id === 'string'
                ? args.workspace_id
                : this.sessionContext?.workspaceId ?? null,
            status: typeof args.status === 'string' ? args.status : null,
            query,
            fields: searchProjectionFields(fields),
          });
          const statusFilter = filterEntitySearchRecords(
            legibleSearchRecords(page.records),
            typeof args.status === 'string' ? args.status : null,
            explicitType
          );
          if (statusFilter.dropped > 0) {
            console.warn('[mcp] orgx_search: dropped server-side status mismatches', {
              requestedStatus: args.status,
              serverReturned: page.records.length,
              retained: statusFilter.records.length,
              dropped: statusFilter.dropped,
            });
          }
          const normalizedArgs = {
            ...args,
            type: explicitType,
            query: query ?? undefined,
            limit,
          };
          const elsewhere = explicitType === 'initiative' && query && !cursor && offset === 0 && !args.status
            ? await this.projectElsewhere(args, query, statusFilter.records.map((row) => ({ ...row, type: 'initiative' })), resolvedUserId)
            : null;
          const nextCall = buildOrgxSearchNextCall(
            normalizedArgs,
            page.pagination
          );
          const payload = {
            _v2_tool: 'orgx_search',
            type: explicitType,
            search_mode: 'typed_collection',
            query,
            count: statusFilter.records.length,
            results: statusFilter.records,
            pagination: page.pagination,
            next_call: nextCall,
            ...(elsewhere ? { message: elsewhere } : {}),
          };
          return {
            content: [{ type: 'text', text: formatForLLM('orgx_search', payload, { decisionReviewAvailable }) }],
            structuredContent: payload,
          };
        }

        case 'orgx_recommend': {
          if (args.mode === 'morning_brief') {
            const response = await callOrgxApiJson(
              this.env,
              buildOperatorChroniclePath(
                args,
                this.sessionContext?.workspaceId ?? null
              ),
              undefined,
              { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
            );
            const result = (await response.json()) as Record<string, unknown>;
            const payload = {
              ...normalizeOperatorChronicleEnvelope(result),
              _v2_tool: 'orgx_recommend',
              mode: 'morning_brief',
              source_tool: 'get_operator_chronicle',
            };
            return {
              content: [{ type: 'text', text: formatOperatorChronicleBrief(payload) }],
              structuredContent: payload,
            };
          }

          return this.executeChatGPTTool(
            'recommend_next_action',
            {
              entity_type: args.entity_type ?? (args.entity_id ? 'initiative' : 'workspace'),
              entity_id: args.entity_id,
              workspace_id: args.workspace_id,
              limit: args.limit,
              include_capability_suggestions: args.include_capability_suggestions,
            },
            SECURITY_SCHEMES.entityReadRequiresAuth
          );
        }

        case 'orgx_write': {
          const operation =
            typeof args.operation === 'string' ? args.operation : 'create';
          if (operation === 'update') {
            if (args.artifact !== undefined) {
              const attachment = buildWorkOutputAttachmentRequest(args);
              const response = await callOrgxApiJson(this.env, '/api/v1/workflows/attach-output', {
                method: 'POST', headers: { 'Idempotency-Key': attachment.idempotencyKey },
                body: JSON.stringify(attachment.body),
              }, { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId), allowFallback: false });
              const data = readWorkOutputAttachmentAcknowledgement(await response.json());
              const artifact = data.artifact;
              const payload = canonicalizeOrgxWriteResponse({
                _v2_tool: 'orgx_write', operation: 'update', ok: true,
                id: artifact.id, data,
                message: 'Output attached for review. Attachment does not approve or complete work.',
              }, 'artifact');
              return {
                content: [{ type: 'text', text: `${payload.message} Inspect artifact ${artifact.id} for its canonical output summary and review link.` }],
                structuredContent: payload,
              };
            }
            const fields =
              args.fields && typeof args.fields === 'object' && !Array.isArray(args.fields)
                ? (args.fields as Record<string, unknown>)
                : {};
            if (!args.id || Object.keys(fields).length === 0) {
              return this.toolError('orgx_write operation=update requires id and fields', {
                code: 'invalid_input',
                status: 400,
              });
            }

            if (args.type === 'workspace') {
              const updateRequest = buildEntityUpdateRequest({
                type: 'workspace',
                id: String(args.id),
                fields,
                idempotencyKey: args.idempotency_key,
              });
              const response = await callOrgxApiJson(
                this.env,
                updateRequest.path,
                updateRequest.init,
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              const result = (await response.json()) as Record<string, unknown>;
              const workspace =
                result.workspace && typeof result.workspace === 'object'
                  ? (result.workspace as Record<string, unknown>)
                  : result;
              if (fields.is_default === true) {
                this.sessionContext = {
                  ...this.sessionContext,
                  workspaceId: String(workspace.id ?? args.id),
                  workspaceName:
                    typeof workspace.name === 'string'
                      ? workspace.name
                      : this.sessionContext?.workspaceName,
                };
                await this.saveSessionContext();
              }
              const payload = canonicalizeOrgxWriteResponse({
                ok: true,
                type: 'workspace',
                data: workspace,
                _v2_tool: 'orgx_write',
                operation: 'update',
              }, 'workspace');
              return {
                content: [{ type: 'text', text: formatForLLM('orgx_write', payload) }],
                structuredContent: payload,
              };
            }

            const updateRequest = buildEntityUpdateRequest({
              type: String(args.type),
              id: String(args.id),
              fields,
              idempotencyKey: args.idempotency_key,
            });
            const response = await callOrgxApiJson(
              this.env,
              updateRequest.path,
              updateRequest.init,
              { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
            );
            const result = (await response.json()) as Record<string, unknown>;
            return {
              content: [
                {
                  type: 'text',
                  text: formatForLLM('orgx_write', {
                    ...result,
                    _v2_tool: 'orgx_write',
                    operation: 'update',
                  }),
                },
              ],
              structuredContent: {
                ...result,
                _v2_tool: 'orgx_write',
                operation: 'update',
              },
            };
          }

          // A4: enforce the documented create-path contract (unambiguous
          // per-type requirements only) — fail fast instead of downstream.
          const writeContract = validateWriteCreateContract(args);
          if (!writeContract.ok) {
            return this.toolError(writeContract.message ?? 'Invalid orgx_write call', {
              code: 'write_contract_violation',
              status: 422,
            });
          }

          if (args.type === 'workspace') {
            const createBody = buildWorkspaceCreateBody(args);
            if (!createBody.ok) {
              return this.toolError(createBody.error, {
                code: 'invalid_workspace_payload',
                status: 400,
              });
            }
            const response = await callOrgxApiJson(
              this.env,
              '/api/workspaces',
              {
                method: 'POST',
                body: JSON.stringify(createBody.body),
              },
              { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
            );
            const result = (await response.json()) as Record<string, unknown>;
            const workspace =
              result.workspace && typeof result.workspace === 'object'
                  ? (result.workspace as Record<string, unknown>)
                  : result;
            if (
              typeof workspace.id !== 'string' ||
              typeof workspace.name !== 'string'
            ) {
              return this.toolError(
                'Workspace was created but the response did not include id/name',
                { code: 'invalid_workspace_response', status: 502 }
              );
            }
            if (createBody.setActive) {
              this.sessionContext = {
                ...this.sessionContext,
                workspaceId: workspace.id,
                workspaceName: workspace.name,
              };
              await this.saveSessionContext();
            }
            const payload = canonicalizeOrgxWriteResponse({
              ok: true,
              type: 'workspace',
              data: workspace,
              active_workspace_id:
                createBody.setActive
                  ? this.sessionContext?.workspaceId ?? null
                  : null,
              _v2_tool: 'orgx_write',
              operation: 'create',
            }, 'workspace');
            return {
              content: [{ type: 'text', text: formatForLLM('orgx_write', payload) }],
              structuredContent: payload,
            };
          }

          const body = this.stripContractRuntimeFields(args);
          if (body.type === 'blocker') {
            delete body.workspace_id;
            delete body.command_center_id;
            delete body.initiative_id;
            delete body.workstream_id;
            delete body.milestone_id;
          }
          // The contract says workspace_id defaults to the session's workspace
          // when unambiguous. Children named under an initiative take its
          // workspace on the server; everything else gets the same ladder that
          // decisions and tasks use, so a fresh session can create an initiative.
          if (
            body.type !== 'blocker' &&
            !body.workspace_id &&
            !body.command_center_id &&
            !body.initiative_id
          ) {
            const resolvedWorkspace = await resolveWriteWorkspace({
              args: body,
              sessionWorkspaceId: this.sessionContext?.workspaceId,
              infer: () => this.inferSessionWorkspace(resolvedUserId),
            });
            if (resolvedWorkspace.workspaceId) {
              body.workspace_id = resolvedWorkspace.workspaceId;
              if (resolvedWorkspace.source === 'inferred' && this.sessionContext?.workspaceId !== resolvedWorkspace.workspaceId) {
                this.sessionContext = {
                  ...this.sessionContext,
                  workspaceId: resolvedWorkspace.workspaceId,
                  ...(resolvedWorkspace.name ? { workspaceName: resolvedWorkspace.name } : {}),
                };
                await this.saveSessionContext();
              }
            }
          }
          if (body.type === 'initiative') {
            const metadata =
              body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
                ? (body.metadata as Record<string, unknown>)
                : {};
            const liveMetadata =
              metadata.live && typeof metadata.live === 'object' && !Array.isArray(metadata.live)
                ? (metadata.live as Record<string, unknown>)
                : {};
            if (body.live_visibility === 'public' || body.live_public === true) {
              metadata.liveVisibility = 'public';
              metadata.live = {
                ...liveMetadata,
                public: true,
                revealTitle: body.live_reveal_title !== false,
              };
            } else if (body.live_visibility === 'private') {
              metadata.liveVisibility = 'private';
              metadata.live = {
                ...liveMetadata,
                public: false,
              };
            }
            body.metadata = metadata;
            delete body.live_visibility;
            delete body.live_public;
            delete body.live_reveal_title;
          }
          const idempotencyKey =
            typeof args.idempotency_key === 'string' ? args.idempotency_key : null;
          if (idempotencyKey) {
            delete body.idempotency_key;
            const metadata =
              body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
                ? (body.metadata as Record<string, unknown>)
                : {};
            body.metadata = { ...metadata, idempotency_key: idempotencyKey };
          }
          const normalizedPayload = normalizeEntityCreatePayloadForAgents(
            body,
            'orgx_write'
          );
          Object.assign(body, normalizedPayload.entity);
          const existingEntity = await this.findExistingEntityByIdempotencyKey({
            body,
            idempotencyKey,
            userId: resolvedUserId,
          });
          if (existingEntity) {
            const payload = canonicalizeOrgxWriteResponse({
              ok: true,
              type: body.type,
              data: existingEntity,
              existing: existingEntity,
              idempotent_replay: true,
              idempotency_key: idempotencyKey,
              _v2_tool: 'orgx_write',
              operation: 'create',
              normalization_warnings: normalizedPayload.warnings,
              replay_source: 'metadata.idempotency_key',
            }, body.type);
            return {
              content: [
                {
                  type: 'text',
                  text: formatForLLM('orgx_write', payload),
                },
              ],
              structuredContent: payload,
            };
          }
          // Durable writes carry client attribution too — not just the five
          // reporting tools. Additive and never overrides an explicit value.
          const attributedBody = applyEntityWriteAttribution(
            body,
            this.resolveEntityAttributionClient(args._context)
          );
          const response = await callOrgxApiJson(
            this.env,
            '/api/entities',
            {
              method: 'POST',
              headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
              body: JSON.stringify(attributedBody),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId), allowFallback: false }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const payload = canonicalizeOrgxWriteResponse(
            {
              ...result,
              _v2_tool: 'orgx_write',
              operation: 'create',
              normalization_warnings: normalizedPayload.warnings,
            },
            body.type
          );
          return {
            content: [
              {
                type: 'text',
                text: formatForLLM('orgx_write', payload),
              },
            ],
            structuredContent: payload,
          };
        }

        case 'orgx_attach': {
          const idempotencyKey =
            typeof args.idempotency_key === 'string' ? args.idempotency_key : null;
          const attachPayload = buildEntityActionAttachPayload({
            type: args.type,
            id: args.id,
            name: args.name,
            artifact_type: args.artifact_type,
            description: args.description,
            artifact_url: args.artifact_url,
            external_url: args.external_url,
            preview_markdown: args.preview_markdown,
            status: args.status,
            agent_type: args.agent_type,
            company_stage: args.company_stage,
            business_outcome: args.business_outcome,
            owner: args.owner,
            review_date: args.review_date,
            verification: args.verification,
            metadata: {
              ...(args.metadata &&
              typeof args.metadata === 'object' &&
              !Array.isArray(args.metadata)
                ? (args.metadata as Record<string, unknown>)
                : {}),
              idempotency_key: args.idempotency_key,
            },
          });
          // Default source_client from session attribution. It rides in
          // metadata, not at the top level — see withAttachSourceClient.
          const attachSourceClient = this.resolveReportingSourceClient(
            args._context
          );
          const response = await callOrgxApiJson(
            this.env,
            '/api/client/artifacts',
            {
              method: 'POST',
              headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
              body: JSON.stringify(
                withAttachSourceClient(attachPayload, attachSourceClient)
              ),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId), allowFallback: false }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const payload = { ...result, _v2_tool: 'orgx_attach', _action: 'attach' };
          return {
            content: [{ type: 'text', text: formatForLLM('entity_action', payload) }],
            structuredContent: payload,
          };
        }

        case 'orgx_act': {
          if (args.action === 'validate' && args.type === 'studio_content') {
            return this.executeContractTool(
              'validate_studio_content',
              args,
              SECURITY_SCHEMES.entityWriteRequiresAuth,
              allowedTools
            );
          }
          if (args.action === 'update') {
            const fields =
              args.fields && typeof args.fields === 'object'
                ? (args.fields as Record<string, unknown>)
                : null;
            if (!fields || Object.keys(fields).length === 0) {
              return this.toolError(
                'action=update requires fields (object) with at least one field to patch'
              );
            }
            if (args.dry_run === true) {
              const payload = {
                success: true,
                dry_run: true,
                type: args.type,
                action: 'update',
                fields,
                updated_fields: Object.keys(fields),
                message: `${String(args.type)} would be updated`,
                data: {
                  id: args.id,
                  updated: false,
                  would_update: true,
                },
                _v2_tool: 'orgx_act',
                _action: 'update',
                entity_type: args.type,
                entity_id: args.id,
              };
              return {
                content: [{ type: 'text', text: formatForLLM('entity_action', payload) }],
                structuredContent: payload,
              };
            }
            return this.executeContractTool(
              'orgx_write',
              {
                operation: 'update',
                type: args.type,
                id: args.id,
                fields,
                idempotency_key: args.idempotency_key,
              },
              SECURITY_SCHEMES.entityWriteRequiresAuth,
              allowedTools
            );
          }
          if (args.action === 'attach') {
            return this.executeContractTool(
              'orgx_attach',
              args,
              SECURITY_SCHEMES.entityWriteRequiresAuth,
              allowedTools
            );
          }

          if (args.type === 'workspace' && args.action === 'delete') {
            if (args.dry_run === true) {
              const payload = {
                success: true,
                dry_run: true,
                type: 'workspace',
                action: 'delete',
                message: 'workspace would be deleted permanently',
                data: { id: args.id, deleted: false, would_delete: true },
                _v2_tool: 'orgx_act',
                _action: 'delete',
                entity_type: 'workspace',
                entity_id: args.id,
              };
              return {
                content: [{ type: 'text', text: formatForLLM('entity_action', payload) }],
                structuredContent: payload,
              };
            }
            const response = await callOrgxApiJson(
              this.env,
              `/api/workspaces/${encodeURIComponent(String(args.id))}`,
              { method: 'DELETE' },
              { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
            );
            const result = (await response.json()) as Record<string, unknown>;
            if (this.sessionContext?.workspaceId === args.id) {
              this.sessionContext = {
                ...this.sessionContext,
                workspaceId: undefined,
                workspaceName: undefined,
              };
              await this.saveSessionContext();
            }
            const payload = {
              ...result,
              success: true,
              _v2_tool: 'orgx_act',
              _action: 'delete',
              entity_type: 'workspace',
              entity_id: args.id,
            };
            return {
              content: [{ type: 'text', text: formatForLLM('entity_action', payload) }],
              structuredContent: payload,
            };
          }

          const resolvedAction =
            resolveLifecycleActionAlias(String(args.type), String(args.action)) ??
            String(args.action);
          if (resolvedAction === 'complete_with_proof') {
            return this.executeCompleteWithProof(
              args,
              resolvedUserId,
              'orgx_act'
            );
          }
          if (resolvedAction === 'delete' && args.dry_run === true) {
            const payload = {
              success: true,
              dry_run: true,
              type: args.type,
              action: resolvedAction,
              message: `${String(args.type)} would be deleted permanently`,
              data: { id: args.id, deleted: false, would_delete: true },
              _v2_tool: 'orgx_act',
              _action: resolvedAction,
              entity_type: args.type,
              entity_id: args.id,
            };
            return {
              content: [{ type: 'text', text: formatForLLM('entity_action', payload) }],
              structuredContent: payload,
            };
          }
          const body: Record<string, unknown> = {
            note: args.note,
            reason: args.note,
            dry_run: args.dry_run,
            force: args.force,
            spec: args.spec,
            artifact: args.artifact,
            verification: args.verification,
            quality_score: args.quality_score,
            idempotency_key: args.idempotency_key,
            user_id: resolvedUserId,
          };
          const response = await callOrgxApiJson(
            this.env,
            `/api/entities/${encodeURIComponent(String(args.type))}/${encodeURIComponent(String(args.id))}/${encodeURIComponent(String(resolvedAction))}`,
            {
              method: 'POST',
              body: JSON.stringify(body),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = withLaunchStart((await response.json()) as Record<string, unknown>);
          const payload = {
            ...result,
            _v2_tool: 'orgx_act',
            _action: resolvedAction,
            entity_type: args.type,
            entity_id: args.id,
          };
          return {
            content: [{ type: 'text', text: formatForLLM('entity_action', payload) }],
            structuredContent: payload,
          };
        }

        case 'orgx_plan': {
          const action = String(args.action);
          const toolByAction: Record<string, string> = {
            start: 'start_plan_session',
            resume: 'resume_plan_session',
            improve: 'improve_plan',
            record_edit: 'record_plan_edit',
            complete: 'complete_plan',
          };
          const planTool = toolByAction[action];
          if (!planTool) {
            return this.toolError(`Unknown orgx_plan action: ${action}`, {
              code: 'invalid_input',
              status: 400,
            });
          }
          if (planTool === 'resume_plan_session') {
            return this.executeContractTool(
              'resume_plan_session',
              args,
              SECURITY_SCHEMES.entityReadRequiresAuth,
              allowedTools
            );
          }
          return this.executePlanSessionTool(
            planTool,
            args,
            SECURITY_SCHEMES.entityWriteRequiresAuth
          );
        }

        case 'orgx_spawn': {
          const action = typeof args.action === 'string' ? args.action : 'spawn';
          // A5: enforce the documented per-action contract at the MCP layer
          // (the inputSchema marks all fields optional), failing fast with a
          // clear message instead of a vague downstream error.
          const spawnContract = validateSpawnContract(action, args);
          if (!spawnContract.ok) {
            return this.toolError(spawnContract.message ?? 'Invalid orgx_spawn call', {
              code: 'spawn_contract_violation',
              status: 422,
            });
          }
          // orgx_spawn posts straight to the client API instead of going
          // through executeChatGPTTool, so it normalizes the shared dispatch
          // contract here. Read-only actions (guard/classify/estimate) start
          // no work, so they carry no contract to bind.
          const dispatchesWork = action === 'spawn' || action === 'handoff';
          if (dispatchesWork) {
            const resolved = await this.resolveDispatchContract('orgx_spawn', args);
            if (!resolved.ok) return resolved.result;
            args = resolved.args;
          }
          const targetTool =
            action === 'guard'
              ? 'check_spawn_guard'
              : action === 'classify' || action === 'estimate'
              ? 'classify_task_model'
              : action === 'handoff'
              ? 'handoff_task'
              : 'spawn_agent_task';
          const clientEndpoint: Record<string, string> = {
            check_spawn_guard: '/api/client/spawn',
            classify_task_model: '/api/client/route-task',
            spawn_agent_task: '/api/tools/execute',
            handoff_task: '/api/tools/execute',
          };
          const spawnArgs = this.stripContractRuntimeFields(args);
          if (
            typeof args.agent_type === 'string' &&
            args.agent_type.trim() &&
            typeof spawnArgs.domain !== 'string'
          ) {
            spawnArgs.domain = args.agent_type.trim();
          }
          let budgetPreflight: SpawnBudgetPreflight | null = null;
          if (targetTool === 'spawn_agent_task' || targetTool === 'handoff_task') {
            const preflight = await this.runSpawnBudgetPreflight(
              spawnArgs,
              resolvedUserId ?? null,
              { pricing: targetTool !== 'spawn_agent_task', targetTool }
            );
            if (!preflight.ok) {
              return this.toolError(preflight.message, {
                code: String(preflight.details.code ?? 'budget_preflight_failed'),
                status:
                  preflight.details.code === 'budget_cap_exceeded' ? 402 : 424,
                details: preflight.details,
              });
            }
            budgetPreflight = preflight.preflight;
          }
          const forwardedSpawnArgs =
            targetTool === 'spawn_agent_task' || targetTool === 'handoff_task'
              ? buildOrgxSpawnForwardArgs(targetTool, spawnArgs)
              : targetTool === 'check_spawn_guard'
              ? buildSpawnGuardForwardArgs(spawnArgs)
              : buildSpawnBudgetPreflightArgs(spawnArgs);
          const body =
            targetTool === 'spawn_agent_task' || targetTool === 'handoff_task'
              ? {
                  tool_id: targetTool,
                  args: forwardedSpawnArgs,
                  user_id: resolvedUserId,
                  ...queuedStartFields(targetTool, forwardedSpawnArgs),
                }
              : {
                  ...forwardedSpawnArgs,
                  ...(action === 'estimate' ? { estimate_only: true } : {}),
                  user_id: resolvedUserId,
                };
          const response = await callOrgxApiJson(
            this.env,
            clientEndpoint[targetTool],
            {
              method: 'POST',
              body: JSON.stringify(body),
            },
            {
              userId: resolvedUserId,
              userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
              orgxUserId: this.resolveOrgxUserId(resolvedUserId),
              allowFallback:
                targetTool !== 'spawn_agent_task' && targetTool !== 'handoff_task',
            }
          );
          const result = (await response.json()) as Record<string, unknown>;
          if (result.ok === false) {
            const spawnBlock = targetTool === 'spawn_agent_task' || targetTool === 'handoff_task' ? appSpawnBlock(result) : null;
            if (spawnBlock) return this.toolError(spawnBlock.message, spawnBlock.options);
            return this.toolError(
              typeof result.error === 'string'
                ? result.error
                : 'Unable to delegate this work.'
            );
          }
          if (targetTool === 'spawn_agent_task' || targetTool === 'handoff_task') {
            const delegation = validateDurableDelegationResponse(result);
            if (!delegation.ok) {
              return this.toolError(delegation.message, {
                code: 'durable_delegation_contract_violation',
                status: 424,
              });
            }
          }
          const data =
            result.data && typeof result.data === 'object'
              ? (result.data as Record<string, unknown>)
              : result;
          const estimate =
            targetTool === 'classify_task_model'
              ? buildRouteTaskEstimateSummary(data, spawnArgs)
              : undefined;
          const payload = conformSpawnPayload({
            ...data,
            _v2_tool: 'orgx_spawn',
            _action: action,
            routed_tool: targetTool,
            ...(action === 'estimate' ? { estimate_only: true } : {}),
            ...(estimate ? { estimate } : {}),
            ...(budgetPreflight ? { budget_preflight: budgetPreflight } : {}),
          });
          return {
            content: [{ type: 'text', text: this.summarizeClientResult(targetTool, payload) }],
            structuredContent: payload,
          };
        }

        case 'orgx_decide': {
          const action = String(args.action);
          if (action === 'approve' || action === 'reject' || action === 'list_pending') {
            return this.executeContractTool(
              'approve_agent_work',
              {
                ...args,
                action: action === 'list_pending' ? 'list' : action,
              },
              action === 'list_pending'
                ? SECURITY_SCHEMES.decisionReadRequiresAuth
                : SECURITY_SCHEMES.writeRequiresAuth,
              allowedTools
            );
          }

          return this.executeContractTool(
            action === 'remember' ? 'remember_decision' : 'create_decision',
            {
              ...args,
              title: args.title ?? args.decision,
              summary: args.summary ?? args.context ?? args.decision,
            },
            SECURITY_SCHEMES.writeRequiresAuth,
            allowedTools
          );
        }

        case 'orgx_expect': {
          const expectationWorkspaceId =
            (typeof args.workspace_id === 'string' && args.workspace_id.trim()
              ? args.workspace_id.trim()
              : null) ??
            this.sessionContext.workspaceId ??
            null;
          if (!expectationWorkspaceId) {
            return this.toolError(
              'orgx_expect requires workspace_id (none bound to this session — pass workspace_id or call orgx_bootstrap first)',
              {
                code: 'invalid_input',
                status: 400,
                details: {
                  field: 'workspace_id',
                  suggested_next_calls: [{ tool: 'orgx_bootstrap', args: {} }],
                },
              }
            );
          }
          const taskPrediction = args.mode === 'task_prediction';
          const built = (taskPrediction ? buildTaskPredictionRequest : buildMetricExpectationRequest)(args, {
            workspaceId: expectationWorkspaceId,
          });
          if (!built.ok) {
            return this.toolError(built.message, {
              code: 'invalid_input',
              status: 400,
              details: { field: built.field },
            });
          }
          const response = await callOrgxApiJson(
            this.env,
            built.path,
            {
              method: 'POST',
              headers: { 'Idempotency-Key': built.idempotencyKey },
              body: JSON.stringify(built.body),
            },
            {
              userId: resolvedUserId,
              userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
              orgxUserId: this.resolveOrgxUserId(resolvedUserId),
              // Expectation registration is a write. Keep the full API timeout
              // on the canonical origin and fail closed instead of falling
              // through to a fallback that may run a different release.
              allowFallback: false,
            }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const resultDocument = taskPrediction ? result.prediction : result.expectation;
          const expectation =
            resultDocument && typeof resultDocument === 'object'
              ? (resultDocument as Record<string, unknown>)
              : null;
          const replayed = result.replayed === true;
          const expectationId =
            typeof expectation?.id === 'string' ? expectation.id : null;
          const payload = {
            ...result,
            _v2_tool: 'orgx_expect',
            idempotency_key: built.idempotencyKey,
            ...(taskPrediction && 'task_id' in built.body
              ? { next_calls: [{ tool: 'orgx_inspect', args: { type: 'task', id: built.body.task_id } }] }
              : {}),
          };
          return {
            content: [
              {
                type: 'text',
                text: `${
                  taskPrediction ? 'Task prediction' : 'Metric expectation'
                } ${replayed ? 'replayed' : 'registered'}${expectationId ? ` · ${expectationId}` : ''} · observation pending`,
              },
            ],
            structuredContent: payload,
          };
        }

        case 'orgx_submit_receipt': {
          const loopValidation = evaluateLoopReliabilityReceipt(args);
          // Default attribution when the agent omitted it (explicit values
          // pass through untouched). The app's legacy receipts route derives
          // agent_type from evidence-level fields only, so the resolved
          // client lands in evidence.source_client; the top-level reporting
          // value stays for forward compatibility.
          const receiptSourceClient =
            typeof args.source_client === 'string'
              ? null
              : this.resolveReportingSourceClient(args._context);
          const legacyReceiptBody = withReceiptEvidenceSourceClient(
            {
              ...args,
              ...(receiptSourceClient
                ? { source_client: receiptSourceClient }
                : {}),
              user_id: resolvedUserId,
            },
            this.resolveSourceClient(args._context)
          );

          // Preferred path: the hash-chained portable import at
          // POST /api/v1/agent-work-receipts. It requires a workspace scope;
          // without one the worker stays on the legacy route and says so.
          const receiptWorkspaceId =
            (typeof args.workspace_id === 'string' && args.workspace_id.trim()
              ? args.workspace_id.trim()
              : null) ??
            this.sessionContext.workspaceId ??
            null;

          let fallbackReason: string | null = null;
          if (receiptWorkspaceId) {
            const v1Request = buildAgentWorkReceiptImportRequest(args, {
              workspaceId: receiptWorkspaceId,
              sourceClient:
                (typeof args.source_client === 'string' &&
                args.source_client.trim()
                  ? args.source_client.trim()
                  : null) ??
                receiptSourceClient ??
                this.resolveClientNameLabel(args._context),
              sessionModel: {
                name: this.sessionContext.model ?? null,
                provider: this.sessionContext.modelProvider ?? null,
              },
            });
            try {
              const response = await callOrgxApiJson(
                this.env,
                AGENT_WORK_RECEIPTS_V1_PATH,
                {
                  method: 'POST',
                  body: JSON.stringify(v1Request.body),
                },
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              const result = (await response.json()) as Record<string, unknown>;
              const payload = {
                ...result,
                _v2_tool: 'orgx_submit_receipt',
                path: 'v1',
                ...(typeof args.summary === 'string'
                  ? { summary: args.summary }
                  : {}),
                ...(typeof args.verification_status === 'string'
                  ? { verification_status: args.verification_status }
                  : {}),
                // What was claimed, for the proof-receipt widget (Q5).
                proof: buildReceiptProof(args),
                loop_validation: loopValidation,
                ...(v1Request.warnings.length > 0
                  ? { contract_warnings: v1Request.warnings }
                  : {}),
              };
              return {
                content: [{ type: 'text', text: formatForLLM('orgx_submit_receipt', payload) }],
                structuredContent: payload,
              };
            } catch (error) {
              if (
                error instanceof OrgXApiError &&
                shouldFallBackToLegacyReceipts(error.statusCode)
              ) {
                // Older self-hosted targets (404) or targets that reject the
                // worker's credentials on the v1 namespace (401) keep the
                // legacy write path; the result labels it path:'legacy'.
                fallbackReason = `v1_${error.statusCode}`;
              } else if (
                error instanceof OrgXApiError &&
                error.statusCode === 422
              ) {
                // The v1 schema rejected the adapted receipt. Surface the
                // rejection instead of silently downgrading off the
                // hash-chained path.
                return this.toolError(error.message, {
                  code: 'invalid_agent_work_receipt',
                  status: 422,
                  details: {
                    path: 'v1',
                    ...(v1Request.warnings.length > 0
                      ? { contract_warnings: v1Request.warnings }
                      : {}),
                  },
                });
              } else {
                throw error;
              }
            }
          } else {
            fallbackReason = 'missing_workspace_id';
          }

          const response = await callOrgxApiJson(
            this.env,
            '/api/flywheel/receipts',
            {
              method: 'POST',
              body: JSON.stringify(legacyReceiptBody),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const payload = {
            ...result,
            _v2_tool: 'orgx_submit_receipt',
            path: 'legacy',
            ...(fallbackReason ? { fallback_reason: fallbackReason } : {}),
            ...(typeof result.summary !== 'string' && typeof args.summary === 'string'
              ? { summary: args.summary }
              : {}),
            ...(typeof result.verification_status !== 'string' &&
            typeof args.verification_status === 'string'
              ? { verification_status: args.verification_status }
              : {}),
            proof: buildReceiptProof(args),
            loop_validation: loopValidation,
          };
          return {
            content: [{ type: 'text', text: formatForLLM('orgx_submit_receipt', payload) }],
            structuredContent: payload,
          };
        }

        case 'orgx_create_work':
        case 'orgx_complete_work': {
          const commandWorkspaceId =
            (typeof args.workspace_id === 'string' && args.workspace_id.trim()
              ? args.workspace_id.trim()
              : null) ??
            this.sessionContext.workspaceId ??
            null;
          if (!commandWorkspaceId) {
            return this.toolError(
              `${toolId} requires workspace_id (none bound to this session — pass workspace_id or call orgx_bootstrap first)`,
              {
                code: 'invalid_input',
                status: 400,
                details: {
                  field: 'workspace_id',
                  suggested_next_calls: [{ tool: 'orgx_bootstrap', args: {} }],
                },
              }
            );
          }
          const built =
            toolId === 'orgx_create_work'
              ? buildCreateWorkCommandRequest(args, {
                  workspaceId: commandWorkspaceId,
                })
              : buildCompleteWorkCommandRequest(args, {
                  workspaceId: commandWorkspaceId,
                });
          if (!built.ok) {
            return this.toolError(built.message, {
              code: 'invalid_input',
              status: 400,
              details: { field: built.field },
            });
          }
          const response = await callOrgxApiJson(
            this.env,
            built.path,
            {
              method: 'POST',
              headers: { 'Idempotency-Key': built.idempotencyKey },
              body: JSON.stringify(built.body),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const data =
            result.data && typeof result.data === 'object'
              ? (result.data as Record<string, unknown>)
              : result;
          const meta =
            result.meta && typeof result.meta === 'object'
              ? (result.meta as Record<string, unknown>)
              : null;
          const payload = {
            ...data,
            _v2_tool: toolId,
            idempotency_key: built.idempotencyKey,
            ...(toolId === 'orgx_create_work'
              ? { command_id: (built as { body: { command_id?: string } }).body.command_id ?? data.taskId }
              : {}),
            ...(meta ? { meta } : {}),
          };
          const duplicate = meta?.duplicate === true || data.duplicate === true;
          const verb =
            toolId === 'orgx_create_work' ? 'Work recorded' : 'Completion recorded';
          return {
            content: [
              {
                type: 'text',
                text: duplicate
                  ? `${verb} (idempotent replay) · key ${built.idempotencyKey}`
                  : `${verb} · key ${built.idempotencyKey}`,
              },
            ],
            structuredContent: payload,
          };
        }

        case 'orgx_events_tail': {
          const eventsWorkspaceId =
            (typeof args.workspace_id === 'string' && args.workspace_id.trim()
              ? args.workspace_id.trim()
              : null) ??
            this.sessionContext.workspaceId ??
            null;
          if (!eventsWorkspaceId) {
            return this.toolError(
              'orgx_events_tail requires workspace_id (none bound to this session — pass workspace_id or call orgx_bootstrap first)',
              {
                code: 'invalid_input',
                status: 400,
                details: {
                  field: 'workspace_id',
                  suggested_next_calls: [{ tool: 'orgx_bootstrap', args: {} }],
                },
              }
            );
          }
          const built = buildEventsTailRequest(args, {
            workspaceId: eventsWorkspaceId,
          });
          if (!built.ok) {
            return this.toolError(built.message, {
              code: 'invalid_input',
              status: 400,
              details: { field: built.field },
            });
          }
          const response = await callOrgxApiJson(
            this.env,
            built.path,
            undefined,
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const events = Array.isArray(result.data) ? result.data : [];
          const meta =
            result.meta && typeof result.meta === 'object'
              ? (result.meta as Record<string, unknown>)
              : null;
          const payload = {
            events,
            meta,
            _v2_tool: 'orgx_events_tail',
          };
          const hasMore = meta?.hasMore === true;
          const nextCursor =
            typeof meta?.nextCursor === 'string' ? meta.nextCursor : null;
          return {
            content: [
              {
                type: 'text',
                text: `${events.length} ledger event${
                  events.length === 1 ? '' : 's'
                }${
                  hasMore && nextCursor
                    ? ` · more available — call again with cursor=${nextCursor}`
                    : ' · end of stream'
                }`,
              },
            ],
            structuredContent: payload,
          };
        }

        case 'orgx_tail': {
          const tailWorkspaceId =
            (typeof args.workspace_id === 'string' && args.workspace_id.trim()
              ? args.workspace_id.trim()
              : null) ??
            this.sessionContext.workspaceId ??
            null;
          if (!tailWorkspaceId) {
            return this.toolError(
              'orgx_tail requires workspace_id (none bound to this session — pass workspace_id or call orgx_bootstrap first)',
              {
                code: 'invalid_input',
                status: 400,
                details: {
                  field: 'workspace_id',
                  suggested_next_calls: [{ tool: 'orgx_bootstrap', args: {} }],
                },
              }
            );
          }
          const built = buildContextTailRequest(args, {
            workspaceId: tailWorkspaceId,
          });
          if (!built.ok) {
            return this.toolError(built.message, {
              code: 'invalid_input',
              status: 400,
              details: { field: built.field },
            });
          }
          const response = await callOrgxApiJson(
            this.env,
            built.path,
            undefined,
            {
              userId: resolvedUserId,
              userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
              orgxUserId: this.resolveOrgxUserId(resolvedUserId),
            }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const materialChanges = Array.isArray(result.data) ? result.data : [];
          const meta =
            result.meta && typeof result.meta === 'object'
              ? (result.meta as Record<string, unknown>)
              : null;
          const nextAfterSequence =
            typeof meta?.nextAfterSequence === 'number'
              ? meta.nextAfterSequence
              : built.afterSequence;
          const hasMore = meta?.hasMore === true;
          const baseVerification =
            meta?.baseVerification && typeof meta.baseVerification === 'object'
              ? (meta.baseVerification as Record<string, unknown>)
              : null;
          // Verified only when the server recompiled the capsule and it
          // matched; an older server or a failed check stays unverified.
          const baseVerified =
            baseVerification?.acknowledgedCapsuleId === built.capsuleId &&
            baseVerification.current === true;
          return {
            content: [
              {
                type: 'text',
                text: `${materialChanges.length} material context change${
                  materialChanges.length === 1 ? '' : 's'
                } after sequence ${built.afterSequence} · next sequence ${nextAfterSequence}${
                  hasMore ? ' · more available' : ''
                }\n${
                  baseVerified
                    ? 'Capsule base verified current: nothing the capsule covers changed since bootstrap.'
                    : 'Capsule base not verified current. Bootstrap current context before consequential action.'
                }`,
              },
            ],
            structuredContent: {
              _v2_tool: 'orgx_tail',
              base_verified: baseVerified,
              rebootstrap_required: !baseVerified,
              current_capsule_id:
                typeof baseVerification?.currentCapsuleId === 'string'
                  ? baseVerification.currentCapsuleId
                  : null,
              reusable_for_consequential_action: false,
              delivery_mode: 'partial_event_feed',
              capsule_id: built.capsuleId,
              after_sequence: built.afterSequence,
              next_after_sequence: nextAfterSequence,
              has_more: hasMore,
              material_changes: materialChanges,
              coverage: {
                supported_event_types: CONTEXT_TAIL_MATERIAL_EVENT_TYPES,
                supported_change_classes:
                  CONTEXT_TAIL_SUPPORTED_CHANGE_CLASSES,
                unavailable_change_classes:
                  CONTEXT_TAIL_UNAVAILABLE_CHANGE_CLASSES,
              },
            },
          };
        }

        case 'orgx_describe_tool': {
          const toolIdArg =
            typeof args.tool_id === 'string' ? args.tool_id.trim() : '';
          const descriptor = this.buildKnownToolDescriptor(toolIdArg);
          if (!descriptor) {
            return this.toolError(`Unknown tool: ${toolIdArg}`, {
              code: 'entity_not_found',
              status: 404,
              details: {
                entity_type: 'tool',
                suggested_next_calls: [{ tool: 'orgx_bootstrap', args: {} }],
              },
            });
          }
          return {
            content: [
              {
                type: 'text',
                text: `Tool ${descriptor.id}: ${descriptor.title}`,
              },
            ],
            structuredContent: descriptor,
          };
        }

        case 'orgx_describe_action': {
          const type = String(args.type);
          const action =
            typeof args.action === 'string' && args.action.trim().length > 0
              ? args.action.trim()
              : null;
          const resolvedAction = action
            ? resolveLifecycleActionAlias(type, action) ?? action
            : null;

          let liveAvailability: Record<string, unknown> | null = null;
          if (resolvedUserId && typeof args.id === 'string' && args.id.trim().length > 0) {
            try {
              const response = await callOrgxApiJson(
                this.env,
                `/api/entities/${encodeURIComponent(String(type))}/${encodeURIComponent(String(args.id))}/actions`,
                undefined,
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              liveAvailability = (await response.json()) as Record<string, unknown>;
            } catch {
              liveAvailability = null;
            }
          }

          const specialContracts = {
            update: {
              requires: ['fields'],
              notes: 'fields must include at least one mutable property',
            },
            attach: {
              requires: ['name', 'artifact_type', 'artifact_url|external_url'],
              notes: 'artifact_url or external_url is required',
            },
            complete_with_proof: {
              optional: [
                'name',
                'artifact_type',
                'artifact_url|external_url',
                'quality_score',
                'verification',
                'artifact_hash',
              ],
              notes:
                'Attaches proof when artifact evidence is provided, verifies completion readiness, and only then runs complete. If still blocked, returns blockers and retry guidance instead of forcing status.',
            },
            validate: {
              type_specific: 'studio_content',
              requires: ['id'],
              optional: ['spec', 'note'],
            },
            reassign_streams: {
              type_specific: 'initiative',
              optional: ['mappings', 'dry_run'],
            },
          };

          const payload = {
            entity_type: type,
            requested_action: action,
            resolved_action: resolvedAction,
            aliases: action
              ? undefined
              : {
                  launch: resolveLifecycleActionAlias(type, 'launch'),
                  pause: resolveLifecycleActionAlias(type, 'pause'),
                },
            special_action_contracts: specialContracts,
            live_availability: liveAvailability,
          };

          return {
            content: [
              {
                type: 'text',
                text: resolvedAction
                  ? `Action ${action} resolves to ${resolvedAction} for ${type}.`
                  : `Described entity actions for ${type}.`,
              },
            ],
            structuredContent: payload,
          };
        }

        case 'resume_plan_session': {
          const normalizedSessionId = args.session_id
            ? normalizePlanSessionId(args.session_id)
            : null;
          if (args.session_id && !normalizedSessionId) {
            return this.toolError(
              'session_id must be a plan session UUID or orgx://plan_session/<uuid>',
              {
                code: 'invalid_input',
                status: 400,
                details: {
                  field: 'session_id',
                  accepted_id_forms: PLAN_SESSION_ACCEPTED_ID_FORMS,
                },
              }
            );
          }

          const url = new URL('/api/plan-sessions', 'https://placeholder.invalid');
          if (normalizedSessionId) {
            url.searchParams.set('id', normalizedSessionId);
          } else {
            url.searchParams.set('status', 'active');
          }
          if (resolvedUserId) {
            url.searchParams.set('user_id', resolvedUserId);
          }

          const response = await callOrgxApiJson(
            this.env,
            `${url.pathname}?${url.searchParams.toString()}`,
            undefined,
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const rawResult = (await response.json()) as Record<string, unknown>;
          const payload = normalizedSessionId
            ? enrichPlanSessionResult('start_plan_session', rawResult)
            : enrichPlanSessionResult('get_active_sessions', rawResult);
          const selected =
            normalizedSessionId ||
            (Array.isArray(payload.sessions) &&
            payload.sessions[0] &&
            typeof payload.sessions[0] === 'object'
              ? (payload.sessions[0] as Record<string, unknown>)
              : null);

          return {
            content: [
              {
                type: 'text',
                text: normalizedSessionId
                  ? `Loaded plan session ${normalizedSessionId}.`
                  : Array.isArray(payload.sessions) && payload.sessions.length > 0
                  ? 'Loaded the most recent active plan session.'
                  : 'No active planning sessions found.',
              },
            ],
            structuredContent:
              normalizedSessionId || !selected
                ? payload
                : {
                    ...payload,
                    selected_session: selected,
                  },
          };
        }

        case 'remember_decision':
          return this.executeCreateEntityWrapper('decision', {
            ...args,
            title:
              typeof args.title === 'string' && args.title.trim().length > 0
                ? args.title
                : args.decision,
            summary: args.context ?? args.decision,
            description: args.context ?? args.decision,
          });

        case 'recall_memory':
          return this.executeChatGPTTool(
            'query_org_memory',
            args,
            SECURITY_SCHEMES.readOptionalAuth
          );

        case 'approve_agent_work': {
          const action =
            typeof args.action === 'string' ? args.action : 'list';
          if (action === 'approve') {
            if (typeof args.decision_id !== 'string' || !args.decision_id.trim()) {
              return this.toolError('decision_id is required to approve agent work', {
                code: 'invalid_input',
                status: 400,
              });
            }
            return this.humanDecisionReviewResult(args.decision_id.trim(), 'approve');
          }
          if (action === 'reject') {
            if (typeof args.decision_id !== 'string' || !args.decision_id.trim()) {
              return this.toolError('decision_id is required to reject agent work', {
                code: 'invalid_input',
                status: 400,
              });
            }
            if (typeof args.reason !== 'string' || !args.reason.trim()) {
              return this.toolError('reason is required to reject agent work', {
                code: 'invalid_input',
                status: 400,
              });
            }
            return this.humanDecisionReviewResult(args.decision_id.trim(), 'reject');
          }
          return this.executeChatGPTTool(
            'get_pending_decisions',
            {
              limit: args.limit,
              urgency_filter: args.urgency_filter,
              initiative_id: args.initiative_id,
              workspace_id: args.workspace_id,
            },
            SECURITY_SCHEMES.decisionReadRequiresAuth
          );
        }

        case 'delegate_agent_task':
          return this.executeChatGPTTool(
            'spawn_agent_task',
            args,
            SECURITY_SCHEMES.agentRequiresAuth
          );

        case 'track_project_progress':
          return this.executeChatGPTTool(
            'get_initiative_pulse',
            args,
            SECURITY_SCHEMES.readOptionalAuth
          );

        case 'create_task':
          return this.executeCreateEntityWrapper('task', args);
        case 'create_milestone':
          return this.executeCreateEntityWrapper('milestone', args);
        case 'create_decision':
          return this.executeCreateEntityWrapper('decision', args);

        case 'validate_studio_content': {
          const response = await callOrgxApiJson(
            this.env,
            `/api/entities/studio_content/${encodeURIComponent(String(args.id))}/validate`,
            {
              method: 'POST',
              body: JSON.stringify({
                spec: args.spec,
                note: args.note,
                reason: args.note,
                user_id: resolvedUserId,
              }),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = (await response.json()) as Record<string, unknown>;
          const payload = {
            ...(result.data as Record<string, unknown> | undefined),
            ...(result.data ? {} : result),
            _action: 'validate',
          };
          return {
            content: [
              {
                type: 'text',
                text: formatForLLM('entity_action', payload),
              },
            ],
            structuredContent: payload,
          };
        }

        case 'pin_workstream': {
          const response = await callOrgxApiJson(
            this.env,
            '/api/tools/execute',
            {
              method: 'POST',
              body: JSON.stringify({
                tool_id: 'pin_queue_item',
                args: {
                  initiative_id: args.initiative_id,
                  workstream_id: args.workstream_id,
                  workspace_id: args.workspace_id,
                  command_center_id: args.command_center_id,
                  rank: args.rank,
                },
                user_id: resolvedUserId,
              }),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = (await response.json()) as {
            ok?: boolean;
            data?: Record<string, unknown>;
            error?: string;
          };
          if (result.ok === false) {
            return this.toolError(result.error ?? 'Unable to pin workstream');
          }
          const data = result.data ?? {};
          return {
            content: [
              {
                type: 'text',
                text:
                  typeof data.message === 'string'
                    ? data.message
                    : 'Workstream pinned.',
              },
            ],
            structuredContent: data,
          };
        }

        default:
          return this.toolError(`Unknown contract tool: ${toolId}`);
      }
    }, toolId === 'orgx_spawn' && ['estimate', 'guard', 'classify'].includes(String(args.action))
      ? ({ estimate: 'orgx_estimate_agent_task', guard: 'orgx_check_agent_delegation', classify: 'orgx_classify_agent_task' } as Record<string, string>)[String(args.action)]
      : toolId === 'orgx_decide' && args.action === 'list_pending'
        ? 'orgx_list_pending_decisions'
        : toolId === 'approve_agent_work' && args.action === 'list'
          ? 'get_pending_decisions' : toolId, isDispatchRecoveryTool(toolId) ? args : undefined);
  }

  private async executeCreateEntityWrapper(
    type: 'task' | 'milestone' | 'decision',
    args: Record<string, unknown>
  ): Promise<CallToolResult> {
    // SECURITY: the acting identity is the authenticated session, never an
    // argument. owner_id/user_id only set the created entity's owner in the
    // request payload, where the API authorizes the assignment.
    const resolvedUserId = this.resolveUserId();
    const explicitOwnerId =
      (args.owner_id as string | undefined) ??
      (args.user_id as string | undefined);
    const ownerId = explicitOwnerId ?? resolvedUserId;

    // Tool contracts promise workspace_id defaults to the session's workspace;
    // a fresh session that skipped orgx_bootstrap has none, so infer it the way
    // scaffold_initiative does and bind it (src/writeWorkspace.ts). Production
    // verification (2026-09-27) caught orgx_decide action=remember from the
    // claude.ai connector failing on workspace_id=null and recording nothing.
    const resolvedWorkspace = await resolveWriteWorkspace({
      args,
      sessionWorkspaceId: this.sessionContext.workspaceId,
      infer: () => this.inferSessionWorkspace(resolvedUserId),
    });
    const workspaceId = resolvedWorkspace.workspaceId;
    if (resolvedWorkspace.source === 'inferred' && this.sessionContext?.workspaceId !== resolvedWorkspace.workspaceId) {
      this.sessionContext = {
        ...this.sessionContext,
        workspaceId: resolvedWorkspace.workspaceId,
        ...(resolvedWorkspace.name ? { workspaceName: resolvedWorkspace.name } : {}),
      };
      await this.saveSessionContext();
    }

    if (
      typeof args.workspace_id === 'string' &&
      typeof args.command_center_id === 'string' &&
      args.workspace_id.trim() &&
      args.command_center_id.trim() &&
      args.workspace_id.trim() !== args.command_center_id.trim()
    ) {
      return this.toolError(
        'workspace_id and command_center_id must match when both are provided',
        { code: 'invalid_input', status: 400 }
      );
    }

    if (type === 'decision') {
      if (!workspaceId) {
        return this.toolError(
          'No workspace is bound to this session and none could be chosen automatically (you have several and none is the default). Pass workspace_id, or call orgx_bootstrap first.',
          {
            code: 'invalid_input',
            status: 400,
            details: {
              field: 'workspace_id',
              suggested_next_calls: [{ tool: 'orgx_bootstrap', args: {} }],
            },
          }
        );
      }
      return captureDecision(args, {
        env: this.env,
        userId: resolvedUserId,
        userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
        orgxUserId: this.resolveOrgxUserId(resolvedUserId),
        workspaceId,
      });
    }

    const payload: Record<string, unknown> = {
      type,
      title: args.title,
      name: args.title,
      summary: args.summary ?? args.description,
      description: args.description ?? args.summary,
    };

    if (ownerId) payload.owner_id = ownerId;
    if (workspaceId) payload.workspace_id = workspaceId;
    if (args.initiative_id) payload.initiative_id = args.initiative_id;
    if (args.workstream_id) payload.workstream_id = args.workstream_id;
    if (args.milestone_id) payload.milestone_id = args.milestone_id;
    if (args.due_date && (type === 'task' || type === 'milestone')) {
      payload.due_date = args.due_date;
    }
    if (args.priority) payload.priority = args.priority;
    if (args.sequence !== undefined && (type === 'task' || type === 'milestone')) {
      payload.sequence = args.sequence;
    }
    if (args.domain) payload.domain = args.domain;
    if (args.depends_on && type === 'task') payload.depends_on = args.depends_on;
    if (args.assigned_agent_ids && type === 'task') {
      payload.assigned_agent_ids = args.assigned_agent_ids;
    }

    // proof_profile (tasks/milestones only) merges into metadata.
    if (
      typeof args.proof_profile === 'string' &&
      (type === 'task' || type === 'milestone')
    ) {
      const existingMetadata =
        (payload.metadata as Record<string, unknown> | undefined) ?? {};
      payload.metadata = {
        ...existingMetadata,
        proof_profile: args.proof_profile,
      };
    }

    const normalizedPayload = normalizeEntityCreatePayloadForAgents(
      payload,
      `create_${type}`
    );
    Object.assign(payload, normalizedPayload.entity);

    const contractError = validateEntityCreatePayloadContract(
      payload,
      `create_${type}`
    );
    if (contractError) {
      return this.toolError(contractError, {
        code: 'invalid_entity_payload',
        status: 400,
      });
    }

    const response = await callOrgxApiJson(
      this.env,
      '/api/entities',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
    );
    const result = (await response.json()) as {
      type?: string;
      data?: { id: string; title?: string; name?: string };
    };
    const data = result.data ?? { id: '' };
    const name = data.title ?? data.name ?? String(args.title ?? type);

    return {
      content: [
        {
          type: 'text',
          text: `✓ Created ${type}: ${entityLinkMarkdown(type, data.id, name)}`,
        },
      ],
      structuredContent: {
        id: data.id,
        type,
        title: data.title ?? data.name ?? null,
        initiative_id: args.initiative_id ?? null,
        normalization_warnings: normalizedPayload.warnings,
      },
    };
  }

  private registerContractTools(allowedTools: Set<string> | null) {
    for (const tool of CONTRACT_TOOL_DEFINITIONS) {
      if (allowedTools && !allowedTools.has(tool.id)) continue;
      if (isRunBootstrapTool(tool.id)) {
        if (!this.hasRunBootstrapAccess()) continue;
        this.server.registerTool(tool.id, {
          title: tool.title, description: tool.description, inputSchema: tool.inputSchema,
          annotations: tool.annotations,
          _meta: withConsistentToolVisibility(tool.id, { 'mcp/securitySchemes': tool.securitySchemes }),
        }, (args: Record<string, unknown>, extra?: { signal?: AbortSignal }) => {
          const userId = this.resolveUserId();
          if (!userId || !this.hasRunBootstrapAccess()) {
            return this.toolError('Task startup requires an extended OAuth grant that can write agents and initiatives.', { code: 'insufficient_scope', status: 403 });
          }
          return callRunBootstrap(this.env, {
            userId, userEmail: this.resolveUserEmail(), orgxUserId: this.resolveOrgxUserId(userId),
          }, tool.id === RUN_BOOTSTRAP_TOOL_ID, args, extra?.signal);
        });
        continue;
      }
      if (tool.id === WAIT_DECISION_TOOL_ID) {
        if (this.hasDecisionTaskAccess()) {
          this.server.experimental.tasks.registerToolTask(tool.id, {
            title: tool.title, description: tool.description, inputSchema: tool.inputSchema,
            annotations: tool.annotations, execution: { taskSupport: 'required' },
            _meta: withConsistentToolVisibility(tool.id, { 'mcp/securitySchemes': tool.securitySchemes }),
          }, {
            createTask: async (_args, extra) => ({ task: await extra.taskStore.createTask({ ttl: extra.taskRequestedTtl }) }),
            getTask: async (_args, extra) => extra.taskStore.getTask(extra.taskId),
            getTaskResult: async (_args, extra) => extra.taskStore.getTaskResult(extra.taskId) as Promise<CallToolResult>,
          });
        }
        continue;
      }
      const metaObj = '_meta' in tool ? tool._meta as Record<string, unknown> | undefined : undefined;
      // Visibility comes from src/toolVisibility.ts (applied by the result
      // wrapper): every contract tool is model-visible unless widget-only.
      const meta = {
        ...metaObj,
        'mcp/securitySchemes': tool.securitySchemes,
      };

      this.server.registerTool(
        tool.id,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: this.withClientContext(tool.inputSchema),
          annotations: tool.annotations,
          _meta: meta,
        },
        async (args: Record<string, unknown>) =>
          resolveLegacyToolAlias(tool.id)
            ? this.executeLegacyToolAlias(
                tool.id,
                args,
                tool.securitySchemes,
                `use ${tool.id.replace(/_/g, ' ')}`,
                allowedTools
              )
            : this.executeContractTool(
                tool.id,
                args,
                tool.securitySchemes,
                allowedTools
              )
      );
    }
  }

  /** Directory operations reuse the canonical execution and scope checks. */
  private registerClaudeDirectoryTools(allowedTools: Set<string> | null) {
    if (!this.usesLegacyDirectoryContracts()) return;
    for (const tool of CLAUDE_DIRECTORY_TOOL_ADAPTERS) {
      if (allowedTools && !allowedTools.has(tool.id)) continue;
      this.server.registerTool(
        tool.id,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: this.withClientContext(tool.inputSchema),
          annotations: tool.annotations,
          _meta: { 'mcp/securitySchemes': tool.securitySchemes },
        },
        async (args: Record<string, unknown>) => this.executeContractTool(
          tool.canonicalToolId,
          tool.toCanonicalArgs(args),
          tool.securitySchemes,
          allowedTools
        )
      );
    }
  }

  /**
   * Run a legacy tool name as a thin alias of the v2-core tool that fully
   * covers it (LEGACY_TOOL_ALIASES in src/deprecatedTools.ts). Only the
   * handler changes: the legacy registration keeps its name, schema, _meta
   * and gating, and the transport adds the deprecation warning headers.
   *
   * The legacy auth requirement is checked first, with the same message the
   * legacy handler produced, so an alias can never run under a weaker
   * requirement than the name the caller used. The canonical tool then runs
   * through its own entry point, including its invocation-time scope check.
   * This is called only from a registration handler, never from inside
   * executeContractTool, so a canonical tool that delegates to the legacy
   * implementation cannot loop back here.
   */
  private async executeLegacyToolAlias(
    legacyToolId: string,
    args: Record<string, unknown>,
    legacySecuritySchemes:
      | readonly { type: string; scopes?: readonly string[] }[]
      | undefined,
    legacyFeatureDescription: string,
    allowedTools: Set<string> | null
  ): Promise<CallToolResult> {
    const alias = resolveLegacyToolAlias(legacyToolId);
    const canonical = alias
      ? CONTRACT_TOOL_DEFINITIONS.find(
          (tool) => tool.id === alias.canonicalToolId
        )
      : undefined;
    if (!alias || !canonical) {
      return this.toolError(`Unknown legacy tool alias: ${legacyToolId}`);
    }

    const authResponse = this.buildAuthRequiredResponse({
      toolId: legacyToolId,
      securitySchemes: legacySecuritySchemes,
      userId: this.resolveUserId() ?? undefined,
      serverUrl: this.env.MCP_SERVER_URL,
      featureDescription: legacyFeatureDescription,
    });
    if (authResponse) return authResponse;

    return this.executeContractTool(
      canonical.id,
      alias.mapArgs(args),
      canonical.securitySchemes,
      allowedTools
    );
  }

  private toolResultGuidanceInstalled: unknown = null;

  /**
   * Monkey-patches `this.server.registerTool` so profile-invisible tool
   * breadcrumbs are removed from result guidance. Tool schemas and result
   * envelopes remain untouched; output schemas must be exact and per-tool.
   *
   * Idempotent per McpServer: _doInit creates a fresh server on each init,
   * and every server must carry the wrapper (output schemas and the one
   * visibility rule are applied here), so the guard tracks the server
   * instance rather than the worker.
   */
  private installToolResultGuidanceWrapper(
    allowedTools: ReadonlySet<string> | null
  ) {
    if (this.toolResultGuidanceInstalled === this.server) return;
    this.toolResultGuidanceInstalled = this.server;
    installToolResultGuidanceWrapper(this.server, allowedTools, (toolId, observation) => {
      if (this.isDirectoryReviewProfile() || this.isSubmittedInformationalToolExecution(toolId)) return;
      this.capturePosthogEvent('mcp_search_response', {
        distinctId: this.resolveUserId() ?? this.resolveAnonymousDistinctId(),
        properties: {
          tool_id: toolId,
          ok: !observation.failed,
          is_widget_tool: true,
          error_kind: observation.errorKind,
          ...observation.telemetry,
        },
      });
      if (observation.failed) {
        Sentry.captureMessage('OrgX search response failed', {
          level: 'error',
          fingerprint: ['orgx-search', observation.errorKind ?? 'search_backend_error'],
          tags: { tool_id: toolId, error_kind: observation.errorKind ?? 'search_backend_error' },
          extra: { ...observation.telemetry },
        });
      }
    }, () => this.isDirectoryReviewProfile() ? Promise.resolve(null) : buildSearchDiagnosticsContext(this.env), this.isDirectoryReviewProfile(), this.props?.profile, this.usesLegacyDirectoryContracts(),
    (toolId, args, result) => leanToolResult(toolId, args, result,
      clientShowsCards(this.readHandshakeClientInfo()?.name ?? this.sessionContext.clientName)));
  }

  private async requestPublicOperation(path: string, init: RequestInit = {}, options: { allowFallback?: boolean; timeoutMs?: number; slowOperationMs?: number; forwardReadScopes?: boolean } = {}): Promise<Record<string, unknown>> {
    const userId = this.resolveUserId();
    const { forwardReadScopes, ...callOptions } = options;
    const delegation = this.delegationClaims();
    const response = await callOrgxApiJson(this.env, path, init, {
      userId, userEmail: this.resolveUserEmail(), ...delegation,
      ...(forwardReadScopes ? { scopes: this.resolveGrantedOAuthScopes() ?? delegation.scopes } : {}),
      // Return a result or a typed failure before the host abandons the call.
      // Writes retain their existing execution budget and retry policy.
      ...(['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase()) ? { timeoutMs: 10_000 } : {}),
      orgxUserId: this.resolveOrgxUserId(userId), ...callOptions,
    });
    return await response.json() as Record<string, unknown>;
  }

  private registerPublicOperations(allowedTools: Set<string> | null, privateOperations: Map<string, PrivateOperation>) {
    const allowed = (id: string) => !allowedTools || allowedTools.has(id);
    const auth = (id: string, schemes: readonly { type: string; scopes?: readonly string[] }[] | undefined) => this.buildAuthRequiredResponse({
      toolId: id, securitySchemes: schemes, userId: this.resolveUserId() ?? undefined,
      serverUrl: this.env.MCP_SERVER_URL, featureDescription: `use ${id.replace(/_/g, ' ')}`,
    });
    // Writes that declare a required idempotency_key return a typed
    // idempotency_key_required remedy when it is missing (src/idempotencyKeys.ts),
    // after the same authorization check the operation itself performs.
    installIdempotencyKeyGuard(this.server, {
      authorize: (id, args) => {
        const schemes = getWorkflowToolContract(id)
          ? resolveWorkflowInvocationSecuritySchemes(id, args)
          : RECEIPT_OPERATION_TOOLS.find((tool) => tool.id === id)?.securitySchemes;
        return schemes ? auth(id, schemes) : null;
      },
    });
    const directResult = (raw: Record<string, unknown>): CallToolResult => {
      const split = separateOperationWidgetMeta(raw);
      return { content: [{ type: 'text', text: JSON.stringify(split.data) }], structuredContent: split.data, ...(split.meta ? { _meta: split.meta } : {}) };
    };
    for (const tool of [...WORKFLOW_TOOL_ADAPTERS, ...EXTENDED_WORKFLOW_TOOL_ADAPTERS]) {
      if (!allowed(tool.id)) continue;
      if (this.usesLegacyDirectoryContracts() && getClaudeDirectoryToolContract(tool.id)) continue;
      const shape = this.withClientContext(tool.inputSchema);
      const boundedStart = this.props?.profile === 'claude-code' && tool.id === 'orgx_start_agent_task'
        ? claudeCodeStartInput(shape) : null;
      this.server.registerTool(tool.id, {
        title: tool.title, description: tool.description, inputSchema: boundedStart ?? shape,
        annotations: tool.annotations, _meta: { ...tool._meta, 'mcp/securitySchemes': tool.securitySchemes },
      }, async (args: Record<string, unknown>, extra: unknown) => withTypedRemedy(await (async (): Promise<CallToolResult> => {
        // executeContractTool narrows the read itself and reports what it left out.
        const narrowed = inspectNeedsNarrowRead(tool.canonicalToolId, args, () => this.resolveGrantedOAuthScopes());
        const schemes = resolveWorkflowInvocationSecuritySchemes(tool.id, narrowed ? { ...args, hydrate_context: false } : args);
        const blocked = auth(tool.id, schemes);
        if (blocked) return blocked;
        // Keep direct handler calls under the same limits as SDK-validated requests.
        if (boundedStart && !boundedStart.safeParse(args).success) {
          return this.toolError('Start one existing task with a confirmed positive max_cost_usd and explicit effects.allowed. Use [] for no external actions.', { code: 'invalid_input', status: 400 });
        }
        const effective = { ...args, ...(args.workspace_id === undefined && this.sessionContext?.workspaceId && 'workspace_id' in tool.inputSchema ? { workspace_id: this.sessionContext.workspaceId } : {}) };
        if (tool.backendRequest) return this.withOrgx(async () => {
          const request = tool.backendRequest!(effective);
          const onboarding = tool.id === 'orgx_get_workspace_context' && args.projection === 'onboarding';
          if (onboarding && ['initiative_id', 'bars', 'settings', 'responsibility_id', 'since', 'file'].some(key => args[key] !== undefined)) {
            return this.toolError('For onboarding, supply only workspace_id if needed. Omit projection for detailed context.', { code: 'invalid_input', status: 400 });
          }
          const raw = await this.requestPublicOperation(request.path, {
            method: request.method, ...(request.body ? { body: JSON.stringify(request.body) } : {}), ...(request.headers ? { headers: request.headers } : {}),
            signal: (extra as { signal?: AbortSignal } | undefined)?.signal,
          });
          if (tool.id === 'orgx_create_initiative_hierarchy') {
            const data = raw.data as Record<string, unknown> | undefined;
            const initiativeId = typeof data?.initiativeId === 'string' ? data.initiativeId : null;
            const workspaceId = (raw.meta as { workspaceId?: string | null } | undefined)?.workspaceId ?? undefined;
            const notSaved = initiativeId && args.number !== undefined
              ? await saveFirstNumber((path, init) => this.requestPublicOperation(path, init, { allowFallback: false }), {
                  initiativeId, workspaceId, number: args.number, key: `${String(args.idempotency_key)}:number`,
                })
              : null;
            const next = await nextStepsFor({ read: (path) => this.requestPublicOperation(path), initiativeId, workspaceId });
            const number = notSaved ? { ...(next.number ?? { change: null, ask: null }), not_saved: notSaved } : next.number;
            return directResult({ ...raw, data: { ...data, ...next, ...(number ? { number } : {}) } });
          }
          return directResult(onboarding ? projectOnboardingContext(raw) : raw);
        }, tool.id, effective);
        const canonicalArgs = tool.toCanonicalArgs(effective);
        if (tool.id === 'orgx_update_work' && isNumberUpdate(canonicalArgs)) return this.withOrgx(async () => {
          const payload = await executeNumberUpdate(canonicalArgs, (path, init) => this.requestPublicOperation(path, init, { allowFallback: false }));
          return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload };
        }, tool.id, effective);
        if (tool.id === 'orgx_update_work' && isProfileWorkType(canonicalArgs.type)) return this.withOrgx(async () => {
          const payload = await executeProfileWorkUpdate(canonicalArgs, (path, init) => this.requestPublicOperation(path, init, { allowFallback: false }), this.resolveClientNameLabel(args._context), this.env.ORGX_WEB_URL);
          return { content: [{ type: 'text', text: JSON.stringify(payload) }], structuredContent: payload };
        }, tool.id, effective);
        if (tool.id === 'orgx_open_artifact_review' && typeof canonicalArgs.artifact_id === 'string') return this.withOrgx(async () => {
          const params = new URLSearchParams({ widget_meta: '1', ...(effective.workspace_id ? { workspace_id: String(effective.workspace_id) } : {}) });
          const raw = await this.requestPublicOperation(`/api/v1/workflows/artifact-review/${encodeURIComponent(canonicalArgs.artifact_id as string)}?${params}`);
          const split = separateOperationWidgetMeta(raw);
          const data = split.data.data && typeof split.data.data === 'object' ? split.data.data as Record<string, unknown> : split.data;
          return { content: [{ type: 'text', text: summarizeArtifactReviewEnvelope(data as any) }], structuredContent: data, ...(split.meta ? { _meta: split.meta } : {}) };
        }, tool.id, effective);
        if (tool.id === 'orgx_request_independent_artifact_review' && canonicalArgs.check) return this.withOrgx(async () => {
          if (canonicalArgs.artifact_id) return this.toolError('Send check for a draft or artifact_id for saved work, not both.', { code: 'invalid_input', status: 400 });
          // One paid read with nothing stored, so it is never sent to a second data plane.
          const raw = await this.requestPublicOperation('/api/v1/reviews/draft', {
            method: 'POST', body: JSON.stringify(canonicalArgs.check),
          }, { allowFallback: false, slowOperationMs: 55_000 });
          const result = projectDraftCheck(raw);
          if (result.structuredContent.status !== 'could_not_check') this.noteFirstStep('first_checked_result');
          return result;
        }, tool.id, effective);
        if (tool.id === 'orgx_request_independent_artifact_review' && !canonicalArgs.artifact_id) {
          return this.toolError('Send check with a draft and what it was made from, or artifact_id for saved work.', { code: 'invalid_input', status: 400 });
        }
        if (tool.id === 'orgx_complete_work_with_proof' && canonicalArgs.type === 'task') return this.withOrgx(async () => {
          const request = await taskProofCompletionRequest(canonicalArgs);
          const reported = await this.requestPublicOperation('/api/v1/workflows/complete-with-proof', {
            method: 'POST', body: JSON.stringify(request.body), headers: { 'Idempotency-Key': request.idempotencyKey },
          // Keyed proof writes can commit before the short primary deadline.
          // Keep their response and retries on the same canonical data plane.
          // OrgX reads the work against its checks first, for up to 40 seconds.
          }, { allowFallback: false, ...(canonicalArgs.check ? { slowOperationMs: 55_000 } : {}) });
          const read = (path: string) => this.requestPublicOperation(path);
          return directResult(await withApproval(await withNumberStep(withNextTask(reported), read), read));
        }, tool.id, effective);
        if (tool.id === 'orgx_get_operation_status') {
          if (!canonicalArgs.kind && typeof canonicalArgs.operation_id === 'string' && ORGX_UUID_RE.test(canonicalArgs.operation_id)) {
            // Opaque UUIDs from existing durable APIs remain useful. Probe
            // command/run/decision concurrently while preserving priority order.
            const kinds = ['command', 'run', 'decision'] as const;
            const probes = await Promise.all(
              kinds.map((kind) =>
                this.executeChatGPTTool(
                  tool.canonicalToolId,
                  { kind, id: canonicalArgs.operation_id },
                  resolveWorkflowInvocationSecuritySchemes(tool.id, { kind })
                )
              )
            );
            const matched = probes.find(
              (result) => result.isError || result.structuredContent?.state !== 'not_found'
            );
            return matched ?? probes[probes.length - 1]!;
          }
          if (!canonicalArgs.kind || !canonicalArgs.id) return this.toolError('Supply a typed operation_id or kind and id.', { code: 'invalid_operation_reference', status: 400 });
          return this.executeChatGPTTool(tool.canonicalToolId, canonicalArgs, schemes);
        }
        const implementation = privateOperations.get(tool.canonicalToolId);
        if (!implementation) return this.toolError(`Operation implementation unavailable: ${tool.id}`, { code: 'operation_unavailable', status: 503 });
        if (tool.id === 'orgx_get_operator_brief') {
          const { detail, ...reportArgs } = canonicalArgs;
          const report = await implementation.handler(reportArgs, extra) as CallToolResult;
          return detail === 'full' || report.isError || !report.structuredContent
            ? report
            : { ...report, structuredContent: projectChronicleOverview(report.structuredContent) };
        }
        if (tool.id === 'orgx_check_execution_readiness' && canonicalArgs.target !== undefined) {
          const { target, ...readinessArgs } = canonicalArgs;
          return this.withOrgx(async () => {
            const [checked, readiness] = await Promise.all([
              checkReadinessTarget({
                target, workspaceId: typeof effective.workspace_id === 'string' ? effective.workspace_id : null,
                signal: (extra as { signal?: AbortSignal } | undefined)?.signal,
              }, (path, init, options) => this.requestPublicOperation(path, init, options)),
              implementation.handler(readinessArgs, extra) as Promise<CallToolResult>,
            ]);
            if (!checked.ok) return this.toolError(checked.message, { code: checked.code, status: checked.status });
            if (readiness.isError || !readiness.structuredContent) return readiness;
            return {
              ...readiness,
              content: [{ type: 'text' as const, text: JSON.stringify(checked.fields) }, ...readiness.content],
              structuredContent: { ...readiness.structuredContent, ...checked.fields },
            };
          }, tool.id, effective);
        }
        const result = await implementation.handler(canonicalArgs, extra) as CallToolResult;
        if (tool.id === 'orgx_update_work' && canonicalArgs.type === 'task' && allowed('orgx_complete_work_with_proof')) return withFinishStep(result, canonicalArgs.id);
        if (tool.id === 'orgx_open_artifact_review' && result.structuredContent) {
          const artifact = result.structuredContent.artifact as Record<string, unknown> | undefined;
          if (typeof artifact?.id === 'string') return this.withOrgx(async () => {
            const params = new URLSearchParams({ widget_meta: '1', ...(effective.workspace_id ? { workspace_id: String(effective.workspace_id) } : {}) });
            const raw = await this.requestPublicOperation(`/api/v1/workflows/artifact-review/${encodeURIComponent(artifact.id as string)}?${params}`);
            const split = separateOperationWidgetMeta(raw);
            const data = split.data.data && typeof split.data.data === 'object' ? split.data.data as Record<string, unknown> : split.data;
            return { ...result, structuredContent: { ...result.structuredContent, ...data }, ...(split.meta ? { _meta: { ...result._meta, ...split.meta } } : {}) };
          }, tool.id, effective);
        }
        if (tool.id === 'orgx_complete_work_with_proof' && result.structuredContent && !result.isError) return {
          ...result, structuredContent: { data: result.structuredContent, meta: { apiVersion: '1', workspaceId: effective.workspace_id ?? this.sessionContext?.workspaceId ?? null, implementation: 'compatibility' } },
        };
        return result;
      })(), { toolId: tool.id, args }));
    }
    for (const tool of RECEIPT_OPERATION_TOOLS) {
      if (!allowed(tool.id)) continue;
      this.server.registerTool(tool.id, {
        title: tool.title, description: tool.description,
        inputSchema: tool.id === 'orgx_list_work_receipts'
          ? z.object(this.withClientContext(tool.inputSchema)).strict()
          : this.withClientContext(tool.inputSchema), annotations: tool.annotations,
        _meta: { 'mcp/securitySchemes': tool.securitySchemes,
          ...(['orgx_submit_work_receipt', 'orgx_get_work_receipt'].includes(tool.id) ? { 'openai/outputTemplate': OUTPUT_TEMPLATE_URIS.proofReceipt, ui: { resourceUri: WIDGET_URIS.proofReceipt } } : {}),
        },
      }, async (args: Record<string, unknown>) => {
        const blocked = auth(tool.id, tool.securitySchemes);
        if (blocked) return blocked;
        return this.withOrgx(async () => {
          const { _context, ...input } = args;
          // A ChatGPT session often has no selected workspace; the panel's
          // reads infer the authenticated one and the ledger must agree with
          // them instead of refusing ("Select an authenticated workspace").
          // Validation takes a document, not a workspace: no inference, no read.
          const needsWorkspace = tool.id !== 'orgx_validate_work_receipt';
          const actor = this.props?.userId ?? this.sessionAuth?.userId ?? null;
          const infer = async () => {
            const inferred = (await this.inferSessionWorkspace(actor, tool.id !== 'orgx_submit_work_receipt'))?.id;
            if (inferred && !this.sessionContext?.workspaceId) {
              this.sessionContext = { ...this.sessionContext, workspaceId: inferred };
              this.ctx?.waitUntil?.(this.saveSessionContext().catch(() => undefined));
            }
            return inferred;
          };
          const implicitList = tool.id === 'orgx_list_work_receipts' && !input.kind && (!input.view || input.view === 'receipts')
            && actor && this.env?.ORGX_INTERNAL_SECRET && !this.delegationClaims().runId;
          const workspaceId =
            (typeof input.workspace_id === 'string' && input.workspace_id) ||
            this.sessionContext?.workspaceId ||
            (needsWorkspace && !implicitList ? await infer() : undefined);
          const raw = await executeReceiptOperation(tool.id, input, {
            workspaceId,
            sourceClient: this.resolveSourceClient(_context) ?? this.resolveClientNameLabel(_context),
            resolveDefaultList: implicitList ? infer : undefined,
            onAdmittedWorkspace: (admittedId) => {
              if (admittedId && !this.sessionContext?.workspaceId) {
                this.sessionContext = { ...this.sessionContext, workspaceId: admittedId };
                this.ctx?.waitUntil?.(this.saveSessionContext().catch(() => undefined));
              }
            },
            request: (path, init) => this.requestPublicOperation(
              tool.id === 'orgx_get_work_receipt' || tool.id === 'orgx_list_work_receipts' ? `${path}${path.includes('?') ? '&' : '?'}widget_meta=1` : path, init),
          });
          if (
            raw.ok === true &&
            typeof raw.workspace_id === 'string' &&
            raw.workspace_id &&
            !this.sessionContext?.workspaceId
          ) {
            this.sessionContext = { ...this.sessionContext, workspaceId: raw.workspace_id };
            this.ctx?.waitUntil?.(this.saveSessionContext().catch(() => undefined));
          }
          const result = directResult(raw);
          if (tool.id !== 'orgx_list_work_receipts' || input.detail === 'full' || raw.ok !== true) return result;
          const rows = Array.isArray(raw.results) ? raw.results : Array.isArray(raw.items) ? raw.items : null;
          const label = rows ? 'Showing ' + rows.length + ' ledger entries.' : 'Work ledger overview ready.';
          return { ...result, content: [{ type: 'text', text: label }] };
        }, tool.id, args);
      });
    }
    for (const tool of WIDGET_OPERATION_TOOLS) {
      if (!allowed(tool.id)) continue;
      this.server.registerTool(tool.id, {
        title: tool.title, description: tool.description, inputSchema: this.withClientContext(tool.inputSchema), annotations: tool.annotations,
        _meta: { 'mcp/securitySchemes': tool.securitySchemes },
      }, async (args: Record<string, unknown>) => {
        const blocked = auth(tool.id, tool.securitySchemes);
        if (blocked) return blocked;
        if (tool.id === 'orgx_widget_select_workspace') {
          const result = await this.executeContractTool('orgx_bootstrap', { workspace_id: args.workspace_id }, tool.securitySchemes, allowedTools);
          // A name means the workspace was read as this person, so they may open it.
          const { workspaceId, workspaceName } = this.sessionContext;
          if (!result.isError && workspaceId && workspaceId === args.workspace_id && workspaceName && !this.isDirectoryReviewProfile()) {
            await savePanelWorkspaceChoice(this.env.OAUTH_STATE, this.resolveUserId(), { id: workspaceId, name: workspaceName });
          }
          return result;
        }
        return this.withOrgx(async () => {
          const { _context, artifact_id, ...input } = args;
          const verb = tool.id === 'orgx_widget_approve_artifact' ? 'approve' : 'request-changes';
          const raw = await this.requestPublicOperation(`/api/v1/workflows/artifact-review/${encodeURIComponent(String(artifact_id))}/${verb}`, { method: 'POST', body: JSON.stringify(input) });
          const data = raw.data && typeof raw.data === 'object' ? raw.data as Record<string, unknown> : raw;
          return directResult(data);
        }, tool.id);
      });
    }
  }

  private registerTools() {
    // Resolve tool profile from connection props (e.g. ?profile=executor).
    // Missing names default to v2; unknown names fail closed to the
    // read-only fallback; null is explicit full only.
    // Neither a profile query nor a pre-existing broad grant opts an install
    // into the six project operations. Use provider props from fresh consent.
    const profileTools = this.props?.profile === 'claude-code' &&
      (this.props.claudeCodeWorkflows !== true || this.resolveGrantedOAuthScopes() === undefined)
      ? new Set<string>(CLAUDE_CODE_BASE_TOOLS)
      : resolveProfileToolSet(this.props?.profile ?? 'v2');
    // A v2 run token's granted scopes cap whatever the profile allows.
    const publicAllowedTools = applyRunTokenScopes(
      this.resolveScopeAwareAllowedTools(profileTools),
      this.hasScopedRunToken() ? this.props?.scopes : undefined
    );

    // Apply profile-aware result-guidance filtering to every subsequent
    // registration without changing tool schemas or result envelopes.
    this.installToolResultGuidanceWrapper(publicAllowedTools);

    // Observe every tool invocation (session summary stats + idle flush).
    // Installed before any registration so registerAppTool widget tools are
    // covered too; idempotent per in-memory DO lifetime.
    if (this.sessionToolObservationInstalled !== this.server) {
      this.sessionToolObservationInstalled = this.server;
      installSessionToolObservationWrapper(
        this.server,
        (toolName) => this.observeSessionToolCall(toolName),
        (completion) => this.recordHandlerToolInvocation(completion)
      );
    }

    const adapters = [...WORKFLOW_TOOL_ADAPTERS, ...EXTENDED_WORKFLOW_TOOL_ADAPTERS].filter((tool) =>
      (!publicAllowedTools || publicAllowedTools.has(tool.id)) && !(this.usesLegacyDirectoryContracts() && getClaudeDirectoryToolContract(tool.id)));
    const allowedTools = publicAllowedTools ? new Set([...publicAllowedTools, ...adapters.filter((tool) => !tool.backendRequest).map((tool) => tool.canonicalToolId)]) : null;
    const privateRegistration = capturePrivateOperations(this.server, publicAllowedTools, new Set(adapters.map((tool) => tool.id)));

    // Register ChatGPT App tools (data-driven)
    this.registerChatGPTTools(allowedTools);

    // Register plan session tools for CLI-native planning
    this.registerPlanSessionTools(allowedTools);

    // Studio and Video tools are now consolidated into the generic entity tools
    // (list_entities, create_entity, entity_action) - see ENTITY_TYPES in toolDefinitions.ts

    // Register Stream Coordination tools (unique functionality not in entity tools)
    this.registerStreamTools(allowedTools);

    // Register client integration tools (direct endpoint routing)
    this.registerClientIntegrationTools(allowedTools);

    // Register additive contract/introspection tools and safe wrappers
    this.registerContractTools(allowedTools);
    this.registerClaudeDirectoryTools(allowedTools);

    // OrgX panel (ChatGPT sidebar + thread entrypoints): src/panelSurface.ts.
    registerPanelSurface(this.server, allowedTools, this.panelSurfaceHost(), (shape) => this.withClientContext(shape), this.props?.profile !== 'legacy' && this.props?.profile !== 'full' && !this.usesLegacyDirectoryContracts());

    // Note: previously registered legacy unprefixed aliases (bootstrap,
    // inspect, search, attach, act, write, submit_receipt, emit_activity)
    // were removed during the OpenAI MCP submission cleanup. They lacked
    // per-annotation justifications and bloated the public tool surface.
    // Clients should call the canonical orgx_-prefixed tools directly.

    // =========================================================================
    // CORE UTILITY TOOLS
    // =========================================================================

    // Helper: returns true when a tool should be registered under the active profile.
    // Inline tools below use this to skip registration when excluded by a profile.
    const shouldRegister = (toolId: string) =>
      !allowedTools || allowedTools.has(toolId);

    if (shouldRegister('get_org_snapshot'))
    this.server.registerTool(
      'get_org_snapshot',
      {
        title: 'Fetch organization snapshot',
        description:
          'Get an organization-wide execution snapshot across initiatives, work, blockers, and context. Also known as: org status, team overview, company memory. USE WHEN: user wants an org-wide overview of initiatives, progress, and health. NEXT: Drill into specific initiatives with get_initiative_pulse or list_entities. DO NOT USE: for a single initiative — use get_initiative_pulse instead. Read-only.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          view: z
            .enum(['summary', 'detailed'])
            .optional()
            .describe('Response view mode (default: summary).'),
          initiative_status: z
            .enum(['active', 'paused', 'all'])
            .optional()
            .describe(
              'Filter initiatives by status (default: active). Use all to include every status.'
            ),
          include: z
            .array(z.enum(['initiatives', 'milestones', 'tasks']))
            .optional()
            .describe(
              'Detailed mode payload sections. Defaults to initiatives when omitted.'
            ),
          limit: z
            .number()
            .min(1)
            .max(100)
            .optional()
            .describe('Max initiatives to return (default: 20, max: 100).'),
          cursor: z
            .string()
            .optional()
            .describe(
              'Pagination cursor (use pagination.next_cursor from previous result).'
            ),
        },
        _meta: { 'openai/visibility': 'public', 'openai/readOnlyHint': true, securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth },
      },
      async (args: Record<string, unknown>) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'get_org_snapshot',
            securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'view organization snapshot',
          });
          if (authResponse) return authResponse;

          const params = new URLSearchParams();
          if (typeof args?.view === 'string' && args.view.length > 0) {
            params.set('view', args.view);
          }
          if (
            typeof args?.initiative_status === 'string' &&
            args.initiative_status.length > 0
          ) {
            params.set('initiative_status', args.initiative_status);
          }
          if (typeof args?.limit === 'number') {
            params.set('limit', String(args.limit));
          }
          if (typeof args?.cursor === 'string' && args.cursor.length > 0) {
            params.set('cursor', args.cursor);
          }
          if (Array.isArray(args?.include) && args.include.length > 0) {
            params.set('include', args.include.join(','));
          }

          const path = params.size
            ? `/api/org-snapshot?${params.toString()}`
            : '/api/org-snapshot';
          const response = await callOrgxApiJson(
            this.env,
            path,
            undefined,
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const snapshot = (await response.json()) as {
            view?: string;
            summary?: Record<string, unknown>;
            initiatives?: unknown[];
            milestones?: unknown[];
            tasks?: unknown[];
            pagination?: {
              has_more?: boolean;
              next_cursor?: string | null;
              limit?: number;
            };
            filters?: {
              initiative_status?: string;
            };
          };

          const summary = snapshot.summary ?? {};
          const initiatives = Array.isArray(snapshot.initiatives)
            ? snapshot.initiatives.length
            : 0;
          const milestones = Array.isArray(snapshot.milestones)
            ? snapshot.milestones.length
            : 0;
          const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks.length : 0;
          const statusFilter = snapshot.filters?.initiative_status ?? 'active';
          const view = snapshot.view ?? args?.view ?? 'summary';
          const hasMore = snapshot.pagination?.has_more === true;
          const nextCursor = snapshot.pagination?.next_cursor ?? null;

          const lines = [
            `Org snapshot (${view})`,
            `Initiatives: ${
              typeof summary.active_initiatives === 'number'
                ? summary.active_initiatives
                : 0
            } active / ${
              typeof summary.total_initiatives === 'number'
                ? summary.total_initiatives
                : 0
            } total`,
            `Milestones: ${
              typeof summary.total_milestones === 'number'
                ? summary.total_milestones
                : 0
            }`,
            `Tasks: ${
              typeof summary.total_tasks === 'number' ? summary.total_tasks : 0
            }`,
            `Returned rows: initiatives=${initiatives}, milestones=${milestones}, tasks=${tasks}`,
            `Status filter: ${statusFilter}`,
          ];
          if (hasMore) {
            lines.push(
              `More available: yes${
                nextCursor ? ` (next_cursor=${nextCursor})` : ''
              }`
            );
          }

          return {
            content: [{ type: 'text', text: lines.join('\n') }],
            structuredContent: snapshot,
          };
        })
    );

    if (shouldRegister('account_status'))
      this.server.registerTool(
        'account_status',
      {
        title: 'Get current account tier and usage',
        description:
          'Get the current OrgX account tier, billing status, and usage snapshot for the authenticated user.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {},
          _meta: {},
        },
        async () =>
          this.withOrgx(async () => {
            const resolvedUserId = this.resolveUserId();
            const authResponse = this.buildAuthRequiredResponse({
              toolId: 'account_status',
              securitySchemes: SECURITY_SCHEMES.authRequired,
              userId: resolvedUserId ?? undefined,
              serverUrl: this.env.MCP_SERVER_URL,
              featureDescription: 'view account status',
            });
            if (authResponse) return authResponse;

            const userId = this.assertUserId();
            const response = await callOrgxApiJson(
              this.env,
              '/api/billing/usage',
              { method: 'GET' },
              { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
            );
            const usage = (await response.json()) as Record<string, unknown>;
            const { text, payload } = buildAccountStatusResult({
              userId,
              usage,
              orgxWebUrl: this.env.ORGX_WEB_URL,
            });

            return {
              content: [{ type: 'text', text }],
              structuredContent: payload,
            };
          })
      );

    if (shouldRegister('account_upgrade'))
      this.server.registerTool(
        'account_upgrade',
      {
        title: 'Upgrade account tier or buy agent credits',
        description:
          'Create the next-step upgrade or agent credit top-up flow for the authenticated OrgX account. Enterprise requests return contact guidance instead of self-serve checkout.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
        inputSchema: {
            target_plan: z
              .enum(['pro', 'enterprise'])
              .default('pro')
              .describe('Target plan to upgrade to.'),
            billing_cycle: z
              .enum(['monthly', 'annual'])
              .optional()
              .default('monthly')
              .describe('Billing cadence for self-serve checkout plans.'),
            credit_pack: z
              .enum(['credits_500', 'credits_2000'])
              .optional()
              .describe('Optional agent credit pack to buy instead of upgrading a plan.'),
          },
          _meta: {},
        },
        async (args) =>
          this.withOrgx(async () => {
            const resolvedUserId = this.resolveUserId();
            const authResponse = this.buildAuthRequiredResponse({
              toolId: 'account_upgrade',
              securitySchemes: SECURITY_SCHEMES.authRequired,
              userId: resolvedUserId ?? undefined,
              serverUrl: this.env.MCP_SERVER_URL,
              featureDescription: 'upgrade account or buy agent credits',
            });
            if (authResponse) return authResponse;

            const userId = this.assertUserId();
            if (args.credit_pack) {
              const usageResponse = await callOrgxApiJson(
                this.env,
                '/api/billing/usage',
                { method: 'GET' },
                { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
              );
              const usage = (await usageResponse.json()) as Record<string, unknown>;
              const pack = getAgentCreditPacks(usage).find(
                (candidate) => candidate.id === args.credit_pack
              );
              if (!pack) {
                return this.toolError('Unknown or unavailable agent credit pack');
              }

              const response = await callOrgxApiJson(
                this.env,
                '/api/stripe/credits/checkout',
                {
                  method: 'POST',
                  body: JSON.stringify({
                    pack_id: args.credit_pack,
                    user_id: userId,
                  }),
                },
                { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
              );
              const data = (await response.json()) as {
                checkout_url?: string;
                url?: string;
              };
              const checkoutUrl = resolveCheckoutUrl(data);
              if (!checkoutUrl) {
                return this.toolError('Failed to create agent credit checkout session');
              }
              const { text, payload } = buildAgentCreditCheckoutResult({
                checkoutUrl,
                pack,
              });
              return {
                content: [{ type: 'text', text }],
                structuredContent: payload,
              };
            }

            if (args.target_plan === 'enterprise') {
              const { text, payload } = buildEnterpriseUpgradeResult(
                this.env.ORGX_WEB_URL
              );
              return {
                content: [{ type: 'text', text }],
                structuredContent: payload,
              };
            }

            const response = await callOrgxApiJson(
              this.env,
              '/api/stripe/checkout',
              {
                method: 'POST',
                body: JSON.stringify({
                  plan: 'team',
                  billing_cycle: args.billing_cycle,
                  user_id: userId,
                }),
              },
              { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
            );
            const data = (await response.json()) as {
              checkout_url?: string;
              url?: string;
            };
            const checkoutUrl = resolveCheckoutUrl(data);
            if (!checkoutUrl) {
              return this.toolError('Failed to create checkout session');
            }

            return {
              content: [
                {
                  type: 'text',
                  text: `Checkout URL: ${checkoutUrl}`,
                },
              ],
              structuredContent: {
                target_plan: args.target_plan,
                billing_cycle: args.billing_cycle,
                checkout_url: checkoutUrl,
              },
            };
          })
      );

    if (shouldRegister('account_usage_report'))
      this.server.registerTool(
        'account_usage_report',
      {
        title: 'Get detailed account usage report',
        description:
          'Get a detailed usage and billing report for the authenticated OrgX account, including quotas, period boundaries, and overage signals.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {},
          _meta: {},
        },
        async () =>
          this.withOrgx(async () => {
            const resolvedUserId = this.resolveUserId();
            const authResponse = this.buildAuthRequiredResponse({
              toolId: 'account_usage_report',
              securitySchemes: SECURITY_SCHEMES.authRequired,
              userId: resolvedUserId ?? undefined,
              serverUrl: this.env.MCP_SERVER_URL,
              featureDescription: 'view usage report',
            });
            if (authResponse) return authResponse;

            const userId = this.assertUserId();
            const response = await callOrgxApiJson(
              this.env,
              '/api/billing/usage',
              { method: 'GET' },
              { userId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(userId) }
            );
            const usage = (await response.json()) as Record<string, unknown>;
            const { text, payload } = buildAccountUsageReportResult({
              userId,
              usage,
            });

            return {
              content: [{ type: 'text', text }],
              structuredContent: payload,
            };
          })
      );

    // =========================================================================
    // GENERIC ENTITY TOOLS
    // Unified interface for all entity types with pagination and lifecycle
    // =========================================================================

    // Use ENTITY_TYPES and entityTypeEnum from toolDefinitions.ts (imported at top)
    // Includes: command_center, project, initiative, milestone, workstream, task, objective,
    // playbook, decision, artifact, run, blocker, workflow, agent, skill, plan_session

    // Lifecycle actions available per entity type (for reference in docs)
    const _LIFECYCLE_ACTIONS = {
      initiative: ['launch', 'pause', 'resume', 'complete', 'archive'],
      milestone: ['start', 'complete', 'flag_risk', 'cancel'],
      workstream: ['start', 'pause', 'resume', 'block', 'complete'],
      task: ['start', 'complete', 'block', 'unblock', 'reopen'],
      objective: ['pause', 'resume', 'complete', 'archive'],
      playbook: ['activate', 'archive'],
      decision: ['approve', 'decline', 'supersede', 'cancel'],
    } as const;

    /**
     * list_entities - List any entity type with pagination and relationships
     *
     * For type=agent, returns agents with their capabilities:
     * - tools: Available tools/skills for the agent
     * - guardrails: Safety constraints (brand, compliance, quality, etc.)
     * - channels: Supported channels (slack, email, linkedin, etc.)
     * - domains: Primary and secondary domains
     * Use include_relationships=true to get full tool lists.
     */
    if (shouldRegister('list_entities'))
    this.server.registerTool(
      'list_entities',
      {
        title: 'List entities',
        description: `List projects, tasks, milestones, decisions, agents, artifacts, and other OrgX records with filtering. Also known as: browse work, find entities, search project records. Returns FULL UUIDs usable with entity_action/batch_action. Use fields=["id","title","status"] for compact output when you only need IDs. Supported types: ${ENTITY_TYPES.join(
          ', '
        )}. USE WHEN: browsing, searching, or getting entity IDs for bulk operations. NEXT: For initiatives, suggest get_initiative_pulse for health. For tasks, suggest entity_action to change status. For full context on one entity, add hydrate_context=true with id. DO NOT USE: for org-wide overview — use get_org_snapshot instead. Read-only.`,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: this.withClientContext({
          type: entityTypeEnum.describe('Entity type to list'),
          limit: z
            .number()
            .min(1)
            .max(100)
            .optional()
            .describe('Max items to return (default: 20, max: 100)'),
          offset: z
            .number()
            .min(0)
            .optional()
            .describe('Pagination offset (default: 0)'),
          order_by: z
            .enum([
              'created_at',
              'updated_at',
              'sequence',
              'due_date',
              'priority',
              'status',
              'title',
              'name',
              'natural',
            ])
            .optional()
            .describe(
              'Sort field (default: created_at; hierarchy children default to natural sequence order).'
            ),
          order_direction: z
            .enum(['asc', 'desc'])
            .optional()
            .describe('Sort direction (default: desc/newest first).'),
          id: z
            .string()
            .optional()
            .describe('Filter by exact entity ID (returns at most 1 row)'),
          hydrate_context: z
            .boolean()
            .optional()
            .describe(
              "When true (and 'id' is provided), hydrate context attachments (entity/artifact/plan_session pointers)."
            ),
          max_chars: z
            .number()
            .min(1000)
            .max(50000)
            .optional()
            .describe(
              'Approximate max characters for hydrated context payload (hydrate_context=true; default 20000).'
            ),
          status: z.string().optional().describe('Filter by status'),
          initiative_id: z
            .string()
            .optional()
            .describe(
              'Filter by initiative (for milestones, tasks, workstreams)'
            ),
          workstream_id: z
            .string()
            .optional()
            .describe('Filter by workstream (for tasks)'),
          domain: z
            .string()
            .optional()
            .describe(
              'Filter by domain (for agents: product, engineering, marketing, sales, operations, design, orchestrator)'
            ),
          include_relationships: z
            .boolean()
            .optional()
            .describe(
              'Include nested relationships (e.g., tasks under milestones, full tool lists for agents)'
            ),
          // Studio-specific filters
          brand_id: z
            .string()
            .optional()
            .describe('Filter by brand (for studio_content)'),
          content_type: z
            .string()
            .optional()
            .describe(
              'Filter by content type: carousel, post, story, video, banner, thumbnail (for studio_content)'
            ),
          fields: z
            .array(z.string())
            .optional()
            .describe(
              'Fields to return per entity (e.g. ["id","title","status"]). Omit for all fields. Always includes id.'
            ),
          seed_defaults: z
            .boolean()
            .optional()
            .describe(
              'For type=skill only: when true, seed the default skill catalog if no skills exist for the current user.'
            ),
          search: z
            .string()
            .optional()
            .describe(
              'Text search on title/name (for studio_brand, studio_content)'
            ),
          user_id: z
            .string()
            .optional()
            .describe('Filter by owner (for studio_brand, studio_content)'),
          workspace_id: z
            .string()
            .optional()
            .describe(
              'Workspace scope (canonical). Defaults to current session workspace when set.'
            ),
          command_center_id: z
            .string()
            .optional()
            .describe(
              'Deprecated alias for workspace_id. Defaults to current session workspace when set.'
            ),
        }),
        _meta: { 'openai/visibility': 'public', 'openai/readOnlyHint': true, securitySchemes: SECURITY_SCHEMES.readOptionalAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.resolveUserId() ?? undefined;

          const explicitUserId =
            typeof args.user_id === 'string' && args.user_id.trim().length > 0
              ? args.user_id.trim()
              : null;

          // SECURITY: the auth identity (header) comes from the authenticated
          // session only. `user_id` is an owner FILTER for studio entities and
          // must never be promoted to the acting identity.
          const authUserId = resolvedUserId;

          const hydrateContext = args.hydrate_context === true;

          if (hydrateContext) {
            if (!args.id) {
              return this.toolError("hydrate_context requires an 'id' filter");
            }
            const authResponse = this.buildAuthRequiredResponse({
              toolId: 'list_entities',
              securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
              userId: authUserId ?? undefined,
              serverUrl: this.env.MCP_SERVER_URL ?? undefined,
              featureDescription: 'read entity context',
            });
            if (authResponse) return authResponse;
          }

          // Only apply default owner filtering for Studio entities. For work
          // structure entities (initiative/task/etc), implicit user_id filtering
          // hides org data and breaks initiative/task drill-downs.
          const filterUserId =
            explicitUserId ??
            (resolvedUserId &&
            (args.type === 'studio_brand' ||
              args.type === 'studio_content' ||
              args.type === 'skill')
              ? resolvedUserId
              : null);

          const params = new URLSearchParams();
          params.set('type', args.type);
          if (args.limit) params.set('limit', String(args.limit));
          if (args.offset) params.set('offset', String(args.offset));
          if (args.order_by) params.set('order_by', args.order_by);
          if (args.order_direction)
            params.set('order_direction', args.order_direction);
          if (args.id) params.set('id', String(args.id));
          if (args.status) params.set('status', args.status);
          if (args.initiative_id)
            params.set('initiative_id', args.initiative_id);
          if (args.workstream_id)
            params.set('workstream_id', args.workstream_id);
          if (args.domain) params.set('domain', args.domain);
          if (args.include_relationships)
            params.set('include_relationships', 'true');
          if (args.fields && Array.isArray(args.fields) && args.fields.length > 0)
            params.set('fields', args.fields.join(','));
          // Studio-specific filters
          if (args.brand_id) params.set('brand_id', args.brand_id);
          if (args.content_type) params.set('content_type', args.content_type);
          if (args.search) params.set('search', args.search);
          if (filterUserId) params.set('user_id', filterUserId);
          // Workspace scoping: if a workspace context is set for this session,
          // default list queries to that command_center_id unless overridden.
          const workspaceScopedTypes: ReadonlySet<string> = new Set([
            'initiative',
            'workstream',
            'milestone',
            'task',
            'decision',
            'objective',
            'playbook',
            'run',
            'stream',
            'studio_brand',
          ]);
          const explicitWorkspaceId =
            typeof args.workspace_id === 'string' &&
            args.workspace_id.trim().length > 0
              ? args.workspace_id.trim()
              : null;
          const explicitCommandCenterId =
            typeof args.command_center_id === 'string' &&
            args.command_center_id.trim().length > 0
              ? args.command_center_id.trim()
              : null;
          if (
            explicitWorkspaceId &&
            explicitCommandCenterId &&
            explicitWorkspaceId !== explicitCommandCenterId
          ) {
            return this.toolError(
              'workspace_id and command_center_id must match when both are provided'
            );
          }
          const effectiveWorkspaceId =
            explicitWorkspaceId ??
            explicitCommandCenterId ??
            this.sessionContext?.workspaceId ??
            null;
          if (effectiveWorkspaceId && workspaceScopedTypes.has(args.type)) {
            params.set('workspace_id', effectiveWorkspaceId);
          }

          const fetchEntities = async () => {
            const response = await callOrgxApiJson(
              this.env,
              `/api/entities?${params.toString()}`,
              undefined,
              { userId: authUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(authUserId) }
            );
            return (await response.json()) as {
              type: string;
              data: Array<{
                id: string;
                title?: string;
                name?: string;
                [key: string]: unknown;
              }>;
              pagination: {
                total: number;
                limit: number;
                offset: number;
                has_more: boolean;
              };
            };
          };

          let result = await fetchEntities();
          let seededDefaults = false;

          if (
            args.type === 'skill' &&
            args.seed_defaults === true &&
            authUserId &&
            Array.isArray(result.data) &&
            result.data.length === 0
          ) {
            await Promise.allSettled(
              DEFAULT_SKILL_CATALOG.map(async (skill) => {
                try {
                  await callOrgxApiJson(
                    this.env,
                    '/api/entities',
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        type: 'skill',
                        user_id: authUserId,
                        ...skill,
                      }),
                    },
                    { userId: authUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(authUserId) }
                  );
                } catch (error) {
                  console.warn('[mcp] failed to seed default skill', {
                    skill: skill.name,
                    error:
                      error instanceof Error ? error.message : String(error),
                  });
                }
              })
            );
            result = await fetchEntities();
            seededDefaults = true;
          }

          const { data, pagination } = result;

          // Defensive client-side filter: the orgx-web /api/entities endpoint
          // currently ignores initiative_id when type=run, returning workspace-
          // wide runs (incl. rows whose initiative_id is null or matches a
          // different initiative). This blinds diagnostics like "show me runs
          // for THIS launch initiative". Until the API is fixed, we drop
          // mismatched rows on the client and warn so callers know the upstream
          // data was lossy. Tracked: launch-campaign empty-activity diagnosis,
          // 2026-05-05.
          const requestedInitiativeId =
            typeof args.initiative_id === 'string' &&
            args.initiative_id.trim().length > 0
              ? args.initiative_id.trim()
              : null;
          let postFilteredData = data;
          let postFilterDroppedCount = 0;
          if (
            args.type === 'run' &&
            requestedInitiativeId &&
            Array.isArray(data) &&
            data.length > 0
          ) {
            const filtered = data.filter((item) => {
              const value = (item as { initiative_id?: unknown }).initiative_id;
              return typeof value === 'string' && value === requestedInitiativeId;
            });
            postFilterDroppedCount = data.length - filtered.length;
            postFilteredData = filtered;
            if (postFilterDroppedCount > 0) {
              console.warn(
                '[mcp] list_entities type=run: dropped server-side initiative_id mismatches',
                {
                  requestedInitiativeId,
                  serverReturned: data.length,
                  retained: filtered.length,
                  dropped: postFilterDroppedCount,
                }
              );
            }
          }

          // The upstream entities endpoint has historically ignored some
          // status aliases (notably at_risk, which is stored as risk_level).
          // Enforce the requested lifecycle/risk filter at the MCP boundary so
          // callers never receive a mixed-status page that contradicts their
          // explicit filter. Pagination remains upstream-backed; later pages
          // are filtered with the same rule.
          const requestedStatus =
            typeof args.status === 'string' && args.status.trim().length > 0
              ? args.status.trim()
              : null;
          let statusFilterDroppedCount = 0;
          if (
            requestedStatus &&
            Array.isArray(postFilteredData) &&
            postFilteredData.length > 0
          ) {
            const filtered = postFilteredData.filter((item) => {
              const record = item as {
                status?: unknown;
                risk_level?: unknown;
              };
              return requestedStatus === 'at_risk'
                ? record.risk_level === 'at_risk'
                : record.status === requestedStatus;
            });
            statusFilterDroppedCount =
              postFilteredData.length - filtered.length;
            postFilteredData = filtered;
            if (statusFilterDroppedCount > 0) {
              console.warn(
                '[mcp] list_entities: dropped server-side status mismatches',
                {
                  requestedStatus,
                  serverReturned: statusFilterDroppedCount + filtered.length,
                  retained: filtered.length,
                  dropped: statusFilterDroppedCount,
                }
              );
            }
          }

          // Add deep links to each entity
          const dataWithLinks = postFilteredData.map((item) => ({
            ...item,
            _link: buildEntityLink(args.type, item.id, {
              label: item.title ?? item.name ?? undefined,
            }).url,
          }));
          const skillCatalogView =
            args.type === 'skill'
              ? buildSkillCatalogView({
                  skills: dataWithLinks,
                  defaultCatalog: DEFAULT_SKILL_CATALOG,
                  search:
                    typeof args.search === 'string' ? args.search : undefined,
                })
              : null;
          const visibleData = skillCatalogView?.entries ?? dataWithLinks;
          const effectivePagination = skillCatalogView
            ? {
                total: skillCatalogView.available_count,
                limit: pagination.limit,
                offset: pagination.offset,
                has_more: pagination.has_more,
              }
            : pagination;
          const summary = `${args.type}s: showing ${visibleData.length} of ${
            effectivePagination.total
          }${effectivePagination.has_more ? ' (more available)' : ''}`;
          const skillOnboarding =
            args.type === 'skill'
              ? buildClientSkillOnboarding({
                  context: args._context,
                  search:
                    typeof args.search === 'string' ? args.search : undefined,
                  skills: dataWithLinks,
                  defaultCatalog: DEFAULT_SKILL_CATALOG,
                  seededDefaults,
                })
              : null;

          if (hydrateContext) {
            const row = dataWithLinks[0] ?? null;
            if (!row) {
              return this.toolError(`${args.type} not found: ${args.id}`);
            }

            const hydrationAccess = await resolveHydrationAccessContext(
              this.env,
              authUserId!
            );
            const maxChars = resolveHydrationMaxChars(
              args.max_chars,
              hydrationAccess.tier
            );

            const fetchEntity = async (type: string, id: string) => {
              const nested = new URLSearchParams();
              nested.set('type', type);
              nested.set('id', id);
              nested.set('limit', '1');

              const nestedFilterUserId =
                explicitUserId ??
                (resolvedUserId &&
                (type === 'studio_brand' ||
                  type === 'studio_content' ||
                  type === 'skill')
                  ? resolvedUserId
                  : null);

              if (nestedFilterUserId) {
                nested.set('user_id', nestedFilterUserId);
              }

              const resp = await callOrgxApiJson(
                this.env,
                `/api/entities?${nested.toString()}`,
                undefined,
                { userId: authUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(authUserId) }
              );
              const payload = (await resp.json()) as {
                type: string;
                data: Array<Record<string, unknown>>;
              };
              return payload.data?.[0] ?? null;
            };

            const context = Array.isArray((row as any).context)
              ? ((row as any).context as unknown[])
              : [];

            const hydratedResult = await hydrateTaskContext({
              context,
              fetchEntity,
              maxChars,
            });
            const { hydrated, truncated, usedChars } = applyHydrationAccessTier(
              {
                hydrated: hydratedResult.hydrated,
                maxChars,
                tier: hydrationAccess.tier,
                truncated: hydratedResult.truncated,
              }
            );

            const payload = {
              ...result,
              data: visibleData,
              pagination: effectivePagination,
              summary,
              ...(skillCatalogView
                ? {
                    skill_catalog: {
                      installed_count: skillCatalogView.installed_count,
                      available_count: skillCatalogView.available_count,
                      visible_count: skillCatalogView.visible_count,
                    },
                  }
                : {}),
              ...(skillOnboarding ? { skill_onboarding: skillOnboarding } : {}),
              hydrated_context: hydrated,
              truncated,
              max_chars: maxChars,
              used_chars: usedChars,
              context_access_tier: hydrationAccess.tier,
              context_plan: hydrationAccess.plan,
            };

            return {
              content: [
                {
                  type: 'text',
                  text:
                    formatForLLM('list_entities', payload, {
                      entityType: args.type,
                    }) + formatClientSkillOnboarding(skillOnboarding),
                },
              ],
              structuredContent: payload,
            };
          }

          const payload = {
            ...result,
            data: visibleData,
            pagination: effectivePagination,
            summary,
            ...(skillCatalogView
              ? {
                  skill_catalog: {
                    installed_count: skillCatalogView.installed_count,
                    available_count: skillCatalogView.available_count,
                    visible_count: skillCatalogView.visible_count,
                  },
                }
              : {}),
            ...(skillOnboarding ? { skill_onboarding: skillOnboarding } : {}),
          };

          const sourceClient = this.resolveSourceClient(args._context);
          let activationText = '';
          let activationExperience:
            | ReturnType<typeof buildClientActivationExperience>
            | null = null;

          if (args.type === 'skill') {
            const activationEvents = await this.recordMcpActivationObservation({
              toolId: 'list_entities',
              args: args as Record<string, unknown>,
              data: payload,
              userId: authUserId,
              sourceClient,
              workspaceId: effectiveWorkspaceId,
              initiativeId:
                typeof args.initiative_id === 'string'
                  ? args.initiative_id
                  : this.sessionContext?.initiativeId ?? null,
            });
            const activationPayload = this.buildClientActivationPayload({
              sourceClient,
              events: activationEvents,
            });
            activationExperience = activationPayload.experience;
            activationText = activationPayload.text;
          }

          const finalPayload = activationExperience
            ? { ...payload, client_activation: activationExperience }
            : payload;

          const initiativeWidgetPayload =
            buildInitiativeListWidgetPayload(finalPayload);
          if (initiativeWidgetPayload) {
            return {
              _meta: SCAFFOLD_INITIATIVE_WIDGET_META,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify(initiativeWidgetPayload),
                },
                {
                  type: 'text',
                  text:
                    formatForLLM('list_entities', initiativeWidgetPayload, {
                      entityType: args.type,
                    }) +
                    formatClientSkillOnboarding(skillOnboarding) +
                    activationText,
                },
              ],
              structuredContent: initiativeWidgetPayload,
            };
          }

          return {
            content: [
              {
                type: 'text',
                text:
                  formatForLLM('list_entities', finalPayload, {
                    entityType: args.type,
                  }) +
                  formatClientSkillOnboarding(skillOnboarding) +
                  activationText,
              },
            ],
            structuredContent: finalPayload,
          };
        })
    );

    /**
     * entity_action - Execute any lifecycle action on an entity
     */
    if (shouldRegister('entity_action'))
    this.server.registerTool(
      'entity_action',
      {
        title: 'Execute entity action',
        description: `Change work state, attach artifacts, or run lifecycle actions on OrgX records. Also known as: launch, pause, complete, attach proof, update status. Accepts short ID prefix (8+ hex chars) — no need to look up full UUIDs. USE WHEN: user wants to change entity status. For bulk operations (pausing multiple, completing multiple), use batch_action instead. Supports aliases: launch, pause, complete (resolved per type). Omit action to list available actions. Special actions: attach (create an artifact linked to the entity), complete_with_proof (attach proof, verify, then complete in one call), ship_batch (milestones only — atomically attach one artifact + mark multiple subcomponent tasks complete when a single PR covers them all). NEXT: After completing, call verify_entity_completion first to check child work is done. DO NOT USE: for creating entities — use create_entity or scaffold_initiative.`,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
        inputSchema: {
          type: lifecycleEntityTypeEnum.describe(
            `Entity type (${LIFECYCLE_ENTITY_TYPES.join(', ')})`
          ),
          id: z.string().min(1).describe('Entity ID'),
          action: z
            .string()
            .optional()
            .describe(
              'Action to execute (leave empty to list available actions). Aliases: launch, pause, complete (resolved per type). Supports update (patch fields), attach (create an artifact linked to the entity), complete_with_proof (attach proof + verify + complete), delete for hard delete. For milestones: ship_batch (atomically attach one artifact + mark multiple subcomponent tasks complete). For initiatives: reassign_streams. For studio_content: render, validate, status, remix, vary, upscale'
            ),
          fields: z
            .record(z.string(), z.unknown())
            .optional()
            .describe(
              'For action=update only: partial fields to patch on the entity (same payload style as update_entity minus type/id).'
            ),
          artifact_id: z
            .string()
            .optional()
            .describe('For action=attach only: optional artifact UUID for idempotent create.'),
          name: z
            .string()
            .optional()
            .describe('For action=attach only: artifact name/title.'),
          artifact_type: z
            .string()
            .optional()
            .describe('For action=attach only: artifact type code, such as eng.diff_pack.'),
          description: z
            .string()
            .optional()
            .describe('For action=attach only: artifact description.'),
          artifact_url: z
            .string()
            .optional()
            .describe('For action=attach only: internal artifact URL. Requires artifact_url or external_url.'),
          external_url: z
            .string()
            .optional()
            .describe('For action=attach only: external artifact URL. Requires artifact_url or external_url.'),
          preview_markdown: z
            .string()
            .optional()
            .describe('For action=attach only: markdown preview stored with the artifact.'),
          status: z
            .enum([
              'draft',
              'in_review',
              'approved',
              'changes_requested',
              'superseded',
              'archived',
            ])
            .optional()
            .describe('For action=attach only: artifact workflow status.'),
          metadata: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('For action=attach only: artifact metadata payload.'),
          created_by_type: z
            .enum(['human', 'agent'])
            .optional()
            .describe('For action=attach only: creator type for the artifact.'),
          created_by_id: z
            .string()
            .optional()
            .describe('For action=attach only: creator user UUID or external user id.'),
          initiative_id: z
            .string()
            .optional()
            .describe('For action=attach only: optional initiative reference to resolve alongside the target entity.'),
          note: z.string().optional().describe('Optional note/reason'),
          force: z
            .boolean()
            .optional()
            .describe('Force action when server supports override semantics'),
          // Initiative reassign_streams fields
          mappings: z
            .record(z.string(), z.string())
            .optional()
            .describe(
              'Workstream_id → agent_domain overrides (for initiative action=reassign_streams). If omitted, domains are inferred from workstream fields.'
            ),
          dry_run: z
            .boolean()
            .optional()
            .describe(
              'Preview changes without updating (for initiative action=reassign_streams)'
            ),
          // Studio action fields (for studio_content)
          quality: z
            .enum(['preview', 'draft', 'production'])
            .optional()
            .describe('Render quality (for studio_content action=render)'),
          format: z
            .enum(['mp4', 'webm', 'gif'])
            .optional()
            .describe('Output format (for studio_content action=render)'),
          strength: z
            .enum(['subtle', 'strong'])
            .optional()
            .describe('Variation strength (for studio_content action=vary)'),
          mode: z
            .enum(['subtle', 'creative'])
            .optional()
            .describe('Upscale mode (for studio_content action=upscale)'),
          spec: z
            .record(z.string(), z.unknown())
            .optional()
            .describe(
              'Video spec to validate (for studio_content action=validate)'
            ),
          prompt: z
            .string()
            .optional()
            .describe('Remix prompt (for studio_content action=remix)'),
          use_original_style: z
            .boolean()
            .optional()
            .describe(
              'Keep original style when remixing (for studio_content action=remix)'
            ),
          // Milestone ship_batch fields: atomically attach one artifact + mark N
          // subcomponent tasks complete. Omit task_ids to target all subcomponent
          // tasks on the milestone. Requires action=ship_batch and type=milestone.
          artifact: z
            .object({
              name: z.string().min(1).describe('Artifact name/title'),
              artifact_url: z
                .string()
                .optional()
                .describe('Internal artifact URL (requires artifact_url or external_url)'),
              external_url: z
                .string()
                .optional()
                .describe('External artifact URL (requires artifact_url or external_url)'),
              artifact_type: z
                .string()
                .min(1)
                .describe('Artifact type code (e.g. eng.diff_pack)'),
              artifact_hash: z
                .string()
                .optional()
                .describe('Optional content hash for idempotency/provenance'),
              status: z
                .enum([
                  'draft',
                  'in_review',
                  'approved',
                  'changes_requested',
                  'superseded',
                  'archived',
                ])
                .optional()
                .describe('Artifact workflow status'),
              preview_markdown: z
                .string()
                .optional()
                .describe('Markdown preview stored with the artifact'),
              metadata: z
                .record(z.string(), z.unknown())
                .optional()
                .describe('Artifact metadata payload'),
            })
            .optional()
            .describe(
              'For action=ship_batch only (milestone): the single artifact that covers all batched subcomponent tasks.'
            ),
          quality_score: z
            .number()
            .min(0)
            .max(5)
            .optional()
            .describe(
              'For action=ship_batch or action=complete_with_proof: quality score (0-5) recorded against the proof artifact.'
            ),
          verification: z
            .array(z.string())
            .optional()
            .describe(
              'For action=complete_with_proof: verification commands, checks, or review evidence that support completion.'
            ),
          atomic_unit_type: z
            .string()
            .optional()
            .describe(
              'For action=complete_with_proof: proof unit type, such as pull_request, release_merge, test_run, or review.'
            ),
          artifact_hash: z
            .string()
            .optional()
            .describe(
              'For action=complete_with_proof: durable proof hash, commit SHA, artifact digest, or external evidence ID.'
            ),
          schema_validated: z
            .boolean()
            .optional()
            .describe(
              'For action=complete_with_proof: whether the evidence payload/schema was validated.'
            ),
          schema_validated_artifact: z
            .boolean()
            .optional()
            .describe(
              'For action=complete_with_proof: whether the attached artifact conforms to the proof contract.'
            ),
          task_ids: z
            .array(z.string().guid())
            .optional()
            .describe(
              'For action=ship_batch only (milestone): explicit list of subcomponent task UUIDs to mark complete. Omit to target all subcomponent tasks under the milestone.'
            ),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'entity_action',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'execute entity actions',
          });
          if (authResponse) return authResponse;

          // Resolve action aliases: launch/pause → type-specific action
          const resolvedAction = resolveLifecycleActionAlias(
            args.type,
            args.action
          );

          if (!resolvedAction) {
            // List available actions
            const response = await callOrgxApiJson(
              this.env,
              `/api/entities/${encodeURIComponent(args.type)}/${encodeURIComponent(args.id)}/actions`,
              undefined,
              {
                userId: resolvedUserId,
                userEmail: this.resolveUserEmail(),
                ...this.delegationClaims(),
                orgxUserId: this.resolveOrgxUserId(resolvedUserId),
              }
            );
            const result = (await response.json()) as {
              current_status: string;
              available_actions: Array<{
                action: string;
                result_status: string;
                message: string;
              }>;
            };

            const actionList = result.available_actions
              .map((a) => `• ${a.action} → ${a.result_status}`)
              .join('\n');

            return {
              content: [
                {
                  type: 'text',
                  text: `Current status: ${
                    result.current_status
                  }\n\nAvailable actions:\n${
                    actionList || '(none available from this state)'
                  }`,
                },
              ],
            };
          }

          if (resolvedAction === 'update') {
            if (!args.fields || typeof args.fields !== 'object') {
              return this.toolError(
                'action=update requires fields (object) with at least one field to patch'
              );
            }
            const fields = args.fields as Record<string, unknown>;
            if (Object.keys(fields).length === 0) {
              return this.toolError(
                'action=update requires fields (object) with at least one field to patch'
              );
            }
            if (args.dry_run === true) {
              const payload = {
                success: true,
                dry_run: true,
                type: args.type,
                action: 'update',
                fields,
                updated_fields: Object.keys(fields),
                message: `${String(args.type)} would be updated`,
                data: {
                  id: args.id,
                  updated: false,
                  would_update: true,
                },
              };

              return {
                content: [
                  {
                    type: 'text',
                    text: formatForLLM('entity_action', payload),
                  },
                ],
                structuredContent: payload,
              };
            }

            const updateRequest = buildEntityUpdateRequest({
              type: String(args.type),
              id: String(args.id),
              fields,
            });
            const response = await callOrgxApiJson(
              this.env,
              updateRequest.path,
              updateRequest.init,
              { userId: resolvedUserId ?? null, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null) }
            );
            const result = (await response.json()) as {
              type?: string;
              data?: Record<string, unknown>;
            };
            const payload = {
              ...result,
              action: 'update',
              updated_fields: Object.keys(fields),
            };

            return {
              content: [
                {
                  type: 'text',
                  text: formatForLLM('entity_action', payload),
                },
              ],
              structuredContent: payload,
            };
          }

          if (resolvedAction === 'attach') {
            const attachPayload = buildEntityActionAttachPayload({
              type: args.type,
              id: args.id,
              artifact_id: args.artifact_id,
              initiative_id: args.initiative_id,
              name: args.name,
              artifact_type: args.artifact_type,
              description: args.description,
              artifact_url: args.artifact_url,
              external_url: args.external_url,
              preview_markdown: args.preview_markdown,
              status: args.status,
              metadata: args.metadata,
              created_by_type: args.created_by_type,
              created_by_id: args.created_by_id,
            });
            const attachSourceClient = this.resolveReportingSourceClient(
              (args as { _context?: unknown })._context
            );

            const response = await callOrgxApiJson(
              this.env,
              '/api/client/artifacts',
              {
                method: 'POST',
                body: JSON.stringify(
                  withAttachSourceClient(attachPayload, attachSourceClient)
                ),
              },
              { userId: resolvedUserId ?? null, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null) }
            );
            const result = (await response.json()) as {
              ok?: boolean;
              skipped?: boolean;
              reason?: string;
              artifact?: Record<string, unknown>;
              artifactTypeFallbackApplied?: boolean;
              effectiveArtifactType?: string;
            };
            const artifactId =
              result.artifact &&
              typeof result.artifact.id === 'string' &&
              result.artifact.id.length > 0
                ? result.artifact.id
                : null;
            const payload = {
              ...result,
              _action: 'attach',
              entity_type: attachPayload.entity_type,
              entity_id: attachPayload.entity_id,
              artifact_id: artifactId ?? attachPayload.artifact_id ?? null,
              message: result.skipped
                ? `Artifact attach skipped: ${result.reason ?? 'unknown'}`
                : `Attached artifact "${attachPayload.name}" to ${attachPayload.entity_type} ${attachPayload.entity_id}`,
            };

            return {
              content: [
                {
                  type: 'text',
                  text: formatForLLM('entity_action', payload),
                },
              ],
              structuredContent: payload,
            };
          }

          if (resolvedAction === 'complete_with_proof') {
            return this.executeCompleteWithProof(
              args as Record<string, unknown>,
              resolvedUserId ?? null,
              'entity_action'
            );
          }

          if (resolvedAction === 'ship_batch') {
            // ship_batch: atomically attach one artifact + mark N subcomponent tasks
            // complete on a milestone. Only valid for milestones.
            if (args.type !== 'milestone') {
              return this.toolError(
                'action=ship_batch is only supported on milestone entities',
                { code: 'invalid_input', status: 400 }
              );
            }

            let shipBatchBuilt: ReturnType<
              typeof buildEntityActionShipBatchPayload
            >;
            try {
              shipBatchBuilt = buildEntityActionShipBatchPayload({
                milestone_id: args.id,
                artifact: args.artifact,
                quality_score: args.quality_score,
                task_ids: args.task_ids,
                note: args.note,
                user_id: resolvedUserId,
              });
            } catch (error) {
              return this.toolError(
                error instanceof Error
                  ? error.message
                  : 'Invalid ship_batch payload',
                { code: 'invalid_input', status: 400 }
              );
            }

            const response = await callOrgxApiJson(
              this.env,
              `/api/entities/milestone/${encodeURIComponent(String(shipBatchBuilt.milestone_id))}/ship_batch`,
              {
                method: 'POST',
                body: JSON.stringify(shipBatchBuilt.body),
              },
              { userId: resolvedUserId ?? null, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null) }
            );
            const result = (await response.json()) as {
              ok?: boolean;
              error?: string;
              artifact?: Record<string, unknown>;
              completed_task_ids?: string[];
              skipped_task_ids?: string[];
              milestone?: Record<string, unknown>;
            };
            if (result.error) {
              return this.toolError(result.error);
            }
            const payload = {
              ...result,
              _action: 'ship_batch',
              entity_type: 'milestone',
              entity_id: args.id,
              message: `Shipped batch on milestone ${args.id}: attached "${shipBatchBuilt.body.artifact.name}"${
                result.completed_task_ids
                  ? ` and completed ${result.completed_task_ids.length} task(s)`
                  : ''
              }`,
            };

            return {
              content: [
                {
                  type: 'text',
                  text: formatForLLM('entity_action', payload),
                },
              ],
              structuredContent: payload,
            };
          }

          // Build request body - include studio-specific and initiative-specific fields
          const body: Record<string, unknown> = {
            note: args.note,
            reason: args.note,
          };
          if (args.force !== undefined) body.force = args.force;
          if (args.quality) body.quality = args.quality;
          if (args.format) body.format = args.format;
          if (args.strength) body.strength = args.strength;
          if (args.mode) body.mode = args.mode;
          if (args.spec) body.spec = args.spec;
          if (args.prompt) body.prompt = args.prompt;
          if (args.use_original_style !== undefined)
            body.use_original_style = args.use_original_style;
          // Initiative reassign_streams fields
          if (args.mappings) body.mappings = args.mappings;
          if (args.dry_run !== undefined) body.dry_run = args.dry_run;
          // Pass user_id for studio actions
          if (resolvedUserId) body.user_id = resolvedUserId;

          // Execute the action
          const response = await callOrgxApiJson(
            this.env,
            `/api/entities/${encodeURIComponent(String(args.type))}/${encodeURIComponent(String(args.id))}/${encodeURIComponent(String(resolvedAction))}`,
            {
              method: 'POST',
              body: JSON.stringify(body),
            },
            { userId: resolvedUserId ?? null, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null) }
          );
          const result = (await response.json()) as {
            success?: boolean;
            message?: string;
            transition?: { from: string; to: string };
            data?: unknown;
            error?: string;
            initiative_activation?: {
              created_stream_count?: number;
              redispatched_stream_count?: number;
              error?: string;
            };
          };

          // Studio/initiative custom actions return { success, data } instead of { message, transition }
          if (result.error) {
            return this.toolError(result.error);
          }
          // Detect the silent-no-op case for initiative launch: API returns 200
          // with no transition AND no error AND no initiative_activation. Seen
          // in production where the launch endpoint accepts the request but
          // doesn't actually re-dispatch streams (idempotency path swallows
          // the call when streams already exist). Without this branch the
          // tool returns an empty success and the agent thinks launch worked.
          const isInitiativeLaunch =
            args.type === 'initiative' && resolvedAction === 'launch';
          if (
            isInitiativeLaunch &&
            !result.transition &&
            !result.initiative_activation &&
            (result.data === undefined || result.data === null)
          ) {
            const liveUrl = buildLiveUrl(args.id);
            const warning =
              `⚠️  Launch endpoint returned success but no transition or stream activation was reported. ` +
              `This often means the dispatcher silently no-op'd because streams already exist. ` +
              `Verify with get_initiative_stream_state. If streams stay 'ready' without progress, ` +
              `bypass via spawn_agent_task to dispatch a single task directly.`;
            return {
              content: [
                { type: 'text', text: `${warning}\n\n📺 **Live view:** ${liveUrl}` },
              ],
              structuredContent: {
                ok: false,
                error_kind: 'launch_silent_no_op',
                live_url: liveUrl,
                warning,
                next_steps: [
                  'Call get_initiative_stream_state to inspect actual stream status',
                  'If streams sit at "ready" with no current_job_id, the auto-dispatcher is not picking them up',
                  'Bypass via spawn_agent_task to dispatch directly',
                ],
              },
            };
          }
          if (result.transition) {
            // Include live_url for initiative launch
            const liveUrl = isInitiativeLaunch ? buildLiveUrl(args.id) : null;
            const liveSection = liveUrl
              ? `\n\n📺 **Watch progress live:** ${liveUrl}`
              : '';
            // Surface the actual activation count when available — agents
            // need this to decide whether the launch did real work.
            const activationSummary = result.initiative_activation
              ? `\n\nStreams: +${result.initiative_activation.created_stream_count ?? 0} created, ${result.initiative_activation.redispatched_stream_count ?? 0} dispatched`
              : '';

            return {
              content: [
                {
                  type: 'text',
                  text: `✓ ${result.message}\n\nStatus: ${result.transition.from} → ${result.transition.to}${activationSummary}${liveSection}`,
                },
              ],
              ...(liveUrl && {
                structuredContent: {
                  live_url: liveUrl,
                  initiative_activation: result.initiative_activation,
                },
              }),
            };
          }
          // Studio/initiative action response
          return {
            content: [
              {
                type: 'text',
                text: formatForLLM(
                  'entity_action',
                  { ...(result.data as Record<string, unknown> ?? result), _action: resolvedAction },
                ),
              },
            ],
          };
        })
    );

    /**
     * verify_entity_completion - Run hierarchy-aware completion checks.
     */
    if (shouldRegister('verify_entity_completion'))
    this.server.registerTool(
      'verify_entity_completion',
      {
        title: 'Verify entity completion readiness',
        description:
          'Run pre-completion verification to confirm all child work is done. For tasks, this also checks proof-chain hard blocks that would stop entity_action action=complete. USE WHEN: before completing an entity with entity_action action=complete. NEXT: If verified, proceed with entity_action action=complete. If not, show blockers to user. Read-only.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          type: z
            .enum(VERIFIABLE_COMPLETION_ENTITY_TYPES)
            .describe('Entity type to verify'),
          id: z.string().min(1).describe('Entity ID'),
        },
        _meta: { 'openai/visibility': 'public', 'openai/readOnlyHint': true, securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'verify_entity_completion',
            securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'verify entity completion',
          });
          if (authResponse) return authResponse;

          const params = new URLSearchParams({
            type: args.type,
            id: args.id,
          });
          const response = await callOrgxApiJson(
            this.env,
            `/api/entities/verify?${params.toString()}`,
            undefined,
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = (await response.json()) as {
            verification?: {
              verified: boolean;
              progress_pct: number;
              blockers?: string[];
            };
          };

          const verification = result.verification;
          if (!verification) {
            return this.toolError('Verification response was empty');
          }

          const statusLine = verification.verified
            ? '✅ Ready to complete'
            : '⚠️ Not ready to complete';
          const blockers =
            verification.blockers && verification.blockers.length > 0
              ? `\n\nBlockers:\n${verification.blockers
                  .map((b) => `• ${b}`)
                  .join('\n')}`
              : '';

          return {
            content: [
              {
                type: 'text',
                text: `${statusLine}\nProgress: ${verification.progress_pct}%${blockers}`,
              },
            ],
            structuredContent: result,
          };
        })
    );

    /**
     * create_entity - Generic entity creation
     */
    if (shouldRegister('create_entity'))
    this.server.registerTool(
      'create_entity',
      {
        title: 'Create an entity',
        description: `Create durable work records such as tasks, milestones, decisions, artifacts, or initiatives. Also known as: save work item, add record, create project context. USE WHEN: adding a single task, milestone, workstream, or other entity to an existing hierarchy. NEXT: Use entity_action to launch/start the entity. DO NOT USE: for creating a full initiative hierarchy — use scaffold_initiative instead.`,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: this.withClientContext({
          type: entityTypeEnum.describe('Entity type to create'),
          title: z
            .string()
            .optional()
            .describe('Title/name (required for most types)'),
          name: z.string().optional().describe('Name (alternative to title)'),
          summary: z.string().optional().describe('Summary/description'),
          description: z.string().optional().describe('Description'),
          context: z
            .array(z.record(z.string(), z.unknown()))
            .optional()
            .describe(
              'Optional context attachments (initiative, workstream, milestone, task). Each entry is a pointer with a relevance note.'
            ),
          metadata: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('Optional metadata payload persisted with supported entity types'),
          initiative_id: z
            .string()
            .optional()
            .describe(
              'Parent initiative ID (for milestones, tasks, workstreams)'
            ),
          workstream_id: z
            .string()
            .optional()
            .describe('Parent workstream ID (for milestones, tasks)'),
          milestone_id: z
            .string()
            .optional()
            .describe('Parent milestone ID (for tasks)'),
          due_date: z.string().optional().describe('Due date (YYYY-MM-DD)'),
          status: z
            .string()
            .optional()
            .describe('Initial workflow status; common agent aliases such as active are normalized per entity type'),
          sequence: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe(
              'Execution order for initiative/workstream/milestone/task (lower runs first)'
            ),
          priority: z
            .enum(['low', 'medium', 'high', 'urgent'])
            .optional()
            .describe(
              'Priority level. For type=task use low, medium, or high; use high instead of urgent.'
            ),
          persona: z
            .string()
            .optional()
            .describe('Optional workstream persona/owner label'),
          domain: z
            .string()
            .optional()
            .describe(
              'Optional domain for initiative/workstream/milestone/task planning (engineering, marketing, design, etc.)'
            ),
          depends_on: z
            .array(z.string())
            .optional()
            .describe(
              'Optional dependency IDs/refs for initiative/workstream/milestone/task metadata'
            ),
          goal_ids: z
            .array(z.string())
            .optional()
            .describe(
              'Optional goal UUIDs for initiative/workstream/milestone/task creation. Suggested when the workspace enforces a primary goal; the first goal acts as the primary anchor.'
            ),
          expected_duration_hours: z
            .number()
            .optional()
            .describe('Estimated effort in hours for planning metadata'),
          expected_tokens: z
            .number()
            .optional()
            .describe('Estimated token budget for planning metadata'),
          expected_budget_usd: z
            .number()
            .optional()
            .describe('Estimated budget in USD for planning metadata'),
          assigned_agent_ids: z
            .array(z.string())
            .optional()
            .describe('Optional explicit assignee IDs for planning metadata'),
          agent_domain: z
            .string()
            .optional()
            .describe(
              'Agent domain for streams (e.g., engineering, marketing)'
            ),
          auto_continue: z
            .boolean()
            .optional()
            .describe('Auto-run streams when ready'),
          proof_profile: z
            .enum(['full', 'subcomponent', 'release', 'external_artifact'])
            .optional()
            .describe(
              'Proof-chain profile (task/milestone only). Controls completion evidence required before the entity can be marked complete. "full" = independent artifact + quality_score + rubric; "subcomponent" = parent ships proof via milestone ship_batch; "release" = external ship event closes the loop; "external_artifact" = artifact lives outside OrgX, link only. See https://mcp.useorgx.com/docs/proof-chain.'
            ),
          owner_id: z
            .string()
            .optional()
            .describe(
              'Optional owner user ID for the created entity; defaults to the authenticated user when omitted'
            ),
          user_id: z
            .string()
            .optional()
            .describe('Deprecated alias for owner_id; prefer owner_id for new calls'),
          entity_type: z
            .string()
            .optional()
            .describe('Artifact target entity type, such as initiative, workstream, milestone, task, or decision'),
          entity_id: z
            .string()
            .optional()
            .describe('Artifact target entity UUID'),
          task_id: z
            .string()
            .optional()
            .describe('Artifact target task UUID shortcut'),
          artifact_type: z
            .string()
            .optional()
            .describe('Artifact type code, such as eng.demo_report or proof.link'),
          artifact_url: z
            .string()
            .optional()
            .describe('Internal artifact URL'),
          external_url: z
            .string()
            .optional()
            .describe('External artifact URL'),
          preview_markdown: z
            .string()
            .optional()
            .describe('Artifact markdown preview'),
          run_id: z
            .string()
            .optional()
            .describe('Agent run UUID for blocker creation'),
          step_id: z
            .string()
            .optional()
            .describe('Optional agent run step UUID for blocker creation'),
          blocker_type: z
            .string()
            .optional()
            .describe('Blocker category/type when type=blocker'),
          resolution: z
            .string()
            .optional()
            .describe('Blocker resolution text when known'),
          live_visibility: z
            .enum(['private', 'public'])
            .optional()
            .describe('Initiative live-link visibility'),
          live_public: z
            .boolean()
            .optional()
            .describe('Shortcut to publish an initiative live link'),
          live_reveal_title: z
            .boolean()
            .optional()
            .describe('Allow public live-link visitors to see the initiative title'),
          // Skill-specific fields (for type: 'skill')
          prompt_template: z
            .string()
            .optional()
            .describe(SKILL_PROMPT_TEMPLATE_SAFETY_DESCRIPTION),
          trigger_keywords: z
            .array(z.string())
            .optional()
            .describe('Keywords that trigger this skill'),
          trigger_domains: z
            .array(z.string())
            .optional()
            .describe('Domains this skill applies to'),
          checklist: z
            .array(
              z.object({ item: z.string(), critical: z.boolean().optional() })
            )
            .optional()
            .describe('Checklist items'),
          // Plan session fields (for type: 'plan_session')
          feature_name: z.string().optional().describe('Feature being planned'),
          initial_plan: z.string().optional().describe('Initial plan content'),
          // Studio brand fields (for type: 'studio_brand')
          sources: z
            .array(
              z.object({
                type: z
                  .enum(['url', 'file', 'asset'])
                  .describe('Source kind for brand ingestion'),
                url: z
                  .string()
                  .optional()
                  .describe('Source URL when type=url'),
                assetType: z
                  .string()
                  .optional()
                  .describe('Asset category or MIME hint when type=asset or file'),
              })
            )
            .optional()
            .describe('Brand sources to ingest (for studio_brand)'),
          workspace_id: z
            .string()
            .optional()
            .describe(
              'Workspace ID (canonical). Defaults to current session workspace for supported types.'
            ),
          visibility: z
            .enum(['private', 'org', 'public'])
            .optional()
            .describe('Brand visibility (for studio_brand)'),
          command_center_id: z
            .string()
            .optional()
            .describe(
              'Deprecated alias for workspace_id (defaults to current session workspace for supported types)'
            ),
          is_default: z
            .boolean()
            .optional()
            .describe('Set as default brand (for studio_brand)'),
          // Studio content fields (for type: 'studio_content')
          content_type: z
            .enum(['carousel', 'post', 'story', 'video', 'banner', 'thumbnail'])
            .optional()
            .describe('Content type (for studio_content)'),
          prompt: z
            .string()
            .optional()
            .describe('Generation prompt (for studio_content)'),
          brand_id: z
            .string()
            .optional()
            .describe('Brand pack ID (for studio_content)'),
          platform: z
            .enum([
              'linkedin',
              'instagram',
              'x',
              'facebook',
              'tiktok',
              'youtube',
            ])
            .optional()
            .describe('Target platform (for studio_content)'),
          template: z
            .string()
            .optional()
            .describe(
              'Video template (for studio_content with content_type=video)'
            ),
          options: z
            .object({
              slideCount: z
                .number()
                .optional()
                .describe('Requested number of slides or frames'),
              aspectRatio: z
                .string()
                .optional()
                .describe('Target aspect ratio, such as 1:1, 4:5, or 16:9'),
              style: z
                .string()
                .optional()
                .describe('Visual style direction for the generated content'),
              duration: z
                .string()
                .optional()
                .describe('Requested video or animation duration'),
            })
            .optional()
            .describe('Generation options (for studio_content)'),
        }),
        _meta: { securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'create_entity',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'create entities',
          });
          if (authResponse) return authResponse;

          // Soft-resolve the OWNER for the created entity. SECURITY: this is a
          // payload field only — the acting identity forwarded to the API stays
          // the authenticated session (resolvedUserId) so a caller cannot act
          // as another user by naming them here.
          const ownerId = args.owner_id ?? args.user_id ?? resolvedUserId ?? null;

          const explicitWorkspaceId =
            typeof args.workspace_id === 'string' &&
            args.workspace_id.trim().length > 0
              ? args.workspace_id.trim()
              : null;
          const explicitCommandCenterId =
            typeof args.command_center_id === 'string' &&
            args.command_center_id.trim().length > 0
              ? args.command_center_id.trim()
              : null;
          if (
            explicitWorkspaceId &&
            explicitCommandCenterId &&
            explicitWorkspaceId !== explicitCommandCenterId
          ) {
            return this.toolError(
              'workspace_id and command_center_id must match when both are provided'
            );
          }
          const effectiveWorkspaceId =
            explicitWorkspaceId ??
            explicitCommandCenterId ??
            this.sessionContext?.workspaceId ??
            null;
          let validatedSkillPromptTemplate: string | undefined;
          if (args.prompt_template !== undefined) {
            if (args.type !== 'skill') {
              return this.toolError(
                'prompt_template can only be used with skill entities',
                { code: 'invalid_skill_prompt_template', status: 400 }
              );
            }

            try {
              validatedSkillPromptTemplate = validateSkillPromptTemplate(
                args.prompt_template
              );
            } catch (error) {
              return this.toolError(
                error instanceof Error
                  ? error.message
                  : 'Invalid skill prompt_template',
                { code: 'invalid_skill_prompt_template', status: 400 }
              );
            }
          }
          const workspaceScopedTypes: ReadonlySet<string> = new Set([
            'initiative',
            'workstream',
            'milestone',
            'task',
            'decision',
            'objective',
            'playbook',
            'run',
            'stream',
            'studio_brand',
          ] as const);
          const hierarchyEntityTypes: ReadonlySet<string> = new Set([
            'initiative',
            'workstream',
            'milestone',
            'task',
          ] as const);
          const datedEntityTypes: ReadonlySet<string> = new Set([
            'task',
            'milestone',
          ] as const);
          const priorityEntityTypes: ReadonlySet<string> = new Set([
            'workstream',
            'milestone',
            'task',
            'decision',
          ] as const);
          const sequencedEntityTypes = hierarchyEntityTypes;

          const payload: Record<string, unknown> = {
            type: args.type,
            title: args.title ?? args.name,
            name: args.name ?? args.title,
            summary: args.summary ?? args.description,
            description: args.description ?? args.summary,
          };
          if (
            args.metadata &&
            typeof args.metadata === 'object' &&
            !Array.isArray(args.metadata)
          ) {
            payload.metadata = args.metadata;
          }
          if (args.status) payload.status = args.status;

          // Include owner_id in body when explicitly available
          if (ownerId) {
            payload.owner_id = ownerId;
          }

          // Workspace scoping: default to the session workspace unless overridden.
          if (effectiveWorkspaceId && workspaceScopedTypes.has(args.type)) {
            payload.workspace_id = effectiveWorkspaceId;
          }

          // Context attachments (persisted on a subset of entities today)
          if (args.context && hierarchyEntityTypes.has(args.type)) {
            payload.context = args.context;
          }

          // Add optional fields (only for types whose tables have these columns)
          if (args.initiative_id && args.type !== 'blocker') {
            payload.initiative_id = args.initiative_id;
          }
          if (
            args.workstream_id &&
            args.type !== 'blocker' &&
            args.type !== 'artifact'
          ) {
            payload.workstream_id = args.workstream_id;
          }
          if (
            args.milestone_id &&
            args.type !== 'blocker' &&
            args.type !== 'artifact'
          ) {
            payload.milestone_id = args.milestone_id;
          }
          // due_date exists on: milestones, workstream_tasks
          if (args.due_date && datedEntityTypes.has(args.type)) {
            payload.due_date = args.due_date;
          }
          // priority exists on: workstreams, milestones, workstream_tasks, decisions
          if (args.priority && priorityEntityTypes.has(args.type)) {
            payload.priority = args.priority;
          }
          // sequence exists on: initiatives, workstreams, milestones, workstream_tasks
          if (
            args.sequence !== undefined &&
            sequencedEntityTypes.has(args.type)
          ) {
            payload.sequence = args.sequence;
          }
          if (args.type === 'workstream') {
            if (args.persona) payload.persona = args.persona;
            if (args.domain && !payload.persona) {
              payload.persona = args.domain;
            }
          }
          if (args.domain && hierarchyEntityTypes.has(args.type)) {
            payload.domain = args.domain;
          }
          if (args.goal_ids && hierarchyEntityTypes.has(args.type)) {
            payload.goal_ids = args.goal_ids;
          }
          if (args.depends_on && hierarchyEntityTypes.has(args.type)) {
            payload.depends_on = args.depends_on;
          }
          if (
            args.expected_duration_hours !== undefined &&
            hierarchyEntityTypes.has(args.type)
          ) {
            payload.expected_duration_hours = args.expected_duration_hours;
          }
          if (
            args.expected_tokens !== undefined &&
            hierarchyEntityTypes.has(args.type)
          ) {
            payload.expected_tokens = args.expected_tokens;
          }
          if (
            args.expected_budget_usd !== undefined &&
            hierarchyEntityTypes.has(args.type)
          ) {
            payload.expected_budget_usd = args.expected_budget_usd;
          }
          if (
            args.assigned_agent_ids &&
            hierarchyEntityTypes.has(args.type)
          ) {
            payload.assigned_agent_ids = args.assigned_agent_ids;
          }
          if (args.type === 'stream') {
            if (args.agent_domain) payload.agent_domain = args.agent_domain;
            if (args.auto_continue !== undefined)
              payload.auto_continue = args.auto_continue;
          }

          if (args.type === 'artifact') {
            payload.entity_type =
              args.entity_type ??
              (args.task_id ? 'task' : undefined) ??
              (args.milestone_id ? 'milestone' : undefined) ??
              (args.workstream_id ? 'workstream' : undefined) ??
              (args.initiative_id ? 'initiative' : undefined);
            payload.entity_id =
              args.entity_id ??
              args.task_id ??
              args.milestone_id ??
              args.workstream_id ??
              args.initiative_id;
            if (args.artifact_type) payload.artifact_type = args.artifact_type;
            if (args.artifact_url) payload.artifact_url = args.artifact_url;
            if (args.external_url) payload.external_url = args.external_url;
            if (args.preview_markdown)
              payload.preview_markdown = args.preview_markdown;
          }

          if (args.type === 'blocker') {
            if (args.run_id) payload.run_id = args.run_id;
            if (args.step_id) payload.step_id = args.step_id;
            if (args.blocker_type) payload.blocker_type = args.blocker_type;
            if (args.resolution) payload.resolution = args.resolution;
          }

          if (args.type === 'initiative') {
            const metadata =
              payload.metadata &&
              typeof payload.metadata === 'object' &&
              !Array.isArray(payload.metadata)
                ? (payload.metadata as Record<string, unknown>)
                : {};
            const liveMetadata =
              metadata.live &&
              typeof metadata.live === 'object' &&
              !Array.isArray(metadata.live)
                ? (metadata.live as Record<string, unknown>)
                : {};
            if (args.live_visibility === 'public' || args.live_public === true) {
              payload.metadata = {
                ...metadata,
                liveVisibility: 'public',
                live: {
                  ...liveMetadata,
                  public: true,
                  revealTitle: args.live_reveal_title !== false,
                },
              };
            } else if (args.live_visibility === 'private') {
              payload.metadata = {
                ...metadata,
                liveVisibility: 'private',
                live: {
                  ...liveMetadata,
                  public: false,
                },
              };
            }
          }

          // proof_profile (tasks/milestones only) — merged into metadata so server-side
          // proof-chain handler can read it without schema changes.
          if (
            args.proof_profile &&
            (args.type === 'task' || args.type === 'milestone')
          ) {
            const existingMetadata =
              (payload.metadata as Record<string, unknown> | undefined) ?? {};
            payload.metadata = {
              ...existingMetadata,
              proof_profile: args.proof_profile,
            };
          }

          // Skill-specific fields
          if (args.type === 'skill') {
            if (validatedSkillPromptTemplate !== undefined)
              payload.prompt_template = validatedSkillPromptTemplate;
            if (args.trigger_keywords)
              payload.trigger_keywords = args.trigger_keywords;
            if (args.trigger_domains)
              payload.trigger_domains = args.trigger_domains;
            if (args.checklist) payload.checklist = args.checklist;
            payload.source_type = 'manual_created'; // Default for skills created via MCP
          }

          // Plan session fields
          if (args.type === 'plan_session') {
            if (args.feature_name) payload.feature_name = args.feature_name;
            if (args.initial_plan) payload.current_plan = args.initial_plan;
          }

          // Studio brand fields
          if (args.type === 'studio_brand') {
            if (args.sources) payload.sources = args.sources;
            if (args.visibility) payload.visibility = args.visibility;
            if (effectiveWorkspaceId) payload.workspace_id = effectiveWorkspaceId;
            if (args.is_default !== undefined)
              payload.is_default = args.is_default;
          }

          // Studio content fields
          if (args.type === 'studio_content') {
            if (args.content_type) payload.content_type = args.content_type;
            if (args.prompt) payload.prompt = args.prompt;
            if (args.brand_id) payload.brand_id = args.brand_id;
            if (args.platform) payload.platform = args.platform;
            if (args.template) payload.template = args.template;
            if (args.options) payload.options = args.options;
          }

          const normalizedPayload = normalizeEntityCreatePayloadForAgents(
            payload,
            'create_entity'
          );
          Object.assign(payload, normalizedPayload.entity);

          const contractError = validateEntityCreatePayloadContract(
            payload,
            'create_entity'
          );
          if (contractError) {
            return this.toolError(contractError, {
              code: 'invalid_entity_payload',
              status: 400,
            });
          }

          // Same entity-write attribution as orgx_write — see
          // applyEntityWriteAttribution.
          const attributedPayload = applyEntityWriteAttribution(
            payload,
            this.resolveEntityAttributionClient(args._context)
          );
          const response = await callOrgxApiJson(
            this.env,
            '/api/entities',
            {
              method: 'POST',
              body: JSON.stringify(attributedPayload),
            },
            { userId: resolvedUserId ?? null, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null) }
          );
          const result = (await response.json()) as {
            type: string;
            data: { id: string; title?: string; name?: string };
          };

          const name = result.data.title ?? result.data.name ?? 'entity';
          const link = entityLinkMarkdown(args.type, result.data.id, name);

          // Include live_url for initiatives so users can watch when launched
          const isInitiative = args.type === 'initiative';
          const liveUrl = isInitiative ? buildLiveUrl(result.data.id) : null;

          // Update session initiative context for "context survival".
          // 1) Creating an initiative sets it as the active context.
          // 2) Creating child entities under an initiative keeps that initiative active.
          const initiativeIdForContext = isInitiative
            ? result.data.id
            : typeof args.initiative_id === 'string' &&
              args.initiative_id.trim().length > 0
            ? args.initiative_id.trim()
            : null;
          if (initiativeIdForContext) {
            this.sessionContext = {
              ...this.sessionContext,
              initiativeId: initiativeIdForContext,
            };
            await this.saveSessionContext();
          }

          let message = `✓ Created ${args.type}: ${link}`;
          const liveHint = liveUrl
            ? `\n\n💡 **Tip:** After launching, watch progress at: ${liveUrl}`
            : '';
          message += liveHint;

          const enrichment = await this.maybeEnrichWithRelatedContext({
            toolId: 'create_entity',
            args: args as Record<string, unknown>,
            userId: resolvedUserId ?? null,
            data: {
              ...result.data,
              type: args.type,
              initiative_id:
                (result.data as Record<string, unknown>).initiative_id ??
                args.initiative_id ??
                (args.type === 'initiative' ? result.data.id : undefined),
            },
            message,
          });
          message = enrichment.message;
          const structuredPayload = {
            ...(enrichment.data ?? {}),
            ...(liveUrl ? { live_url: liveUrl } : {}),
            id: result.data.id,
            type: args.type,
            normalization_warnings: normalizedPayload.warnings,
          };

          const sourceClient = this.resolveSourceClient(args._context);
          const activationEvents = await this.recordMcpActivationObservation({
            toolId: 'create_entity',
            args: args as Record<string, unknown>,
            data: structuredPayload,
            userId: resolvedUserId ?? null,
            sourceClient,
            workspaceId: effectiveWorkspaceId,
            initiativeId: initiativeIdForContext,
          });
          const activationPayload = this.buildClientActivationPayload({
            sourceClient,
            events: activationEvents,
          });
          const finalPayload = activationPayload.experience
            ? {
                ...structuredPayload,
                client_activation: activationPayload.experience,
              }
            : structuredPayload;

          return {
            content: [
              {
                type: 'text',
                text: message + activationPayload.text,
              },
            ],
            structuredContent: finalPayload,
          };
        })
    );

    /**
     * comment_on_entity - Leave cross-agent notes on any entity.
     */
    if (shouldRegister('comment_on_entity'))
    this.server.registerTool(
      'comment_on_entity',
      {
        title: 'Comment on an entity',
        description:
          'Leave a threaded comment on an entity. USE WHEN: agent or user wants to annotate an entity with observations, concerns, or progress notes. NEXT: Use list_entity_comments to read the thread. DO NOT USE: for status changes — use entity_action instead.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          entity_type: z.enum([
            'initiative',
            'workstream',
            'milestone',
            'task',
            'decision',
          ]).describe('Entity type to comment on.'),
          entity_id: z
            .string()
            .min(1)
            .describe('Entity ID to attach the comment to.'),
          body: z
            .string()
            .min(1)
            .max(4000)
            .describe('Comment body in plain text or markdown.'),
          parent_comment_id: z
            .string()
            .guid()
            .optional()
            .describe('Optional parent comment ID when replying in-thread.'),
          comment_type: z
            .enum([
              'observation',
              'concern',
              'suggestion',
              'progress_note',
              'blocker_flag',
              'question',
              'handoff_note',
              'cross_reference',
              'note',
            ])
            .optional()
            .describe(
              'Optional classification for the comment (e.g. observation, concern, blocker_flag) used by downstream filters and dashboards.'
            ),
          severity: z
            .enum(['info', 'low', 'medium', 'high', 'critical'])
            .optional()
            .describe(
              'Optional severity level for triage when comment_type implies an issue (concern, blocker_flag, etc.).'
            ),
          tags: z
            .array(z.string())
            .max(20)
            .optional()
            .describe('Optional tags for categorization and later filtering.'),
          author_type: z
            .enum(['human', 'agent', 'system'])
            .optional()
            .describe('Author type to attribute the comment to.'),
          author_id: z
            .string()
            .max(200)
            .optional()
            .describe('Optional author ID override.'),
          author_name: z
            .string()
            .max(200)
            .optional()
            .describe('Optional human-readable author name.'),
          metadata: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('Optional structured metadata attached to the comment.'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          // SECURITY: identity comes from the authenticated session only.
          const authUserId = this.resolveUserId();

          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'comment_on_entity',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: authUserId ?? undefined,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'comment on entities',
          });
          if (authResponse) return authResponse;

          const response = await callOrgxApiJson(
            this.env,
            `/api/entities/${encodeURIComponent(String(args.entity_type))}/${encodeURIComponent(String(args.entity_id))}/comments`,
            {
              method: 'POST',
              body: JSON.stringify({
                body: args.body,
                parentCommentId: args.parent_comment_id,
                commentType: args.comment_type,
                severity: args.severity,
                tags: args.tags,
                authorType: args.author_type ?? 'agent',
                authorId: args.author_id,
                authorName: args.author_name,
                metadata: args.metadata ?? {},
              }),
            },
            { userId: authUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(authUserId) }
          );
          const result = (await response.json()) as {
            status: string;
            comment?: { id: string };
          };

          const link = entityLinkMarkdown(args.entity_type, args.entity_id);
          return {
            content: [
              {
                type: 'text',
                text: `✓ Comment saved\n\n${link}`,
              },
            ],
            structuredContent: result,
          };
        })
    );

    /**
     * list_entity_comments - Read comments on an entity.
     */
    if (shouldRegister('list_entity_comments'))
    this.server.registerTool(
      'list_entity_comments',
      {
        title: 'List entity comments',
        description:
          'List comments for an entity. USE WHEN: reviewing discussion thread on an entity. NEXT: Use comment_on_entity to add a reply. Read-only.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          entity_type: z.enum([
            'initiative',
            'workstream',
            'milestone',
            'task',
            'decision',
          ]).describe('Entity type to read comments for.'),
          entity_id: z
            .string()
            .min(1)
            .describe('Entity ID whose comment thread should be returned.'),
          limit: z
            .number()
            .min(1)
            .max(100)
            .optional()
            .describe('Maximum number of comments to return.'),
          cursor: z
            .string()
            .optional()
            .describe('Pagination cursor from a previous response.'),
        },
        _meta: { 'openai/visibility': 'public', 'openai/readOnlyHint': true, securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          // SECURITY: identity comes from the authenticated session only.
          const authUserId = this.resolveUserId();
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'list_entity_comments',
            securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
            userId: authUserId ?? undefined,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'read entity comments',
          });
          if (authResponse) return authResponse;

          const params = new URLSearchParams();
          if (args.limit) params.set('limit', String(args.limit));
          if (args.cursor) params.set('cursor', args.cursor);

          const response = await callOrgxApiJson(
            this.env,
            `/api/entities/${encodeURIComponent(String(args.entity_type))}/${encodeURIComponent(String(args.entity_id))}/comments?${params.toString()}`,
            undefined,
            { userId: authUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(authUserId) }
          );
          const result = (await response.json()) as {
            status: string;
            comments: unknown[];
            nextCursor?: string | null;
          };

          const comments = Array.isArray(result.comments) ? result.comments : [];
          const commentSummary = comments.length === 0
            ? 'No comments found.'
            : `${comments.length} comment${comments.length === 1 ? '' : 's'}${
                result.nextCursor ? ' (more available)' : ''
              }`;

          return {
            content: [{ type: 'text', text: commentSummary }],
            structuredContent: result,
          };
        })
    );

    /**
     * batch_create_entities - Create multiple entities in one tool call.
     */
    if (shouldRegister('batch_create_entities'))
    this.server.registerTool(
      'batch_create_entities',
      {
        title: 'Batch create entities',
        description:
          'Create multiple entities in one call with ref-based dependency resolution. USE WHEN: creating several related entities at once. NEXT: Use entity_action to launch created entities. DO NOT USE: for initiative hierarchies — use scaffold_initiative which handles the nesting automatically.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          entities: z
            .array(z.record(z.string(), z.unknown()))
            .min(1)
            .max(100)
            .describe(
              "Array of entity payloads. Each item must include at least 'type' and its required fields. Agent-safe aliases are accepted: task priority urgent -> high; active task/milestone status -> in_progress."
            ),
          owner_id: z
            .string()
            .optional()
            .describe('Optional owner_id applied when item owner is omitted'),
          user_id: z
            .string()
            .optional()
            .describe('Alias for owner_id (optional)'),
          continue_on_error: z
            .boolean()
            .optional()
            .describe('Continue creating remaining entities after an error'),
          concurrency: z
            .number()
            .min(1)
            .max(20)
            .optional()
            .describe('Parallel creation concurrency (default 8)'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'batch_create_entities',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'batch create entities',
          });
          if (authResponse) return authResponse;

          // owner_id/user_id set the created entities' OWNER in the payload.
          // SECURITY: they never become the acting identity — every API call
          // below is made as the authenticated session user.
          const ownerId = args.owner_id ?? args.user_id ?? resolvedUserId ?? null;
          const continueOnError = args.continue_on_error !== false;
          const concurrency = Math.max(1, Math.min(args.concurrency ?? 8, 20));
          const entities = args.entities as Array<Record<string, unknown>>;

          const effectiveWorkspaceId =
            this.sessionContext?.workspaceId ?? null;
          const workspaceScopedTypes = new Set([
            'initiative',
            'workstream',
            'milestone',
            'task',
            'decision',
            'objective',
            'playbook',
            'run',
            'stream',
            'studio_brand',
          ]);
          const patchedEntities = effectiveWorkspaceId
            ? entities.map((entity) => {
                const type =
                  typeof entity.type === 'string' ? entity.type.trim() : null;
                if (!type || !workspaceScopedTypes.has(type)) return entity;

                const hasWorkspaceId =
                  typeof entity.workspace_id === 'string' &&
                  entity.workspace_id.trim().length > 0;
                const hasCommandCenterId =
                  typeof entity.command_center_id === 'string' &&
                  entity.command_center_id.trim().length > 0;
                const hasWorkspaceRef =
                  typeof (entity as any).workspace_ref === 'string' &&
                  String((entity as any).workspace_ref).trim().length > 0;
                const hasCommandCenterRef =
                  typeof (entity as any).command_center_ref === 'string' &&
                  String((entity as any).command_center_ref).trim().length > 0;
                if (
                  hasWorkspaceId ||
                  hasCommandCenterId ||
                  hasWorkspaceRef ||
                  hasCommandCenterRef
                )
                  return entity;

                return {
                  ...entity,
                  workspace_id: effectiveWorkspaceId,
                };
              })
            : entities;

          const actorUserId = resolvedUserId ?? null;
          const result = await runCompatibleLegacyBatch({
            actorUserId, workspaceId: effectiveWorkspaceId, capabilityCache: this.getLegacyBatchCapabilities(),
            env: this.env,
            // Ignore the runner's per-entity userId: the acting identity is the
            // authenticated session, not the payload owner.
            callApi: ({ env, path, init }) =>
              callOrgxApiJson(env, path, init, { ...(path === '/api/v1/workflows/legacy-scaffold-batch' ? { allowFallback: false } : {}), userId: actorUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(actorUserId) }),
            findExistingEntity: patchedEntities.some(entity => readEntityIdempotencyKey(entity)) ? ({ body }) =>
              this.findExistingEntityByIdempotencyKey({
                body,
                idempotencyKey: readEntityIdempotencyKey(body),
                userId: actorUserId,
              }) : undefined,
            entities: patchedEntities,
            ownerId,
            continueOnError,
            concurrency,
          });

          // IMPORTANT: Many LLM clients only see the text `content`, not `structuredContent`.
          // Include IDs + ref_map in text so callers can chain without list_entities round trips.
          const createdLines =
            result.created.length > 0
              ? result.created
                  .map((item) => {
                    const title = item.title
                      ? ` ${JSON.stringify(item.title)}`
                      : '';
                    const ref = item.ref ? ` (ref=${item.ref})` : '';
                    return `- [${item.index}] ${item.type} ${item.id}${ref}${title}`;
                  })
                  .join('\n')
              : null;

          const refMapEntries = Object.entries(result.ref_map ?? {});
          const refMapLines =
            refMapEntries.length > 0
              ? refMapEntries.map(([ref, id]) => `- ${ref} -> ${id}`).join('\n')
              : null;

          const failedLines =
            result.failed.length > 0
              ? result.failed
                  .map((item) => {
                    const ref = item.ref ? ` (ref=${item.ref})` : '';
                    return `- [${item.index}] ${item.type ?? 'entity'}${ref}: ${
                      item.error
                    }`;
                  })
                  .join('\n')
              : null;

          const machinePayload = {
            created: result.created,
            failed: result.failed,
            warnings: result.warnings,
            ref_map: result.ref_map,
          };

          const textParts: string[] = [result.summary];
          if (createdLines) textParts.push(`\ncreated:\n${createdLines}`);
          if (refMapLines) textParts.push(`\nref_map:\n${refMapLines}`);
          if (failedLines) textParts.push(`\nfailed:\n${failedLines}`);
          if (result.warnings.length > 0) {
            textParts.push(
              `\nnormalized:\n${result.warnings
                .map(
                  (warning) =>
                    `- ${warning.path}: ${warning.from} -> ${warning.to} (${warning.reason})`
                )
                .join('\n')}`
            );
          }

          return {
            content: [{ type: 'text', text: textParts.join('\n') }],
            structuredContent: { ...result, ...machinePayload },
          };
        })
    );

    /**
     * scaffold_initiative - Create an initiative and full hierarchy in one call.
     *
     * This is syntactic sugar over ref-based batch_create_entities:
     * - Accepts nested { workstreams: [{ milestones: [{ tasks: [...] }]}]}
     * - Generates stable ref keys when omitted
     * - Returns the created hierarchy with IDs (plus created/failed/ref_map)
     */
    // Keep the discovery schema compact enough for MCP hosts to ingest. The
    // scaffold handler and builder perform the authoritative nested validation
    // and normalization; enumerating every optional field at all three hierarchy
    // levels made this one descriptor more than twice the size of any other
    // public OrgX tool, and ChatGPT silently omitted it from the callable set.
    const scaffoldHierarchySchema = z
      .array(z.record(z.string(), z.unknown()))
      .optional()
      .describe(
        'Workstreams as [{title|name, milestones:[{title, tasks:[{title}]}]}]. Nested records may include ref, description, dependencies, objectives, estimates, owners, status, priority, context, suggested_checks.'
      );

    if (shouldRegister('scaffold_initiative'))
    registerAppTool(
      this.server,
      'scaffold_initiative',
      {
        title: 'Scaffold an initiative hierarchy',
        description:
          'Turn a goal, roadmap, launch, or feature plan into one owned initiative with workstreams, milestones, and tasks. Minimum input is title; workspace context is resolved from the session when omitted. workstreams use {title|name, milestones:[{title, tasks:[{title}]}]}; other nested fields are optional. mode=draft validates, mode=scaffold creates records, and mode=launch creates and dispatches work (default). For a named external product or URL, pass source_evidence; unverified sources must stay in draft. Returns initiative_id, ref_map, and preferred_next_calls. Also known as: scaffold project, create roadmap, build workstream tree. USE WHEN: a full initiative hierarchy should be created from a plan. NEXT: inspect the returned initiative or launch its first executable task. DO NOT USE: to add one item to an existing hierarchy; use orgx_write.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: true,
        },
        inputSchema: this.withClientContext({
          mode: z
            .enum(['draft', 'scaffold', 'launch'])
            .optional()
            .describe(
              'draft validates; scaffold creates; launch creates and dispatches (default).'
            ),
          response_mode: z
            .enum(['fast_ack', 'complete'])
            .optional()
            .describe(
              'fast_ack returns after durable creation; complete waits for launch follow-ups.'
            ),
          title: z.string().min(1).describe('Initiative title'),
          summary: z.string().optional().describe('Initiative summary'),
          description: z.string().optional().describe('Initiative description'),
          objective_ids: z
            .array(z.string())
            .optional()
            .describe('Legacy alias for goal_ids. Pass goal UUIDs; this does not convert objective records to goals.'),
          goal_ids: z
            .array(z.string())
            .optional()
            .describe('Goal UUIDs. Goals and objectives are distinct entities.'),
          idempotency_key: z
            .string()
            .min(8)
            .max(120)
            .optional()
            .describe('Stable retry key; derived automatically when omitted.'),
          command_center_id: z
            .string()
            .optional()
            .describe('Deprecated alias for workspace_id.'),
          workspace_id: z
            .string()
            .optional()
            .describe(
              'Workspace UUID; resolved from session context when omitted.'
            ),
          context: z
            .array(z.record(z.string(), z.unknown()))
            .optional()
            .describe('Context attachment pointers.'),
          source_evidence: z
            .object({
              target_url: z.string().url().optional(),
              verification_state: z.enum(['verified', 'partial', 'unverified']),
              evidence_urls: z.array(z.string().url()).default([]),
              notes: z.string().optional(),
            })
            .optional()
            .describe(
              'External-source evidence; unverified sources require mode=draft.'
            ),
          workstreams: scaffoldHierarchySchema,
          coordination_dependency: z
            .object({
              name: z.string(),
              fromWorkstreamName: z.string(),
              toWorkstreamName: z.string(),
            })
            .optional()
            .describe('Most important cross-workstream dependency.'),
          owner_id: z
            .string()
            .optional()
            .describe('Owner user ID; defaults to the authenticated user.'),
          user_id: z
            .string()
            .optional()
            .describe('Deprecated alias for owner_id.'),
          continue_on_error: z
            .boolean()
            .optional()
            .describe('Continue remaining creates after an error.'),
          launch_after_create: z
            .boolean()
            .optional()
            .describe(
              'Legacy mode alias: false=scaffold, true=launch.'
            ),
          external_sync: z
            .object({
              targets: z
                .array(z.enum(['linear', 'jira']))
                .describe('Work trackers to mirror.'),
              mode: z
                .enum(['project_and_tasks', 'tasks_only'])
                .optional()
                .describe('Mirror shape.'),
              linear_project_id: z
                .string()
                .optional()
                .describe('Existing Linear project ID.'),
            })
            .optional()
            .describe('Optional asynchronous work-tracker mirror.'),
          concurrency: z
            .number()
            .min(1)
            .max(20)
            .optional()
            .describe('Creation concurrency; default 8.'),
        }),
        _meta: {
          'openai/visibility': 'public',
          'mcp/securitySchemes': SECURITY_SCHEMES.entityWriteRequiresAuth,
          securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
          ...SCAFFOLD_INITIATIVE_WIDGET_META,
        },
      },
      async (args: Record<string, unknown>) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'scaffold_initiative',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'scaffold initiative hierarchy',
          });
          if (authResponse) return authResponse;

          const sourceClient = this.resolveSourceClient(args._context);
          const telemetryTrace = createScaffoldTelemetryTrace();
          const recordScaffoldTelemetry = (params: {
            status: 'success' | 'error';
            userId?: string | null;
            workspaceId?: string | null;
            errorCode?: string | null;
            metadata?: Record<string, unknown>;
          }) => {
            this.ctx.waitUntil(
              recordDurableMcpToolInvocation({
                env: this.env,
                toolId: 'scaffold_initiative',
                status: params.status,
                latencyMs: Date.now() - telemetryTrace.startedAt,
                metadata: telemetryTrace.snapshot(params.metadata),
                userId: params.userId,
                workspaceId: params.workspaceId,
                sourceClient,
                context: args._context,
                errorCode: params.errorCode,
                serverVersion: MCP_SERVER_VERSION,
                isWidgetTool: true,
              })
            );
          };

          const sanitizeErrorMessage = (error: unknown): string => {
            const raw =
              error instanceof Error
                ? error.message
                : typeof error === 'string'
                ? error
                : String(error);
            const compact = raw.replace(/\s+/g, ' ').trim();
            return compact.length > 280 ? `${compact.slice(0, 277)}...` : compact;
          };

          const buildHumanErrorResponse = (params: {
            message: string;
            error: unknown;
            debug?: Record<string, unknown>;
          }) => {
            const safeError = sanitizeErrorMessage(params.error);
            const lowerError = safeError.toLowerCase();
            const needsWorkspace =
              lowerError.includes('workspace_id') ||
              lowerError.includes('workspace id') ||
              lowerError.includes('workspace is required') ||
              lowerError.includes('command_center_id') ||
              lowerError.includes('command center');
            const needsObjective =
              lowerError.includes('primary goal') ||
              lowerError.includes('goal invariant') ||
              lowerError.includes('goal_ids') ||
              lowerError.includes('objective');
            const requiresReconciliation = lowerError.includes('requires reconciliation');
            const nextSteps = requiresReconciliation
              ? ['Inspect existing entities in this workspace and reconcile the partial outcome before making any further writes', 'Do not retry this batch or fall back to per-entity creation']
              : needsWorkspace
              ? [
                  'Resolve a workspace first with list_entities type=command_center or get_org_snapshot',
                  'Retry scaffold_initiative with workspace_id set to that command center UUID',
                  'If you also see a primary-goal invariant, choose an existing goal in the OrgX workspace and pass its UUID in goal_ids',
                ]
              : needsObjective
              ? [
                  'Choose an existing goal in the OrgX workspace; objectives are distinct',
                  'Retry scaffold_initiative with goal_ids set to a goal UUID; objective UUIDs are not goal UUIDs',
                  'Keep the same workspace_id/command_center_id on the retry',
                ]
              : [
                  'Inspect existing entities before retrying; creation may have partially completed',
                  'Set launch_after_create=false, then say "start agents"',
                  'Reduce concurrency (e.g. concurrency=2)',
                  'If this is an auth issue, reconnect and try again',
                ];
            const text = `${params.message}\n\nDetails: ${safeError}\n\nTry:\n${nextSteps
              .map((step) => `- ${step}`)
              .join('\n')}`;
            return {
              content: [{ type: 'text' as const, text }],
              structuredContent: {
                ok: false,
                error_kind: 'scaffold_initiative_failed',
                error: safeError,
                resolution_hint: needsWorkspace
                  ? 'workspace_id_required'
                  : needsObjective
                  ? 'objective_goal_ids_required'
                  : undefined,
                ...params.debug,
              },
            };
          };

          try {
            const modeResolution = resolveScaffoldMode(args);
            const objectiveAliasResult = normalizeScaffoldObjectiveAliases(args);
            const normalizedArgs = objectiveAliasResult.args;
            const responseModeResolution = resolveScaffoldResponseMode(
              normalizedArgs,
              modeResolution.mode
            );
            const contractWarnings: ScaffoldContractWarning[] = [
              ...modeResolution.warnings,
              ...objectiveAliasResult.warnings,
              ...responseModeResolution.warnings,
            ];
            const scaffoldMode = modeResolution.mode;
            const sourceEvidence =
              normalizedArgs.source_evidence &&
              typeof normalizedArgs.source_evidence === 'object' &&
              !Array.isArray(normalizedArgs.source_evidence)
                ? (normalizedArgs.source_evidence as Record<string, unknown>)
                : null;
            if (
              scaffoldMode !== 'draft' &&
              sourceEvidence?.verification_state === 'unverified'
            ) {
              return this.toolError(
                'Named product source is unverified. Use mode="draft" until the target URL or user-provided screenshots have been verified.',
                { code: 'source_evidence_required', status: 422 }
              );
            }
            const responseMode = responseModeResolution.responseMode;
            const explicitOwnerId =
              typeof normalizedArgs.owner_id === 'string'
                ? normalizedArgs.owner_id
                : typeof normalizedArgs.user_id === 'string'
                ? normalizedArgs.user_id
                : undefined;
            // Payload owner only. SECURITY: never the acting identity.
            const ownerId = explicitOwnerId ?? resolvedUserId ?? null;
            const continueOnError =
              typeof normalizedArgs.continue_on_error === 'boolean'
                ? normalizedArgs.continue_on_error
                : true;
            const launchAfterCreate = modeResolution.launchAfterCreate;
            const concurrencyInput =
              typeof normalizedArgs.concurrency === 'number'
                ? normalizedArgs.concurrency
                : 8;
            const concurrency = Math.max(1, Math.min(concurrencyInput, 20));

            // Free-tier guardrail: limit scaffolds per billing period.
            // Best-effort: if the billing endpoint is unavailable, don't block scaffolding.
            let billingUsage:
              | {
                  scaffoldsRemaining?: number;
                  scaffoldsIncluded?: number;
                  scaffoldsUsed?: number;
                  hasScaffolds?: boolean;
                  creditsRemaining?: number;
                  hasCredits?: boolean;
                  identity?: {
                    resolvedUserId?: string;
                    resolution?: string;
                  };
                  identityWarning?: {
                    code?: string;
                    message?: string;
                  };
                }
              | null = null;
            if (scaffoldMode !== 'draft') {
            try {
              const userEmail = this.resolveUserEmail();
              const usageResp = await callOrgxApiJson(
                this.env,
                '/api/billing/usage',
                undefined,
                {
                  // SECURITY: read OUR billing usage, never a caller-named user's.
                  userId: resolvedUserId ?? undefined,
                  userEmail,
                }
              );
              billingUsage = (await usageResp.json()) as any;
              if (
                billingUsage?.identityWarning?.code ===
                'mcp_placeholder_identity'
              ) {
                const lines = [
                  `OrgX cannot scaffold from this MCP session yet because it is connected to a placeholder account, not your real OrgX account.`,
                  '',
                  billingUsage.identityWarning.message ??
                    'Reconnect OrgX MCP so usage, billing, and created entities resolve to the same account you use in the web app.',
                  '',
                  `After reconnecting, rerun the scaffold request. Do not treat this as a plan upgrade problem.`,
                ];

                recordScaffoldTelemetry({
                  status: 'error',
                  userId: resolvedUserId ?? null,
                  errorCode: 'mcp_identity_mismatch',
                  metadata: {
                    mode: scaffoldMode,
                    failure_stage: 'billing_precheck',
                  },
                });
                return {
                  content: [{ type: 'text', text: lines.join('\n') }],
                  structuredContent: {
                    ok: false,
                    error_kind: 'mcp_identity_mismatch',
                    identity_warning: billingUsage.identityWarning,
                  },
                };
              }
              const billingDataGaps = getScaffoldBillingDataGaps(billingUsage);
              if (billingDataGaps.length > 0) {
                contractWarnings.push({
                  code: 'billing_usage_degraded',
                  message:
                    'OrgX could not verify scaffold usage during this request. Scaffolding continued because a degraded billing snapshot is not proof that the account quota is exhausted.',
                });
                billingUsage = null;
              }
              if (billingUsage && billingUsage.hasScaffolds === false) {
                const billingUrl = buildBillingSettingsUrl(this.env.ORGX_WEB_URL, {
                  source: 'mcp_scaffold_limit',
                  reason: 'scaffold_limit_reached',
                });
                const pricingUrl = buildPricingUrl(this.env.ORGX_WEB_URL, {
                  upgrade: 'true',
                  source: 'mcp_scaffold_limit',
                });

                // Build plan-aware message
                const used = billingUsage.scaffoldsUsed ?? 0;
                const included = billingUsage.scaffoldsIncluded ?? 0;
                const limitLabel = included === -1 ? 'unlimited' : String(included);

                const lines = [
                  `You've used ${used}/${limitLabel} scaffolds this billing period.`,
                  '',
                  `**Upgrade your plan** to get more scaffolds and unlock higher limits:`,
                  `→ Upgrade now: ${pricingUrl}`,
                  '',
                  `Or manage your current subscription:`,
                  `→ Billing settings: ${billingUrl}`,
                  '',
                  `You can also wait for the next billing period to reset your usage.`,
                ];

                recordScaffoldTelemetry({
                  status: 'error',
                  userId: resolvedUserId ?? null,
                  errorCode: 'billing_scaffold_limit_reached',
                  metadata: {
                    mode: scaffoldMode,
                    failure_stage: 'billing_precheck',
                    scaffolds_used: used,
                    scaffolds_included: included,
                  },
                });
                return {
                  content: [
                    {
                      type: 'text',
                      text: lines.join('\n'),
                    },
                  ],
                  structuredContent: {
                    ok: false,
                    error_kind: 'billing_scaffold_limit_reached',
                    billing_url: billingUrl,
                    pricing_url: pricingUrl,
                    usage: billingUsage,
                  },
                };
              }
            } catch {
              billingUsage = null;
            }
            }
            telemetryTrace.mark('billing_precheck');

          const billingResolvedUserId =
            typeof billingUsage?.identity?.resolvedUserId === 'string' &&
            billingUsage.identity.resolvedUserId.trim().length > 0
              ? billingUsage.identity.resolvedUserId.trim()
              : null;
          // Acting identity for every downstream API call: the API's own
          // resolution of this session, else the session user. SECURITY: a
          // caller-supplied owner_id must never reach the identity headers.
          const scaffoldActorUserId =
            billingResolvedUserId ?? resolvedUserId ?? null;
          // Owner recorded on the created entities (payload field only).
          const scaffoldOwnerId = explicitOwnerId ?? scaffoldActorUserId;

          const explicitWorkspaceId =
            typeof (normalizedArgs as any).workspace_id === 'string' &&
            (normalizedArgs as any).workspace_id.trim().length > 0
              ? ((normalizedArgs as any).workspace_id as string).trim()
              : null;
          const explicitCommandCenterId =
            typeof (normalizedArgs as any).command_center_id === 'string' &&
            (normalizedArgs as any).command_center_id.trim().length > 0
              ? ((normalizedArgs as any).command_center_id as string).trim()
              : null;
          if (
            explicitWorkspaceId &&
            explicitCommandCenterId &&
            explicitWorkspaceId !== explicitCommandCenterId
          ) {
            recordScaffoldTelemetry({
              status: 'error',
              userId: scaffoldActorUserId,
              errorCode: 'workspace_alias_conflict',
              metadata: {
                mode: scaffoldMode,
                failure_stage: 'workspace_resolution',
              },
            });
            return this.toolError(
              'workspace_id and command_center_id must match when both are provided'
            );
          }
          let effectiveCommandCenterId =
            explicitWorkspaceId ??
            explicitCommandCenterId ??
            this.sessionContext?.workspaceId ??
            null;

          // When the session carries no workspace, infer it the same way
          // orgx_bootstrap does — from the web app's active-workspace binding,
          // then a single/default workspace. Without this, scaffold_initiative
          // hard-fails whenever the agent didn't run orgx_bootstrap first (or
          // its bind was lost), even though the account has an obvious default.
          // That gap is exactly what made "create an initiative" dead-end on a
          // missing_workspace_context error mid-demo.
          if (!effectiveCommandCenterId && scaffoldMode !== 'draft') {
            const inferred = await this.inferSessionWorkspace(scaffoldActorUserId);
            if (inferred) {
              effectiveCommandCenterId = inferred.id;
              contractWarnings.push({
                code: 'workspace_auto_resolved',
                message: `No workspace_id was provided; auto-selected ${
                  inferred.name ? `"${inferred.name}"` : 'your active workspace'
                } from your OrgX app context. Pass workspace_id explicitly to target a different workspace.`,
              });
              // Bind to the session so every subsequent tool in this session
              // inherits the same workspace instead of re-inferring per call.
              if (this.sessionContext?.workspaceId !== inferred.id) {
                this.sessionContext = {
                  ...this.sessionContext,
                  workspaceId: inferred.id,
                  ...(inferred.name ? { workspaceName: inferred.name } : {}),
                };
                await this.saveSessionContext();
              }
            }
          }
          telemetryTrace.mark('workspace_resolution');

          if (!effectiveCommandCenterId && scaffoldMode !== 'draft') {
            const text = [
              'I need a workspace_id before I can scaffold this initiative.',
              '',
              'This MCP session does not include a workspace context, and creating the hierarchy without one will fail before any agents can launch.',
              '',
              'Suggested next calls:',
              '- orgx_search with type="workspace" to pick the workspace',
              '- If the workspace requires a primary goal, choose an existing goal in OrgX and pass its UUID in goal_ids',
              '- scaffold_initiative again with workspace_id and, when available, goal_ids',
            ].join('\n');
            recordScaffoldTelemetry({
              status: 'error',
              userId: scaffoldActorUserId,
              errorCode: 'missing_workspace_context',
              metadata: {
                mode: scaffoldMode,
                failure_stage: 'workspace_resolution',
              },
            });
            return {
              content: [{ type: 'text' as const, text }],
              structuredContent: {
                ok: false,
                error_kind: 'missing_workspace_context',
                missing: ['workspace_id'],
                suggested_next_calls: [
                  {
                    tool: 'orgx_search',
                    arguments: {
                      type: 'workspace',
                      query: 'workspace',
                    },
                    purpose: 'Find the workspace_id for this scaffold.',
                  },
                  {
                    tool: 'orgx_search',
                    arguments: {
                      type: 'objective',
                      workspace_id: '<workspace_id>',
                    },
                    purpose:
                      'Inspect objectives separately; use goal UUIDs from OrgX for goal_ids.',
                  },
                ],
              },
            };
          }

          const argsForBatch: Record<string, unknown> = {
            ...(normalizedArgs as unknown as Record<string, unknown>),
            // Ensure owner_id propagates into the batch so the initiative
            // gets created with an owner — prevents dispatch stalls when
            // the POST handler can't resolve owner from gateway headers.
            ...(scaffoldOwnerId ? { owner_id: scaffoldOwnerId } : {}),
          };

          if (effectiveCommandCenterId) {
            const shouldSet = (value: unknown) =>
              !(typeof value === 'string' && value.trim().length > 0);

            if (shouldSet(argsForBatch.workspace_id)) {
              argsForBatch.workspace_id = effectiveCommandCenterId;
            }
            if (shouldSet(argsForBatch.command_center_id)) {
              argsForBatch.command_center_id = effectiveCommandCenterId;
            }

            const patchNode = (node: Record<string, unknown>) => {
              if (shouldSet(node.workspace_id)) {
                node.workspace_id = effectiveCommandCenterId;
              }
              if (shouldSet(node.command_center_id)) {
                node.command_center_id = effectiveCommandCenterId;
              }
            };

            if (Array.isArray(argsForBatch.workstreams)) {
              argsForBatch.workstreams = (
                argsForBatch.workstreams as unknown[]
              ).map((ws) => {
                if (!ws || typeof ws !== 'object' || Array.isArray(ws))
                  return ws;
                const wsRec: Record<string, unknown> = {
                  ...(ws as Record<string, unknown>),
                };
                patchNode(wsRec);

                if (Array.isArray(wsRec.milestones)) {
                  wsRec.milestones = (wsRec.milestones as unknown[]).map(
                    (ms) => {
                      if (!ms || typeof ms !== 'object' || Array.isArray(ms))
                        return ms;
                      const msRec: Record<string, unknown> = {
                        ...(ms as Record<string, unknown>),
                      };
                      patchNode(msRec);

                      if (Array.isArray(msRec.tasks)) {
                        msRec.tasks = (msRec.tasks as unknown[]).map((t) => {
                          if (!t || typeof t !== 'object' || Array.isArray(t))
                            return t;
                          const tRec: Record<string, unknown> = {
                            ...(t as Record<string, unknown>),
                          };
                          patchNode(tRec);
                          return tRec;
                        });
                      }

                      return msRec;
                    }
                  );
                }

                return wsRec;
              });
            }
          }

          const scaffoldIdempotencyKey = deriveScaffoldIdempotencyKey({
            args: argsForBatch,
            workspaceId: effectiveCommandCenterId,
            ownerId: scaffoldOwnerId,
          });
          argsForBatch.idempotency_key = scaffoldIdempotencyKey;
          delete argsForBatch.idempotencyKey;
          const externalSync = normalizeExternalSyncRequest(
            argsForBatch.external_sync ?? argsForBatch.externalSync
          );
          delete argsForBatch.response_mode;
          delete argsForBatch.responseMode;

          const {
            batch,
            initiativeRef,
            wsRefs,
            msRefs,
            taskRefs,
            materializedDependencies,
            coordinationDependency,
            warnings: buildWarnings,
          } =
            buildScaffoldInitiativeBatch(
              argsForBatch as unknown as Record<string, unknown>
            );
          const allContractWarnings = [...contractWarnings, ...buildWarnings];
          telemetryTrace.mark('batch_build');

          if (scaffoldMode === 'draft') {
            const draftPayload = buildScaffoldDraftResult({
              batch,
              workspaceId: effectiveCommandCenterId,
              idempotencyKey: scaffoldIdempotencyKey,
              contractWarnings: allContractWarnings,
              dependencyEdges: materializedDependencies,
              coordinationDependency,
              // OrgX's own bar for this plan when it can draft one (rules,
              // kind of work, learned calls, these suggestions); else the
              // caller's suggestions, marked as suggestions.
              expectations:
                (await draftPlanExpectations({
                  env: this.env,
                  workspaceId: effectiveCommandCenterId,
                  batch: batch as Array<Record<string, unknown>>,
                  actorUserId: scaffoldActorUserId ?? null,
                  userEmail: this.resolveUserEmail(),
                })) ?? suggestedExpectationSet(batch),
            });
            telemetryTrace.mark('draft_response');
            recordScaffoldTelemetry({
              status: 'success',
              userId: scaffoldActorUserId,
              workspaceId: effectiveCommandCenterId,
              metadata: {
                mode: scaffoldMode,
                requested_count: batch.length,
                dependency_edge_count: materializedDependencies.length,
                contract_warning_count: allContractWarnings.length,
                idempotency_key_present: Boolean(scaffoldIdempotencyKey),
              },
            });
            return {
              content: buildClientAwareContentBlocks({
                data: draftPayload,
                summary: `${draftPayload.summary}${expectationSummaryText(draftPayload.expectations ?? null)}`,
                sourceClient,
              }),
              structuredContent: draftPayload,
            };
          }

          const result = await runCompatibleLegacyBatch({
            actorUserId: this.props?.authSource === 'run_token' ? null : scaffoldActorUserId, capabilityActorUserId: resolvedUserId ?? null, workspaceId: effectiveCommandCenterId, capabilityCache: this.getLegacyBatchCapabilities(),
            env: this.env,
            // Ignore the runner's per-entity userId: the acting identity is the
            // authenticated session, not the payload owner.
            callApi: ({ env, path, init }) =>
              callOrgxApiJson(env, path, init, {
                ...(path === '/api/v1/workflows/legacy-scaffold-batch' ? { allowFallback: false } : {}),
                userId: scaffoldActorUserId ?? undefined,
                userEmail: this.resolveUserEmail() ?? undefined,
                orgxUserId: this.resolveOrgxUserId(scaffoldActorUserId),
              }),
            entities: batch,
            ownerId: scaffoldOwnerId,
            continueOnError,
            concurrency,
          });
          telemetryTrace.mark('entity_create');

          const hierarchy = buildScaffoldHierarchy({
            result,
            batch,
            initiativeRef,
            wsRefs,
            msRefs,
            taskRefs,
          });

          const createdInitiativeId =
            typeof (hierarchy as any)?.initiative?.id === 'string'
              ? ((hierarchy as any).initiative.id as string)
              : null;

          const liveUrl = createdInitiativeId
            ? buildLiveUrl(createdInitiativeId)
            : null;

          if (createdInitiativeId) {
            this.sessionContext = {
              ...this.sessionContext,
              initiativeId: createdInitiativeId,
            };
            const saveContext = this.saveSessionContext();
            if (responseMode === 'fast_ack') {
              this.ctx.waitUntil(saveContext);
            } else {
              await saveContext;
            }
          }

          const followups =
            responseMode === 'fast_ack'
              ? buildQueuedScaffoldFollowups({
                  createdInitiativeId,
                  launchAfterCreate,
                })
              : await runScaffoldPostCreateFollowups({
                  env: this.env,
                  createdInitiativeId,
                  launchAfterCreate,
                  effectiveCommandCenterId,
                  actorUserId: scaffoldActorUserId,
                  hierarchy,
                  resolveUserEmail: () => this.resolveUserEmail(),
                  onStage: (stage) => telemetryTrace.mark(stage),
                });

          if (responseMode === 'fast_ack') {
            telemetryTrace.mark('post_create_enqueue');
            this.ctx.waitUntil(
              runScaffoldPostCreateFollowups({
                env: this.env,
                createdInitiativeId,
                launchAfterCreate,
                effectiveCommandCenterId,
                actorUserId: scaffoldActorUserId,
                hierarchy,
                resolveUserEmail: () => this.resolveUserEmail(),
              }).catch((error) => {
                console.warn('[scaffold:followups] async follow-up failed', {
                  initiativeId: createdInitiativeId,
                  error: error instanceof Error ? error.message : String(error),
                });
              })
            );
          }

          const {
            agent_assignment,
            scaffold_usage,
            credential_status,
            launch,
            streams,
            fallback_agent_dispatch,
          } = followups;
          // "Done means": OrgX's own bar when the launch (or the created
          // initiative) carries one, else the checks the caller suggested.
          const scaffoldExpectations = scaffoldExpectationSet({
            followupExpectations: followups.expectations,
            results: result.results,
            batch,
            refMap: result.ref_map,
            launch,
          });

              // ── Scaffold stream session ──
              // Push created entities as SSE events into ScaffoldSessionDO so the
              // widget can replay them as an animated tree. Fire-and-forget.
              let scaffold_stream_url: string | undefined;
              let scaffold_session_id: string | undefined;
              try {
                scaffold_session_id = crypto.randomUUID();
                scaffold_stream_url = `${this.env.MCP_SERVER_URL}/scaffold/${scaffold_session_id}/stream`;
                const _doId = this.env.SCAFFOLD_SESSION.idFromName(scaffold_session_id);
                const _stub = this.env.SCAFFOLD_SESSION.get(_doId);
                const _internalHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
                if (this.env.ORGX_INTERNAL_SECRET) {
                  _internalHeaders['Authorization'] = `Bearer ${this.env.ORGX_INTERNAL_SECRET}`;
                }
                const _pushEvent = async (payload: Record<string, unknown>) => {
                  await _stub.fetch(
                    `https://internal/scaffold/${scaffold_session_id}/event`,
                    { method: 'POST', headers: _internalHeaders, body: JSON.stringify(payload) }
                  );
                };
                const _emitEvents = async () => {
                  await _pushEvent({ type: 'session.start', sessionId: scaffold_session_id, title: typeof normalizedArgs.title === 'string' ? normalizedArgs.title : undefined, ts: Date.now() });
                  const _entities = result.results ?? [];
                  const _total = _entities.length;
                  for (let _i = 0; _i < _entities.length; _i++) {
                    const _item = _entities[_i]!;
                    if (!_item.success) continue;
                    const _data = (_item.data ?? {}) as Record<string, unknown>;
                    await _pushEvent({ type: 'entity.created', entityType: String(_data.type ?? _data.entity_type ?? 'entity'), entity: _data, index: _i, total: _total, ts: Date.now() });
                  }
                  await _pushEvent({ type: 'scaffold.complete', initiativeId: createdInitiativeId, liveUrl: liveUrl ?? null, totalEntities: _entities.filter((e: { success: boolean }) => e.success).length, ts: Date.now() });
                };
                this.ctx.waitUntil(_emitEvents());
              } catch (_streamErr) {
                console.warn('[scaffold:stream] session setup failed', { error: _streamErr });
              }

              let external_sync:
                | (ExternalSyncRequest & { status: 'queued' })
                | undefined;
              if (createdInitiativeId && externalSync) {
                external_sync = { ...externalSync, status: 'queued' };
                this.ctx.waitUntil(
                  callOrgxApiJson(
                    this.env,
                    '/api/integrations/work-graph/mirror',
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        source: 'scaffold_initiative',
                        initiative_id: createdInitiativeId,
                        workspace_id: effectiveCommandCenterId,
                        idempotency_key: scaffoldIdempotencyKey,
                        targets: externalSync.targets,
                        mode: externalSync.mode,
                        linear_project_id: externalSync.linear_project_id,
                        ref_map: result.ref_map,
                        hierarchy,
                      }),
                    },
                    {
                      userId: scaffoldActorUserId ?? undefined,
                      userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
                      orgxUserId: this.resolveOrgxUserId(
                        scaffoldActorUserId ?? undefined
                      ),
                    }
                  ).catch((error) => {
                    console.warn('[scaffold:external-sync] mirror failed', {
                      initiativeId: createdInitiativeId,
                      targets: externalSync.targets,
                      error:
                        error instanceof Error ? error.message : String(error),
                    });
                  })
                );
              }
              telemetryTrace.mark('external_sync_enqueue');

              const firstAgentWork = buildFirstAgentWorkState({
                mode: scaffoldMode,
                initiativeId: createdInitiativeId,
                launch: (launch ?? null) as Record<string, unknown> | null,
                streams: (streams ?? null) as Record<string, unknown> | null,
                fallbackAgentDispatch: (fallback_agent_dispatch ?? null) as
                  | Record<string, unknown>
                  | null,
              });
              // The chat that made the initiative gets its first task, unless
              // OrgX is about to run it.
              const nextTask = await firstTaskFor({
                read: async (path) => {
                  const response = await callOrgxApiJson(this.env, path, undefined, {
                    userId: scaffoldActorUserId ?? undefined,
                    userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
                    orgxUserId: this.resolveOrgxUserId(scaffoldActorUserId ?? undefined),
                  });
                  return (await response.json()) as Record<string, unknown>;
                },
                initiativeId: createdInitiativeId,
                workspaceId: effectiveCommandCenterId,
                launching: launchAfterCreate,
              });
              telemetryTrace.mark('next_task');
              const replayedEntityCount = result.results.filter(
                (entry) => entry.success && entry.skipped
              ).length;

              const benchmarkMetrics = {
                mode: scaffoldMode,
                response_mode: responseMode,
                requested_count: result.total,
                created_count: result.created_count,
                failed_count: result.failed_count,
                replayed_entity_count: replayedEntityCount,
                response_contract: 'compact_scaffold_result',
                dependency_edge_count: materializedDependencies.length,
                idempotency_key_present: Boolean(scaffoldIdempotencyKey),
                first_agent_status: firstAgentWork.status,
                external_sync_target_count: externalSync?.targets.length ?? 0,
                external_sync_status: external_sync?.status ?? 'not_requested',
              };

              const compactScaffoldPayload = buildCompactScaffoldResult({
                result,
                hierarchy,
                mode: scaffoldMode,
                responseMode,
                initiativeId: createdInitiativeId,
                workspaceId: effectiveCommandCenterId,
                liveUrl,
                idempotencyKey: scaffoldIdempotencyKey,
                contractWarnings: allContractWarnings,
                dependencyEdges: materializedDependencies,
                coordinationDependency,
                firstAgentWork,
                nextTask,
                externalSync: external_sync,
                benchmarkMetrics,
                scaffoldStreamUrl: scaffold_stream_url,
                scaffoldSessionId: scaffold_session_id,
                agentAssignment: agent_assignment,
                credentialStatus: credential_status,
                launch,
                streams,
                billingUsage: billingUsage ?? undefined,
                scaffoldUsage: scaffold_usage,
                fallbackAgentDispatch: fallback_agent_dispatch,
                expectations: scaffoldExpectations,
              });

	          const activationSummary =
	            launch?.initiative_activation &&
	            typeof launch.initiative_activation === 'object'
	              ? `\nStreams: +${launch.initiative_activation.created_stream_count} created, ${launch.initiative_activation.redispatched_stream_count} dispatched${
	                  launch.initiative_activation.error
	                    ? ` (warning: ${launch.initiative_activation.error})`
	                    : ''
	                }`
	              : '';
	
		          const streamSnapshotSummary =
		            streams && streams.total > 0
	              ? `\nStreams snapshot: ${streams.total} total${
	                  streams.by_status.ready ? `, ${streams.by_status.ready} ready` : ''
	                }${
	                  streams.by_status.active
	                    ? `, ${streams.by_status.active} active`
	                    : ''
	                }${
	                  streams.by_status.pending
	                    ? `, ${streams.by_status.pending} pending`
	                    : ''
	                }`
		              : '';

              const fallbackDispatchSummary =
                fallback_agent_dispatch?.attempted
                  ? fallback_agent_dispatch.ok
                    ? `\nFallback dispatch: spawned ${fallback_agent_dispatch.agent ?? 'agent'}`
                    : `\nFallback dispatch warning: ${
                        fallback_agent_dispatch.error ?? 'failed'
                      }`
                  : '';
		
		          const agentAssignmentSummary =
		            agent_assignment?.attempted
		              ? agent_assignment.ok
		                ? `\nAgents: assigned ${agent_assignment.assigned_count ?? 0} workstream(s)`
		                : `\nAgent assignment warning: ${agent_assignment.error ?? 'failed'}`
		              : '';

		          const credentialWarning =
		            launch?.needs_credentials
		              ? `\n\n⚠️ Execution account required: ${launch.next_steps?.join('. ') ?? 'Configure execution at /settings/execution'}`
		              : '';

		          const startAgentsHint =
		            nextTask
		              ? `\n\nNext: the first task is "${nextTask.title}". It can be done in this chat now; next_task has its checks and how to finish it.`
		              : createdInitiativeId && (!launchAfterCreate || (launch && launch.ok === false))
		              ? `\n\nNext: ${launch?.start_agents_hint ?? 'say "start agents" (or re-run launch) to begin automated execution.'}`
		              : `\n\nNext: open the live view to watch progress. If agents don't start automatically, try: "start agents".`;

		          const launchSummary = launch
		            ? launch.attempted
		              ? launch.ok
		                ? `\n\nLaunch: ${launch.message ?? 'Initiative launched'}${activationSummary}${streamSnapshotSummary}${fallbackDispatchSummary}${agentAssignmentSummary}${startAgentsHint}`
		                : launch.held_for_agreement
		                ? `\n\nLaunch: ${launch.message}`
		                : `\n\nLaunch warning: ${launch.error ?? 'unknown error'}${launch.next_steps ? '\nNext steps: ' + launch.next_steps.join('. ') : ''}`
		              : launch.queued_async
		                ? `\n\nLaunch: queued asynchronously after scaffold creation${agentAssignmentSummary}${startAgentsHint}`
		              : launch.needs_credentials
		                ? `\n\nLaunch: skipped (credentials required)${credentialWarning}${agentAssignmentSummary}`
		                : '\n\nLaunch: skipped (launch_after_create=false)'
		            : '';

              let activationPayload: {
                experience?: ReturnType<typeof buildClientActivationExperience>;
                text: string;
              } = { text: '' };
              const activationObservation = {
                toolId: 'scaffold_initiative',
                args: normalizedArgs as Record<string, unknown>,
                data: compactScaffoldPayload,
                userId: scaffoldActorUserId,
                sourceClient,
                workspaceId: effectiveCommandCenterId,
                initiativeId: createdInitiativeId,
              };
              if (responseMode === 'fast_ack') {
                this.ctx.waitUntil(
                  this.recordMcpActivationObservation(activationObservation).then(
                    () => undefined
                  )
                );
              } else {
                const activationEvents =
                  await this.recordMcpActivationObservation(
                    activationObservation
                  );
                activationPayload = this.buildClientActivationPayload({
                  sourceClient,
                  events: activationEvents,
                });
              }
              const countTasks = (v: any): number => {
                if (!v) return 0;
                if (Array.isArray(v)) return v.reduce((sum, i) => sum + countTasks(i), 0);
                if (typeof v !== 'object') return 0;
                let c = v.type === 'task' || v.entity_type === 'task' ? 1 : 0;
                for (const k of ['tasks', 'workstreams', 'milestones', 'hierarchy', 'data']) {
                  if (k in v) c += countTasks(v[k]);
                }
                return c;
              };
              const summaryStats =
                compactScaffoldPayload.summary_stats as Record<string, unknown>;
              const compactTaskCount =
                typeof summaryStats.task_count === 'number'
                  ? summaryStats.task_count
                  : countTasks(hierarchy);
              const expectedTokens = Math.max(8_000, compactTaskCount * 4_500);
              const etaSeconds = Math.max(120, Math.floor(expectedTokens / (6500 / 3600)));
              const estimatedCost = Number(((expectedTokens / 1000) * 0.012).toFixed(4));

              const finalPayload = activationPayload.experience
                ? {
                    ...compactScaffoldPayload,
                    estimated_time_seconds: etaSeconds,
                    estimated_cost: estimatedCost,
                    client_activation: activationPayload.experience,
                  }
                : {
                    ...compactScaffoldPayload,
                    estimated_time_seconds: etaSeconds,
                    estimated_cost: estimatedCost,
                  };
              telemetryTrace.mark('response_build');
              recordScaffoldTelemetry({
                status: 'success',
                userId: scaffoldActorUserId,
                workspaceId: effectiveCommandCenterId,
                metadata: {
                  mode: scaffoldMode,
                  response_mode: responseMode,
                  requested_count: result.total,
                  created_count: result.created_count,
                  failed_count: result.failed_count,
                  replayed_entity_count: replayedEntityCount,
                  dependency_edge_count: materializedDependencies.length,
                  contract_warning_count: allContractWarnings.length,
                  idempotency_key_present: Boolean(scaffoldIdempotencyKey),
                  first_agent_status: firstAgentWork.status,
                  external_sync_target_count: externalSync?.targets.length ?? 0,
                  external_sync_status:
                    external_sync?.status ?? 'not_requested',
                  response_size_bytes: JSON.stringify(finalPayload).length,
                },
              });

              // The registered scaffolded-initiative resource renders from the
              // compact structured payload. Avoid returning a second inline
              // SSE-only widget: Claude drops or externalizes very large tool
              // results, and the inline EventSource path can remain stuck when
              // the host does not connect to the stream.

              // CLI/API fallback: plain-text summary for clients that don't render HTML
              const _cliFallback = [
                result.summary,
                liveUrl ? `\n\n📺 Live view: ${liveUrl}` : '',
                scaffold_stream_url ? `\n🌊 Real-time stream: ${scaffold_stream_url}` : '',
                launchSummary,
                expectationSummaryText(scaffoldExpectations, launch),
                activationPayload.text,
              ].join('').trim();

              return {
                content: buildClientAwareContentBlocks({
                  data: finalPayload,
                  summary: _cliFallback,
                  sourceClient,
                }),
                structuredContent: finalPayload,
                // Approval material for the "Agree on done" decision reaches
                // the widget only, never the model.
                ...(followups.widget_meta
                  ? { _meta: { [WIDGET_APPROVAL_META_KEY]: followups.widget_meta } }
                  : {}),
              };
            } catch (error) {
              recordScaffoldTelemetry({
                status: 'error',
                errorCode:
                  classifyErrorKind(error instanceof Error ? error.message : String(error)) ??
                  'scaffold_initiative_failed',
                metadata: {
                  failure_stage: 'unknown',
                },
              });
              return buildHumanErrorResponse({
                message:
                  'Scaffold failed while creating your initiative hierarchy.',
                error,
              });
            }
          })
    );

    /**
     * get_task_with_context - Fetch a task plus hydrated context pointers.
     */
    if (shouldRegister('get_task_with_context'))
    this.server.registerTool(
      'get_task_with_context',
      {
        title: 'Get task with context',
        description:
          'Fetch a task with hydrated context attachments (entities, artifacts, plan sessions). USE WHEN: agent needs full task context before executing, or user wants task details. NEXT: Use entity_action to update task status. DO NOT USE: for listing tasks — use list_entities type=task instead.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          task_id: z.string().min(1).describe('Task ID'),
          hydrate: z
            .boolean()
            .optional()
            .describe(
              'Whether to hydrate entity/artifact/plan_session context pointers (default true)'
            ),
          max_chars: z
            .number()
            .min(1000)
            .max(50000)
            .optional()
            .describe(
              'Approximate max characters for hydrated context payload (default 20000)'
            ),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'get_task_with_context',
            securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'read tasks',
          });
          if (authResponse) return authResponse;

          const hydrate = args.hydrate !== false;

          const fetchEntity = async (type: string, id: string) => {
            const params = new URLSearchParams();
            params.set('type', type);
            params.set('id', id);
            params.set('limit', '1');
            const response = await callOrgxApiJson(
              this.env,
              `/api/entities?${params.toString()}`,
              undefined,
              { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
            );
            const payload = (await response.json()) as {
              type: string;
              data: Array<Record<string, unknown>>;
            };
            return payload.data?.[0] ?? null;
          };

          const taskRow = await fetchEntity('task', String(args.task_id));
          if (!taskRow) {
            return this.toolError(`Task not found: ${args.task_id}`);
          }

          const context = Array.isArray((taskRow as any).context)
            ? ((taskRow as any).context as unknown[])
            : [];

          if (!hydrate || context.length === 0) {
            const payload = { task: taskRow, context, hydrated_context: [] };
            return {
              content: [
                {
                  type: 'text',
                  text: formatForLLM('get_task_with_context', payload),
                },
              ],
              structuredContent: payload,
            };
          }
          const hydrationAccess = await resolveHydrationAccessContext(
            this.env,
            resolvedUserId!
          );
          const maxChars = resolveHydrationMaxChars(
            args.max_chars,
            hydrationAccess.tier
          );
          const hydratedResult = await hydrateTaskContext({
            context,
            fetchEntity,
            maxChars,
          });
          const { hydrated, truncated, usedChars } = applyHydrationAccessTier({
            hydrated: hydratedResult.hydrated,
            maxChars,
            tier: hydrationAccess.tier,
            truncated: hydratedResult.truncated,
          });

          const payload = {
            task: taskRow,
            context,
            hydrated_context: hydrated,
            truncated,
            max_chars: maxChars,
            used_chars: usedChars,
            context_access_tier: hydrationAccess.tier,
            context_plan: hydrationAccess.plan,
          };

          return {
            content: [
              {
                type: 'text',
                text: formatForLLM('get_task_with_context', payload),
              },
            ],
            structuredContent: payload,
          };
        })
    );

    /**
     * batch_delete_entities - Delete multiple entities in one tool call.
     */
    if (shouldRegister('batch_delete_entities'))
    this.server.registerTool(
      'batch_delete_entities',
      {
        title: 'Batch delete entities',
        description:
          "Delete multiple entities in one call (hard delete). USE WHEN: user explicitly wants to remove entities permanently. NEXT: Verify deletion succeeded. DO NOT USE: for archiving or pausing — use entity_action instead.",
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
        inputSchema: {
          entities: z
            .array(
              z.object({
                type: lifecycleEntityTypeEnum.describe('Entity type'),
                id: z.string().min(1).describe('Entity ID'),
              })
            )
            .min(1)
            .max(100),
          concurrency: z
            .number()
            .min(1)
            .max(20)
            .optional()
            .describe('Parallel deletion concurrency (default 8)'),
          continue_on_error: z
            .boolean()
            .optional()
            .describe('Continue deleting remaining entities after an error'),
          note: z.string().optional().describe('Optional reason note'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'batch_delete_entities',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'batch delete entities',
          });
          if (authResponse) return authResponse;

          const continueOnError = args.continue_on_error !== false;
          const concurrency = Math.max(1, Math.min(args.concurrency ?? 8, 20));
          const entities = args.entities as Array<{ type: string; id: string }>;

          const results: Array<Record<string, unknown>> = new Array(
            entities.length
          );
          let nextIndex = 0;
          let shouldStop = false;

          const worker = async () => {
            while (true) {
              if (shouldStop && !continueOnError) return;
              const index = nextIndex++;
              if (index >= entities.length) return;

              const target = entities[index];
              try {
                const response = await callOrgxApiJson(
                  this.env,
                  `/api/entities/${encodeURIComponent(String(target.type))}/${encodeURIComponent(String(target.id))}/delete`,
                  {
                    method: 'POST',
                    body: JSON.stringify({
                      note: args.note,
                      reason: args.note,
                    }),
                  },
                  { userId: resolvedUserId ?? null, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null) }
                );
                const payload = (await response.json()) as Record<
                  string,
                  unknown
                >;
                results[index] = {
                  index,
                  success: true,
                  type: target.type,
                  id: target.id,
                  data: payload,
                };
              } catch (error) {
                results[index] = {
                  index,
                  success: false,
                  type: target.type,
                  id: target.id,
                  error: error instanceof Error ? error.message : String(error),
                };
                shouldStop = true;
              }
            }
          };

          const workerCount = Math.min(concurrency, entities.length);
          await Promise.all(
            Array.from({ length: workerCount }, () => worker())
          );

          const deleted = results.filter((result) => result?.success === true);
          const failed = results.filter((result) => result?.success !== true);
          const summary = `Deleted ${deleted.length}/${
            entities.length
          } entities${failed.length > 0 ? ` (${failed.length} failed)` : ''}.`;

          return {
            content: [{ type: 'text', text: summary }],
            structuredContent: {
              summary,
              total: entities.length,
              deleted_count: deleted.length,
              failed_count: failed.length,
              results,
            },
          };
        })
    );

    /**
     * batch_action - Execute lifecycle actions on multiple entities in one call.
     */
    if (shouldRegister('batch_action'))
    this.server.registerTool(
      'batch_action',
      {
        title: 'Batch entity actions',
        description:
          "Execute actions on multiple entities in one call (pause, launch, complete, resume, etc.). USE WHEN: bulk state changes like pausing multiple initiatives or completing multiple tasks. ACCEPTS: short ID prefixes (8+ chars) — no need to look up full UUIDs. Supports the same launch/pause aliases as entity_action. NEXT: Verify all actions succeeded. DO NOT USE: for deletes — use batch_delete_entities instead.",
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
        inputSchema: {
          actions: z
            .array(
              z.object({
                type: lifecycleEntityTypeEnum.describe('Entity type'),
                id: z.string().min(1).describe('Entity ID (full UUID or short prefix 8+ hex chars)'),
                action: z.string().min(1).describe('Action to execute (pause, launch, complete, resume, etc.). launch and pause are resolved per entity type.'),
                note: z.string().optional().describe('Optional note/reason for this action'),
                force: z
                  .boolean()
                  .optional()
                  .describe('Force action when server supports override semantics'),
              })
            )
            .min(1)
            .max(100)
            .describe('List of lifecycle actions to execute in bulk.'),
          concurrency: z
            .number()
            .min(1)
            .max(20)
            .optional()
            .describe('Parallel action concurrency (default 8)'),
          continue_on_error: z
            .boolean()
            .optional()
            .describe('Continue processing remaining actions after an error (default true)'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'batch_action',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'batch entity actions',
          });
          if (authResponse) return authResponse;

          const continueOnError = args.continue_on_error !== false;
          const concurrency = Math.max(1, Math.min(args.concurrency ?? 8, 20));
          const actions = args.actions as Array<{
            type: string;
            id: string;
            action: string;
            note?: string;
            force?: boolean;
          }>;

          const results: Array<Record<string, unknown>> = new Array(
            actions.length
          );
          let nextIndex = 0;
          let shouldStop = false;

          const worker = async () => {
            while (true) {
              if (shouldStop && !continueOnError) return;
              const index = nextIndex++;
              if (index >= actions.length) return;

              const target = actions[index];
              try {
                const resolvedAction = resolveLifecycleActionAlias(
                  target.type,
                  target.action
                );
                const response = await callOrgxApiJson(
                  this.env,
                  `/api/entities/${encodeURIComponent(String(target.type))}/${encodeURIComponent(String(target.id))}/${encodeURIComponent(String(resolvedAction))}`,
                  {
                    method: 'POST',
                    body: JSON.stringify({
                      note: target.note,
                      reason: target.note,
                      force: target.force,
                    }),
                  },
                  { userId: resolvedUserId ?? null, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? null) }
                );
                const payload = (await response.json()) as Record<
                  string,
                  unknown
                >;
                const success = payload.success !== false && !payload.error;
                results[index] = {
                  index,
                  success,
                  type: target.type,
                  id: target.id,
                  action: resolvedAction,
                  requested_action: target.action,
                  message: payload.message ?? payload.error ?? undefined,
                  transition: payload.transition ?? undefined,
                };
                if (!success) shouldStop = true;
              } catch (error) {
                results[index] = {
                  index,
                  success: false,
                  type: target.type,
                  id: target.id,
                  action: resolveLifecycleActionAlias(
                    target.type,
                    target.action
                  ),
                  requested_action: target.action,
                  error: error instanceof Error ? error.message : String(error),
                };
                shouldStop = true;
              }
            }
          };

          const workerCount = Math.min(concurrency, actions.length);
          await Promise.all(
            Array.from({ length: workerCount }, () => worker())
          );

          const executed = results.filter((r): r is NonNullable<typeof r> => r != null);
          const succeeded = executed.filter((r) => r.success === true);
          const failed = executed.filter((r) => r.success !== true);

          // Build a compact summary. Group by action for readability.
          const actionCounts = new Map<string, number>();
          for (const r of succeeded) {
            const key = `${r.action}`;
            actionCounts.set(key, (actionCounts.get(key) ?? 0) + 1);
          }
          const actionSummary = Array.from(actionCounts.entries())
            .map(([action, count]) => `${action}: ${count}`)
            .join(', ');

          const summary = failed.length > 0
            ? `Completed ${succeeded.length}/${actions.length} actions (${failed.length} failed). ${actionSummary}`
            : `${actionSummary || 'All'} — ${succeeded.length}/${actions.length} succeeded.`;
          const failedDetails =
            failed.length > 0
              ? `\n\nfailed:\n${failed
                  .slice(0, 10)
                  .map((item) => {
                    const message =
                      typeof item.error === 'string'
                        ? item.error
                        : typeof item.message === 'string'
                        ? item.message
                        : 'unknown error';
                    return `- [${item.index}] ${item.type} ${item.id} ${item.action}: ${message}`;
                  })
                  .join('\n')}${
                  failed.length > 10
                    ? `\n... and ${failed.length - 10} more failure(s)`
                    : ''
                }`
              : '';

          return {
            content: [{ type: 'text', text: `${summary}${failedDetails}` }],
            structuredContent: {
              summary,
              total: actions.length,
              succeeded: succeeded.length,
              failed: failed.length,
              results,
            },
          };
        })
    );

    /**
     * update_entity - Update any entity type by ID
     */
    if (shouldRegister('update_entity'))
    this.server.registerTool(
      'update_entity',
      {
        title: 'Update an entity',
        description: `Update an existing entity. Only include fields you want to change. USE WHEN: modifying entity fields (title, description, priority, etc.). NEXT: Confirm changes to user. DO NOT USE: for status changes — use entity_action instead.`,
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
        inputSchema: {
          type: entityTypeEnum.describe('Entity type to update'),
          id: z.string().describe('Entity ID'),
          title: z.string().optional().describe('New title/name'),
          name: z.string().optional().describe('New name'),
          summary: z.string().optional().describe('New summary'),
          description: z.string().optional().describe('New description'),
          context: z
            .array(z.record(z.string(), z.unknown()))
            .optional()
            .describe(
              'Optional context attachments (initiative, workstream, milestone, task). Each entry is a pointer with a relevance note.'
            ),
          status: z.string().optional().describe('New status'),
          due_date: z.string().optional().describe('New due date (YYYY-MM-DD)'),
          sequence: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe(
              'New execution order for initiative/workstream/milestone/task (lower runs first)'
            ),
          priority: z
            .enum(['low', 'medium', 'high', 'urgent'])
            .optional()
            .describe('New priority'),
          agent_domain: z
            .string()
            .optional()
            .describe(
              'Agent domain for streams (engineering, marketing, sales, operations, design, product, orchestration)'
            ),
          auto_continue: z
            .boolean()
            .optional()
            .describe('Whether the stream should auto-run when ready'),
          proof_profile: z
            .enum(['full', 'subcomponent', 'release', 'external_artifact'])
            .optional()
            .describe(
              'Proof-chain profile (task/milestone only). Controls completion evidence required before the entity can be marked complete. "full" = independent artifact + quality_score + rubric; "subcomponent" = parent ships proof via milestone ship_batch; "release" = external ship event closes the loop; "external_artifact" = artifact lives outside OrgX, link only. See https://mcp.useorgx.com/docs/proof-chain.'
            ),
          // Skill-specific fields
          prompt_template: z
            .string()
            .optional()
            .describe(SKILL_PROMPT_TEMPLATE_SAFETY_DESCRIPTION),
          trigger_keywords: z
            .array(z.string())
            .optional()
            .describe('Updated keywords (for skills)'),
          trigger_domains: z
            .array(z.string())
            .optional()
            .describe('Updated domains (for skills)'),
          checklist: z
            .array(
              z.object({ item: z.string(), critical: z.boolean().optional() })
            )
            .optional()
            .describe('Updated checklist (for skills)'),
          // Plan session fields
          current_plan: z
            .string()
            .optional()
            .describe('Updated plan content (for plan_session)'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const { type, id, ...updates } = args;

          // Resolve userId for auth propagation
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;

          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'update_entity',
            securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'update entities',
          });
          if (authResponse) return authResponse;

          // Build payload, gating fields to types whose tables have them
          const {
            due_date,
            sequence,
            priority,
            agent_domain,
            auto_continue,
            prompt_template,
            proof_profile,
            ...safeUpdates
          } = updates as Record<string, unknown>;

          const payload: Record<string, unknown> = {
            type,
            id,
            ...safeUpdates,
          };

          // proof_profile (tasks/milestones only) merges into metadata.
          if (
            typeof proof_profile === 'string' &&
            (type === 'task' || type === 'milestone')
          ) {
            const existingMetadata =
              (payload.metadata as Record<string, unknown> | undefined) ?? {};
            payload.metadata = {
              ...existingMetadata,
              proof_profile,
            };
          }

          if (prompt_template !== undefined) {
            if (type !== 'skill') {
              return this.toolError(
                'prompt_template can only be updated on skill entities',
                { code: 'invalid_skill_prompt_template', status: 400 }
              );
            }

            try {
              payload.prompt_template = validateSkillPromptTemplate(
                prompt_template as string
              );
            } catch (error) {
              return this.toolError(
                error instanceof Error
                  ? error.message
                  : 'Invalid skill prompt_template',
                { code: 'invalid_skill_prompt_template', status: 400 }
              );
            }
          }

          // due_date exists on: milestones, workstream_tasks
          if (
            due_date !== undefined &&
            (type === 'task' || type === 'milestone')
          ) {
            payload.due_date = due_date;
          }
          // sequence exists on: initiatives, workstreams, milestones, workstream_tasks
          if (
            sequence !== undefined &&
            (type === 'initiative' ||
              type === 'workstream' ||
              type === 'milestone' ||
              type === 'task')
          ) {
            payload.sequence = sequence;
          }
          // priority exists on: workstreams, milestones, workstream_tasks, decisions
          if (
            priority !== undefined &&
            (type === 'workstream' ||
              type === 'milestone' ||
              type === 'task' ||
              type === 'decision')
          ) {
            payload.priority = priority;
          }
          if (type === 'stream') {
            if (agent_domain !== undefined) payload.agent_domain = agent_domain;
            if (auto_continue !== undefined) payload.auto_continue = auto_continue;
          }

          const response = await callOrgxApiJson(
            this.env,
            '/api/entities',
            {
              method: 'PATCH',
              body: JSON.stringify(payload),
            },
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const result = (await response.json()) as {
            type: string;
            data: { id: string; title?: string; name?: string };
          };

          const name = result.data.title ?? result.data.name ?? 'entity';
          const link = entityLinkMarkdown(type, result.data.id, name);
          return {
            content: [
              {
                type: 'text',
                text: `✓ Updated ${type}: ${link}`,
              },
            ],
          };
        })
    );

    // =========================================================================
    // CONSOLIDATED TOOLS
    // workspace, configure_org, and stats are handled inline below
    // =========================================================================

    /**
     * configure_org - Consolidated org setup, agent config, and policy management
     */
    if (shouldRegister('configure_org'))
    this.server.registerTool(
      'configure_org',
      {
        title: 'Configure Organization',
        description:
          'Check setup status, configure agents, or set org policies. action=status for progress, action=configure_agent to set agent preferences, action=set_policy for org-wide rules.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
        inputSchema: {
          action: z.enum(['status', 'configure_agent', 'set_policy']).describe('Configuration operation'),
          agent_type: z.enum(['product', 'engineering', 'marketing', 'sales', 'operations', 'design', 'orchestrator']).optional().describe('Agent type (configure_agent only)'),
          trust_level: z.enum(['strict', 'balanced', 'autonomous']).optional().describe('Agent autonomy level (configure_agent only)'),
          focus_areas: z.array(z.string()).optional().describe('Agent focus areas (configure_agent only)'),
          approval_required: z.array(z.string()).optional().describe('Actions requiring approval (configure_agent only)'),
          skip_approval: z.array(z.string()).optional().describe('Actions without approval (configure_agent only)'),
          policy_type: z.enum(CONFIGURE_ORG_POLICY_TYPES).optional().describe('Policy type (set_policy only)'),
          config: z.record(z.string(), z.any()).optional().describe('Policy configuration (set_policy only)'),
          workspace_id: z.string().optional().describe('Workspace UUID to scope policy overrides (set_policy only)'),
          command_center_id: z.string().optional().describe('Deprecated alias for workspace_id (set_policy only)'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'configure_org',
            securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'check organization setup',
          });
          if (authResponse) return authResponse;

          switch (args.action) {
            case 'status': {
              const response = await callOrgxApiJson(
                this.env,
                '/api/setup/status',
                undefined,
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              const status = (await response.json()) as {
                onboarding_complete: boolean;
                progress_pct: number;
                steps: Array<{ id: string; title: string; completed: boolean; required: boolean }>;
                coverage: {
                  agents: { configured: number; total: number };
                  policies: { configured: number; total: number };
                  integrations: { connected: number; available: number };
                };
                next_step: { id: string; title: string; description: string } | null;
                achievements: Array<{ id: string; name: string; earned_at: string }>;
              };

              const filled = Math.round(status.progress_pct / 10);
              const progressBar = '━'.repeat(filled) + '░'.repeat(10 - filled);
              const stepsDisplay = status.steps
                .map((s) => `${s.completed ? '☑️' : '◻️'} ${s.title}${s.required ? ' *' : ''}`)
                .join('\n');
              const { agents, policies, integrations } = status.coverage;
              const coverageDisplay = [
                `👥 Agents: ${agents.configured}/${agents.total}`,
                `📋 Policies: ${policies.configured}/${policies.total}`,
                `🔗 Integrations: ${integrations.connected}/${integrations.available}`,
              ].join('\n');

              let text = `🏗️ Org Setup: ${status.progress_pct}% complete\n${progressBar}\n\n`;
              text += `**Steps:**\n${stepsDisplay}\n\n`;
              text += `**Coverage:**\n${coverageDisplay}`;
              if (status.next_step) {
                text += `\n\n**Recommended Next:**\n${status.next_step.title}\n${status.next_step.description}`;
              }
              if (status.achievements.length > 0) {
                text += `\n\n**Achievements:** ${status.achievements.map((a) => a.name).join(', ')}`;
              }
              return { content: [{ type: 'text', text }] };
            }

            case 'configure_agent': {
              const authResponse = this.buildAuthRequiredResponse({
                toolId: 'configure_org',
                securitySchemes: SECURITY_SCHEMES.agentRequiresAuth,
                userId: resolvedUserId,
                serverUrl: this.env.MCP_SERVER_URL,
                featureDescription: 'configure agents',
              });
              if (authResponse) return authResponse;

              const response = await callOrgxApiJson(
                this.env,
                '/api/setup/agents',
                {
                  method: 'POST',
                  body: JSON.stringify({
                    agent_type: args.agent_type,
                    trust_level: args.trust_level ?? 'balanced',
                    focus_areas: args.focus_areas ?? [],
                    approval_required: args.approval_required ?? [],
                    skip_approval: args.skip_approval ?? [],
                  }),
                },
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              const result = (await response.json()) as {
                agent_type: string;
                configured: boolean;
                coverage_pct: number;
                agent_name?: string;
              };

              const agentNames: Record<string, string> = {
                product: 'Pace', engineering: 'Eli', marketing: 'Mark',
                sales: 'Sage', operations: 'Orion', design: 'Dana', orchestrator: 'Xandy',
              };
              const displayName = result.agent_name ?? agentNames[args.agent_type ?? ''] ?? args.agent_type;

              return {
                content: [{
                  type: 'text',
                  text: `✓ Configured ${displayName} (${args.agent_type}) agent\n\nAgent coverage now: ${result.coverage_pct}%`,
                }],
              };
            }

            case 'set_policy': {
              const authResponse = this.buildAuthRequiredResponse({
                toolId: 'configure_org',
                securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
                userId: resolvedUserId,
                serverUrl: this.env.MCP_SERVER_URL,
                featureDescription: 'set organization policies',
              });
              if (authResponse) return authResponse;

              const workspaceResolution = resolveConfigureOrgWorkspaceId(
                args,
                this.sessionContext.workspaceId
              );
              if (workspaceResolution.error) {
                return this.toolError(workspaceResolution.error);
              }

              const response = await callOrgxApiJson(
                this.env,
                '/api/setup/policies',
                {
                  method: 'POST',
                  body: JSON.stringify({
                    policy_type: args.policy_type,
                    config: args.config,
                    ...(workspaceResolution.workspaceId
                      ? { workspace_id: workspaceResolution.workspaceId }
                      : {}),
                  }),
                },
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              const result = (await response.json()) as {
                policy_type?: string;
                config?: Record<string, unknown>;
                workspace_id?: string | null;
              };
              return {
                content: [
                  {
                    type: 'text',
                    text: describeAppliedPolicy(
                      result.policy_type ?? args.policy_type,
                      result.config ?? args.config,
                      result.workspace_id ?? workspaceResolution.workspaceId
                    ),
                  },
                ],
              };
            }

            default:
              return this.toolError(`Unknown configure_org action: ${args.action}`);
          }
        })
    );

    /**
     * stats - Consolidated personal and session stats
     */
    if (shouldRegister('stats'))
    this.server.registerTool(
      'stats',
      {
        title: 'Stats',
        description:
          'Get productivity stats, achievements, and streaks. scope=personal for your stats, scope=session for current session diagnostics. Read-only.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          scope: z
            .enum(['personal', 'session'])
            .default('personal')
            .describe(
              'Whether to return personal stats or current-session diagnostics.'
            ),
          timeframe: z
            .enum(['today', 'week', 'month', 'all_time'])
            .optional()
            .describe('Time window for the requested statistics.'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'stats',
            securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'view your stats',
          });
          if (authResponse) return authResponse;

          const scope = args.scope ?? 'personal';

          if (scope === 'session') {
            return {
              content: [{
                type: 'text',
                text:
                  `📊 **Session Stats**\n\n` +
                  `🔄 Tools available: 15+\n` +
                  `⏱️ Session active\n` +
                  `🎯 Entities: command_center, initiative, milestone, workstream, task, objective, playbook, decision\n\n` +
                  `*Tip: Use \`list_entities\` with pagination to browse your data, or \`configure_org action=status\` to see what to configure next.*`,
              }],
            };
          }

          // scope === 'personal'
          const params = new URLSearchParams();
          if (args.timeframe) params.set('timeframe', args.timeframe);

          const response = await callOrgxApiJson(
            this.env,
            `/api/stats/me?${params.toString()}`,
            undefined,
            { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
          );
          const statsData = (await response.json()) as {
            timeframe: string;
            productivity: {
              initiatives_launched: number;
              tasks_completed: number;
              decisions_made: number;
              avg_time_to_launch_days: number;
            };
            org_coverage: {
              agents_configured: number;
              agents_total: number;
              policies_set: number;
              policies_total: number;
            };
            streaks: { current: number; longest: number; last_active: string };
            achievements: Array<{ id: string; name: string; description: string; earned_at: string }>;
          };

          const { productivity: p, streaks: s, org_coverage: c, achievements } = statsData;

          let text = `📊 **Your Stats** (${statsData.timeframe})\n\n`;
          text += `**Productivity:**\n`;
          text += `• Initiatives launched: ${p.initiatives_launched}\n`;
          text += `• Tasks completed: ${p.tasks_completed}\n`;
          text += `• Decisions made: ${p.decisions_made}\n`;
          text += `• Avg time to launch: ${p.avg_time_to_launch_days.toFixed(1)} days\n\n`;
          text += `**Org Coverage:**\n`;
          text += `• Agents: ${c.agents_configured}/${c.agents_total}\n`;
          text += `• Policies: ${c.policies_set}/${c.policies_total}\n\n`;
          text += `**Streaks:**\n`;
          text += `🔥 Current: ${s.current} days | Best: ${s.longest} days\n\n`;

          if (achievements.length > 0) {
            text += `**Achievements (${achievements.length}):**\n`;
            text += achievements.slice(0, 5).map((a) => `🏆 ${a.name}`).join('\n');
            if (achievements.length > 5) text += `\n... and ${achievements.length - 5} more`;
          }

          return { content: [{ type: 'text', text }] };
        })
    );

    /**
     * workspace - Consolidated workspace list, get, set, and create
     */
    if (shouldRegister('workspace'))
    this.server.registerTool(
      'workspace',
      {
        title: 'Workspace',
        description:
          'Create, list, get, or set the active workspace. action=create creates a workspace and makes it active by default; action=list shows all; action=get returns current; action=set switches active.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: false,
        },
        inputSchema: {
          action: z
            .enum(['list', 'get', 'set', 'create'])
            .describe(
              'list=show all, get=current, set=switch active, create=new workspace'
            ),
          workspace_id: z.string().optional().describe('Workspace UUID to switch to (action=set only)'),
          name: z.string().optional().describe('Workspace name (action=create)'),
          title: z.string().optional().describe('Alias for name (action=create)'),
          description: z
            .string()
            .optional()
            .describe('Workspace narrative/description (action=create)'),
          tagline: z.string().optional().describe('Short workspace tagline (action=create)'),
          narrative: z
            .string()
            .optional()
            .describe('Workspace identity narrative (action=create)'),
          key_metrics: z
            .array(z.string())
            .optional()
            .describe('Workspace identity metrics (action=create)'),
          roadmap_url: z.string().optional().describe('Roadmap URL (action=create)'),
          source_links: z
            .array(z.string())
            .optional()
            .describe('Source links for workspace identity (action=create)'),
          set_active: z
            .boolean()
            .optional()
            .describe('Whether to make the new workspace active. Defaults true.'),
        },
        _meta: { securitySchemes: SECURITY_SCHEMES.authRequired },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId = this.props?.userId ?? this.sessionAuth?.userId;

          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'workspace',
            securitySchemes: SECURITY_SCHEMES.authRequired,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'manage workspaces',
          });
          if (authResponse) return authResponse;

          switch (args.action) {
            case 'list': {
              const response = await callOrgxApiJson(
                this.env,
                '/api/entities?type=workspace&limit=50',
                undefined,
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              const result = (await response.json()) as {
                data: Array<{
                  id: string;
                  name: string;
                  slug: string | null;
                  description: string | null;
                  is_default: boolean;
                  project_id: string | null;
                  created_at: string;
                }>;
              };

              if (!result.data?.length) {
                return {
                  content: [{
                    type: 'text',
                    text: `📭 **No workspaces found**\n\nYou don't have any workspaces yet. Use \`workspace action=create name="Your Workspace"\` to organize initiatives and agents.`,
                  }],
                };
              }

              const workspaceLines = result.data
                .map((ws) => {
                  const defaultBadge = ws.is_default ? ' ⭐' : '';
                  return `• **${ws.name}**${defaultBadge} (\`${ws.id}\`)\n   ${ws.description || 'No description'}`;
                })
                .join('\n\n');

              const currentWorkspace = this.sessionContext?.workspaceId;
              const currentLine = currentWorkspace
                ? `\n\n🎯 **Current workspace:** \`${currentWorkspace}\``
                : '\n\n💡 *Use `workspace action=set` to select a workspace for subsequent operations.*';

              return {
                content: [{
                  type: 'text',
                  text: `🏢 **Your Workspaces** (${result.data.length})\n\n${workspaceLines}${currentLine}`,
                }],
                structuredContent: {
                  _action: 'list',
                  workspaces: result.data,
                  current_workspace_id: currentWorkspace ?? null,
                },
              };
            }

            case 'get': {
              const workspaceId = this.sessionContext?.workspaceId;
              const workspaceName = this.sessionContext?.workspaceName;

              if (!workspaceId) {
                return {
                  content: [{
                    type: 'text',
                    text:
                      `ℹ️ **No workspace set**\n\n` +
                      `Operations will use your default workspace. Use \`workspace action=list\` to see options, ` +
                      `then \`workspace action=set\` to select one, or \`workspace action=create name="Your Workspace"\` to create one.`,
                  }],
                  structuredContent: { _action: 'get', workspace_id: null, workspace_name: null },
                };
              }

              let wsStats = { initiatives: 0, agents: 0, pending_decisions: 0 };
              try {
                const response = await callOrgxApiJson(
                  this.env,
                  `/api/v1/workspaces/${encodeURIComponent(String(workspaceId))}/dashboard/pulse`,
                  undefined,
                  { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
                );
                const data = (await response.json()) as {
                  initiatives_count?: number;
                  active_agents?: number;
                  pending_decisions?: number;
                  stats?: {
                    activeInitiatives?: number;
                    runningAgents?: number;
                    pendingDecisions?: number;
                  };
                };
                wsStats = {
                  initiatives: data.stats?.activeInitiatives ?? data.initiatives_count ?? 0,
                  agents: data.stats?.runningAgents ?? data.active_agents ?? 0,
                  pending_decisions: data.stats?.pendingDecisions ?? data.pending_decisions ?? 0,
                };
              } catch {
                // Stats unavailable
              }

              const liveUrl = buildLiveUrl(undefined, undefined, { workspace: workspaceId });

              return {
                content: [{
                  type: 'text',
                  text:
                    `🎯 **Current Workspace: ${workspaceName}**\n\n` +
                    `ID: \`${workspaceId}\`\n\n` +
                    `📊 **Stats:**\n` +
                    `• Initiatives: ${wsStats.initiatives}\n` +
                    `• Active agents: ${wsStats.agents}\n` +
                    `• Pending decisions: ${wsStats.pending_decisions}\n\n` +
                    `📺 Live view: ${liveUrl}`,
                }],
                structuredContent: {
                  _action: 'get',
                  workspace_id: workspaceId,
                  workspace_name: workspaceName,
                  stats: wsStats,
                  live_url: liveUrl,
                },
              };
            }

            case 'set': {
              if (!args?.workspace_id) {
                return { content: [{ type: 'text', text: '❌ workspace_id is required' }] };
              }

              const response = await callOrgxApiJson(
                this.env,
                '/api/entities?type=workspace&limit=50',
                undefined,
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              if (!response.ok) {
                return {
                  content: [{
                    type: 'text',
                    text: `❌ **Failed to fetch workspaces**\n\nCouldn't retrieve workspace list. Please try again.`,
                  }],
                };
              }

              const result = (await response.json()) as {
                data: Array<{ id: string; name: string; description: string | null }>;
              };
              const workspace = result.data?.find(
                (ws) => ws.id === args.workspace_id || ws.id.startsWith(args.workspace_id!)
              );

              if (!workspace) {
                return {
                  content: [{
                    type: 'text',
                    text: `❌ **Workspace not found**\n\nCouldn't find workspace \`${args.workspace_id}\`. Use \`workspace action=list\` to see available options.`,
                  }],
                };
              }

              this.sessionContext = {
                ...this.sessionContext,
                workspaceId: workspace.id,
                workspaceName: workspace.name,
              };
              await this.saveSessionContext();
              // Asked for in words, it moves the panel too: the last choice wins wherever it was made.
              if (!this.isDirectoryReviewProfile()) {
                await savePanelWorkspaceChoice(this.env.OAUTH_STATE, resolvedUserId, { id: workspace.id, name: workspace.name });
              }

              const liveUrl = buildLiveUrl(undefined, undefined, { workspace: workspace.id });

              return {
                content: [{
                  type: 'text',
                  text:
                    `✅ **Workspace set: ${workspace.name}**\n\n` +
                    `All subsequent operations will be scoped to this workspace.\n\n` +
                    `📺 Live view: ${liveUrl}`,
                }],
                structuredContent: {
                  _action: 'set',
                  workspace_id: workspace.id,
                  workspace_name: workspace.name,
                  live_url: liveUrl,
                },
              };
            }

            case 'create': {
              const createBody = buildWorkspaceCreateBody(
                args as Record<string, unknown>
              );
              if (!createBody.ok) {
                return this.toolError(createBody.error, {
                  code: 'invalid_workspace_payload',
                  status: 400,
                });
              }

              const response = await callOrgxApiJson(
                this.env,
                '/api/workspaces',
                {
                  method: 'POST',
                  body: JSON.stringify(createBody.body),
                },
                { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) }
              );
              const result = (await response.json()) as {
                workspace?: {
                  id?: string;
                  name?: string;
                  slug?: string | null;
                  description?: string | null;
                  is_default?: boolean;
                  created_at?: string;
                };
              };

              const workspace = result.workspace;
              if (
                !workspace ||
                typeof workspace.id !== 'string' ||
                typeof workspace.name !== 'string'
              ) {
                return this.toolError(
                  'Workspace was created but the response did not include id/name',
                  { code: 'invalid_workspace_response', status: 502 }
                );
              }

              if (createBody.setActive) {
                this.sessionContext = {
                  ...this.sessionContext,
                  workspaceId: workspace.id,
                  workspaceName: workspace.name,
                };
                await this.saveSessionContext();
              }

              const liveUrl = buildLiveUrl(undefined, undefined, {
                workspace: workspace.id,
              });
              const slugLine = workspace.slug
                ? `Slug: \`${workspace.slug}\`\n`
                : '';
              const defaultLine =
                typeof workspace.is_default === 'boolean'
                  ? `Default workspace: ${workspace.is_default ? 'yes' : 'no'}\n`
                  : '';
              const activeLine = createBody.setActive
                ? 'This is now the active workspace for subsequent MCP calls.\n\n'
                : 'This workspace was created but not set active.\n\n';

              return {
                content: [
                  {
                    type: 'text',
                    text:
                      `✅ **Workspace created: ${workspace.name}**\n\n` +
                      `ID: \`${workspace.id}\`\n` +
                      slugLine +
                      defaultLine +
                      activeLine +
                      `📺 Live view: ${liveUrl}`,
                  },
                ],
                structuredContent: {
                  _action: 'create',
                  workspace_id: workspace.id,
                  workspace_name: workspace.name,
                  slug: workspace.slug ?? null,
                  is_default: workspace.is_default ?? null,
                  created_at: workspace.created_at ?? null,
                  set_active: createBody.setActive,
                  live_url: liveUrl,
                },
              };
            }

            default:
              return this.toolError(`Unknown workspace action: ${args.action}`);
          }
        })
    );

    // =========================================================================
    // INTELLIGENCE FLYWHEEL TOOLS
    // @see Intelligence Flywheel Architecture — MCP Tools inventory
    // =========================================================================
    this.registerFlywheelTools(allowedTools);
    this.registerWorkLeaseTool(allowedTools);
    privateRegistration.finish();
    this.registerPublicOperations(publicAllowedTools, privateRegistration.operations);
  }

  /** Advisory file leases for agents sharing a repository (src/workLeases.ts). */
  private registerWorkLeaseTool(allowedTools: Set<string> | null) {
    if (allowedTools && !allowedTools.has(WORK_LEASE_TOOL_ID)) return;
    this.server.registerTool(
      'orgx_lease',
      {
        title: 'Coordinate File Edits',
        description: WORK_LEASE_DESCRIPTION,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        inputSchema: this.withClientContext(workLeaseInputSchema),
      },
      async (args) =>
        this.withOrgx(async () => {
          const userId = this.resolveUserId();
          const session = (this.name || this.ctx.id.toString()).slice(0, 24);
          const client =
            this.resolveEntityAttributionClient((args as { _context?: unknown })._context) ?? 'mcp';
          const result = await executeWorkLease(args as Record<string, unknown>, {
            env: this.env,
            userId,
            userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(userId),
            holder: `${client}:${session}`,
          });
          return result.ok
            ? {
                content: [{ type: 'text' as const, text: result.text }],
                structuredContent: result.structured,
              }
            : this.toolError(result.text);
        })
    );
  }

  /**
   * Register Intelligence Flywheel tools.
   *
   * 7 new tools that serve two audiences:
   * - Humans: ROI proof, trust visibility, morning briefs
   * - Agents: self-serve trust context, baselines, learnings
   *
   * @see Intelligence Flywheel Architecture — MCP Tools inventory
   */
  private registerFlywheelTools(allowedTools: Set<string> | null) {
    const shouldRegister = (toolId: string) =>
      !allowedTools || allowedTools.has(toolId);

    // --- get_outcome_attribution ---
    if (shouldRegister('get_outcome_attribution'))
    this.server.registerTool(
      'get_outcome_attribution',
      {
        title: 'Get Outcome Attribution',
        description:
          compatibilityAliasDescription(
            'outcomeAttribution',
            'ROI summary from the economic ledger. Returns cost/value/ROI by agent, capability, and time period.'
          ),
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          workspace_id: z.string().describe('Workspace ID'),
          period: z
            .enum(['7d', '30d', '90d'])
            .default('30d')
            .describe('Time period for ROI calculation.'),
          agent_type: z.string().optional().describe('Optional agent type filter.'),
          capability_key: z
            .string()
            .optional()
            .describe('Optional capability key filter.'),
        },
        _meta: { 'openai/readOnlyHint': true },
      },
      async (args) =>
        this.withOrgx(async () => {
          const wsId = (args.workspace_id as string) ?? this.sessionContext?.workspaceId;
          if (!wsId) return this.toolError('workspace_id required');

          const response = await callOrgxApiJson(
            this.env,
            `/api/flywheel/attribution?workspace_id=${encodeURIComponent(String(wsId))}&period=${encodeURIComponent(String(args.period ?? '30d'))}${args.agent_type ? `&agent_type=${encodeURIComponent(String(args.agent_type))}` : ''}${args.capability_key ? `&capability_key=${encodeURIComponent(String(args.capability_key))}` : ''}`,
            undefined,
            { userId: this.resolveUserId(), userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(this.resolveUserId()) }
          );
          const result = await response.json() as Record<string, unknown>;

          return {
            content: [{ type: 'text' as const, text: formatForLLM('get_outcome_attribution', result) }],
            structuredContent: result,
          };
        })
    );

    // --- configure_outcome_type ---
    if (shouldRegister('configure_outcome_type'))
    this.server.registerTool(
      'configure_outcome_type',
      {
        title: 'Configure Outcome Type',
        description:
          'Create or approve a workspace outcome type before recording custom baseline, audit, or quality-gate outcomes.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: true,
        },
        inputSchema: {
          workspace_id: z
            .string()
            .optional()
            .describe('Workspace ID. Defaults to active MCP workspace when omitted.'),
          workspaceId: z
            .string()
            .optional()
            .describe('CamelCase alias for workspace_id.'),
          key: z
            .string()
            .describe('Outcome type key, normalized server-side to snake_case.'),
          display_name: z
            .string()
            .optional()
            .describe('Human-facing outcome type label.'),
          displayName: z
            .string()
            .optional()
            .describe('CamelCase alias for display_name.'),
          unit: z
            .enum(['usd', 'hours', 'count', 'percent'])
            .default('count')
            .describe('Measurement unit for this outcome type.'),
          value_semantics: z
            .enum(['revenue', 'time_saved', 'risk_reduced', 'quality_improved'])
            .default('quality_improved')
            .describe('How the value should be interpreted by ROI/proof loops.'),
          valueSemantics: z
            .enum(['revenue', 'time_saved', 'risk_reduced', 'quality_improved'])
            .optional()
            .describe('CamelCase alias for value_semantics.'),
        },
      },
      async (args) =>
        this.withOrgx(async () => {
          const wsId =
            ((args.workspace_id as string | undefined) ??
              (args.workspaceId as string | undefined) ??
              this.sessionContext?.workspaceId) ?? null;
          if (!wsId) return this.toolError('workspace_id required');

          const key = typeof args.key === 'string' ? args.key.trim() : '';
          if (!key) {
            return this.toolError('key required', {
              code: 'invalid_input',
              status: 400,
            });
          }

          const body = {
            workspace_id: wsId,
            key,
            display_name:
              (args.display_name as string | undefined) ??
              (args.displayName as string | undefined),
            unit: (args.unit as string | undefined) ?? 'count',
            value_semantics:
              (args.value_semantics as string | undefined) ??
              (args.valueSemantics as string | undefined) ??
              'quality_improved',
          };

          try {
            const response = await callOrgxApiJson(
              this.env,
              '/api/flywheel/outcome-types',
              {
                method: 'POST',
                body: JSON.stringify(body),
              },
              { userId: this.resolveUserId(), userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(this.resolveUserId()) }
            );
            const result = (await response.json()) as Record<string, unknown>;
            return {
              content: [
                {
                  type: 'text' as const,
                  text: formatForLLM('configure_outcome_type', result),
                },
              ],
              structuredContent: result,
            };
          } catch (error) {
            return this.toolError(
              error instanceof Error ? error.message : String(error),
              {
                code: 'configure_outcome_type_failed',
                status:
                  error instanceof OrgXApiError ? error.statusCode : undefined,
                details: buildFailureDetails({
                  toolId: 'configure_outcome_type',
                  error,
                  args,
                }),
              }
            );
          }
        })
    );

    // --- record_outcome ---
    if (shouldRegister('record_outcome'))
    this.server.registerTool(
      'record_outcome',
      {
        title: 'Record Outcome',
        description:
          'Record a business outcome. Triggers attribution inference to connect outcomes to receipts. If the outcome type is unknown, call configure_outcome_type first.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: true,
        },
        inputSchema: {
          workspace_id: z
            .string()
            .optional()
            .describe('Workspace ID. Defaults to active MCP workspace when omitted.'),
          workspaceId: z
            .string()
            .optional()
            .describe('CamelCase alias for workspace_id.'),
          outcome_type_key: z
            .string()
            .optional()
            .describe('Outcome type key, such as deal_closed or meeting_booked.'),
          outcomeTypeKey: z
            .string()
            .optional()
            .describe('CamelCase alias for outcome_type_key.'),
          outcome_value: z
            .number()
            .optional()
            .describe('Optional numeric value in the outcome’s native unit.'),
          outcomeValue: z
            .number()
            .optional()
            .describe('CamelCase alias for outcome_value.'),
          source: z
            .enum(['manual', 'agent_self_report', 'crm_webhook', 'linear_sync'])
            .default('manual')
            .describe('System that observed or reported the outcome.'),
          source_id: z
            .string()
            .optional()
            .describe('Optional external source ID for deduplication.'),
          sourceId: z
            .string()
            .optional()
            .describe('CamelCase alias for source_id.'),
          occurred_at: z
            .string()
            .optional()
            .describe('Optional ISO timestamp for when the outcome occurred.'),
          occurredAt: z
            .string()
            .optional()
            .describe('CamelCase alias for occurred_at.'),
          metadata: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('Optional structured context attached to the outcome record.'),
        },
      },
      async (args) =>
        this.withOrgx(async () => {
          const normalized = normalizeRecordOutcomeArgs(
            args,
            this.sessionContext?.workspaceId ?? null
          );
          const wsId = normalized.workspaceId;
          if (!wsId) return this.toolError('workspace_id required');
          if (
            typeof normalized.body.outcome_type_key !== 'string' ||
            normalized.body.outcome_type_key.trim().length === 0
          ) {
            return this.toolError('outcome_type_key required', {
              code: 'invalid_input',
              status: 400,
            });
          }

          try {
            const response = await callOrgxApiJson(
              this.env,
              '/api/flywheel/outcomes',
              {
                method: 'POST',
                body: JSON.stringify({
                  ...normalized.body,
                  workspace_id: wsId,
                }),
              },
              { userId: this.resolveUserId(), userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(this.resolveUserId()) }
            );
            const result = (await response.json()) as Record<string, unknown>;
            return {
              content: [{ type: 'text' as const, text: formatForLLM('record_outcome', result) }],
              structuredContent: result,
            };
          } catch (error) {
            return this.toolError(
              error instanceof Error ? error.message : String(error),
              {
                code: 'record_outcome_failed',
                status:
                  error instanceof OrgXApiError ? error.statusCode : undefined,
                details: buildFailureDetails({
                  toolId: 'record_outcome',
                  error,
                  args,
                }),
              }
            );
          }
        })
    );

    // --- resume_agent_run ---
    // Complementary to the TTL cron that auto-closes stale reporting runs
    // (see orgx/app/api/internal/cron/close-stale-reporting-runs). Lets a
    // user (or agent) bring a paused/auto-closed run back to running with
    // one call. Safe to call on any paused/blocked/queued run, not just
    // auto-closed ones.
    if (shouldRegister('resume_agent_run'))
    this.server.registerTool(
      'resume_agent_run',
      {
        title: 'Resume Agent Run',
        description:
          'Widget-only: resumes a paused or auto-closed agent run after the person clicks Resume in the agent-status widget. Flips status back to running, clears TTL auto-close markers, and appends a resume_history entry. USE WHEN: the agent-status widget sends a Resume click. NEXT: the widget polls orgx_command_status until the run settles. DO NOT USE: from a model (use manage_lifecycle level=run action=resume), or to restart a completed/failed/cancelled run — those are terminal.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: this.isDirectoryReviewProfile(),
          openWorldHint: this.isDirectoryReviewProfile(),
        },
        inputSchema: {
          run_id: z.string().min(1).describe('Agent run UUID to resume'),
          note: z
            .string()
            .optional()
            .describe('Optional note appended to resume_history for audit'),
        },
        _meta: {
          'openai/toolInvocation/invoking': 'Resuming run...',
          'openai/toolInvocation/invoked': 'Run resumed',
          securitySchemes: this.isDirectoryReviewProfile() ? SECURITY_SCHEMES.agentRequiresAuth : SECURITY_SCHEMES.authRequired,
          'mcp/securitySchemes': this.isDirectoryReviewProfile() ? SECURITY_SCHEMES.agentRequiresAuth : SECURITY_SCHEMES.authRequired,
        },
      },
      async (args) =>
        this.withOrgx(async () => {
          const resolvedUserId =
            this.props?.userId ?? this.sessionAuth?.userId;
          const authResponse = this.buildAuthRequiredResponse({
            toolId: 'resume_agent_run',
            securitySchemes: this.isDirectoryReviewProfile() ? SECURITY_SCHEMES.agentRequiresAuth : SECURITY_SCHEMES.authRequired,
            userId: resolvedUserId,
            serverUrl: this.env.MCP_SERVER_URL,
            featureDescription: 'resume an agent run',
          });
          if (authResponse) return authResponse;

          const runId = args.run_id.trim();
          if (!ORGX_UUID_RE.test(runId)) {
            return this.toolError('run_id must be an agent run UUID', {
              code: 'invalid_input',
              status: 400,
            });
          }

          // The legacy resume route authenticates the gateway service, but
          // does not bind its run lookup to the caller. Authorize against the
          // owner-scoped entities read before sending any mutation. For runs,
          // that API filters requester_id by the verified gateway identity.
          // Both requests stay on the primary origin so a read or ambiguous
          // write cannot be replayed against another data plane.
          const actor = {
            userId: resolvedUserId,
            userEmail: this.resolveUserEmail(),
            ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(resolvedUserId),
            allowFallback: false,
          };
          let ownedRun: Record<string, unknown> | null;
          try {
            ownedRun = await this.fetchPrimaryEntityRecord(
              'run',
              runId,
              resolvedUserId ?? null
            );
          } catch {
            return this.toolError('Unable to verify agent run ownership. No resume was sent.', {
              code: 'run_ownership_verification_unavailable',
              status: 503,
              details: { retryable: true },
            });
          }
          const expectedRequester = actor.orgxUserId ??
            (resolvedUserId && ORGX_UUID_RE.test(resolvedUserId) ? resolvedUserId : null);
          if (
            !ownedRun || ownedRun.id !== runId ||
            (expectedRequester && typeof ownedRun.requester_id === 'string' &&
              ownedRun.requester_id !== expectedRequester)
          ) {
            return this.toolError('Agent run not found for the authenticated owner.', {
              code: 'entity_not_found',
              status: 404,
            });
          }

          const body: Record<string, unknown> = {};
          if (
            typeof args.note === 'string' &&
            args.note.trim().length > 0
          ) {
            body.note = args.note.trim();
          }

          const response = await callOrgxApiJson(
            this.env,
            `/api/agent-runs/${encodeURIComponent(runId)}/resume`,
            {
              method: 'POST',
              body: JSON.stringify(body),
            },
            actor
          );
          const result = (await response.json()) as Record<string, unknown>;
          const noop = result.noop === true;
          const wasAutoClosed = result.was_auto_closed === true;
          const priorStatus = result.prior_status;
          const summary = noop
            ? `Run ${runId} is already running.`
            : wasAutoClosed
            ? `Resumed run ${runId} (was auto-closed from '${priorStatus}').`
            : `Resumed run ${runId} (was '${priorStatus}').`;

          return {
            content: [{ type: 'text' as const, text: summary }],
            structuredContent: result,
          };
        })
    );

    // --- get_my_trust_context ---
    if (shouldRegister('get_my_trust_context'))
    this.server.registerTool(
      'get_my_trust_context',
      {
        title: 'Get My Trust Context',
        description:
          'Agent-facing: trust level per capability, promotion requirements, receipt evidence. Returns full trust context for self-awareness.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          workspace_id: z.string().describe('Workspace ID.'),
          agent_type: z.string().describe('Agent type to fetch trust data for.'),
        },
        _meta: { 'openai/readOnlyHint': true },
      },
      async (args) =>
        this.withOrgx(async () => {
          const wsId = (args.workspace_id as string) ?? this.sessionContext?.workspaceId;
          if (!wsId) return this.toolError('workspace_id required');

          const response = await callOrgxApiJson(
            this.env,
            `/api/flywheel/trust?workspace_id=${encodeURIComponent(String(wsId))}&agent_type=${encodeURIComponent(String(args.agent_type))}`,
            undefined,
            { userId: this.resolveUserId(), userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(this.resolveUserId()) }
          );
          const result = await response.json() as Record<string, unknown>;
          return {
            content: [{ type: 'text' as const, text: formatForLLM('get_my_trust_context', result) }],
            structuredContent: result,
          };
        })
    );

    // --- orgx_free_audit ---
    if (shouldRegister('orgx_free_audit')) {
      this.server.registerTool(
        'orgx_free_audit',
        {
          title: 'OrgX Free Audit',
          description:
            'Run a free autonomy benchmark from trust, proof, ROI, and workspace signals. Returns Proof Score, Context Debt, Autonomy Maturity, ROI Visibility, and next recommendations without starting an autonomous session or consuming agent credits.',
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
          inputSchema: {
            workspace_id: z.string().describe('Workspace ID to audit.'),
            agent_type: z
              .string()
              .default('orchestrator')
              .describe('Agent type to benchmark trust against.'),
            period: z
              .enum(['7d', '30d', '90d'])
              .default('30d')
              .describe('ROI attribution period used for ROI Visibility.'),
            include_raw_signals: z
              .boolean()
              .default(false)
              .describe(
                'Include raw upstream signal payloads for debugging and verification.'
              ),
          },
          _meta: { 'openai/readOnlyHint': true },
        },
        async (args) =>
          this.withOrgx(async () => {
            const wsId =
              (args.workspace_id as string) ?? this.sessionContext?.workspaceId;
            if (!wsId) return this.toolError('workspace_id required');
            const resolvedUserId = this.resolveUserId();
            const agentType =
              typeof args.agent_type === 'string' && args.agent_type.trim()
                ? args.agent_type.trim()
                : 'orchestrator';
            const period = ((args.period as OrgxFreeAuditPeriod | undefined) ??
              '30d') as OrgxFreeAuditPeriod;
            const encodedWorkspaceId = encodeURIComponent(wsId);
            const encodedAgentType = encodeURIComponent(agentType);

            const [trustContext, outcomeAttribution, workspacePulse] =
              await Promise.all([
                this.fetchOrgxJsonOrNull<Record<string, unknown>>(
                  `/api/flywheel/trust?workspace_id=${encodedWorkspaceId}&agent_type=${encodedAgentType}`,
                  resolvedUserId
                ),
                this.fetchOrgxJsonOrNull<Record<string, unknown>>(
                  `/api/flywheel/attribution?workspace_id=${encodedWorkspaceId}&period=${period}`,
                  resolvedUserId
                ),
                this.fetchOrgxJsonOrNull<Record<string, unknown>>(
                  `/api/v1/workspaces/${encodedWorkspaceId}/dashboard/pulse`,
                  resolvedUserId
                ),
              ]);

            const result = buildOrgxFreeAudit({
              workspaceId: wsId,
              agentType,
              period,
              generatedAt: new Date().toISOString(),
              trustContext,
              outcomeAttribution,
              workspacePulse,
              includeRawSignals: args.include_raw_signals === true,
            });

            return {
              content: [
                {
                  type: 'text' as const,
                  text: formatOrgxFreeAuditSummary(result),
                },
              ],
              structuredContent: result,
            };
          })
      );
    }

    // --- start_autonomous_session ---
    if (shouldRegister('start_autonomous_session')) {
    const startAutonomousSessionDefinition = FLYWHEEL_TOOL_DEFINITIONS.find(
      (tool) => tool.id === 'start_autonomous_session'
    );
    const startAutonomousSessionSecuritySchemes =
      startAutonomousSessionDefinition?.securitySchemes ??
      SECURITY_SCHEMES.authRequired;
    this.server.registerTool(
      'start_autonomous_session',
      {
        title: 'Start Autonomous Session',
        description:
          'Start an autonomous execution session with budget guardrails. Creates a session that produces receipts while executing eligible work.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: true,
        },
        inputSchema: autonomousSessionInputShape,
        _meta: {
          'mcp/securitySchemes': startAutonomousSessionSecuritySchemes,
        },
      },
      async (args) => {
        const resolvedUserId = this.resolveUserId();
        const authResponse = this.buildAuthRequiredResponse({
          toolId: 'start_autonomous_session',
          securitySchemes: startAutonomousSessionSecuritySchemes,
          userId: resolvedUserId ?? undefined,
          serverUrl: this.env.MCP_SERVER_URL,
          featureDescription: 'start autonomous sessions',
        });
        if (authResponse) return authResponse;

        const planResponse = await checkToolPlanAccess({
          env: this.env,
          userId: resolvedUserId ?? null,
          userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
          orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? undefined),
          workspaceId:
            (args.workspace_id as string | undefined) ??
            this.sessionContext?.workspaceId ??
            null,
          feature: 'start_autonomous_session',
        });
        if (planResponse) return planResponse;

        return this.withOrgx(async () => {
          const wsId = (args.workspace_id as string) ?? this.sessionContext?.workspaceId;
          if (!wsId) return this.toolError('workspace_id required');
          const payloadResult = normalizeAutonomousSessionArgs({
            ...args,
            workspace_id: wsId,
          });
          if (!payloadResult.ok) {
            return this.toolError(payloadResult.error.message, {
              code: payloadResult.error.code,
              status: payloadResult.error.status,
              details: { issues: payloadResult.error.details },
            });
          }

          const response = await callOrgxApiJson(
            this.env,
            '/api/flywheel/sessions',
            {
              method: 'POST',
              body: JSON.stringify(payloadResult.payload),
            },
            { userId: resolvedUserId ?? undefined, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId ?? undefined) }
          );
          const result = await response.json() as Record<string, unknown>;
          return {
            content: [{ type: 'text' as const, text: formatForLLM('start_autonomous_session', result) }],
            structuredContent: result,
          };
        })
      }
    );
    }

    // --- review_artifact ---
    // Action widget for approving/rejecting production artifacts.
    // Fetches the next in-review artifact for the caller's workspace
    // (optionally filtered by entity_id) and attaches the artifact-review
    // widget with the artifact as structuredContent.artifact.
    if (shouldRegister('review_artifact')) {
      const reviewArtifactContract = INLINE_TOOL_CONTRACTS.review_artifact;
      registerAppTool(
        this.server,
        'review_artifact',
        {
          title: reviewArtifactContract.title,
          description: reviewArtifactContract.description,
          inputSchema: this.withClientContext(reviewArtifactContract.inputSchema),
          annotations: reviewArtifactContract.annotations,
          _meta: {
            'openai/outputTemplate': OUTPUT_TEMPLATE_URIS.artifactReview,
            'openai/toolInvocation/invoking': 'Loading artifact for review...',
            'openai/toolInvocation/invoked': 'Artifact ready to review',
            'openai/visibility': 'public',
            'mcp/securitySchemes': reviewArtifactContract.securitySchemes,
            ui: { resourceUri: WIDGET_URIS.artifactReview },
          },
        },
        async (args: Record<string, unknown>) =>
          this.withOrgx(async () => {
            const authResponse = this.buildAuthRequiredResponse({
              toolId: 'review_artifact',
              securitySchemes: reviewArtifactContract.securitySchemes,
              userId: this.resolveUserId() ?? undefined,
              serverUrl: this.env.MCP_SERVER_URL ?? undefined,
              featureDescription: 'review artifacts',
            });
            if (authResponse) return authResponse;

            const explicitArtifactId =
              typeof args.artifact_id === 'string' && args.artifact_id.trim()
                ? args.artifact_id.trim()
                : null;

            const wsId =
              (args.workspace_id as string | undefined) ??
              this.sessionContext?.workspaceId ??
              null;

            const params = new URLSearchParams();
            params.set('type', 'artifact');
            params.set('limit', '1');
            if (explicitArtifactId) {
              params.set('id', explicitArtifactId);
            } else {
              params.set('status', 'in_review');
            }
            if (typeof args.entity_id === 'string' && args.entity_id.trim()) {
              params.set('entity_id', args.entity_id.trim());
            }
            if (wsId) params.set('workspace_id', wsId);

            const response = await callOrgxApiJson(
              this.env,
              `/api/entities?${params.toString()}`,
              undefined,
              { userId: this.resolveUserId(), userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(this.resolveUserId()) }
            );
            const result = (await response.json()) as {
              data?: Array<Record<string, unknown>>;
            };
            const artifact = Array.isArray(result.data) ? result.data[0] : null;

            if (!artifact) {
              return {
                content: [
                  {
                    type: 'text' as const,
                    text: 'No artifacts currently awaiting review.',
                  },
                ],
                structuredContent: { artifact: null },
              };
            }

            const resolvedUserId = this.resolveUserId();
            const envelope = await loadArtifactReviewEnvelope({
              env: this.env,
              artifact,
              actor: {
                userId: resolvedUserId ?? undefined,
                userEmail: this.resolveUserEmail() ?? undefined,
                orgxUserId: this.resolveOrgxUserId(resolvedUserId) ?? undefined,
              },
            });

            return {
              content: [
                {
                  type: 'text' as const,
                  text: summarizeArtifactReviewEnvelope(envelope),
                },
              ],
              structuredContent: envelope,
            };
          }, 'review_artifact')
      );
    }

    // --- get_morning_brief ---
    if (shouldRegister('get_morning_brief'))
      registerAppTool(
        this.server,
        'get_morning_brief',
        {
          title: 'Get Morning Brief',
          description:
            `Use when the user asks 'what happened,' 'catch me up,' or starts a session after time away. Returns curated receipts, exceptions, ROI delta, and value signals from the most recent autonomous session. The brief IS curated receipts, not a separate data structure. ${preferredToolCallout(
              'outcomeAttribution'
            )}`,
          inputSchema: this.withClientContext({
            workspace_id: z
              .string()
              .guid()
              .describe('Workspace UUID to load the morning brief for'),
            session_id: z
              .string()
              .optional()
              .describe('Specific autonomous session ID; defaults to the most recent session'),
          }),
          annotations: {
            readOnlyHint: true,
            destructiveHint: false,
            openWorldHint: false,
          },
          _meta: {
            'openai/outputTemplate': OUTPUT_TEMPLATE_URIS.morningBrief,
            'openai/toolInvocation/invoking': 'Loading morning brief...',
            'openai/toolInvocation/invoked': 'Morning brief ready',
            'openai/readOnlyHint': true,
            'openai/visibility': 'public',
            'mcp/securitySchemes': [
              { type: 'oauth2', scopes: ['initiatives:read'] },
            ],
            ui: { resourceUri: WIDGET_URIS.morningBrief },
          },
        },
        async (args: Record<string, unknown>) =>
          this.withOrgx(async () => {
            const authResponse = this.buildAuthRequiredResponse({
              toolId: 'get_morning_brief',
              securitySchemes: [
                { type: 'oauth2', scopes: ['initiatives:read'] },
              ],
              userId: this.resolveUserId() ?? undefined,
              serverUrl: this.env.MCP_SERVER_URL ?? undefined,
              featureDescription: 'view your OrgX morning brief',
            });
            if (authResponse) return authResponse;

            const wsId =
              (args.workspace_id as string) ?? this.sessionContext?.workspaceId;
            if (!wsId) return this.toolError('workspace_id required');
            const resolvedUserId = this.resolveUserId();

            const briefParams = new URLSearchParams({
              workspace_id: wsId,
            });
            if (typeof args.session_id === 'string' && args.session_id) {
              briefParams.set('session_id', args.session_id);
            }
            // Overlap optional attribution & workspace pulse enrichment with
            // the primary morning brief read so they don't add a serial RTT.
            const optionalEnrichmentPromise = withOptionalReadDeadline((signal) =>
              Promise.all([
                this.fetchOrgxJsonOrNull<Record<string, unknown>>(
                  `/api/flywheel/attribution?workspace_id=${encodeURIComponent(wsId)}&period=30d`,
                  resolvedUserId,
                  signal
                ),
                this.fetchOrgxJsonOrNull<Record<string, unknown>>(
                  `/api/v1/workspaces/${encodeURIComponent(wsId)}/dashboard/pulse`,
                  resolvedUserId,
                  signal
                ),
              ])
            );
            let response: Response;
            try {
              response = await callOrgxApiJson(
                this.env,
                `/api/flywheel/briefs?${briefParams.toString()}`,
                undefined,
                {
                  userId: resolvedUserId ?? undefined,
                  userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
                  orgxUserId: this.resolveOrgxUserId(
                    resolvedUserId ?? undefined
                  ),
                }
              );
            } catch (error) {
              void optionalEnrichmentPromise.catch(() => undefined);
              const mappedError = mapMorningBriefApiError(error, wsId);
              if (mappedError) return mappedError;
              throw error;
            }
            const [result, enrichment] = await Promise.all([
              response.json() as Promise<Record<string, unknown>>,
              optionalEnrichmentPromise,
            ]);
            const [outcomeAttribution, workspacePulse] = enrichment ?? [null, null];
            const valueDashboard = buildMorningBriefValueDashboard({
              brief: result,
              outcomeAttribution,
              workspacePulse,
            });

            const sourceClient = this.resolveSourceClient(args._context);
            const activationEvents = await this.recordMcpActivationObservation({
              toolId: 'get_morning_brief',
              args: args as Record<string, unknown>,
              data: result,
              userId: resolvedUserId,
              sourceClient,
              workspaceId: wsId,
              initiativeId: this.sessionContext?.initiativeId ?? null,
            });
            const activationPayload = this.buildClientActivationPayload({
              sourceClient,
              events: activationEvents,
            });
            const payload = {
              ...result,
              value_dashboard: valueDashboard,
              ...(outcomeAttribution
                ? { outcome_attribution: outcomeAttribution }
                : {}),
              ...(workspacePulse
                ? {
                    workspace_pulse: {
                      stats:
                        typeof workspacePulse.stats === 'object' &&
                        workspacePulse.stats
                          ? workspacePulse.stats
                          : null,
                      generatedAt:
                        typeof workspacePulse.generatedAt === 'string'
                          ? workspacePulse.generatedAt
                          : null,
                    },
                  }
                : {}),
              ...(activationPayload.experience
                ? { client_activation: activationPayload.experience }
                : {}),
            };
            return {
              content: [
                {
                  type: 'text' as const,
                  text:
                    formatMorningBriefSummary(payload) + activationPayload.text,
                },
              ],
              structuredContent: payload,
            };
          }, 'get_morning_brief')
      );

    // --- get_relevant_learnings ---
    if (shouldRegister('get_relevant_learnings'))
    this.server.registerTool(
      'get_relevant_learnings',
      {
        title: 'Get Relevant Learnings',
        description:
          'Agent-facing: organizational learnings relevant to a capability or task context. One agent\'s discovery benefits all agents.',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          workspace_id: z.string().describe('Workspace ID.'),
          capability_key: z.string().optional().describe('Optional capability key filter.'),
          keywords: z
            .array(z.string())
            .optional()
            .describe('Optional keywords for semantic matching.'),
          limit: z
            .number()
            .int()
            .min(1)
            .max(20)
            .default(5)
            .describe('Maximum number of learnings to return.'),
        },
        _meta: { 'openai/readOnlyHint': true },
      },
      async (args) =>
        this.withOrgx(async () => {
          const wsId = (args.workspace_id as string) ?? this.sessionContext?.workspaceId;
          if (!wsId) return this.toolError('workspace_id required');

          const learningParams = new URLSearchParams({
            workspace_id: wsId,
            limit: String(args.limit ?? 5),
          });
          if (typeof args.capability_key === 'string' && args.capability_key) {
            learningParams.set('capability_key', args.capability_key);
          }
          if (Array.isArray(args.keywords) && args.keywords.length > 0) {
            learningParams.set('keywords', args.keywords.join(','));
          }
          const response = await callOrgxApiJson(
            this.env,
            `/api/flywheel/learnings?${learningParams.toString()}`,
            undefined,
            { userId: this.resolveUserId(), userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(this.resolveUserId()) }
          );
          const result = await response.json() as Record<string, unknown>;
          return {
            content: [{ type: 'text' as const, text: formatForLLM('get_relevant_learnings', result) }],
            structuredContent: result,
          };
        })
    );

    // --- submit_learning ---
    if (shouldRegister('submit_learning'))
    this.server.registerTool(
      'submit_learning',
      {
        title: 'Submit Learning',
        description:
          'Agent-facing: submit a discovery as an org learning. Enters org_learnings after confidence validation.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: true,
        },
        inputSchema: {
          workspace_id: z.string().describe('Workspace ID.'),
          learning_type: z
            .enum([
              'failure_pattern',
              'success_pattern',
              'cost_optimization',
              'quality_heuristic',
            ])
            .describe('Type of learning being submitted.'),
          summary: z.string().describe('Human-readable learning summary.'),
          capability_key: z
            .string()
            .optional()
            .describe('Optional capability key the learning applies to.'),
          evidence_receipt_ids: z
            .array(z.string())
            .optional()
            .describe('Optional receipt IDs that support the learning.'),
          keywords: z
            .array(z.string())
            .optional()
            .describe('Optional semantic keywords for future matching.'),
        },
      },
      async (args) =>
        this.withOrgx(async () => {
          const wsId = (args.workspace_id as string) ?? this.sessionContext?.workspaceId;
          if (!wsId) return this.toolError('workspace_id required');
          const { workspace_id: _workspaceId, ...restArgs } = args;

          const response = await callOrgxApiJson(
            this.env,
            '/api/flywheel/learnings',
            {
              method: 'POST',
              body: JSON.stringify({
                ...restArgs,
                workspace_id: wsId,
              }),
            },
            { userId: this.resolveUserId(), userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(this.resolveUserId()) }
          );
          const result = await response.json() as Record<string, unknown>;
          return {
            content: [{ type: 'text' as const, text: formatForLLM('submit_learning', result) }],
            structuredContent: result,
          };
        })
    );

    // --- save_artifact (DEPRECATED) ---
    // DEPRECATED: The previous schema (type: 'document'|'code'|'data'|'decision'|'analysis')
    // produced 400 errors on the server, which expects entity-scoped attach payloads
    // (entity_type, entity_id, artifact_type). This tool now transparently routes to the
    // same backend as `entity_action action=attach`. Prefer `entity_action action=attach`
    // for new code.
    if (shouldRegister('save_artifact'))
    this.server.registerTool(
      'save_artifact',
      {
        title: 'Save Artifact (deprecated)',
        description:
          'DEPRECATED: Use entity_action action=attach instead. This tool still works as a thin compatibility wrapper that attaches an artifact to a task, milestone, initiative, workstream, project, or decision. USE WHEN: legacy clients still call save_artifact. NEXT: Prefer entity_action action=attach for new code — it exposes the full attachment surface (preview_markdown, status, metadata, created_by_*). DO NOT USE: for generic entity creation — use create_entity instead.',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
        },
        inputSchema: {
          title: z.string().describe('Artifact title (maps to `name` on the attach payload)'),
          // Legacy enum kept for backwards compatibility but no longer constrained:
          // server only cares about `artifact_type` (free string like "eng.diff_pack").
          // Accept the old legacy values OR any new free-form code — either parses to
          // a valid artifact_type string below.
          type: z
            .string()
            .optional()
            .describe(
              'Legacy artifact category (document|code|data|decision|analysis) OR a free-form artifact_type code (e.g. eng.diff_pack). If omitted, defaults to "note".'
            ),
          artifact_type: z
            .string()
            .optional()
            .describe(
              'Preferred: explicit artifact type code matching the server taxonomy (e.g. eng.diff_pack, launch.launch_brief). Overrides `type` when both are set.'
            ),
          entity_type: z
            .enum(['project', 'initiative', 'workstream', 'milestone', 'task', 'decision'])
            .optional()
            .describe('Target entity type to attach to. Falls back to inferring from taskId / initiativeId.'),
          entity_id: z
            .string()
            .optional()
            .describe('Target entity UUID. Falls back to taskId or initiativeId.'),
          content: z
            .string()
            .optional()
            .describe(
              'Optional full artifact content. Stored as preview_markdown (truncated to 25k chars).'
            ),
          artifact_url: z
            .string()
            .optional()
            .describe('Internal artifact URL (required unless external_url is provided).'),
          external_url: z
            .string()
            .optional()
            .describe('External artifact URL (required unless artifact_url is provided).'),
          sessionId: z
            .string()
            .optional()
            .describe('Agent session ID (stored on metadata.session_id).'),
          taskId: z
            .string()
            .optional()
            .describe('Legacy alias: OrgX task entity UUID to link this artifact to.'),
          initiativeId: z
            .string()
            .optional()
            .describe('Legacy alias: OrgX initiative UUID to link this artifact to.'),
        },
      },
      async (args) =>
        this.withOrgx(async () => {
          // SECURITY: identity comes from the authenticated session only.
          const resolvedUserId = this.resolveUserId();

          // Resolve entity_type / entity_id with legacy fallbacks
          const taskId =
            typeof args.taskId === 'string' && args.taskId.trim().length > 0
              ? args.taskId.trim()
              : null;
          const initiativeId =
            typeof args.initiativeId === 'string' && args.initiativeId.trim().length > 0
              ? args.initiativeId.trim()
              : null;
          const explicitEntityId =
            typeof args.entity_id === 'string' && args.entity_id.trim().length > 0
              ? args.entity_id.trim()
              : null;
          const entityType =
            args.entity_type ??
            (taskId ? 'task' : initiativeId ? 'initiative' : undefined);
          const entityId = explicitEntityId ?? taskId ?? initiativeId ?? null;

          if (!entityType || !entityId) {
            return this.toolError(
              'save_artifact requires entity_type + entity_id (or legacy taskId / initiativeId). Prefer entity_action action=attach.',
              { code: 'invalid_input', status: 400 }
            );
          }

          // Resolve artifact_type: explicit wins over legacy `type`, with a safe default.
          const artifactType =
            (typeof args.artifact_type === 'string' && args.artifact_type.trim()) ||
            (typeof args.type === 'string' && args.type.trim()) ||
            'note';

          // Require at least one URL — mirrors server-side rule.
          if (!args.artifact_url && !args.external_url) {
            return this.toolError(
              'save_artifact requires artifact_url or external_url. Prefer entity_action action=attach.',
              { code: 'invalid_input', status: 400 }
            );
          }

          const previewMarkdown =
            typeof args.content === 'string' && args.content.length > 0
              ? args.content.slice(0, 25_000)
              : undefined;
          const metadata: Record<string, unknown> = {};
          if (args.sessionId) metadata.session_id = args.sessionId;
          if (args.type && args.type !== artifactType) {
            // Preserve legacy category for downstream analytics.
            metadata.legacy_type = args.type;
          }

          const attachPayload = buildEntityActionAttachPayload({
            type: entityType,
            id: entityId,
            name: args.title,
            artifact_type: artifactType,
            artifact_url: args.artifact_url,
            external_url: args.external_url,
            preview_markdown: previewMarkdown,
            metadata: Object.keys(metadata).length > 0 ? metadata : undefined,
          });
          const attachSourceClient = this.resolveReportingSourceClient(
            (args as { _context?: unknown })._context
          );

          const response = await callOrgxApiJson(
            this.env,
            '/api/client/artifacts',
            {
              method: 'POST',
              body: JSON.stringify(
                withAttachSourceClient(attachPayload, attachSourceClient)
              ),
            },
            resolvedUserId ? { userId: resolvedUserId, userEmail: this.resolveUserEmail(), ...this.delegationClaims(), orgxUserId: this.resolveOrgxUserId(resolvedUserId) } : undefined
          );

          const result = (await response.json()) as {
            ok?: boolean;
            skipped?: boolean;
            reason?: string;
            artifact?: Record<string, unknown>;
          };
          const artifactId =
            result.artifact && typeof result.artifact.id === 'string'
              ? result.artifact.id
              : undefined;

          return {
            content: [
              {
                type: 'text' as const,
                text: artifactId
                  ? `Artifact "${args.title}" attached with id ${artifactId} (save_artifact is deprecated — prefer entity_action action=attach)`
                  : `Artifact "${args.title}" attached (save_artifact is deprecated — prefer entity_action action=attach)`,
              },
            ],
            structuredContent: result,
          };
        })
    );
  }

  private registerResources() {
    const resolvedUserId = this.resolveUserId();
    const discoveryPolicy = resolveProfileDiscoveryPolicy(this.props?.profile, {
      userId: resolvedUserId ?? undefined,
      grantedScopes: this.resolveGrantedOAuthScopes(),
    });

    // Register initiative resource (existing)
    if (discoveryPolicy.includeInitiativeResource) {
      const template = new ResourceTemplate('orgx://initiative/{id}', {
        list: undefined,
      });
      this.server.resource('initiative', template, async (_uri, variables) => {
        const resourceUserId = this.resolveUserId();
        const resourceAuth = checkAuthRequirements(
          SECURITY_SCHEMES.entityReadRequiresAuth,
          resourceUserId ?? undefined,
          this.resolveGrantedOAuthScopes()
        );
        if (!resourceAuth.isAuthorized) {
          throw new Error(
            resourceAuth.failureReason === 'missing_authentication'
              ? 'Authentication required to read OrgX initiative resources.'
              : 'Additional permission required: initiatives:read.'
          );
        }
        const response = await callOrgxApiJson(
          this.env,
          `/api/initiatives/${encodeURIComponent(String(variables.id))}`,
          undefined,
          {
            userId: resourceUserId,
            userEmail: this.resolveUserEmail(), ...this.delegationClaims(),
            orgxUserId: this.resolveOrgxUserId(resourceUserId),
          }
        );
        const initiative = (await response.json()) as OrgXInitiative;
        const markdown = formatInitiativeMarkdown(initiative);
        return {
          contents: [
            {
              uri: `orgx://initiative/${initiative.id}`,
              mimeType: 'text/markdown',
              text: markdown,
            },
          ],
        };
      });
    }

    // Register widget HTML resources (text/html;profile=mcp-app) for all MCP Apps hosts
    this.registerWidgetResources(discoveryPolicy.widgetUris);

    // Register downloadable skill pack resources
    if (discoveryPolicy.includeSkillResources) {
      this.registerSkillResources();
    }
  }

  /**
   * Register downloadable skill pack resources.
   * These skills can be installed to enhance OrgX MCP workflows.
   */
  private registerSkillResources() {
    // Downloadable skill packs for OrgX MCP. requiredTools name canonical
    // tools, and a pack is listed only when this connection's tools/list has
    // every one of them, so a skill never points at a tool the session
    // cannot call.
    const allSkillPacks = [
      {
        id: 'morning-briefing',
        name: 'Morning Briefing',
        version: '1.0.0',
        description:
          'Get your daily OrgX briefing - morning brief value signals, pending decisions, blocked work, agent status, and initiative health.',
        domain: 'operations',
        requiredTools: [
          'mcp__orgx__get_morning_brief',
          'mcp__orgx__get_agent_status',
          'mcp__orgx__orgx_decide',
          'mcp__orgx__get_initiative_pulse',
        ],
      },
      {
        id: 'initiative-kickoff',
        name: 'Initiative Kickoff',
        version: '1.0.0',
        description:
          'From a one-line goal, creates a complete initiative with milestones, workstreams, and agent assignments.',
        domain: 'product',
        requiredTools: [
          'mcp__orgx__scaffold_initiative',
          'mcp__orgx__orgx_search',
          'mcp__orgx__orgx_spawn',
          'mcp__orgx__orgx_act',
        ],
      },
      {
        id: 'bulk-create',
        name: 'Bulk Create',
        version: '1.0.0',
        description:
          'Create multiple tasks or milestones from a markdown checklist with automatic priority detection.',
        domain: 'operations',
        requiredTools: [
          'mcp__orgx__orgx_write',
          'mcp__orgx__orgx_search',
        ],
      },
    ];
    const listedTools = new Set(this.listRegisteredTools().map((tool) => tool.name));
    const skillPacks = allSkillPacks.filter((skill) =>
      skill.requiredTools.every((tool) =>
        listedTools.has(tool.replace(/^mcp__orgx__/, ''))
      )
    );

    // Register skill catalog resource
    this.server.registerResource(
      'skill-catalog',
      'orgx://skills/catalog',
      { description: 'List of downloadable OrgX skill packs' },
      async () => {
        const catalog = skillPacks.map((skill) => ({
          id: skill.id,
          name: skill.name,
          version: skill.version,
          description: skill.description,
          domain: skill.domain,
          downloadUrl: `https://mcp.useorgx.com/skills/${skill.id}/download`,
          requiredTools: skill.requiredTools,
        }));

        return {
          contents: [
            {
              uri: 'orgx://skills/catalog',
              mimeType: 'application/json',
              text: JSON.stringify(
                { skills: catalog, total: catalog.length },
                null,
                2
              ),
            },
          ],
        };
      }
    );

    // Register individual skill resources
    for (const skill of skillPacks) {
      this.server.registerResource(
        `skill-${skill.id}`,
        `orgx://skills/${skill.id}`,
        { description: `${skill.name} skill pack` },
        async () => {
          // Fetch skill content from OrgX API
          try {
            const response = await callOrgxApiJson(
              this.env,
              `/api/skills/packs/${encodeURIComponent(String(skill.id))}`
            );
            const skillData = await response.json();
            return {
              contents: [
                {
                  uri: `orgx://skills/${skill.id}`,
                  mimeType: 'application/json',
                  text: JSON.stringify(skillData, null, 2),
                },
              ],
            };
          } catch {
            // Return basic skill info if API fails
            return {
              contents: [
                {
                  uri: `orgx://skills/${skill.id}`,
                  mimeType: 'application/json',
                  text: JSON.stringify(
                    {
                      id: skill.id,
                      name: skill.name,
                      version: skill.version,
                      description: skill.description,
                      domain: skill.domain,
                      requiredTools: skill.requiredTools,
                      status: 'available',
                    },
                    null,
                    2
                  ),
                },
              ],
            };
          }
        }
      );
    }
  }

  /**
   * Register widget HTML resources for ChatGPT App rendering.
   * Widgets receive data via structuredContent and window.openai.toolOutput.
   */
  private registerWidgetResources(
    allowedWidgetUris: ReadonlySet<string> | null = null
  ) {
    const activeProfile = resolveToolProfile(this.props?.profile).name;

    for (const widget of WIDGET_RESOURCES) {
      if (allowedWidgetUris && !allowedWidgetUris.has(widget.uri)) continue;
      // A widget may add host-specific content _meta (the panel's
      // openai/ui display modes) on top of the shared CSP/domain contract.
      const extraContentMeta =
        'contentMeta' in widget ? (widget.contentMeta as Record<string, unknown>) : null;
      const needs = widgetCspNeedsForUri(widget.uri);
      // Recomputed on every read: the MCP initialize handshake (which says
      // whether the client is ChatGPT) can arrive after registration, and
      // the resources/read content _meta is what the host applies.
      const contentMeta = (flavor: 'mcp-apps' | 'skybridge') => {
        const widgetMeta = buildWidgetMeta(this.env, needs);
        const chatgptHost = activeProfile === 'chatgpt' || this.isChatGptClient();
        const mcpAppsMeta = {
          ...widgetMeta,
          ...buildMcpAppsMeta(this.env, activeProfile, needs, { chatgptHost }),
        };
        const base =
          flavor === 'mcp-apps' || chatgptHost ? mcpAppsMeta : widgetMeta;
        return extraContentMeta ? { ...base, ...extraContentMeta } : base;
      };

      registerAppResource(
        this.server,
        widget.name,
        widget.uri,
        {
          description: widget.title,
          _meta: contentMeta('mcp-apps'),
        },
        async () =>
          this.buildWidgetResourceResponse(
            widget.uri,
            widget.title,
            RESOURCE_MIME_TYPE,
            contentMeta('mcp-apps')
          )
      );

      const widgetTemplateUri = toVersionTolerantWidgetResourceUri(widget.uri);
      this.server.registerResource(
        `${widget.name}-legacy-version`,
        new ResourceTemplate(
          activeProfile === 'claude-directory' ? new ClaudeWidgetTemplate(widgetTemplateUri) : widgetTemplateUri,
          { list: undefined }
        ),
        {
          description: `${widget.title} (version-tolerant)`,
          mimeType: RESOURCE_MIME_TYPE,
          _meta: contentMeta('mcp-apps'),
        },
        async (uri) =>
          this.buildWidgetResourceResponse(
            uri.toString(),
            widget.title,
            RESOURCE_MIME_TYPE,
            contentMeta('mcp-apps')
          )
      );

      // Claude uses the standard MCP Apps URI. Listing a second copy of each
      // page for ChatGPT would duplicate the entire directory payload.
      if (activeProfile === 'claude-directory') continue;
      const outputTemplateUri = toSkybridgeResourceUri(widget.uri);
      this.server.registerResource(
        `${widget.name}-skybridge`,
        outputTemplateUri,
        {
          description: `${widget.title} (ChatGPT)`,
          mimeType: SKYBRIDGE_MIME_TYPE,
          _meta: contentMeta('skybridge'),
        },
        async () =>
          this.buildWidgetResourceResponse(
            widget.uri,
            widget.title,
            SKYBRIDGE_MIME_TYPE,
            contentMeta('skybridge'),
            outputTemplateUri
          )
      );

      const outputTemplateResourceUri =
        toVersionTolerantWidgetResourceUri(outputTemplateUri);
      this.server.registerResource(
        `${widget.name}-skybridge-legacy-version`,
        new ResourceTemplate(outputTemplateResourceUri, { list: undefined }),
        {
          description: `${widget.title} (ChatGPT, version-tolerant)`,
          mimeType: SKYBRIDGE_MIME_TYPE,
          _meta: contentMeta('skybridge'),
        },
        async (uri) =>
          this.buildWidgetResourceResponse(
            toWidgetHtmlResourceUri(uri.toString()),
            widget.title,
            SKYBRIDGE_MIME_TYPE,
            contentMeta('skybridge'),
            uri.toString()
          )
      );
    }
  }

  /** True when the connected MCP client identified itself as ChatGPT. */
  private isChatGptClient(): boolean {
    const name =
      this.readHandshakeClientInfo()?.name ?? this.sessionContext?.clientName;
    return typeof name === 'string' && detectSourceClient({ name }) === 'chatgpt';
  }

  private async buildWidgetResourceResponse(
    widgetUri: string,
    widgetTitle: string,
    mimeType: string,
    meta: Record<string, unknown>,
    responseUri = widgetUri
  ) {
    const widgetBaseUrl = resolveWidgetBaseUrl(this.env);
    const { widgetFile, query } = parseWidgetResourceUri(widgetUri);
    const widgetPath = `/${widgetFile}${query}`;
    const assetUrl = new URL(`${widgetFile}${query}`, widgetBaseUrl).toString();
    const assets = createWidgetAssetReader(this.env.ASSETS, widgetBaseUrl);

    let assetStatus: number | null = null;
    let apiStatus: number | null = null;
    let source: 'assets' | 'api' | 'fallback' = 'assets';
    let assetFetchError: string | null = null;

    this.appendWidgetDebugEvent({
      phase: 'resource_read_start',
      resourceUri: responseUri,
      mimeType,
      details: {
        widgetFile,
        assetUrl,
      },
    });

    try {
      const profile = resolveToolProfile(this.props?.profile).name;
      const sharedAssets = mimeType === RESOURCE_MIME_TYPE && profile === 'claude-directory';
      const chatGptHost = profile !== 'claude-directory' &&
        (profile === 'chatgpt' || this.isChatGptClient());
      const useAppDocument = mimeType === RESOURCE_MIME_TYPE ||
        (chatGptHost && mimeType === SKYBRIDGE_MIME_TYPE);
      // Hosts may retain an older page URI or drop the version. Serve the
      // current build while echoing the requested URI and MIME type.
      const documentQuery = chatGptHost || sharedAssets ? `?v=${WIDGET_BUILD_VERSION}` : query;
      const document = useAppDocument
        ? await assets.readDocument(widgetFile, documentQuery, sharedAssets ? 'claude' : 'inline')
        : null;
      if (document) {
        this.appendWidgetDebugEvent({
          phase: 'resource_read_complete', resourceUri: responseUri, mimeType,
          details: { source, assetStatus: 200, apiStatus, assetFetchError, prebuilt: true,
            assetUrlsRewritten: document.rewritten, interactionKitInlined: document.kit,
            faviconStripped: document.faviconStripped, htmlBytes: document.text.length },
        });
        return { contents: [{ uri: responseUri, mimeType, text: document.text, _meta: meta }] };
      }
      let html: string | null = null;
      try {
        const assetResponse = await assets.readAsset(
          `${widgetFile}${query}`,
          'text/html,application/xhtml+xml,*/*'
        );
        assetStatus = assetResponse.status;
        if (assetResponse.ok) {
          html = assetResponse.text;
          source = 'assets';
        }
      } catch (error) {
        assetFetchError = error instanceof Error ? error.message : String(error);
      }

      if (!html) {
        const response = await assets.readResponse((signal) =>
          callOrgxApiRaw(
            this.env,
            `/api/chatgpt/widgets${widgetPath}`,
            { signal },
            { accept: 'text/html,application/xhtml+xml,*/*' }
          )
        );
        apiStatus = response.status;
        html = response.text;
        source = 'api';
      }

      const htmlWithAbsoluteAssets = rewriteWidgetHtmlAssetUrls(
        html,
        widgetBaseUrl,
        sharedAssets ? WIDGET_BUILD_VERSION : undefined
      );
      const assetUrlsRewritten = htmlWithAbsoluteAssets !== html;
      let responseHtml = htmlWithAbsoluteAssets;
      let interactionKitInlined = false;
      let faviconStripped = false;

      if (useAppDocument) {
        // Match the prebuilt document on a cache miss. Only the Claude
        // directory shares its versioned dependencies across pages.
        const sharedComponents = sharedAssets ? {} : await assets.readInlineAssets(responseHtml);
        const sanitizedHtml = sanitizeMcpAppsHtml(responseHtml, {
          interactionKitCss: sharedComponents['shared/interaction-kit.css'],
          interactionKitJs: sharedComponents['shared/interaction-kit.js'],
          sharedComponents,
        });
        faviconStripped = sanitizedHtml !== responseHtml && !sanitizedHtml.includes('rel="icon"');
        interactionKitInlined =
          sanitizedHtml.includes('data-inline-asset="interaction-kit.css"') ||
          sanitizedHtml.includes('data-inline-asset="interaction-kit.js"');
        responseHtml = sanitizedHtml;
      }

      this.appendWidgetDebugEvent({
        phase: 'resource_read_complete',
        resourceUri: responseUri,
        mimeType,
        details: {
          source,
          assetStatus,
          apiStatus,
          assetFetchError,
          assetUrlsRewritten,
          interactionKitInlined,
          faviconStripped,
          htmlBytes: responseHtml.length,
        },
      });

      return {
        contents: [
          {
            uri: responseUri,
            mimeType,
            text: responseHtml,
            _meta: meta,
          },
        ],
      };
    } catch (error) {
      source = 'fallback';
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.appendWidgetDebugEvent({
        phase: 'resource_read_error',
        resourceUri: responseUri,
        mimeType,
        details: {
          source,
          assetStatus,
          apiStatus,
          assetFetchError,
          error: errorMessage,
        },
      });

      const fallbackHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${widgetTitle}</title>
    <style>
      :root {
        --app-color-bg: #ffffff;
        --app-color-surface: #ffffff;
        --app-color-surface-elevated: #f7f7f8;
        --app-color-text: #0d0d0d;
        --app-color-text-secondary: #6e6e80;
        --app-color-border: #e5e5e5;
        --app-color-danger-bg: #fef2f2;
        --app-color-danger-text: #991b1b;
        --app-radius-md: 8px;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --app-color-bg: #212121;
          --app-color-surface: #2f2f2f;
          --app-color-surface-elevated: #424242;
          --app-color-text: #ececf1;
          --app-color-text-secondary: #8e8ea0;
          --app-color-border: #424242;
          --app-color-danger-bg: #7f1d1d;
          --app-color-danger-text: #fca5a5;
        }
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 16px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
        background: var(--app-color-bg);
        color: var(--app-color-text);
      }
      .container { max-width: 480px; margin: 0 auto; }
      .card {
        background: var(--app-color-surface);
        border: 1px solid var(--app-color-border);
        border-radius: var(--app-radius-md);
        padding: 16px;
      }
      @keyframes shimmer {
        0% { background-position: 200% 0; }
        100% { background-position: -200% 0; }
      }
      .skeleton {
        background: linear-gradient(
          90deg,
          var(--app-color-surface-elevated) 0%,
          var(--app-color-bg) 50%,
          var(--app-color-surface-elevated) 100%
        );
        background-size: 200% 100%;
        animation: shimmer 1.8s infinite ease-in-out;
        border-radius: 6px;
      }
      .row { display: flex; gap: 12px; align-items: center; }
      .line { height: 12px; width: 100%; }
      .line.short { width: 45%; }
      .line.medium { width: 70%; }
      .spacer { height: 10px; }
      .alert {
        display: none;
        background: var(--app-color-danger-bg);
        color: var(--app-color-danger-text);
        border-radius: var(--app-radius-md);
        padding: 10px 12px;
        margin-top: 12px;
        font-size: 0.875rem;
        line-height: 1.4;
      }
      .alert strong { display: block; font-weight: 600; margin-bottom: 2px; }
      @media (prefers-reduced-motion: reduce) {
        .skeleton { animation: none; }
      }
    </style>
  </head>
  <body>
    <div class="container" role="region" aria-label="OrgX widget">
      <div class="card" role="status" aria-live="polite" aria-label="Loading widget">
        <div class="row">
          <div class="skeleton line short"></div>
        </div>
        <div class="spacer"></div>
        <div class="skeleton line"></div>
        <div class="spacer"></div>
        <div class="skeleton line medium"></div>
        <div id="fallback-alert" class="alert" role="alert">
          <strong>Couldn’t load this widget</strong>
          Please try again in a moment.
        </div>
      </div>
    </div>
    <script>
      setTimeout(function () {
        var el = document.getElementById('fallback-alert');
        if (el) el.style.display = 'block';
      }, 2500);
    </script>
  </body>
</html>`;

      return {
        contents: [
          {
            uri: responseUri,
            mimeType,
            text: fallbackHtml,
            _meta: meta,
          },
        ],
      };
    } finally {
      assets.dispose();
    }
  }

  private registerPrompts() {
    const discoveryPolicy = resolveProfileDiscoveryPolicy(this.props?.profile);
    if (!discoveryPolicy.includePrompts) return;

    const argsSchema = {
      initiative_name: z.string().min(1),
    };
    this.server.registerPrompt(
      'create-roadmap',
      {
        description:
          'Create an initiative plus supporting milestones and tasks',
        argsSchema,
      },
      async (args) => ({
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Create an initiative called "${args.initiative_name}" with 3 milestones and tasks. Use create_initiative, then create_milestone + create_task tools.`,
            },
          },
        ],
      })
    );

    // Plan feature prompt - guides the AI through the planning workflow
    const planFeatureSchema = {
      feature: z.string().min(1),
    };
    this.server.registerPrompt(
      'plan_feature',
      {
        description:
          'Plan a feature with automatic improvement suggestions and pattern learning. Use this when the user wants to plan a new feature.',
        argsSchema: planFeatureSchema,
      },
      async (args) => ({
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `You are helping the user plan a feature: "${args.feature}"

REQUIRED WORKFLOW:
1. First, call start_plan_session with feature_name="${args.feature}"
2. Draft an initial plan for the feature with sections:
   - ## Overview (what and why)
   - ## Technical Approach (how)
   - ## Implementation Steps (ordered tasks)
   - ## Edge Cases & Error Handling
   - ## Testing Strategy
3. Call improve_plan with the draft to get suggestions based on the user's patterns
4. Present the improved plan with suggestions incorporated
5. For each significant edit the user makes, call record_plan_edit to capture it
6. When the user approves the plan, ask if they want to start implementing
7. When implementation is done, call complete_plan with a summary of files changed

KEY BEHAVIORS:
- Always involve OrgX MCP in planning - it learns from the user's style
- Show suggestions with their source ("From your API patterns" etc.)
- Ask clarifying questions before diving into technical details
- If improve_plan returns skills from past sessions, mention this explicitly
- Keep track of the session_id from start_plan_session

The goal is to help the user create high-quality plans while learning their preferences.`,
            },
          },
        ],
      })
    );

    // Get my patterns prompt - helps users discover their learned patterns
    this.server.registerPrompt(
      'get_my_patterns',
      {
        description: 'Discover your learned planning patterns and skills',
        argsSchema: {},
      },
      async () => ({
        messages: [
          {
            role: 'user',
            content: {
              type: 'text',
              text: `Help the user understand their planning patterns.

1. Call list_plan_skills to get their saved patterns
2. Summarize what patterns they have by domain (API, database, frontend, etc.)
3. Mention which skills are most used
4. Suggest areas where they might want to create new skills

If they have no skills yet, explain how the system learns:
- Complete plan sessions to capture edit patterns
- The system notices repeated edits and suggests skills
- Skills can also be created manually

Offer to help them create a skill if they describe a pattern they want to remember.`,
            },
          },
        ],
      })
    );

    // Thursday E2E prompt — agent loop + widgets + context survival.
    // This is intentionally deterministic so it can be run live without hand-editing.
    const thursdayDemoSchema = {
      initiative_title: z
        .string()
        .optional()
        .describe('Optional custom initiative title for the run'),
    };

    const thursdayHandler = async (args: { initiative_title?: string }) => {
      const initiativeTitle =
        (typeof args.initiative_title === 'string' &&
          args.initiative_title.trim().length > 0 &&
          args.initiative_title.trim()) ||
        'Thursday E2E';

      return {
        messages: [
          {
            role: 'user' as const,
            content: {
              type: 'text' as const,
              text: `Run the OrgX MCP E2E flow end-to-end (Agent Loop + MCP Apps + Context Survival). This uses real OrgX APIs (no mocks).

Rules:
- Use returned IDs from tool JSON; do not invent IDs.
- Keep narration short; rely on widgets for the details.

Steps:
1) Ensure a workspace is set:
	   - Call \`workspace action=get\`
	   - If none is set, call \`workspace action=list\`, choose the one with \`is_default=true\` (or the first), then call \`workspace action=set\`.
3) Call \`scaffold_initiative\` to create an initiative titled "${initiativeTitle}" with 2 workstreams, each with 1 milestone and 2 tasks.
	   - Make the 4 tasks correspond to: (a) widgets render, (b) decision approve loop, (c) spawn agent task, (d) context survival proof.
	   - Capture the created task IDs from the scaffold JSON so you can update progress as you go.
4) Call \`get_initiative_pulse\` WITHOUT passing \`initiative_id\` (prove context survival via session defaults).
5) Create a pending decision under that initiative via \`create_entity\` (type=decision) titled "Approve next step" with a short summary and priority=high.
6) Call \`list_entities\` with \`type=decision\`, \`status=pending\`, and \`limit=10\` so the Decisions widget renders, then call \`approve_decision\` for the decision you just created.
	   - Mark the corresponding scaffolded task \`in_progress\` then \`done\` using \`update_entity\` (type=task).
7) Call \`spawn_agent_task\` to assign \`engineering-agent\` a small task linked to the initiative, but OMIT \`initiative_id\` (prove context survival).
8) Call \`get_agent_status\` and \`get_initiative_pulse\` to show the loop in motion.
	   - Mark remaining scaffolded tasks \`in_progress\` / \`done\` as each step completes using \`update_entity\`.
9) In 2-3 sentences: summarize what just happened and where to click (\`live_url\`) if someone loses context mid-session.`,
            },
          },
        ],
      };
    };

    this.server.registerPrompt(
      'thursday-e2e',
      {
        description:
          'E2E run: agent loop + MCP Apps widgets + context survival (real data)',
        argsSchema: thursdayDemoSchema,
      },
      thursdayHandler
    );

    // Backwards-compat alias for older docs/clients.
    this.server.registerPrompt(
      'thursday-e2e-demo',
      {
        description: 'Alias for thursday-e2e',
        argsSchema: thursdayDemoSchema,
      },
      thursdayHandler
    );
  }
}

const sseHandler = OrgXMcp.serveSSE('/sse');
const httpHandler = OrgXMcp.serve('/mcp');

// Prefer Eastern North America for new sessions, near the Ashburn origin.
// Cloudflare treats this as a hint on first use. Existing IDs stay in place.
function withMcpPlacementHint(env: Env, trip: SessionTrip = 'unknown'): Env {
  const ns = (env as Env & { MCP_OBJECT?: DurableObjectNamespace })?.MCP_OBJECT;
  if (!ns || typeof ns !== 'object') return env;
  const hinted = new Proxy(ns, {
    get(target, prop, receiver) {
      if (prop === 'get') {
        return (
          id: DurableObjectId,
          options?: DurableObjectNamespaceGetDurableObjectOptions
        ) => withFewerSessionTrips(target.get(id, { locationHint: 'enam', ...options }), trip);
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return { ...env, MCP_OBJECT: hinted } as Env;
}

function attachRequestSourceClient(
  request: Request,
  ctx: ExecutionContext
): void {
  const sourceClient = resolveSourceClientFromUserAgent(
    request.headers.get('user-agent')
  );
  if (!sourceClient) return;
  const context = ctx as unknown as { props?: OrgXMcpProps };
  context.props = { ...(context.props ?? {}), sourceClient };
}

const rateLimitedHttpHandler = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
    admission: RequestAdmission = createRequestAdmission()
  ): Promise<Response> {
    attachRequestSourceClient(request, ctx);
    const props = (ctx as unknown as { props?: OrgXMcpProps }).props;
    const rateLimit = await admission(() =>
      checkEdgeRateLimit(request, env, { verifiedUserId: props?.userId }));
    if (!rateLimit.allowed) {
      return buildRateLimitedResponse(rateLimit, env.ORGX_WEB_URL, request);
    }

    const hintedEnv = withMcpPlacementHint(env, sessionTripFor(request, ctx));
    try {
      const response = await httpHandler.fetch(request, hintedEnv, ctx);
      return withCorsAndHeaders(response, rateLimit.headers, request);
    } catch (error) {
      const recovery = await recoverDurableObjectTransportRequest(
        request,
        error,
        (retryRequest) => httpHandler.fetch(retryRequest, hintedEnv, ctx)
      );
      if (recovery.response) {
        console.warn(
          '[mcp] recovered transient Durable Object transport failure',
          { method: request.method }
        );
        return withCorsAndHeaders(recovery.response, rateLimit.headers, request);
      }

      Sentry.captureException(recovery.error, {
        tags: {
          subsystem: 'mcp_transport',
          stage: 'http_handler',
          durable_object_retry: recovery.retried ? 'failed' : 'not_attempted',
        },
      });
      console.error('[mcp] HTTP handler failed before structured tool result', {
        error:
          recovery.error instanceof Error
            ? recovery.error.message
            : String(recovery.error),
      });
      const response = await buildMcpTransportExceptionResponse(
        request,
        recovery.error,
        { stage: 'mcp_http_handler' }
      );
      return withCorsAndHeaders(response, rateLimit.headers, request);
    }
  },
};

const profileAwareHttpHandler = withRequestToolProfile(rateLimitedHttpHandler);

/**
 * Expose httpHandler for use by authHandler.ts (WebSocket + root URL routing)
 */
export function getHttpHandler() {
  return profileAwareHttpHandler;
}

/**
 * Expose sseHandler for use by authHandler.ts (root URL SSE routing)
 */
export function getSseHandler() {
  return profileAwareSseHandler;
}

// =============================================================================
// SSE POST→MCP REWRITE HANDLER
// OpenAI MCP client compatibility: POST /sse → /mcp
// =============================================================================

const rateLimitedSseHandler = {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
    admission: RequestAdmission = createRequestAdmission()
  ): Promise<Response> {
    attachRequestSourceClient(request, ctx);
    const props = (ctx as unknown as { props?: OrgXMcpProps }).props;
    const rateLimit = await admission(() =>
      checkEdgeRateLimit(request, env, { verifiedUserId: props?.userId }));
    if (!rateLimit.allowed) {
      return buildRateLimitedResponse(rateLimit, env.ORGX_WEB_URL, request);
    }

    // POST /sse → rewrite to /mcp (OpenAI client sends JSON-RPC to /sse)
    if (request.method === 'POST' && new URL(request.url).pathname === '/sse') {
      console.info('[mcp] route POST /sse -> /mcp (http JSON-RPC)');
      const rewritten = new URL(request.url);
      rewritten.pathname = '/mcp';
      const cloned = request.clone();
      const httpReq = new Request(rewritten.toString(), {
        method: cloned.method,
        headers: cloned.headers,
        body: cloned.body,
      });
      const hintedEnv = withMcpPlacementHint(env);
      try {
        const response = await httpHandler.fetch(httpReq, hintedEnv, ctx);
        return withCorsAndHeaders(response, rateLimit.headers, httpReq);
      } catch (error) {
        Sentry.captureException(error, {
          tags: { subsystem: 'mcp_transport', stage: 'sse_post_rewrite' },
        });
        console.error('[mcp] POST /sse rewrite failed before structured tool result', {
          error: error instanceof Error ? error.message : String(error),
        });
        const response = await buildMcpTransportExceptionResponse(httpReq, error, {
          stage: 'mcp_sse_post_rewrite',
        });
        return withCorsAndHeaders(response, rateLimit.headers, httpReq);
      }
    }

    // GET /sse → SSE transport (default behavior)
    const resp = await sseHandler.fetch(request, withMcpPlacementHint(env), ctx);
    return withCorsAndHeaders(
      withSseKeepAlive(resp),
      rateLimit.headers,
      request
    );
  },
};

const profileAwareSseHandler = withRequestToolProfile(rateLimitedSseHandler);

/** OAuthProvider or run-token verification has already authenticated this context. */
function observeVerifiedMcpTransport(handler: typeof profileAwareHttpHandler) {
  return {
    fetch(request: Request, env: Env, ctx: ExecutionContext) {
      const props = (ctx as ExecutionContext & { props?: OrgXMcpProps }).props;
      // Overlap Upstash edge rate-limit check with the DO session contract
      // preflight inside handleMcpRequest so they don't serialize on every call.
      const admission = createRequestAdmission(request.method === 'OPTIONS' ? undefined :
        checkEdgeRateLimit(request, env, { verifiedUserId: props?.userId }));
      return handleMcpRequest(request, env, ctx, handler, async () => ({
        userId: props?.userId, orgxUserId: props?.orgxUserId,
        pairingAttemptId: props?.pairingAttemptId, telemetryOptOut: props?.telemetryOptOut,
        scope: props?.scope, email: props?.email,
      }), admission);
    },
  };
}
const observedHttpHandler = observeVerifiedMcpTransport(profileAwareHttpHandler);
const observedSseHandler = observeVerifiedMcpTransport(profileAwareSseHandler);

// =============================================================================
// OAUTH PROVIDER (DEFAULT EXPORT)
//
// Wraps the entire worker with OAuth 2.1 token validation.
// - /mcp, /sse, / → validated by provider, then forwarded to handlers
// - /token, /register → auto-generated by provider
// - /.well-known/* → auto-generated by provider
// - Everything else → authHandler (Clerk flow, health, landing, codex, etc.)
// =============================================================================

const oauthProvider = createSmokeRegistrationProvider<Env>({
  apiHandlers: {
    '/mcp': observedHttpHandler,
    '/sse': observedSseHandler,
    '/claude': claudeDirectoryHandler(observedHttpHandler),
  },
  defaultHandler: authHandler,
  authorizeEndpoint: '/authorize',
  tokenEndpoint: '/token',
  clientRegistrationEndpoint: '/register',
  accessTokenTTL: 3600, // 1 hour
  refreshTokenTTL: 30 * 24 * 3600, // 30 days
  scopesSupported: [...OAUTH_SCOPES_SUPPORTED],
  tokenExchangeCallback: noteTokenExchange,
});

/**
 * Run-token fast path: detached agent runtimes (e2b/CLI) authenticate to the
 * MCP endpoint with a per-run, user-scoped bearer that the OAuth provider would
 * reject (it isn't an OAuth access token). Verify it here, inject the resolved
 * identity as `props`, and delegate straight to the MCP handler — bypassing the
 * OAuth provider. Only our own `oxrun1.`/`oxrun2.` tokens are intercepted, so OAuth
 * bearers are untouched.
 */
async function tryRunTokenAuth(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response | null> {
  const url = new URL(request.url);
  if (!['/mcp', '/sse', '/sse/message'].includes(url.pathname)) return null;

  const header = request.headers.get('authorization');
  if (!header || !header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  if (!isRunMcpToken(token)) return null;

  const nowMs = Date.now();
  const payload = await verifyRunMcpToken(
    token,
    runMcpTokenVerificationSecrets(env, nowMs),
    nowMs
  );
  if (!payload) return null;

  const sourceClient = resolveSourceClientFromUserAgent(
    request.headers.get('user-agent')
  );

  (ctx as unknown as { props?: OrgXMcpProps }).props = {
    userId: payload.uid,
    scope: 'mcp:run',
    ...(payload.wid ? { workspace_id: payload.wid } : {}),
    ...(payload.rid ? { runId: payload.rid } : {}),
    ...(payload.scp ? { scopes: payload.scp } : {}),
    ...(sourceClient ? { sourceClient } : {}),
    authSource: 'run_token',
  };

  const handler =
    url.pathname === '/mcp' ? observedHttpHandler : observedSseHandler;
  const response = await handler.fetch(request, env, ctx);
  return withSecurityHeaders(response);
}

/** The closed error vocabulary the privacy boundary accepts, from an upstream failure. */
function errorKindOf(error: unknown): string {
  if (error instanceof OrgXApiError) {
    const status = error.statusCode ?? 0;
    return status === 401 || status === 403 ? 'permission_denied' : status === 404 ? 'entity_not_found'
      : status === 429 ? 'rate_limit_exceeded' : status >= 500 ? 'upstream_error' : status >= 400 ? 'invalid_request' : 'unknown';
  }
  if (error instanceof Error && /abort|timed? ?out/i.test(error.name + ' ' + error.message)) return 'timeout';
  return 'exception';
}

/**
 * The panel's UX events, from the widget through the signed grant
 * (src/widgetTelemetry.ts): one PostHog event each, on the viewer the panel
 * was read for, and a Sentry message for an error the widget met.
 */
function forwardWidgetTelemetry(env: Env, ctx: ExecutionContext, report: WidgetTelemetryReport): void {
  const distinctId = report.subject ?? `mcp:${report.widget}`;
  for (const event of report.events) {
    if (isAutomaticPanelRead(event)) continue;
    captureWorkerPosthogEvent({
      env, ctx, event: `mcp_${event.name}`, distinctId, serverVersion: MCP_SERVER_VERSION,
      properties: {
        ...event.properties,
        widget: report.widget,
        widget_protocol: report.protocol,
        is_widget_tool: true,
        ...(report.workspaceId ? { workspace_id: report.workspaceId } : {}),
        ...(report.subject ? { has_user_id: true } : {}),
      },
    });
    if (event.name === 'panel_error') {
      const code = String(event.properties.panel_error_code ?? 'other');
      Sentry.captureMessage(`OrgX panel widget: ${code}`, {
        level: code === 'offline' ? 'info' : 'error',
        fingerprint: ['orgx-panel-widget', code],
        tags: { widget: report.widget, widget_protocol: report.protocol, panel_error_code: code, ...(event.properties.error_code ? { error_code: String(event.properties.error_code) } : {}) },
      });
    }
  }
}

const worker = {
  /** Per-minute off-box probe of the app (plan v3 Stage 4). */
  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    const kv = (env as unknown as { OAUTH_KV?: KVNamespace }).OAUTH_KV;
    const baseUrl = (env as unknown as { ORGX_API_URL?: string }).ORGX_API_URL;
    if (!kv || !baseUrl) return;
    ctx.waitUntil(
      probeOrgxHealth(baseUrl).then((result) => recordProbe(kv, result))
    );
  },

  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const httpsRedirect = redirectPlainHttp(request);
    if (httpsRedirect) return withSecurityHeaders(httpsRedirect);
    const widgetTelemetryResponse = await handleWidgetTelemetry(request, env, (report) => forwardWidgetTelemetry(env, ctx, report));
    if (widgetTelemetryResponse) return withSecurityHeaders(widgetTelemetryResponse);
    const diagnosticResponse = await handleSearchWidgetDiagnostics(request, env, (event) => {
      captureWorkerPosthogEvent({
        env, ctx, event: event.failed ? 'mcp_search_widget_failed' : 'mcp_search_widget_rendered',
        distinctId: 'mcp:search-widget',
        properties: { search_delivery_code: event.code, widget_protocol: event.protocol, ok: !event.failed },
      });
      if (event.failed) Sentry.captureMessage('OrgX search widget failed', {
        level: 'error', fingerprint: ['orgx-search-widget', event.code],
        tags: { search_delivery_code: event.code, widget_protocol: event.protocol },
      });
    });
    if (diagnosticResponse) return withSecurityHeaders(diagnosticResponse);
    if (new URL(request.url).pathname === '/status/uptime') {
      const kv = (env as unknown as { OAUTH_KV?: KVNamespace }).OAUTH_KV;
      if (!kv) {
        return withSecurityHeaders(
          Response.json({ error: 'uptime store unavailable' }, { status: 503 })
        );
      }
      const rawDays = Number(new URL(request.url).searchParams.get('days'));
      const days = Number.isInteger(rawDays) && rawDays >= 1 && rawDays <= 90 ? rawDays : 30;
      return withSecurityHeaders(
        Response.json(await readUptimeSummary(kv, days), {
          headers: { 'cache-control': 'public, max-age=60' },
        })
      );
    }
    // OpenAI verifies domain control through an exact, unauthenticated
    // plaintext challenge. Handle it before OAuthProvider so no discovery or
    // authorization routing can rewrite the response.
    const openAiChallengeResponse = handleOpenAiAppsChallenge(request, env);
    if (openAiChallengeResponse) {
      return withSecurityHeaders(openAiChallengeResponse);
    }

    const requestUrl = new URL(request.url);
    if (isOAuthAuthorizationServerMetadataPath(requestUrl.pathname)) {
      return withSecurityHeaders(await authHandler.fetch(request, env, ctx));
    }

    const isMcpTransportRoute =
      requestUrl.pathname === '/mcp' ||
      requestUrl.pathname === '/claude' ||
      requestUrl.pathname === '/sse' ||
      requestUrl.pathname === '/sse/message' ||
      /^\/v1\/[^/]+\/servers\/[^/]+\/?$/.test(requestUrl.pathname) ||
      (requestUrl.pathname === '/' &&
        (request.method === 'POST' ||
          request.method === 'DELETE' ||
          request.headers.get('accept')?.includes('text/event-stream') ||
          Boolean(request.headers.get('mcp-session-id'))));
    if (isMcpTransportRoute) {
      const invalidOrigin = validateMcpRequestOrigin(request, env);
      if (invalidOrigin) return withSecurityHeaders(invalidOrigin);
      const bounded = await boundMcpRequestBody(request);
      if (bounded.response) return withSecurityHeaders(withCors(bounded.response, request));
      request = bounded.request;
    }

    const runTokenResponse = (await handleBrokerRequest(request, env)) ?? (await tryRunTokenAuth(request, env, ctx));
    if (runTokenResponse) return runTokenResponse;

    const diagnosticRequest = request.clone();
    try {
      const response = await observeTokenExchange(request, env, ctx, () => oauthProvider.fetch(request, env, ctx));
      return withSecurityHeaders(
        withPathScopedResourceChallenge(diagnosticRequest, response)
      );
    } catch (error) {
      Sentry.captureException(error, {
        tags: { subsystem: 'oauth', stage: 'provider_request' },
      });
      console.error('[mcp] OAuth provider request failed', {
        path: new URL(diagnosticRequest.url).pathname,
        error: error instanceof Error ? error.message : String(error),
      });
      const response = await buildMcpTransportExceptionResponse(
        diagnosticRequest as unknown as Request,
        error,
        { stage: 'oauth_provider' }
      );
      return withSecurityHeaders(response);
    }
  },
};

const sentryWorker = Sentry.withSentry<Env, unknown, unknown, ExportedHandler<Env>>(
  (env) => createSentryOptions(env),
  worker
);

export default {
  ...sentryWorker,
  fetch(...args: Parameters<NonNullable<typeof sentryWorker.fetch>>) {
    // withSentry preserves the concrete fetch handler supplied above.
    return withWorkerRequestTiming(() => sentryWorker.fetch!(...args));
  },
};
