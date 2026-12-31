import { InitiativePlanSchema as INITIATIVE_PLAN_SCHEMA, ScaffoldSourceEvidenceSchema as sourceEvidenceSchema } from './generated/scaffoldWorkflow';
import { PLAIN_TITLE } from './plainWriting';
import { z } from 'zod';
import { modalityProofInputSchema } from './modalityProofInput';
import { isDispatchTarget, readinessTargetInput } from './readinessCheck';
import { ArtifactProofPredecessorSchema, isProofRevisionDescription, normalizeProofRevisionDescription } from './proofRevisionDescription';

import {
  getKnownToolContract,
  resolveContractToolInvocationSecuritySchemes,
  type ToolSecuritySchemes,
} from './contractTools';
import { SECURITY_SCHEMES, SCAFFOLD_INITIATIVE_WIDGET_META, OUTPUT_TEMPLATE_URIS, WIDGET_URIS } from './toolDefinitions';
import { jsonValueSchema } from './openaiOutputSchemas/shared';
import { nextTaskSchema } from './nextTask';
import { initiativeNumberFields, isNumberUpdate, numberStepSchema, outcomeNumberInputSchema, validateNumberUpdate } from './outcomeNumber';
import { idempotencyKeySchema } from './idempotencyKeySchema';
import { validateWorkUpdateSelection, listedWorkOutputArtifactSchema } from './workOutputAttachment';
import { isProfileWorkType, qualityBarPatchFields, settingFields, workspaceProfileFields, validateProfileWorkUpdate } from './profileWorkUpdate';

/** A public operation is bound to one implementation, never a caller-selected verb. */
export interface WorkflowBackendRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
}

export interface WorkflowToolAdapter {
  id: string;
  canonicalToolId: string;
  outputSchemaToolId: string;
  executionKind: 'contract' | 'chatgpt' | 'stream' | 'scaffold' | 'client';
  title: string;
  description: string;
  inputSchema: Record<string, z.ZodTypeAny>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    openWorldHint: boolean;
    idempotentHint?: boolean;
  };
  securitySchemes: ToolSecuritySchemes;
  _meta: Record<string, unknown>;
  toCanonicalArgs: (args: Record<string, unknown>) => Record<string, unknown>;
  backendRequest?: (args: Record<string, unknown>) => WorkflowBackendRequest;
}

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const appendOnly = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const modifiesRecords = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
const dispatchesWork = { readOnlyHint: false, destructiveHint: true, openWorldHint: true };
const id = z.string().trim().min(1);
const workspaceId = z.string().guid().optional().describe('Workspace UUID. Defaults to the authenticated session workspace when unambiguous.');
/** Every mutating operation requires one; see src/idempotencyKeys.ts. */
const retryKey = idempotencyKeySchema;
/** The same key, described in fewer words: ChatGPT once dropped a 14.9 KB tool, and orgx_update_work is the largest one left. */
const updateRetryKey = idempotencyKeySchema.describe('One stable key per intended change, such as "<client>:<operation>:<uuid>". To retry, resend it with identical input: OrgX applies the write once and replays the result. The same key with different input is rejected.');
const workType = z.enum(['initiative', 'workstream', 'milestone', 'task']);
const planSessionId = z.string().trim().regex(/^(?:orgx:\/\/plan_session\/)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
  .describe('Plan session UUID or orgx://plan_session/<uuid> URI.');
const responsibilityInput = z.object({
  name: z.string().trim().min(1).max(200).describe('Short name of the responsibility, e.g. "Qualified sales conversations".'),
  kind: z.enum(['change', 'maintain', 'respond']).describe('change: an outcome to achieve once; maintain: an ongoing standard; respond: work started by an event.'),
  outcome: z.string().trim().min(1).max(1000).describe('What the person wants accomplished, in their words.'),
  measure: z.string().trim().min(1).max(1000).optional().describe('What result counts as success and where it is read from. Required before it can be applied.'),
  trigger: z.object({
    kind: z.enum(['cadence', 'event', 'manual']),
    agent: z.enum(['product', 'engineering', 'marketing', 'sales', 'operations', 'design', 'orchestrator']).optional().describe('Agent responsible for a scheduled run. Defaults to operations.'),
    budgetCents: z.number().int().min(0).max(1000).optional().describe('Per scheduled run in US cents. Zero pauses paid starts. Defaults to 100 cents.'),
    cadence: z.string().trim().min(1).max(200).optional(),
    event: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().min(1).max(500).optional(),
  }).strict().optional().describe('What starts the next unit of work. Not needed for kind change.'),
  stages: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    purpose: z.string().trim().min(1).max(1000).optional(),
    authority: z.enum(['observe', 'prepare', 'gated', 'autonomous']).describe('gated: the person approves before this stage acts outside OrgX.'),
  }).strict()).min(1).max(20),
  accountable_owner_id: z.string().guid().optional().describe('Defaults to the signed-in person.'),
  system_ids: z.array(z.string().guid()).max(50).optional().describe('Connector ids from capability_report in orgx_get_workspace_context.'),
  limitations: z.array(z.string().trim().min(1).max(500)).max(20).optional(),
  tags: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
}).strict();
const planMarkdown = z.string().min(1).max(200_000).refine((value) => Boolean(value.trim()), 'Plan markdown must contain text.');
const planVersion = z.number().int().positive().max(2_147_483_646)
  .describe('Authoritative plan_ref.version from the most recent read. Required to prevent overwriting another edit.');
const planAttachment = z.object({
  entity_type: workType,
  entity_id: z.string().guid(),
  section: z.string().trim().min(1).max(500).optional(),
  label: z.string().trim().min(1).max(500).optional(),
  relevance: z.string().trim().min(1).max(4000).optional(),
}).strict();

function canonical(id: string) {
  const tool = getKnownToolContract(id);
  if (!tool?.inputSchema) throw new Error(`Missing workflow operation contract: ${id}`);
  return tool;
}

/** Reuse validators, with operation-specific descriptions and required inputs. */
function project(
  canonicalId: string,
  fields: readonly string[],
  overrides: Record<string, z.ZodTypeAny> = {}
): Record<string, z.ZodTypeAny> {
  const shape = canonical(canonicalId).inputSchema!;
  const descriptions: Record<string, string> = {
    workspace_id: workspaceId.description!,
    task_id: 'Existing task UUID.',
    initiative_id: 'Initiative UUID used as the parent or scope for this operation.',
    workstream_id: 'Parent workstream UUID.',
    milestone_id: 'Parent milestone UUID. Required when workspace backlog policy requires an explicit milestone.',
    goal_ids: 'Objective UUIDs. Required when workspace policy enforces primary objectives.',
    agent_type: 'Specialist domain, such as engineering, design, sales, marketing, or operations.',
    instructions: 'Delegation instructions. When supplied for existing work, overrides its description for this request.',
    due_date: 'Due date in YYYY-MM-DD form for this supported work type.',
    idempotency_key: retryKey.description!,
    session_id: canonicalId === 'orgx_plan' ? 'Plan session UUID or orgx://plan_session/<uuid> URI.' : 'Optional OrgX conversation-session context.',
    reason: 'Rationale required by the compatibility rejection-review gate. This opener does not persist or submit it.',
  };
  return Object.fromEntries(fields.map((field) => {
    // Writes never inherit the canonical router's optional retry key.
    const schema = overrides[field] ?? (field === 'idempotency_key' ? retryKey : shape[field]);
    if (!schema) throw new Error(`Missing ${canonicalId} input: ${field}`);
    const description = overrides[field]?.description ?? descriptions[field]
      ?? schema.description?.replace(/REQUIRED (?:when|for)[^.]+\./g, '').replace(/(?:orgx_[a-z_]+|list_entities|scaffold_initiative)/g, 'OrgX');
    return [field, description ? schema.describe(description.trim()) : schema];
  }));
}

type AdapterOptions = Partial<Pick<WorkflowToolAdapter, 'annotations' | 'securitySchemes' | 'executionKind' | 'outputSchemaToolId' | 'backendRequest'>> & {
  fixedArgs?: Record<string, unknown>;
  transformArgs?: (args: Record<string, unknown>) => Record<string, unknown>;
};

function operation(
  id: string,
  canonicalToolId: string,
  title: string,
  description: string,
  inputSchema: Record<string, z.ZodTypeAny>,
  options: AdapterOptions = {}
): WorkflowToolAdapter {
  const source = canonical(canonicalToolId);
  const annotations = options.annotations ?? source.annotations ?? appendOnly;
  const fields = new Set([...Object.keys(inputSchema), '_context']);
  const toCanonicalArgs = (args: Record<string, unknown>) => {
    // Even direct internal invocations cannot smuggle a different discriminator,
    // a force override, approval status, or an identity through a wrapper.
    const declared = Object.fromEntries(Object.entries(args).filter(([key]) => fields.has(key)));
    return { ...(options.transformArgs?.(declared) ?? declared), ...options.fixedArgs };
  };
  return {
    id, canonicalToolId, title, description, inputSchema,
    outputSchemaToolId: options.outputSchemaToolId ?? canonicalToolId,
    executionKind: options.executionKind ?? 'contract',
    annotations: annotations as WorkflowToolAdapter['annotations'],
    securitySchemes: options.securitySchemes ?? source.securitySchemes ?? SECURITY_SCHEMES.entityWriteRequiresAuth,
    _meta: {
      ...source._meta,
      ...(canonicalToolId === 'scaffold_initiative' || id === 'orgx_complete_work_with_proof' ? SCAFFOLD_INITIATIVE_WIDGET_META : {}),
      ...(canonicalToolId === 'review_artifact' ? {
        'openai/outputTemplate': OUTPUT_TEMPLATE_URIS.artifactReview,
        ui: { resourceUri: WIDGET_URIS.artifactReview },
      } : {}),
      'openai/readOnlyHint': annotations.readOnlyHint,
      // Router-specific invocation text can describe a different effect, such
      // as bootstrapping a session for the read-only context operation.
      'openai/toolInvocation/invoking': `${title}...`,
      'openai/toolInvocation/invoked': `${title} finished`,
    },
    toCanonicalArgs,
    ...(options.backendRequest ? { backendRequest: (args: Record<string, unknown>) => options.backendRequest!(toCanonicalArgs(args)) } : {}),
  };
}

function query(path: string, args: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(args)) {
    if (key !== '_context' && value !== undefined && value !== null) params.set(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `${path}?${encoded}` : path;
}

function bodyArgs(args: Record<string, unknown>): Record<string, unknown> {
  const { _context, idempotency_key, ...body } = args;
  return body;
}

/** The number is saved by its own call once the initiative exists; the hierarchy body does not carry it. */
function hierarchyBody({ number, ...args }: Record<string, unknown>): Record<string, unknown> {
  return bodyArgs(args);
}

function retryHeaders(args: Record<string, unknown>): Record<string, string> | undefined {
  return typeof args.idempotency_key === 'string' ? { 'Idempotency-Key': args.idempotency_key } : undefined;
}

/** A refused key should come with the ones that work, so the next call is right. */
const metadataKeys = (accepted: string) => ({
  error: (issue: { code?: string; keys?: unknown }) => issue.code === 'unrecognized_keys'
    ? `Unrecognized key${(issue.keys as string[]).length > 1 ? 's' : ''}: ${(issue.keys as string[]).map((key) => `"${key}"`).join(', ')}. metadata takes only ${accepted}. Anything else belongs in description or notes`
    : undefined,
});
const contentMetadataFields = {
  notes: z.string().max(8000).optional(),
  tags: z.array(z.string().min(1).max(100)).max(50).optional(),
};
const contentMetadataSchema = z.strictObject(contentMetadataFields, metadataKeys('notes and tags'));

/** The task's finish line. The app holds each run and its checks to this list. */
const updateMetadataSchema = z.strictObject({
  ...contentMetadataFields,
  acceptance_criteria: z.array(z.string().trim().min(8).max(240)).min(1).max(8).optional()
    .describe('type task only. What finished work must show, as the person confirmed it. Replaces the whole list; refused once the owner has signed it.'),
}, metadataKeys('notes, tags and, on a task, acceptance_criteria'));

export const WORK_CONTENT_PATCH_SCHEMA = z.object({
  title: z.string().min(1).max(240).optional(),
  name: z.string().min(1).max(240).optional(),
  summary: z.string().max(4000).optional(),
  description: z.string().max(20000).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  goal_ids: z.array(z.string().guid()).optional(),
  metadata: updateMetadataSchema.optional(),
}).strict().refine((value) => Object.values(value).some((field) => field !== undefined), 'A nonempty content patch is required.');

/**
 * On its own a union refuses with "Invalid input", or blames a key that another
 * kind of fields lacks. A key a kind does not have rules that kind out, so the
 * reason comes from the kind the caller meant.
 */
const isUnknownKey = (issue: { code?: string; path?: PropertyKey[] }) => issue.code === 'unrecognized_keys' && !issue.path?.length;
const kindOfFields = <T extends z.ZodType>(kind: T) => kind.check(({ issues }) => {
  for (const issue of issues) if (isUnknownKey(issue)) Object.assign(issue, { continue: false });
});
const updateFieldsSchema = z.union([WORK_CONTENT_PATCH_SCHEMA, qualityBarPatchFields, workspaceProfileFields, initiativeNumberFields, settingFields].map(kindOfFields), {
  error: ({ errors }) => {
    const meant = (errors as z.core.$ZodIssue[][]).filter((found) => !found.some(isUnknownKey));
    return meant.length === 1 ? meant[0]!.map((one) => `${one.message} (${z.core.toDotPath(one.path)})`).join('\n') : undefined;
  },
});

const proofArtifactFields = {
  name: z.string().trim().min(1).max(500).optional(),
  description: z.string().trim().max(4000).optional(),
  artifact_type: z.string().trim().min(1).max(120),
  artifact_url: z.string().url().max(2000).optional(),
  external_url: z.string().url().max(2000).optional(),
  preview_markdown: z.string().max(25_000).optional(),
};
const proofArtifactSchema = z.object(proofArtifactFields).strict().refine((value) => Boolean(value.artifact_url || value.external_url), 'A durable artifact_url or external_url is required.');
const completionProofArtifactSchema = z.object({
  ...proofArtifactFields,
  description: proofArtifactFields.description.describe('Task proof description. A cached client can send orgx:proof-revision:v1: followed by compact JSON with predecessor and an optional original description. OrgX validates the same exact revision witness; this grants no review or completion authority.'),
  artifact_hash: z.string().trim().min(1).max(240).optional(),
  atomic_unit_type: z.string().trim().min(1).max(120).optional(),
  modality_proof: modalityProofInputSchema.optional().describe('Versioned execution or render evidence for the new artifact. Does not assert an independent evaluation or human acceptance.'),
  predecessor: ArtifactProofPredecessorSchema.optional().describe('Exact prior proof artifact revision being replaced. OrgX validates its task, actor, type, version and timestamp before linking a new report; prior evidence and reviews remain intact.'),
}).strict().superRefine((artifact, context) => {
  try { normalizeProofRevisionDescription(artifact); }
  catch (error) { context.addIssue({ code: 'custom', path: ['description'], message: error instanceof Error ? error.message : 'Invalid OrgX proof revision description.' }); }
}).refine((value) => Boolean(value.artifact_url || value.external_url), 'A durable artifact_url or external_url is required.');

/** Mirrors the app's WorkCheckInputSchema (lib/server/expectations/workCheckInput.ts). */
const WORK_SOURCE_TEXT_MAX = 60_000;
/** An app still holding the tool list from before `check` existed sends it as JSON text. */
const parseJsonText = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
};

const workCheckSchema = z.object({
  work: z.string().trim().min(1).max(25_000).describe('The work itself, as text. For code, use the test output or the diff.'),
  said: z.string().trim().min(1).max(2000).optional().describe('What you are about to tell the person about it, word for word.'),
  sources: z.array(z.object({
    label: z.string().trim().min(1).max(120).describe('What the person calls it, such as "your sheet" or "the test log".'),
    text: z.string().trim().min(1).max(WORK_SOURCE_TEXT_MAX),
  }).strict()).max(6).optional().describe('What the work was made from: the sheet, notes, log or brief. Copy the parts it used exactly as they are.'),
}).strict().refine((value) => (value.sources ?? []).reduce((sum, source) => sum + source.text.length, 0) <= WORK_SOURCE_TEXT_MAX,
  { message: `Sources can hold up to ${WORK_SOURCE_TEXT_MAX} characters together. Send the parts the work used.`, path: ['sources'] });

export { InitiativePlanSchema as INITIATIVE_PLAN_SCHEMA } from './generated/scaffoldWorkflow';

const hierarchyInput = {
  workspace_id: workspaceId,
  plan: INITIATIVE_PLAN_SCHEMA.describe('Deterministic initiative hierarchy. Dependencies reference task titles or workstream names supported by OrgX.'),
  source_evidence: sourceEvidenceSchema.optional(),
};
const commonCreateFields = ['title', 'summary', 'description', 'workspace_id', 'goal_ids', 'priority', 'metadata', 'idempotency_key', 'session_id'] as const;
const createTitle = z.string().trim().min(1).max(240).describe(`Display title for the new work record. ${PLAIN_TITLE}`);
const createOverrides = { title: createTitle, metadata: contentMetadataSchema.optional() };
const spawnShape = canonical('orgx_spawn').inputSchema!;
const dispatchFields = Object.keys(spawnShape).filter((field) => field !== 'action' && field !== 'title' && field !== 'autonomous');
const workActionFields = ['type', 'id', 'note', 'idempotency_key', 'session_id'] as const;

// The legacy batch path remains explicit until all richer hierarchy material
// has parity in the atomic OrgX scaffold command. It never selects a mode.
const legacyNodeFields = {
  title: z.string().min(1).optional(),
  name: z.string().min(1).optional(),
  ref: id.optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  domain: z.string().optional(),
  persona: z.string().optional(),
  assigned_agent_ids: z.array(id).optional(),
  assigned_agent_names: z.array(id).optional(),
  goal_ids: z.array(z.string().guid()).optional(),
  objective_ids: z.array(z.string().guid()).optional(),
  depends_on: z.array(id).optional(),
  due_date: z.string().optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  sequence: z.number().int().nonnegative().optional(),
  expected_tokens: z.number().int().positive().optional(),
  expected_duration_hours: z.number().positive().optional(),
  expected_budget_usd: z.number().nonnegative().optional(),
  proof_profile: z.enum(['full', 'subcomponent', 'release', 'external_artifact']).optional(),
  metadata: contentMetadataSchema.optional(),
};
const hasLegacyLabel = (value: { title?: string; name?: string }) => Boolean(value.title || value.name);
const legacyTaskSchema = z.object({
  ...legacyNodeFields,
  task_type: z.enum(['research', 'create', 'review', 'implement']).optional(),
}).strict().refine(hasLegacyLabel, 'A task title or name is required.');
const legacyMilestoneSchema = z.object({
  ...legacyNodeFields, tasks: z.array(legacyTaskSchema).optional(),
}).strict().refine(hasLegacyLabel, 'A milestone title or name is required.');
const legacyWorkstreamSchema = z.object({
  ...legacyNodeFields, milestones: z.array(legacyMilestoneSchema).optional(),
}).strict().refine(hasLegacyLabel, 'A workstream title or name is required.');
// The richer legacy handler has a separate wire contract. Preserve its source
// evidence until it can carry every atomic provenance field without data loss.
const legacySourceEvidenceSchema = z.object({
  target_url: z.string().url(),
  verification_state: z.enum(['verified', 'partial', 'unverified']),
  evidence_urls: z.array(z.string().url()),
  notes: z.string().optional(),
}).strict();
const legacyScaffoldInput = {
  title: createTitle,
  summary: z.string().optional(),
  description: z.string().optional(),
  workspace_id: workspaceId,
  goal_ids: z.array(z.string().guid()).optional(),
  objective_ids: z.array(z.string().guid()).optional(),
  workstreams: z.array(legacyWorkstreamSchema).optional(),
  source_evidence: legacySourceEvidenceSchema.optional(),
  context: z.array(z.object({
    entity_type: z.string().min(1), entity_id: id, section: z.string().optional(), label: z.string().optional(), relevance: z.string().optional(),
  }).strict()).optional(),
  coordination_dependency: z.object({ name: id, fromWorkstreamName: id, toWorkstreamName: id }).strict().optional(),
  owner_id: id.optional(),
  idempotency_key: retryKey,
  continue_on_error: z.boolean().optional(),
  concurrency: z.number().int().min(1).max(20).optional(),
  external_sync: z.object({ targets: z.array(z.enum(['linear', 'jira'])).min(1), mode: z.enum(['project_and_tasks', 'tasks_only']).optional(), linear_project_id: id.optional() }).strict().optional(),
};

/** Default host-independent workflow catalog, excluding receipt tools (receiptTools.ts). */
export const WORKFLOW_TOOL_ADAPTERS: readonly WorkflowToolAdapter[] = [
  operation('orgx_get_workspace_context', 'orgx_bootstrap', 'Read OrgX Workspace Context',
    'Read what this person told any of their connected AI apps (Claude, ChatGPT, Gemini, Grok) about their business: facts such as opening hours, shipping days and prices, and rules to follow, each with who saved it, when, and whether a person confirmed it. Use this when they ask about their own business or work and this conversation does not already hold the answer. Also returns optional initiative context, typed references, open goals with the initiatives serving them, capture health, the responsibilities handed to OrgX (each as a readable operating agreement with the clauses still missing, and whether the current cycle is due), a capability report (what each connector and runner can do now, with a reason) and the quality bars in use. Start setup here. In a workspace people share, shared lists who works here, what they did last from any app, and the files and skills they share; read it before starting so you do not repeat or undo their work. Settings are read here too, with settings: all: approvals, models, spending limits, which areas (such as sales or marketing) do daily recurring work, the daily brief email, what agents may do in each connected tool, and passing scores. Does not select a workspace or create a session.',
    {
      workspace_id: workspaceId, initiative_id: id.optional(),
      projection: z.enum(['onboarding', 'full']).optional().describe('Use onboarding with workspace_id alone for a small first read with memory, links, runner readiness and next actions. Omit for full context.'),
      bars: z.enum(['in_use', 'all']).optional().describe('Quality bars to list: in_use (default) lists bars with recent work, waiting on the person first; all lists every bar.'),
      responsibility_id: z.string().guid().optional().describe('A responsibility process_id from responsibilities: adds its responsibility_brief (next action and who it waits on, whether this cycle is due, dated history, rules in force, learned rules waiting for the person to confirm (tell them, never confirm for them), limits, the review_path where the person turns it on, and a checkpoint).'),
      settings: z.enum(['all']).optional().describe('Send it alone for a small answer with only the settings. Returns setup.settings: every OrgX setting an agent can read or change (approvals, models, spending, recurring work, daily brief, pull request checks, what agents may do in each connected tool, and the passing score of each quality bar in use), each with its key, value in words, choices, what an agent may do with it, and any suggestion waiting. Read it before changing one with orgx_update_work type setting.'),
      file: z.string().trim().min(1).max(120).optional().describe('Send it with workspace_id alone to read one shared file or skill by name, with its version. Names are listed under shared.files.'),
      since: z.string().datetime({ offset: true }).optional().describe('With responsibility_id: only history after this time, and how many changes there were. Pass the last brief\'s checkpoint to resume where any agent left off.'),
    }, {
      annotations: readOnly, securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
      // Old API deployments ignore the header. The Worker still projects the
      // result locally, so rollout order cannot expand a first read.
      backendRequest: ({ projection, ...args }) => ({
        method: 'GET', path: query('/api/v1/workflows/workspace-context', args),
        ...(projection === 'onboarding' ? { headers: { 'X-OrgX-Context-Projection': 'onboarding' } } : {}),
      }),
    }),
  operation('orgx_search', 'orgx_search', 'Search OrgX',
    'Search what this person saved in OrgX from any of their AI apps: facts about their business, rules, and work records such as goals, tasks and decisions. Use this when they ask about their own business or work and this conversation does not already hold the answer. To list records, set type and omit query. Query is text, not a command: use status and created_from/created_to for filters. Typed search pages collections; mixed search covers a bounded memory relevance window. Request logs, source files, and external systems are not searched here. Mixed relevance searches record metered MCP allowance usage without changing work records. Follow next_call for pagination. Full context is available through orgx_inspect, priorities through orgx_get_next_actions, and receipt ledger searches through orgx_list_work_receipts.',
    project('orgx_search', ['created_from', 'created_to', 'query', 'type', 'status', 'initiative_id', 'workspace_id', 'limit', 'offset', 'cursor', 'fields', 'session_id']),
    { fixedArgs: { scope: 'entities' } }),
  operation('orgx_inspect', 'orgx_inspect', 'Inspect OrgX Work',
    'Read the current state and linked context of one OrgX work record, decision, artifact, or plan session before acting. Returns its owners, decisions, acceptance checks, and proof where available. Related records are available through orgx_search and priorities through orgx_get_next_actions. Does not mutate the record.',
    canonical('orgx_inspect').inputSchema!),
  operation('orgx_get_operator_brief', 'get_operator_chronicle', 'Read OrgX Operator Brief',
    'Read a compact workspace overview of decisions, progress, proof, priorities, and gaps. Set detail=full for the full chronicle.',
    project('get_operator_chronicle', ['workspace_id', 'period', 'detail'], {
      detail: z.enum(['overview', 'full']).default('overview').describe('Use full for detailed evidence and reporting history.'),
    }), {
      executionKind: 'client', annotations: readOnly,
    }),
  operation('orgx_get_next_actions', 'orgx_recommend', 'Get OrgX Next Actions',
    'Read actionable priorities and blockers for the selected work scope. Follow next_call to inspect the leading recommendation’s work record and acceptance checks. Model-generated capability suggestions are skipped by default; set include_capability_suggestions=true for the deeper assessment, which may take longer. The compatibility implementation records metered MCP allowance usage without changing work records.',
    project('orgx_recommend', ['entity_type', 'entity_id', 'initiative_id', 'workspace_id', 'limit', 'include_capability_suggestions', 'session_id']), { fixedArgs: { mode: 'next_action' } }),
  operation('orgx_get_agent_status', 'get_agent_status', 'Read OrgX Agent Status',
    'Read active and optionally idle agents in the workspace or initiative. Successful calls record metered MCP allowance usage without changing work records.',
    project('get_agent_status', ['agent_id', 'workspace_id', 'initiative_id', 'include_idle', 'view'], {
      view: z.enum(['overview', 'full', 'signals']).default('overview').describe('Signals returns advisory agent states and counts only. Overview includes bounded task and artifact previews with observed counts and a full-read call. Full includes the detailed readout.'),
    }), { executionKind: 'chatgpt' }),
  operation('orgx_get_initiative_progress', 'get_initiative_pulse', 'Read OrgX Initiative Progress',
    'Read hierarchy progress, health, blockers, and review gates for one initiative. Successful calls record metered MCP allowance usage without changing work records.',
    project('get_initiative_pulse', ['initiative_id', 'view'], {
      initiative_id: id.describe('Initiative UUID.'),
      view: z.enum(['overview', 'full']).default('overview').describe('Overview uses compact artifact heads. Full includes artifact details.'),
    }), { executionKind: 'chatgpt' }),
  operation('orgx_get_operation_status', 'orgx_command_status', 'Read OrgX Operation Status',
    'Read a durable work command, run, or decision. Prefer operation_id returned by a prior operation; compatibility callers can supply kind and id together. Never starts or settles work.',
    { operation_id: id.optional(), kind: z.enum(['decision', 'run', 'command']).optional(), id: z.string().guid().optional() }, {
      executionKind: 'chatgpt', annotations: readOnly, securitySchemes: SECURITY_SCHEMES.anyReadRequiresAuth,
      transformArgs: (args) => {
        if (typeof args.operation_id !== 'string') return args;
        const match = /^(decision|run|command):(.+)$/.exec(args.operation_id);
        return match ? { ...args, kind: match[1], id: match[2] } : args;
      },
    }),
  operation('orgx_check_execution_readiness', 'check_execution_readiness', 'Check OrgX Execution Readiness',
    'Read whether OrgX can run an agent for this account (agent_start: plan and model access, with the next step when it cannot), plus execution configuration. The ready field says the same as agent_start.allowed; execution_readiness lists what a run still has to pass once it starts. Give a target to also check one thing: a production release revision, an existing action, or a dispatch preview of a workstream or task with its blockers. Never dispatches, approves or executes.',
    { workspace_id: workspaceId, target: readinessTargetInput.optional().describe('Optional. Exactly one of: revision (is this commit live), action_id (is this action allowed), or initiative_id with workstream_id (what would block a dispatch).') }, { executionKind: 'client', annotations: readOnly }),
  operation('orgx_start_plan', 'orgx_plan', 'Start OrgX Plan',
    'Create a durable planning draft with a title and optional initial markdown. The required retry key replays the same unedited draft; conflicting content or a draft edited since creation returns a conflict. Does not create executable work or dispatch agents.',
    { title: createTitle, initial_plan: z.string().max(200_000).optional(), workspace_id: workspaceId, idempotency_key: retryKey }, {
      annotations: { ...appendOnly, idempotentHint: false }, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
      backendRequest: (args) => ({ method: 'POST', path: '/api/v1/workflows/save-plan', body: {
        title: args.title, plan: args.initial_plan ?? '', ...(args.workspace_id ? { workspace_id: args.workspace_id } : {}),
      }, headers: retryHeaders(args) }),
    }),
  operation('orgx_read_plan', 'orgx_plan', 'Read OrgX Plan',
    'Read a planning draft by session UUID or plan URI. If omitted, read the most recent active plan in the workspace, or in the default workspace when none is named. When no plan is active, data.status is "none" with the next step.',
    { session_id: planSessionId.optional(), workspace_id: workspaceId }, {
      annotations: readOnly, securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
      backendRequest: (args) => ({ method: 'GET', path: query('/api/v1/workflows/read-plan', args) }),
    }),
  operation('orgx_save_plan', 'orgx_plan', 'Save OrgX Plan',
    'Save the full markdown draft in OrgX only if the required expected revision is current. Optionally record an edit summary. Does not complete planning or dispatch work.',
    { session_id: planSessionId, plan_content: planMarkdown, title: createTitle.optional(), edit_summary: z.string().trim().min(1).max(4000).optional(), expected_version: planVersion, responsibility: responsibilityInput.optional().describe('Preview the responsibility this plan would set up: returns responsibility_preview with the readable agreement and the questions that would change the work. Writes nothing beyond the plan.'), workspace_id: workspaceId, idempotency_key: retryKey }, {
      annotations: { ...modifiesRecords, idempotentHint: false }, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
      backendRequest: (args) => {
        const { plan_content, ...body } = bodyArgs(args);
        return { method: 'POST', path: '/api/v1/workflows/save-plan', body: { ...body, plan: plan_content }, headers: retryHeaders(args) };
      },
    }),
  operation('orgx_complete_plan', 'orgx_plan', 'Complete OrgX Plan',
    'Save final markdown and complete the planning session only if its expected revision is current. Optionally attach the completed plan to typed work targets; attachment failures are reported separately after completion. Does not start execution. After an uncertain response, read the plan before repeating the completion.',
    { session_id: planSessionId, plan_content: planMarkdown, expected_version: planVersion,
      attach_to: z.array(planAttachment).min(1).max(100).optional(),
      responsibility: responsibilityInput.optional().describe('Also set up this responsibility as a confirmed operating agreement. Refused with questions until measure and owner are known. Nothing runs until it is activated.'),
      workspace_id: workspaceId, idempotency_key: retryKey }, {
      annotations: { ...modifiesRecords, idempotentHint: false }, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
      backendRequest: (args) => ({ method: 'POST', path: '/api/v1/workflows/complete-plan', body: bodyArgs(args), headers: retryHeaders(args) }),
    }),
  operation('orgx_validate_initiative_plan', 'scaffold_initiative', 'Validate OrgX Initiative Plan',
    'Validate a deterministic hierarchy and source evidence in OrgX; return its digest and structural findings. Does not create records, launch agents, or invoke paid generation.',
    hierarchyInput, { executionKind: 'scaffold', annotations: readOnly, securitySchemes: SECURITY_SCHEMES.entityReadRequiresAuth,
      backendRequest: (args) => ({ method: 'POST', path: '/api/v1/workflows/validate-initiative-plan', body: bodyArgs(args) }) }),
  operation('orgx_create_initiative_hierarchy', 'scaffold_initiative', 'Create OrgX Initiative Hierarchy',
    'Create a private initiative and its workstreams, milestones and tasks without starting agents. OrgX saves the optional metric separately, even on retries. It can overwrite the goal or latest reading. Setting number.replace to true clears previous readings.',
    { ...hierarchyInput, number: outcomeNumberInputSchema.optional(), plan_digest: z.string().regex(/^sha256:[a-f0-9]{64}$/).optional(), idempotency_key: retryKey }, {
      fixedArgs: { visibility: 'private' }, executionKind: 'scaffold', annotations: modifiesRecords,
      backendRequest: (args) => ({ method: 'POST', path: '/api/v1/workflows/scaffold-initiative', body: hierarchyBody(args), headers: retryHeaders(args) }),
    }),
  operation('orgx_create_initiative', 'orgx_write', 'Create OrgX Initiative',
    'Create one initiative in its initial state without launching work or publishing a live link. Supply objectives when workspace policy requires them.',
    project('orgx_write', commonCreateFields, createOverrides), {
      fixedArgs: { operation: 'create', type: 'initiative', live_visibility: 'private' }, annotations: appendOnly, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
  operation('orgx_create_workstream', 'orgx_write', 'Create OrgX Workstream',
    'Create a workstream under an existing initiative. Does not dispatch agents or start the workstream.',
    project('orgx_write', [...commonCreateFields, 'initiative_id'], { ...createOverrides, initiative_id: id }), {
      fixedArgs: { operation: 'create', type: 'workstream' }, annotations: appendOnly, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
  operation('orgx_create_milestone', 'orgx_write', 'Create OrgX Milestone',
    'Create a milestone under a workstream. Does not start or complete work.',
    project('orgx_write', [...commonCreateFields, 'initiative_id', 'workstream_id', 'due_date'], { ...createOverrides, workstream_id: id }), {
      fixedArgs: { operation: 'create', type: 'milestone' }, annotations: appendOnly, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
  operation('orgx_create_task', 'orgx_write', 'Create OrgX Task',
    'Create one task under a workstream. Supply a milestone when workspace backlog policy requires one. Does not dispatch the task.',
    project('orgx_write', [...commonCreateFields, 'initiative_id', 'workstream_id', 'milestone_id', 'due_date'], { ...createOverrides, workstream_id: id }), {
      fixedArgs: { operation: 'create', type: 'task' }, annotations: appendOnly, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
  operation('orgx_update_work', 'orgx_write', 'Update OrgX Work Content',
    'Edit an existing work record OR attach one reviewable output to it. Supply exactly one of fields or artifact with a stable retry key. An attached artifact may be evaluated by model providers and incur costs. Neither path approves or completes work; context, cost and acceptance are server records. type workspace edits only name, description, facts, rules and files. fields.files shares text files with partners; name a handover Where we are. fields.rules takes a rule or lasting correction in their own words, with about for one client or subject; OrgX checks later work against it. It blocks nothing until they approve it at the returned link. fields.facts takes what every app should know (keys offer, buyer, proof, voice, or your own), saved as derived; it never replaces a confirmed fact. remove: true deletes a rule or fact. To import memory from another app, have the person paste it and agree what to keep; name the app in source. Never save passwords, keys or tokens. type quality_bar: id is the kind of work, listed in orgx_get_workspace_context; edits save a draft that a person publishes at review_path. type setting: id is its key from orgx_get_workspace_context settings: all, fields are value and why; what an agent may not change becomes a suggestion a person decides at review_path. type initiative can take fields.number alone: the one number the work should move, or its reading now, from the person or named source, never an estimate.',
    { type: z.enum([...workType.options, 'workspace', 'quality_bar', 'setting']), id, fields: updateFieldsSchema.optional(), artifact: listedWorkOutputArtifactSchema.optional(), workspace_id: workspaceId, idempotency_key: updateRetryKey, session_id: id.describe('Optional OrgX conversation-session context.').optional() }, {
      fixedArgs: { operation: 'update' }, annotations: { ...modifiesRecords, openWorldHint: true }, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
      transformArgs: (args) => {
        validateWorkUpdateSelection(args);
        if (isNumberUpdate(args)) { validateNumberUpdate(args); return args; }
        validateProfileWorkUpdate(args);
        if (!isProfileWorkType(args.type) && args.fields !== undefined) {
          const { metadata } = WORK_CONTENT_PATCH_SCHEMA.parse(args.fields);
          if (metadata?.acceptance_criteria && args.type !== 'task')
            throw new Error('fields.metadata.acceptance_criteria applies to type task only.');
        }
        return args;
      },
    }),
  operation('orgx_estimate_agent_task', 'orgx_spawn', 'Estimate OrgX Agent Task',
    'Estimate routing and cost for an existing task or a proposed task. Never creates a task, consumes a dispatch allowance, or starts a run. An estimate grants no effects: the dispatch that follows must declare its effects scope, or the run gets no external effects (effect_scope_missing).',
    { task: z.union([z.object({ task_id: id }).strict(), z.object({ title: createTitle, instructions: z.string().min(1).optional() }).strict()]),
      ...project('orgx_spawn', ['initiative_id', 'workspace_id', 'agent_type', 'model_tier', 'model', 'provider', 'runtime', 'budget_mode', 'max_cost_usd']) }, {
      fixedArgs: { action: 'estimate' }, annotations: readOnly, securitySchemes: SECURITY_SCHEMES.agentReadRequiresAuth,
      transformArgs: ({ task, ...args }) => ({ ...args, ...(task as Record<string, unknown>) }),
    }),
  operation('orgx_start_agent_task', 'orgx_spawn', 'Start OrgX Agent Task',
    'Dispatch one existing OrgX task under budget, deadline, acceptance, eligibility, and permission policy. Can incur model costs and act on connected services within the declared effect constraints.',
    project('orgx_spawn', [...dispatchFields, 'autonomous'], { task_id: id.describe('Existing task UUID to dispatch.') }), {
      fixedArgs: { action: 'spawn' }, annotations: dispatchesWork, securitySchemes: SECURITY_SCHEMES.agentRequiresAuth,
    }),
  operation('orgx_handoff_task', 'orgx_spawn', 'Hand Off OrgX Task',
    'Reassign an existing task to a specialist through the canonical handoff and dispatch lifecycle. Can incur model costs and connected-service effects; requires agent and initiative write grants.',
    project('orgx_spawn', dispatchFields, { task_id: id, agent_type: id.describe('Specialist domain receiving the task.') }), {
      fixedArgs: { action: 'handoff' }, annotations: dispatchesWork, securitySchemes: SECURITY_SCHEMES.handoffRequiresAuth,
    }),
  operation('orgx_launch_initiative', 'orgx_act', 'Launch OrgX Initiative',
    'Launch an existing initiative after OrgX approval, budget, and readiness checks. May dispatch agents, incur model costs, and interact with connected services.',
    { initiative_id: id.describe('Existing initiative UUID to launch.'), ...project('orgx_act', ['note', 'idempotency_key', 'session_id']) }, {
      fixedArgs: { type: 'initiative', action: 'launch' }, annotations: dispatchesWork, securitySchemes: SECURITY_SCHEMES.handoffRequiresAuth,
      transformArgs: ({ initiative_id, ...args }) => ({ ...args, id: initiative_id }),
    }),
  ...(['pause', 'resume', 'retry', 'cancel'] as const).map((action) => operation(
    `orgx_${action}_work`, 'manage_lifecycle', `${action[0].toUpperCase()}${action.slice(1)} OrgX Work`,
    action === 'pause' || action === 'cancel'
      ? `${action === 'pause' ? 'Pause' : 'Cancel'} a hierarchy node through OrgX lifecycle control, propagating to descendant work and stopping active runs. Does not mark work complete.`
      : `${action === 'retry' ? 'Retry eligible' : 'Resume paused'} work through canonical OrgX recovery, preserving attempt lineage and redispatching where permitted. Can incur costs and connected-service effects.`,
    project('manage_lifecycle', ['level', 'id', 'idempotency_key'], { idempotency_key: retryKey }), {
      fixedArgs: { action }, executionKind: 'stream', annotations: dispatchesWork, securitySchemes: SECURITY_SCHEMES.handoffRequiresAuth,
    })),
  operation('orgx_capture_decision', 'orgx_decide', 'Capture OrgX Decision',
    'Capture decision text, rationale, and context for human review. Returns its authoritative review state. Capturing a decision does not approve it or establish an accepted historical judgment.',
    project('orgx_decide', ['decision', 'title', 'summary', 'context', 'initiative_id', 'workspace_id', 'idempotency_key', 'session_id'], { decision: z.string().min(1) }), {
      fixedArgs: { action: 'remember' }, annotations: appendOnly, securitySchemes: SECURITY_SCHEMES.writeRequiresAuth,
    }),
  operation('orgx_list_pending_decisions', 'orgx_decide', 'List Pending OrgX Decisions',
    'Read pending decisions awaiting human review in the selected workspace or initiative. Does not resolve decisions or dispatch work.',
    project('orgx_decide', ['initiative_id', 'workspace_id', 'session_id']), {
      fixedArgs: { action: 'list_pending' }, annotations: readOnly, securitySchemes: SECURITY_SCHEMES.decisionReadRequiresAuth,
    }),
  operation('orgx_open_decision_review', 'orgx_decide', 'Open OrgX Decision Review',
    'Open the complete human review surface for one pending decision. The person selects the ruling; this operation does not approve, reject, or resume work.',
    { decision_id: id, workspace_id: workspaceId }, {
      annotations: readOnly, securitySchemes: SECURITY_SCHEMES.decisionReadRequiresAuth,
      backendRequest: (args) => ({ method: 'GET', path: query(`/api/v1/workflows/decision-review/${encodeURIComponent(String(args.decision_id))}`, { workspace_id: args.workspace_id, widget_meta: 1 }) }),
    }),
  operation('orgx_attach_artifact', 'orgx_attach', 'Attach OrgX Artifact',
    'Register a named deliverable and provenance on an OrgX work target. A durable artifact URL is required. May trigger automatic evaluation using external model providers and incur model costs. Registered proof awaits review; attaching does not approve or complete work.',
    { ...project('orgx_attach', ['type', 'id', 'name', 'artifact_type', 'description', 'preview_markdown', 'agent_type', 'company_stage', 'business_outcome', 'owner', 'review_date', 'verification', 'idempotency_key', 'session_id'], { type: workType }),
      location: z.union([z.object({ artifact_url: z.string().min(1) }).strict(), z.object({ external_url: z.string().url() }).strict()]).describe('Durable internal or external artifact URL.') }, {
      fixedArgs: { status: 'in_review' }, annotations: { ...appendOnly, openWorldHint: true },
      transformArgs: ({ location, ...args }) => ({ ...args, ...(location as Record<string, unknown>) }),
    }),
  operation('orgx_open_artifact_review', 'review_artifact', 'Open OrgX Artifact Review',
    'Read an artifact review packet and open the review widget. Supply an artifact ID, scope the next pending artifact to an entity, or use the authenticated workspace pending queue.',
    project('review_artifact', ['artifact_id', 'entity_id', 'workspace_id']), { executionKind: 'chatgpt', annotations: readOnly }),
  operation('orgx_request_independent_artifact_review', 'request_independent_artifact_review', 'Check a Draft or Request an OrgX Review',
    'Check a draft against its source now, or queue a review of saved work. To check a draft, send check with the draft and the source text: a separate model reads both once, OrgX confirms every quote, and the riskiest claim comes back in this answer. It needs no saved work and stores nothing. If the person has not given the draft or its source, ask for them first. For work already saved in OrgX, send artifact_id instead: OrgX chooses the evaluator and keeps the assessment. Uses external model providers and may incur model costs. The producing agent cannot choose the score.',
    { ...project('request_independent_artifact_review', ['artifact_id', 'idempotency_key'], { idempotency_key: retryKey }),
      artifact_id: z.string().guid().optional().describe('Saved work to review. Leave out when sending check.'),
      check: z.preprocess(parseJsonText, workCheckSchema.optional()).describe('A draft and what it was made from, to check now. Copy both exactly. Nothing is stored.'),
    }, {
      executionKind: 'client', annotations: { ...appendOnly, openWorldHint: true },
    }),
  operation('orgx_complete_work_with_proof', 'orgx_act', 'Complete OrgX Work With Proof',
    'Register typed proof, verify completion requirements, and apply the allowed work completion transition. May return proof recorded with completion blocked or awaiting review. Verification and human acceptance remain separate facts. For a task whose result is text, numbers or test output, send check before telling the person it is done: OrgX compares the work with its source, with what you said, and with the corrections the person has made before. If a check fails, fix the work and send it again with a new retry key. The initiative card shows the result.',
    { ...project('orgx_act', ['type', 'id', 'artifact', 'verification', 'quality_score', 'note', 'idempotency_key', 'session_id'], {
      type: workType, id: z.string().guid(),
      artifact: completionProofArtifactSchema.optional().describe('Linked proof. Required unless check carries the finished work of a task.'),
      verification: z.array(z.string().trim().min(1).max(2000)).max(30).optional().describe('Verification notes. A client with a cached schema can encode one producer modality_proof as orgx:modality-proof:v1: followed by the same closed JSON envelope; OrgX validates it before recording.'),
      note: z.string().trim().max(4000).optional(),
    }), check: z.preprocess(parseJsonText, workCheckSchema.optional()).describe('Tasks only. The finished work and its source, to be compared. Source text is read once and not stored.'), workspace_id: workspaceId }, {
      fixedArgs: { action: 'complete_with_proof' },
      transformArgs: (args) => {
        const artifact = args.artifact as { description?: string } | undefined;
        if (args.type !== 'task' && isProofRevisionDescription(artifact?.description))
          throw new Error('OrgX proof revision descriptions apply only to tasks.');
        if (args.type !== 'task' && args.check) throw new Error('check applies only to tasks.');
        if (!args.artifact && !args.check) throw new Error('Send artifact, or check with the finished work of a task.');
        return args;
      },
      annotations: { ...modifiesRecords, openWorldHint: true }, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
];

function exactWorkAction(action: string, targets: readonly [string, ...string[]], title: string, description: string, extra: Record<string, z.ZodTypeAny> = {}, toolId = `orgx_${action}_work`): WorkflowToolAdapter {
  return operation(toolId, 'orgx_act', title, description,
    { ...project('orgx_act', workActionFields, { type: z.enum(targets) }), ...extra }, {
      fixedArgs: { action }, annotations: modifiesRecords, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
      backendRequest: (args) => {
        const { type, id, action: _action, session_id, ...body } = bodyArgs(args);
        return { method: 'POST', path: `/api/entities/${encodeURIComponent(String(type))}/${encodeURIComponent(String(id))}/${action}`, body, headers: retryHeaders(args) };
      },
    });
}

/** Individually discoverable compatibility operations, outside the curated default catalog. */
export const EXTENDED_WORKFLOW_TOOL_ADAPTERS: readonly WorkflowToolAdapter[] = [
  operation('orgx_create_and_launch_initiative_hierarchy', 'scaffold_initiative', 'Create and Launch OrgX Initiative Hierarchy',
    'Create a rich hierarchy through the existing compatibility batch path and launch follow-up work. May generate missing hierarchy, publish a live link, incur model costs, and synchronize an explicitly configured external tracker. Preserves objectives, references, dependencies, assignments, and proof profiles until atomic OrgX creation has full parity.',
    legacyScaffoldInput, {
      fixedArgs: { mode: 'launch', launch_after_create: true, response_mode: 'complete' }, executionKind: 'scaffold',
      annotations: dispatchesWork, securitySchemes: SECURITY_SCHEMES.handoffRequiresAuth,
    }),
  operation('orgx_request_plan_critique', 'orgx_plan', 'Request OrgX Plan Critique',
    'Submit a markdown draft for OrgX critique and update the planning session. May invoke an external model and incur costs. Does not dispatch executable work.',
    project('orgx_plan', ['session_id', 'plan_content', 'idempotency_key'], { session_id: id, plan_content: z.string().min(1) }), {
      fixedArgs: { action: 'improve' }, annotations: { ...modifiesRecords, openWorldHint: true }, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
  operation('orgx_record_plan_edit', 'orgx_plan', 'Record OrgX Plan Edit Summary',
    'Append a change or feedback summary to the durable plan history. This records guidance only; it does not replace the markdown content or complete the plan.',
    project('orgx_plan', ['session_id', 'edit_summary', 'idempotency_key'], { session_id: id, edit_summary: z.string().min(1) }), {
      fixedArgs: { action: 'record_edit' }, annotations: appendOnly, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
  operation('orgx_check_agent_delegation', 'orgx_spawn', 'Check OrgX Agent Delegation',
    'Read delegation eligibility, quality gates, and rate-limit context for a specialist. Does not dispatch work or consume a dispatch allowance.',
    project('orgx_spawn', ['agent_type', 'task_id', 'title', 'instructions', 'workspace_id'], { agent_type: id }), {
      fixedArgs: { action: 'guard' }, annotations: readOnly, securitySchemes: SECURITY_SCHEMES.agentReadRequiresAuth,
    }),
  operation('orgx_classify_agent_task', 'orgx_spawn', 'Classify OrgX Agent Task',
    'Read complexity classification and model routing for a proposed task. Does not create or dispatch work.',
    project('orgx_spawn', ['title', 'instructions', 'agent_type', 'model_tier', 'provider', 'budget_mode', 'max_cost_usd'], { title: createTitle }), {
      fixedArgs: { action: 'classify' }, annotations: readOnly, securitySchemes: SECURITY_SCHEMES.agentReadRequiresAuth,
    }),
  operation('orgx_create_and_start_agent_task', 'orgx_spawn', 'Create and Start OrgX Agent Task',
    'Create an ad hoc delegated task and dispatch it in one compatibility operation. Can incur costs and interact with connected services under the declared constraints. Prefer separate creation and dispatch for reviewed work.',
    project('orgx_spawn', ['title', ...dispatchFields.filter((field) => field !== 'task_id')], { title: createTitle, instructions: z.string().min(1) }), {
      fixedArgs: { action: 'spawn' }, annotations: dispatchesWork, securitySchemes: SECURITY_SCHEMES.agentRequiresAuth,
    }),
  operation('orgx_create_decision', 'orgx_decide', 'Create Named OrgX Decision',
    'Create a named decision with its text and rationale for human review. Does not approve the decision.',
    project('orgx_decide', ['title', 'decision', 'summary', 'context', 'initiative_id', 'workspace_id', 'idempotency_key', 'session_id'], { title: createTitle, decision: z.string().min(1) }), {
      fixedArgs: { action: 'create' }, annotations: appendOnly, securitySchemes: SECURITY_SCHEMES.writeRequiresAuth,
    }),
  operation('orgx_open_decision_approval_review', 'orgx_decide', 'Open OrgX Decision Approval Review',
    'Open human review for a decision with an approval intent. Does not submit an approval, save a rationale, or resume work. The person makes the final choice in the review surface.',
    project('orgx_decide', ['decision_id', 'workspace_id', 'session_id'], { decision_id: id }), {
      fixedArgs: { action: 'approve' }, annotations: readOnly, securitySchemes: SECURITY_SCHEMES.writeRequiresAuth,
    }),
  operation('orgx_open_decision_rejection_review', 'orgx_decide', 'Open OrgX Decision Rejection Review',
    'Open human review with a rejection intent. A reason is required by the compatibility gate but is not persisted or submitted. The person enters the final rationale and makes the ruling in the review surface.',
    project('orgx_decide', ['decision_id', 'reason', 'workspace_id', 'session_id'], { decision_id: id, reason: z.string().min(1) }), {
      fixedArgs: { action: 'reject' }, annotations: readOnly, securitySchemes: SECURITY_SCHEMES.writeRequiresAuth,
    }),
  exactWorkAction('start', ['milestone', 'workstream', 'task'], 'Start OrgX Work', 'Start an existing task, milestone, or workstream using its exact supported state transition. Does not launch an initiative.'),
  exactWorkAction('complete', ['initiative', 'workstream', 'milestone', 'task', 'objective'], 'Complete OrgX Entity', 'Apply the supported entity completion transition after OrgX completion gates. Does not attach new proof or supply human approval. Ledger command completion uses the separate orgx_complete_work runtime contract.', {}, 'orgx_complete_entity'),
  exactWorkAction('archive', ['initiative', 'objective', 'playbook'], 'Archive OrgX Work', 'Archive an existing initiative, objective, or playbook through its exact supported transition.'),
  exactWorkAction('block', ['task', 'workstream'], 'Block OrgX Work', 'Mark a task or workstream blocked and retain its audit rationale.', { note: z.string().min(1) }),
  exactWorkAction('unblock', ['task'], 'Unblock OrgX Work', 'Clear the supported blocked state of a task after its blocker is resolved.'),
  exactWorkAction('reopen', ['task'], 'Reopen OrgX Work', 'Reopen a completed task through OrgX lifecycle validation.'),
  exactWorkAction('flag_risk', ['milestone'], 'Flag OrgX Milestone Risk', 'Flag a milestone at risk with an audit rationale. Does not pause active runs.', { note: z.string().min(1) }),
  exactWorkAction('activate', ['playbook'], 'Activate OrgX Playbook', 'Activate a playbook through the exact supported playbook transition.'),
  exactWorkAction('reassign_streams', ['initiative'], 'Reassign OrgX Initiative Workstreams', 'Recompute or apply supported workstream agent assignments within an initiative through OrgX policy.'),
  exactWorkAction('ship_batch', ['milestone'], 'Ship OrgX Milestone Task Batch', 'Complete eligible milestone tasks using a shared typed proof artifact and OrgX proof-chain checks.', { artifact: proofArtifactSchema, verification: z.array(z.string()).optional(), quality_score: z.number().min(0).max(5).optional() }),
  exactWorkAction('delete', ['workspace', 'initiative', 'workstream', 'milestone', 'task', 'objective', 'playbook'], 'Permanently Delete OrgX Work', 'Permanently delete an authorized work record. Intended for an explicit administrative profile; dependent-record rules remain enforced by OrgX.', { note: z.string().min(1) }),
  operation('orgx_validate_studio_content', 'orgx_act', 'Validate OrgX Studio Video Specification',
    'Check the required template and structured content of one studio video specification before rendering. Returns the OrgX validation result.',
    { id, spec: z.object({ template: z.string().min(1), version: z.string().optional(), title: z.string().optional(), content: z.record(z.string(), jsonValueSchema), aspectRatio: z.enum(['9:16', '16:9', '1:1', '4:5']).optional(), metadata: contentMetadataSchema.optional() }).strict(), note: z.string().optional() }, {
      fixedArgs: { type: 'studio_content', action: 'validate' }, annotations: { ...readOnly, idempotentHint: true }, securitySchemes: SECURITY_SCHEMES.entityWriteRequiresAuth,
    }),
];

export const WORKFLOW_TOOL_IDS = WORKFLOW_TOOL_ADAPTERS.map((tool) => tool.id);
export const EXTENDED_WORKFLOW_TOOL_IDS = EXTENDED_WORKFLOW_TOOL_ADAPTERS.map((tool) => tool.id);

const workflowApiMetaSchema = z.object({
  apiVersion: z.literal('1'), workspaceId: z.string(), created: z.boolean().optional(), duplicate: z.boolean().optional(),
}).strict();
const workflowPlanResultSchema = z.object({
  id: z.string(), session_id: z.string(), uuid: z.string(), uri: z.string(),
  accepted_id_forms: z.array(z.string()), plan_version: z.number().int().positive(),
  plan_ref: z.object({ type: z.literal('plan_session'), id: z.string(), workspace_id: z.string(), version: z.number().int().positive() }).strict(),
  title: z.string(), feature_name: z.string().nullable(), current_plan: z.string(), status: z.string(), updated_at: z.string(),
  edit_record: z.union([
    z.object({ status: z.literal('not_requested') }).strict(),
    z.object({ status: z.literal('recorded'), id: z.string() }).strict(),
    z.object({ status: z.literal('failed'), message: z.string() }).strict(),
  ]).optional(),
}).strict();
const responsibilityPreviewSchema = z.object({ status: z.string() }).catchall(jsonValueSchema);
const planEnvelopeSchema = z.object({
  data: workflowPlanResultSchema.extend({ responsibility_preview: responsibilityPreviewSchema.optional() }),
  meta: workflowApiMetaSchema,
}).strict();
/** "Read my current plan" on an account that has none yet is an answer, not an error. */
const noActivePlanSchema = z.object({
  status: z.literal('none'), current_plan: z.null(), next_action: z.string(),
}).strict();
const readPlanEnvelopeSchema = z.object({
  data: z.union([workflowPlanResultSchema, noActivePlanSchema]),
  meta: workflowApiMetaSchema,
}).strict();

/**
 * Direct services return their own versioned envelope. Do not pretend they are
 * the legacy router payload solely because they reuse its widget template.
 * Root registration applies the normal error-compatible transport wrapper.
 */
export const WORKFLOW_OUTPUT_SCHEMAS: Readonly<Record<string, z.ZodObject>> = {
  orgx_start_plan: planEnvelopeSchema,
  orgx_read_plan: readPlanEnvelopeSchema,
  orgx_save_plan: planEnvelopeSchema,
  orgx_complete_plan: z.object({
    data: workflowPlanResultSchema.extend({
      status: z.literal('completed'),
      partial: z.boolean().optional(),
      context_attachments: z.object({
        requested: z.number().int().nonnegative(), attached_count: z.number().int().nonnegative(), skipped_count: z.number().int().nonnegative(),
        errors: z.array(z.object({ entity_type: workType, entity_id: z.string(), error: z.string() }).strict()),
      }).strict().optional(),
      responsibility: responsibilityPreviewSchema.optional(),
    }),
    meta: workflowApiMetaSchema,
  }).strict(),
  orgx_get_workspace_context: z.object({
    data: z.object({
      workspace: z.object({ id: z.string(), name: z.string().optional() }).catchall(jsonValueSchema),
      initiative: z.object({ id: z.string() }).catchall(jsonValueSchema).nullable().optional(),
      capabilities: z.record(z.string(), jsonValueSchema).optional(),
      references: z.array(z.object({ type: z.string(), id: z.string() }).catchall(jsonValueSchema)).optional(),
    }).catchall(jsonValueSchema),
    meta: workflowApiMetaSchema,
  }).strict(),
  orgx_open_decision_review: z.object({
    data: z.object({
      decision_id: z.string(), decision: z.object({ id: z.string() }).catchall(jsonValueSchema),
      review_url: z.string(), requires_human_review: z.literal(true),
    }).catchall(jsonValueSchema),
    meta: workflowApiMetaSchema,
  }).strict(),
  orgx_validate_initiative_plan: z.object({
    data: z.object({
      valid: z.boolean(), plan_digest: z.string(), findings: z.array(jsonValueSchema).optional(),
    }).catchall(jsonValueSchema),
    meta: workflowApiMetaSchema,
  }).strict(),
  orgx_create_initiative_hierarchy: z.object({
    data: z.object({
      initiativeId: z.string(), receiptId: z.string(), eventId: z.string(), aggregateVersion: z.number(),
      eventHash: z.string(), duplicate: z.boolean(), initiative: z.record(z.string(), jsonValueSchema),
      created: z.object({
        workstreams: z.number(), milestones: z.number(), tasks: z.number(), dependency_edges: z.number(), agents_assigned: z.number(),
      }).strict(),
      next_task: nextTaskSchema.optional(), number: numberStepSchema.optional(),
    }).strict(),
    meta: workflowApiMetaSchema,
  }).strict(),
};

export function getWorkflowToolContract(toolId: string): WorkflowToolAdapter | undefined {
  return [...WORKFLOW_TOOL_ADAPTERS, ...EXTENDED_WORKFLOW_TOOL_ADAPTERS].find((tool) => tool.id === toolId);
}

/** Scope discovery is permissive by domain; invocation checks the fixed operation. */
export function resolveWorkflowInvocationSecuritySchemes(toolId: string, args: Record<string, unknown>): ToolSecuritySchemes | undefined {
  const tool = getWorkflowToolContract(toolId);
  if (!tool) return undefined;
  const canonicalArgs = tool.toCanonicalArgs(args);
  if (toolId === 'orgx_get_operation_status') {
    return canonicalArgs.kind === 'decision' ? SECURITY_SCHEMES.decisionReadRequiresAuth
      : canonicalArgs.kind === 'run' ? SECURITY_SCHEMES.agentReadRequiresAuth
        : canonicalArgs.kind === 'command' ? SECURITY_SCHEMES.entityReadRequiresAuth
          : SECURITY_SCHEMES.allReadRequiresAuth;
  }
  // A dispatch preview reads agent routing as well as the initiative.
  if (toolId === 'orgx_check_execution_readiness' && isDispatchTarget(args.target)) {
    return [{ type: 'oauth2', scopes: ['initiatives:read', 'agents:read'] }];
  }
  // Direct OrgX services have their own exact advertised scope. Resolving
  // their presentation identity as a legacy router would widen it incorrectly.
  if (tool.backendRequest) return tool.securitySchemes;
  return resolveContractToolInvocationSecuritySchemes(tool.canonicalToolId, canonicalArgs, tool.securitySchemes);
}
