function asNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

function pickRecordString(
  record: Record<string, unknown>,
  keys: string[]
): string | null {
  for (const key of keys) {
    const value = asNonEmptyString(record[key]);
    if (value) return value;
  }
  return null;
}

const AGENT_ID_TO_NAME: Record<string, string> = {
  'product-agent': 'Pace',
  'product-onboarding': 'Pace',
  'engineering-agent': 'Eli',
  'marketing-agent': 'Mark',
  'sales-agent': 'Sage',
  'operations-agent': 'Orion',
  'design-agent': 'Dana',
  'orchestrator-agent': 'Xandy',
  'chatgpt-app': 'OrgX ChatGPT App',
};

const AGENT_KEYWORDS: Array<{ match: string[]; domain: string }> = [
  { match: ['product', 'pace'], domain: 'Product' },
  { match: ['engineer', 'engineering', 'eli'], domain: 'Engineering' },
  { match: ['market', 'marketing', 'mark'], domain: 'Marketing' },
  { match: ['sale', 'sales', 'sage'], domain: 'Sales' },
  { match: ['design', 'dana'], domain: 'Design' },
  { match: ['oper', 'operations', 'orion'], domain: 'Operations' },
  { match: ['orchestr', 'xandy'], domain: 'Orchestrator' },
];

export function inferAgentDomain(values: Array<unknown>): string | null {
  const source = values
    .map((value) => asNonEmptyString(value))
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (!source) return null;

  for (const candidate of AGENT_KEYWORDS) {
    if (candidate.match.some((token) => source.includes(token))) {
      return candidate.domain;
    }
  }

  return null;
}

export function inferAgentName(values: Array<unknown>): string | null {
  for (const value of values) {
    const key = asNonEmptyString(value);
    if (!key) continue;
    const mapped = AGENT_ID_TO_NAME[key];
    if (mapped) return mapped;
  }
  return null;
}

type DispatchSessionContext = {
  workspaceId?: string;
  workspaceName?: string;
};

type LookupEntity = (
  type: string,
  id: string
) => Promise<Record<string, unknown> | null>;

export async function normalizeAgentDispatchPayload(params: {
  toolId: string;
  args: Record<string, unknown>;
  data: Record<string, unknown>;
  sessionContext?: DispatchSessionContext | null;
  lookupEntity?: LookupEntity;
}): Promise<Record<string, unknown>> {
  if (
    params.toolId !== 'spawn_agent_task' &&
    params.toolId !== 'handoff_task'
  ) {
    return params.data;
  }

  const next = { ...params.data };
  const lookupEntity = params.lookupEntity;
  const sessionContext = params.sessionContext ?? {};

  const agentId =
    pickRecordString(next, [
      'agent_id',
      'assigned_agent_id',
      'target_agent_id',
      'to_agent_id',
    ]) ??
    pickRecordString(params.args, [
      'agent',
      'agent_id',
      'assigned_agent_id',
      'target_agent_id',
      'to_agent_id',
    ]) ??
    asNonEmptyString(next.agent);
  const agentName =
    pickRecordString(next, [
      'agent_name',
      'assigned_agent_name',
      'target_agent_name',
    ]) ??
    inferAgentName([
      agentId,
      pickRecordString(params.args, ['agent', 'agent_name']),
      pickRecordString(next, ['agent', 'target_agent']),
    ]);
  const domain =
    pickRecordString(next, ['domain', 'agent_domain']) ??
    inferAgentDomain([
      next.domain,
      next.agent_domain,
      next.agent_name,
      next.agent_id,
      params.args.agent,
      params.args.agent_id,
      params.args.target_agent_id,
      next.agent,
    ]);

  if (agentId && !pickRecordString(next, ['agent_id'])) {
    next.agent_id = agentId;
  }
  if (agentName && !pickRecordString(next, ['agent_name'])) {
    next.agent_name = agentName;
  }
  if (domain && !pickRecordString(next, ['domain'])) {
    next.domain = domain;
  }

  let workspaceId =
    pickRecordString(next, [
      'workspace_id',
      'command_center_id',
      'workspaceId',
      'commandCenterId',
    ]) ??
    pickRecordString(params.args, [
      'workspace_id',
      'command_center_id',
      'workspaceId',
      'commandCenterId',
    ]);
  let workspaceName =
    pickRecordString(next, [
      'workspace_name',
      'command_center_name',
      'workspaceName',
      'commandCenterName',
    ]) ??
    pickRecordString(params.args, [
      'workspace_name',
      'command_center_name',
      'workspaceName',
      'commandCenterName',
    ]);
  let initiativeId =
    pickRecordString(next, ['initiative_id']) ??
    pickRecordString(params.args, ['initiative_id']);

  const taskId =
    pickRecordString(next, ['task_id']) ?? pickRecordString(params.args, ['task_id']);

  // The card is named after the task, never after the brief sent to the agent.
  if (taskId && lookupEntity && (!workspaceId || !pickRecordString(next, ['task_title']))) {
    const task = await lookupEntity('task', taskId);
    if (task) {
      const taskTitle = pickRecordString(task, ['title', 'name']);
      if (taskTitle && !pickRecordString(next, ['task_title'])) next.task_title = taskTitle;
      workspaceId = workspaceId ?? pickRecordString(task, ['workspace_id', 'command_center_id']);
      workspaceName =
        workspaceName ??
        pickRecordString(task, ['workspace_name', 'command_center_name']);
      initiativeId = initiativeId ?? pickRecordString(task, ['initiative_id']);
    }
  }

  if ((!workspaceId || !workspaceName) && initiativeId && lookupEntity) {
    const initiative = await lookupEntity('initiative', initiativeId);
    if (initiative) {
      workspaceId =
        workspaceId ??
        pickRecordString(initiative, ['workspace_id', 'command_center_id']);
      workspaceName =
        workspaceName ??
        pickRecordString(initiative, ['workspace_name', 'command_center_name']);
      if (!pickRecordString(next, ['initiative_name'])) {
        const initiativeName = pickRecordString(initiative, ['name', 'title']);
        if (initiativeName) {
          next.initiative_name = initiativeName;
        }
      }
    }
  }

  if (
    !workspaceId &&
    sessionContext.workspaceId &&
    (!initiativeId || initiativeId === pickRecordString(next, ['initiative_id']))
  ) {
    workspaceId = sessionContext.workspaceId;
  }

  if (!workspaceName && workspaceId && lookupEntity) {
    // Migration 20260421000000 renamed command_center → workspace. Try the
    // canonical name first; fall back to the legacy alias so older upstream
    // API deployments still resolve during the rollout window.
    let workspace = await lookupEntity('workspace', workspaceId);
    if (!workspace) {
      workspace = await lookupEntity('command_center', workspaceId);
    }
    workspaceName = workspace
      ? pickRecordString(workspace, ['name', 'title'])
      : null;
  }

  if (
    !workspaceName &&
    workspaceId &&
    sessionContext.workspaceId === workspaceId &&
    sessionContext.workspaceName
  ) {
    workspaceName = sessionContext.workspaceName;
  }

  if (!workspaceName && !workspaceId && sessionContext.workspaceName) {
    workspaceName = sessionContext.workspaceName;
    workspaceId = sessionContext.workspaceId ?? workspaceId;
  }

  if (workspaceId && !pickRecordString(next, ['workspace_id'])) {
    next.workspace_id = workspaceId;
  }
  if (workspaceId && !pickRecordString(next, ['command_center_id'])) {
    next.command_center_id = workspaceId;
  }
  if (workspaceName && !pickRecordString(next, ['workspace_name'])) {
    next.workspace_name = workspaceName;
  }

  return next;
}
