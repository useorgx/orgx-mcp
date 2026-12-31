import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AUTHORIZATION_PRESETS } from '../src/authorizationPolicy';
import { createEmptyMcpActivationState } from '../src/mcpActivationTracker';
import { OrgXApiError } from '../src/orgxApi';
import { attachRequestToolProfile } from '../src/requestToolProfile';
import { handleMcpRequest } from '../src/mcpTransport';
import * as sessionContractLookup from '../src/requestSessionToolContract';
import { SESSION_TOOL_CONTRACT_KEY } from '../src/sessionToolContract';
import { createEmptySessionToolStats } from '../src/sessionSummary';
import { INFORMATIONAL_SURFACE } from '../src/toolProfiles';
import { createEmptyMcpSessionReentryState } from '../src/welcomeBackContext';
import {
  buildControllerStatusEnvelope,
  CONTROLLER_RECEIPT_ID,
  CONTROLLER_RUN_ID,
} from './fixtures/controllerStatus';

const apiMocks = vi.hoisted(() => ({
  callOrgxApiJson: vi.fn(),
  callOrgxApiRaw: vi.fn(),
  fetchContextPack: vi.fn(),
  fetchContextCapsule: vi.fn(),
  captureWorkerPosthogEvent: vi.fn(),
}));

vi.mock('agents/mcp', () => ({
  McpAgent: class McpAgent {
    async getInitializeRequest() { return (this as any).ctx.storage.get('initializeRequest'); }
    async updateProps(props: unknown) {
      await (this as any).ctx.storage.put('props', props ?? {});
      (this as any).props = props;
    }
    static serve() {
      return { fetch: vi.fn(async () => new Response(null, { status: 501 })) };
    }

    static serveSSE() {
      return { fetch: vi.fn(async () => new Response(null, { status: 501 })) };
    }
  },
}));

vi.mock('../src/oauth', () => ({ OAuthState: class OAuthState {} }));

vi.mock('@sentry/cloudflare', () => ({
  captureException: vi.fn(),
  wrapMcpServerWithSentry: <T>(server: T) => server,
  withSentry: <T>(_options: unknown, worker: T) => worker,
}));

vi.mock('@cloudflare/workers-oauth-provider', () => ({
  default: class OAuthProvider {
    async fetch() {
      return new Response(null, { status: 501 });
    }
  },
}));

vi.mock('../src/orgxApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/orgxApi')>();
  return {
    ...actual,
    callOrgxApiJson: apiMocks.callOrgxApiJson,
    callOrgxApiRaw: apiMocks.callOrgxApiRaw,
  };
});

vi.mock('../src/contextPack', () => ({
  fetchContextPack: apiMocks.fetchContextPack,
  fetchContextCapsule: apiMocks.fetchContextCapsule,
}));

vi.mock('../src/posthogTelemetry', () => ({
  captureWorkerPosthogEvent: apiMocks.captureWorkerPosthogEvent,
  resolveAnonymousDistinctId: () => 'oauth-runtime-test',
}));

const USER_ID = 'oauth-user';
const ORGX_USER_ID = '33333333-3333-4333-8333-333333333333';
const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const INITIATIVE_ID = '22222222-2222-4222-8222-222222222222';

function successfulApiResponse(path: string, init?: RequestInit): Response {
  if (path.startsWith('/api/initiatives/')) {
    return Response.json({
      id: INITIATIVE_ID,
      title: 'OAuth-scoped initiative',
      status: 'active',
    });
  }
  if (path === '/api/entities') {
    return Response.json({
      type: 'decision',
      data: { id: 'decision-1', title: 'Scoped decision' },
    });
  }
  if (path === '/api/v1/decisions') {
    return Response.json({ decision: {
      id: '55555555-5555-4555-8555-555555555555',
      title: 'Use decision scope', status: 'pending',
    } });
  }
  if (path === '/api/v1/expectations') {
    return Response.json({
      expectation: {
        id: '44444444-4444-4444-8444-444444444444',
        workspace_id: WORKSPACE_ID,
        state: 'pending',
      },
      replayed: false,
    });
  }
  if (path === '/api/tools/execute') {
    const request = JSON.parse(String(init?.body ?? '{}')) as {
      tool_id?: string;
      args?: { task_id?: string };
    };
    const isDelegation =
      request.tool_id === 'spawn_agent_task' ||
      request.tool_id === 'handoff_task';
    return Response.json({
      ok: true,
      data: isDelegation
        ? {
            delegation_contract: 'durable_delegation_v2',
            task_id: request.args?.task_id ?? 'task-created-by-delegation',
            run_id: 'run-created-by-delegation',
            job_id: 'job-created-by-delegation',
            dispatch_receipt: {
              dispatch: 'inline_claimed',
              jobStatus: 'running',
            },
          }
        : request.tool_id === 'get_pending_decisions'
        ? { decisions: [] }
        : { results: [] },
    });
  }
  return Response.json({ ok: true, data: {} });
}

type HarnessOptions = {
  scope: string;
  profile?: string;
  authSource?: string;
  negotiateProfile?: boolean;
};

async function createHarness(options: HarnessOptions) {
  const { OrgXMcp } = await import('../src/index');
  const worker = Object.create(OrgXMcp.prototype) as Record<string, any>;
  const props: Record<string, unknown> = {
    userId: USER_ID,
    orgxUserId: ORGX_USER_ID,
    email: 'oauth-user@example.com',
    scope: options.scope,
    workspace_id: WORKSPACE_ID,
    ...(options.authSource ? { authSource: options.authSource } : {}),
  };

  if (options.negotiateProfile) {
    const requestContext = { props };
    attachRequestToolProfile(
      new Request(
        `https://mcp.useorgx.test/mcp?profile=${encodeURIComponent(
          options.profile ?? 'v2'
        )}`
      ),
      requestContext
    );
    worker.props = requestContext.props;
  } else {
    worker.props = { ...props, profile: options.profile ?? 'v2' };
  }

  worker.ctx = {
    id: { toString: () => 'oauth-runtime-session' },
    storage: {
      get: vi.fn(async () => undefined),
      put: vi.fn(async () => undefined),
      sql: { exec: vi.fn(() => []) },
    },
    waitUntil: vi.fn((promise: Promise<unknown>) => promise),
  };
  worker.env = {
    ORGX_API_URL: 'https://api.useorgx.test',
    ORGX_WEB_URL: 'https://useorgx.test',
    MCP_SERVER_URL: 'https://mcp.useorgx.test',
    MCP_JWT_SECRET: 'test-only-secret',
    OAUTH_KV: {
      get: vi.fn(async () => null),
      put: vi.fn(async () => undefined),
    },
  };
  worker.sessionContext = {};
  worker.sessionAuth = {};
  worker.sessionSqlInitialized = false;
  worker.mcpActivationState = createEmptyMcpActivationState();
  worker.mcpSessionReentryState = createEmptyMcpSessionReentryState();
  worker.sessionToolStats = createEmptySessionToolStats();
  worker.sessionFlushScheduleId = null;
  worker.sessionToolObservationInstalled = false;
  worker.schedule = vi.fn(async () => undefined);
  worker.observeSessionToolCall = vi.fn();
  worker._isNewSession = false;
  worker.widgetDebugEvents = [];
  worker.toolResultGuidanceInstalled = false;

  worker.fetchEntityRecord = vi.fn(async (type: string, id: string) => ({
    id,
    type,
    title: `Scoped ${type}`,
  }));
  worker.fetchEntityCollectionPage = vi.fn(async (params: { type: string }) => ({
    records: [{ id: `${params.type}-1`, type: params.type, title: 'Scoped result' }],
    pagination: {
      has_more: false,
      next_cursor: null,
      limit: 10,
      offset: 0,
    },
  }));
  worker.fetchEntityCollection = vi.fn(async () => []);
  worker.fetchBroadOrgxSearch = vi.fn(async () => ({ records: [], coverage: {} }));
  worker.executePlanSessionTool = vi.fn(async () => ({
    content: [{ type: 'text', text: 'Plan action accepted' }],
    structuredContent: { ok: true },
  }));

  apiMocks.callOrgxApiJson.mockImplementation(
    async (_env: unknown, path: string, init?: RequestInit) =>
      successfulApiResponse(path, init)
  );
  apiMocks.fetchContextPack.mockResolvedValue({
    entity: { id: INITIATIVE_ID, type: 'initiative' },
    related: [],
  });
  apiMocks.fetchContextCapsule.mockResolvedValue({
    schema_version: 'orgx.context-capsule/v1',
    capsule_id: 'capsule_workspace',
  });

  await worker._doInit();

  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  const client = new Client({
    name: 'orgx-oauth-runtime-enforcement-test',
    version: '1.0.0',
  });
  await worker.server.connect(serverTransport);
  await client.connect(clientTransport);

  return { client, server: worker.server, worker };
}

async function closeHarness(harness: Awaited<ReturnType<typeof createHarness>>) {
  await Promise.allSettled([harness.client.close(), harness.server.close()]);
}

function errorCode(result: Awaited<ReturnType<Client['callTool']>>): unknown {
  return (result.structuredContent as { error?: { code?: string } } | undefined)
    ?.error?.code;
}

afterEach(() => {
  vi.restoreAllMocks();
  apiMocks.callOrgxApiJson.mockReset();
  apiMocks.callOrgxApiRaw.mockReset();
  apiMocks.fetchContextPack.mockReset();
  apiMocks.fetchContextCapsule.mockReset();
  apiMocks.captureWorkerPosthogEvent.mockReset();
});

describe('OAuth scope enforcement through the live MCP registry', () => {
  it.each([
    { name: 'OAuth permission narrowing', previous: { scope: 'initiatives:read initiatives:write' }, incoming: { scope: 'initiatives:read' } },
    { name: 'run tool-grant narrowing', previous: { scope: 'mcp:run', authSource: 'run_token' }, incoming: { scope: 'mcp:run', authSource: 'run_token', scopes: ['orgx_search'] } },
    { name: 'run identity replacement', previous: { scope: 'mcp:run', authSource: 'run_token', runId: 'first-run' }, incoming: { scope: 'mcp:run', authSource: 'run_token', runId: 'second-run' } },
    { name: 'run-to-OAuth grant replacement', previous: { scope: 'mcp:run', authSource: 'run_token' }, incoming: { scope: 'initiatives:read' } },
  ].flatMap((scenario) => [{ ...scenario, nativeSse: false }, { ...scenario, nativeSse: true }]))('rejects $name before dispatch into a warm DO with cached props (native SSE: $nativeSse)', async ({ previous, incoming, nativeSse }) => {
    const harness = await createHarness({ scope: previous.scope, profile: 'chatgpt', authSource: previous.authSource });
    const cachedProps = { ...harness.worker.props, ...previous };
    harness.worker.props = cachedProps;
    const persisted = new Map<string, unknown>([
      ['props', cachedProps], ...(!nativeSse ? [['initializeRequest', { method: 'initialize' }] as [string, unknown]] : []),
      [SESSION_TOOL_CONTRACT_KEY, { profile: 'chatgpt', contract_version: 'orgx-mcp-operations/1' }],
    ]);
    harness.worker.ctx.storage.get = vi.fn(async (key: string) => persisted.get(key));
    const lookup = sessionContractLookup.resolveRequestSessionToolContract;
    vi.spyOn(sessionContractLookup, 'resolveRequestSessionToolContract').mockImplementation((request, env, props) =>
      lookup(request, env, props, async () => harness.worker));
    const handler = { fetch: vi.fn(async () => Response.json({ committed: true })) };
    apiMocks.callOrgxApiJson.mockClear();
    try {
      const response = await handleMcpRequest(new Request(nativeSse ? 'http://localhost/sse/message?sessionId=warm-session' : 'http://localhost/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', ...(!nativeSse ? { 'mcp-session-id': 'warm-session' } : {}) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'orgx_create_task', arguments: { title: 'Must not create task' } } }),
      }), { MCP_OBJECT: {} }, { props: { userId: USER_ID, profile: 'chatgpt', ...incoming }, waitUntil: vi.fn() } as any,
      handler, async () => ({ userId: USER_ID, scope: incoming.scope }));
      expect(response.status).toBe(409);
      expect(handler.fetch).not.toHaveBeenCalled();
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
      expect(harness.worker.props).toBe(cachedProps);
    } finally { await closeHarness(harness); }
  });

  it('rejects removed generic write and approval names without reaching OrgX', async () => {
    const harness = await createHarness({ scope: AUTHORIZATION_PRESETS.operate.scopes.join(' '), profile: 'chatgpt' });
    try {
      for (const name of ['orgx_write', 'orgx_act', 'manage_lifecycle', 'orgx_plan', 'orgx_spawn', 'orgx_decide', 'approve_decision', 'reject_decision', 'approve_agent_work']) {
        apiMocks.callOrgxApiJson.mockClear();
        const result = await harness.client.callTool({ name, arguments: { action: 'approve', operation: 'create', type: 'task', title: 'Must not mutate', id: INITIATIVE_ID } });
        expect(result.isError, name).toBe(true);
        expect(apiMocks.callOrgxApiJson, name).not.toHaveBeenCalled();
      }
    } finally { await closeHarness(harness); }
  });

  it('checks the current OAuth grant at invocation before a previously registered write executes', async () => {
    const harness = await createHarness({ scope: AUTHORIZATION_PRESETS.operate.scopes.join(' '), profile: 'chatgpt' });
    try {
      harness.worker.props = { ...harness.worker.props, scope: AUTHORIZATION_PRESETS.read.scopes.join(' ') };
      apiMocks.callOrgxApiJson.mockClear();
      const result = await harness.client.callTool({ name: 'orgx_capture_decision', arguments: { decision: 'Must not create decision' } });
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe('insufficient_scope');
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally { await closeHarness(harness); }
  });

  it('reads exact controller status through the explicit legacy registry and forwards workspace plus actor identity', async () => {
    const controllerEnvelope = buildControllerStatusEnvelope();
    const expectedPath =
      `/api/v1/controllers/growth?workspace_id=${WORKSPACE_ID}` +
      '&protocol_version=orgx.controller.v1';
    const harness = await createHarness({
      scope: 'decisions:read initiatives:read', profile: 'legacy',
    });
    try {
      apiMocks.callOrgxApiJson.mockImplementation(
        async (_env: unknown, path: string) => {
          if (path === expectedPath) {
            return Response.json(controllerEnvelope);
          }
          return successfulApiResponse(path);
        }
      );

      const listedNames = (await harness.client.listTools()).tools.map(
        (tool) => tool.name
      );
      expect(listedNames).toContain('orgx_controller_status');

      const result = await harness.client.callTool({
        name: 'orgx_controller_status',
        arguments: { workspace_id: WORKSPACE_ID, domain: 'growth' },
      });

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toEqual(controllerEnvelope);
      expect(result.structuredContent).toHaveProperty(
        'meta.workspaceId',
        WORKSPACE_ID
      );
      expect(result.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'text',
            text: expect.stringMatching(
              new RegExp(
                `${CONTROLLER_RUN_ID}.*proposal.*growth-allocation-pressure.*${CONTROLLER_RECEIPT_ID}.*Projection cursor: 42`,
                's'
              )
            ),
          }),
        ])
      );

      const controllerCall = apiMocks.callOrgxApiJson.mock.calls.find(
        ([, path]) => path === expectedPath
      );
      expect(controllerCall?.[2]).toBeUndefined();
      expect(controllerCall?.[3]).toEqual({
        userId: USER_ID,
        userEmail: 'oauth-user@example.com',
        orgxUserId: ORGX_USER_ID,
        clientName: 'orgx-oauth-runtime-enforcement-test',
      });
    } finally {
      await closeHarness(harness);
    }
    // First test in the file: it pays the cold import of the whole worker,
    // which sat just under the 5 s default and now crosses it.
  }, 20000);

  it('preserves an upstream workspace refusal as a read error', async () => {
    const inaccessibleWorkspaceId =
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const expectedPath =
      `/api/v1/controllers/growth?workspace_id=${inaccessibleWorkspaceId}` +
      '&protocol_version=orgx.controller.v1';
    const harness = await createHarness({
      scope: 'decisions:read initiatives:read', profile: 'legacy',
    });
    try {
      apiMocks.callOrgxApiJson.mockRejectedValueOnce(
        new OrgXApiError(
          'Controller is not in the caller workspace',
          'upstream returned 404',
          404
        )
      );

      const result = await harness.client.callTool({
        name: 'orgx_controller_status',
        arguments: {
          workspace_id: inaccessibleWorkspaceId,
          domain: 'growth',
        },
      });

      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe('entity_not_found');
      expect(result.structuredContent).toMatchObject({
        error: { status: 404 },
      });
      expect(apiMocks.callOrgxApiJson).toHaveBeenCalledWith(
        expect.anything(),
        expectedPath,
        undefined,
        {
          userId: USER_ID,
          userEmail: 'oauth-user@example.com',
          orgxUserId: ORGX_USER_ID,
          clientName: 'orgx-oauth-runtime-enforcement-test',
        }
      );
    } finally {
      await closeHarness(harness);
    }
  });

  it('rejects a controller envelope for a different workspace', async () => {
    const controllerEnvelope = buildControllerStatusEnvelope();
    controllerEnvelope.meta.workspaceId =
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const harness = await createHarness({
      scope: 'decisions:read initiatives:read', profile: 'legacy',
    });
    try {
      apiMocks.callOrgxApiJson.mockResolvedValueOnce(
        Response.json(controllerEnvelope)
      );

      const result = await harness.client.callTool({
        name: 'orgx_controller_status',
        arguments: { workspace_id: WORKSPACE_ID, domain: 'growth' },
      });

      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe('invalid_controller_status_response');
      expect(result.structuredContent).toMatchObject({
        error: {
          status: 502,
          details: {
            reason: 'request_mismatch',
            issues: [{ path: 'meta.workspaceId' }],
          },
        },
      });
    } finally {
      await closeHarness(harness);
    }
  });

  it('requires both decision and initiative read grants for controller status', async () => {
    for (const scope of ['decisions:read', 'initiatives:read']) {
      const harness = await createHarness({ scope, profile: 'legacy' });
      try {
        const names = (await harness.client.listTools()).tools.map(
          (tool) => tool.name
        );
        expect(names, scope).not.toContain('orgx_controller_status');
      } finally {
        await closeHarness(harness);
      }
    }
  });

  it('exposes controller status through the installed Claude plugin profile', async () => {
    const harness = await createHarness({
      scope: 'decisions:read initiatives:read',
      profile: 'claude-plugin',
    });
    try {
      const names = (await harness.client.listTools()).tools.map(
        (tool) => tool.name
      );
      expect(names).toContain('orgx_controller_status');
    } finally {
      await closeHarness(harness);
    }
  });

  it('tails material context changes through the live read-only MCP surface', async () => {
    const harness = await createHarness({
      scope: AUTHORIZATION_PRESETS.read.scopes.join(' '), profile: 'commander',
    });
    try {
      apiMocks.callOrgxApiJson.mockImplementation(
        async (_env: unknown, path: string, init?: RequestInit) => {
          if (path.startsWith('/api/v1/events/stream?')) {
            return Response.json({
              data: [
                {
                  eventType: 'expectation.registered',
                  globalSequence: 2492,
                },
              ],
              meta: {
                afterSequence: 2491,
                nextAfterSequence: 2492,
                hasMore: false,
                delivery: 'sequence_tail',
              },
            });
          }
          return successfulApiResponse(path, init);
        }
      );

      const result = await harness.client.callTool({
        name: 'orgx_tail',
        arguments: {
          capsule_id: 'capsule_0123456789abcdef01234567',
          after_sequence: 2491,
          workspace_id: WORKSPACE_ID,
        },
      });

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        _v2_tool: 'orgx_tail',
        capsule_id: 'capsule_0123456789abcdef01234567',
        after_sequence: 2491,
        base_verified: false,
        rebootstrap_required: true,
        reusable_for_consequential_action: false,
        next_after_sequence: 2492,
        has_more: false,
        material_changes: [
          {
            eventType: 'expectation.registered',
            globalSequence: 2492,
          },
        ],
        coverage: {
          supported_event_types: [
            'decision.approved',
            'decision.superseded',
            'autonomy.lease_changed',
            'blocker.opened',
            'blocker.resolved',
            'blocker.dismissed',
            'expectation.registered',
            'expectation.resolved',
            'learning.applied',
          ],
          supported_change_classes: [
            'decision.accepted',
            'decision.superseded',
            'authority.changed',
            'blocker.opened',
            'blocker.resolved',
            'expectation.registered',
            'expectation.resolved',
            'learning.applied',
          ],
          unavailable_change_classes: [
            'constraint.added_or_revoked',
            'incident.opened',
          ],
        },
      });
      expect(result.content).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'text',
            text: expect.stringContaining('Capsule base not verified current'),
          }),
        ])
      );

      const tailCall = apiMocks.callOrgxApiJson.mock.calls.find(([, path]) =>
        String(path).startsWith('/api/v1/events/stream?')
      );
      expect(tailCall).toBeTruthy();
      const url = new URL(`https://api.useorgx.test${String(tailCall?.[1])}`);
      expect(url.searchParams.get('workspace_id')).toBe(WORKSPACE_ID);
      expect(url.searchParams.get('after_sequence')).toBe('2491');
      expect(url.searchParams.get('capsule_id')).toBe(
        'capsule_0123456789abcdef01234567'
      );
      expect(url.searchParams.get('event_type')).toBe(
        'decision.approved,decision.superseded,autonomy.lease_changed,blocker.opened,blocker.resolved,blocker.dismissed,expectation.registered,expectation.resolved,learning.applied'
      );
    } finally {
      await closeHarness(harness);
    }
  });

  it('reports a verified base only when the server matched the acknowledged capsule (plan v3 Stage 2)', async () => {
    const harness = await createHarness({
      scope: AUTHORIZATION_PRESETS.read.scopes.join(' '), profile: 'commander',
    });
    const CAPSULE = 'capsule_0123456789abcdef01234567';
    try {
      for (const [current, expected] of [
        [CAPSULE, true],
        ['capsule_ffffffffffffffffffffffff', false],
      ] as const) {
        apiMocks.callOrgxApiJson.mockImplementation(
          async (_env: unknown, path: string, init?: RequestInit) =>
            path.startsWith('/api/v1/events/stream?')
              ? Response.json({
                  data: [],
                  meta: {
                    nextAfterSequence: 10,
                    hasMore: false,
                    baseVerification: {
                      acknowledgedCapsuleId: CAPSULE,
                      currentCapsuleId: current,
                      current: current === CAPSULE,
                    },
                  },
                })
              : successfulApiResponse(path, init)
        );
        const result = await harness.client.callTool({
          name: 'orgx_tail',
          arguments: { capsule_id: CAPSULE, after_sequence: 10, workspace_id: WORKSPACE_ID },
        });
        expect(result.structuredContent).toMatchObject({
          base_verified: expected,
          rebootstrap_required: !expected,
          current_capsule_id: current,
          reusable_for_consequential_action: false,
        });
      }
    } finally {
      await closeHarness(harness);
    }
  });

  it('registers the exact receipt-coverage expectation with workspace-write authority', async () => {
    const harness = await createHarness({ scope: 'initiatives:write', profile: 'legacy' });
    try {
      const result = await harness.client.callTool({
        name: 'orgx_expect',
        arguments: {
          metric: 'orgx.run_receipt_coverage.v1',
          workspace_id: WORKSPACE_ID,
          window_starts_at: '2026-08-22T03:00:00.000Z',
          window_ends_at: '2026-08-23T03:00:00.000Z',
          idempotency_key: 'receipt-coverage:oauth-test',
        },
      });

      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        expectation: {
          workspace_id: WORKSPACE_ID,
          state: 'pending',
        },
        replayed: false,
        idempotency_key: 'receipt-coverage:oauth-test',
      });
      const expectationCall = apiMocks.callOrgxApiJson.mock.calls.find(
        ([, path]) => path === '/api/v1/expectations'
      );
      expect(expectationCall).toBeTruthy();
      const init = expectationCall?.[2] as RequestInit | undefined;
      expect(init?.headers).toEqual({
        'Idempotency-Key': 'receipt-coverage:oauth-test',
      });
      expect(expectationCall?.[3]).toMatchObject({ allowFallback: false });
      expect(JSON.parse(String(init?.body ?? '{}'))).toMatchObject({
        workspace_id: WORKSPACE_ID,
        subject_ref: { type: 'workspace', id: WORKSPACE_ID },
        metric_ref: {
          registry_id: 'orgx.run_receipt_coverage.v1',
          query_version: '1',
          parameters: {
            workspace_id: WORKSPACE_ID,
            capture_path: 'automatic_session_summary',
            exclude_benchmark: true,
            receipt_deadline_seconds: 60,
          },
        },
        predicate: { operator: 'gte', threshold: 0.95 },
        minimum_sample_size: 20,
      });
    } finally {
      await closeHarness(harness);
    }
  });

  it('advertises no private tools or initiative resource for an explicit empty grant', async () => {
    const harness = await createHarness({ scope: '' });
    try {
      const names = (await harness.client.listTools()).tools.map((tool) => tool.name);
      expect(names).toEqual(['orgx_validate_work_receipt']);
      const blockedRead = await harness.client.callTool({ name: 'orgx_search', arguments: {} });
      expect(blockedRead.isError).toBe(true);
      const blockedWrite = await harness.client.callTool({ name: 'orgx_create_task', arguments: { title: 'No grant', workstream_id: INITIATIVE_ID } });
      expect(blockedWrite.isError).toBe(true);
      await expect(
        harness.client.readResource({ uri: `orgx://initiative/${INITIATIVE_ID}` })
      ).rejects.toThrow(/not found/i);
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally {
      await closeHarness(harness);
    }
  });

  it('lists the Read surface but blocks write actions inside polymorphic tools', async () => {
    const harness = await createHarness({
      scope: AUTHORIZATION_PRESETS.read.scopes.join(' '), profile: 'commander',
    });
    try {
      const names = (await harness.client.listTools()).tools.map(
        (tool) => tool.name
      );
      expect(names).toContain('orgx_search');
      expect(names).toContain('orgx_spawn');
      expect(names).toContain('orgx_decide');
      expect(names).not.toContain('approve_decision');
      expect(names).not.toContain('scaffold_initiative');

      const readResult = await harness.client.callTool({
        name: 'orgx_search',
        arguments: { query: 'continuity' },
      });
      expect(readResult.isError).not.toBe(true);

      const blockedSpawn = await harness.client.callTool({
        name: 'orgx_spawn',
        arguments: {
          action: 'spawn',
          title: 'Unauthorized dispatch',
          instructions: 'Do not run',
        },
      });
      expect(blockedSpawn.isError).toBe(true);
      expect(errorCode(blockedSpawn)).toBe('insufficient_scope');
    } finally {
      await closeHarness(harness);
    }
  });

  it('requires both write domains before orgx_spawn can hand off a task', async () => {
    const missingInitiativeWrite = await createHarness({
      scope: 'agents:write', profile: 'legacy',
    });
    try {
      expect(
        (await missingInitiativeWrite.client.listTools()).tools.map(
          (tool) => tool.name
        )
      ).toContain('orgx_spawn');
      const blocked = await missingInitiativeWrite.client.callTool({
        name: 'orgx_spawn',
        arguments: {
          action: 'handoff',
          task_id: '44444444-4444-4444-8444-444444444444',
          agent_type: 'engineering',
        },
      });
      expect(blocked.isError).toBe(true);
      expect(errorCode(blocked)).toBe('insufficient_scope');
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally {
      await closeHarness(missingInitiativeWrite);
    }

    const fullyAuthorized = await createHarness({
      scope: 'agents:write initiatives:write', profile: 'legacy',
    });
    try {
      const handedOff = await fullyAuthorized.client.callTool({
        name: 'orgx_spawn',
        arguments: {
          action: 'handoff',
          task_id: '44444444-4444-4444-8444-444444444444',
          agent_type: 'engineering',
        },
      });
      expect(handedOff.isError).not.toBe(true);
      const handoffCall = apiMocks.callOrgxApiJson.mock.calls.find(
        ([, path, init]) =>
          path === '/api/tools/execute' &&
          JSON.parse(String(init?.body ?? '{}')).tool_id === 'handoff_task'
      );
      expect(handoffCall).toBeTruthy();
    } finally {
      await closeHarness(fullyAuthorized);
    }
  });

  it('enforces a narrow decision grant from tools/list through tools/call', async () => {
    const harness = await createHarness({ scope: 'decisions:read' });
    try {
      const names = (await harness.client.listTools()).tools.map(
        (tool) => tool.name
      );
      expect(names).toContain('orgx_search');
      expect(names).toContain('orgx_inspect');
      expect(names).toContain('orgx_list_pending_decisions');
      expect(names).not.toContain('orgx_capture_decision');
      expect(names).not.toContain('orgx_decide');
      expect(names).not.toContain('query_org_memory');
      expect(names).not.toContain('get_agent_status');

      const decisionSearch = await harness.client.callTool({
        name: 'orgx_search',
        arguments: { type: 'decision' },
      });
      expect(decisionSearch.isError).not.toBe(true);

      const initiativeSearch = await harness.client.callTool({
        name: 'orgx_search',
        arguments: { type: 'initiative' },
      });
      expect(initiativeSearch.isError).toBe(true);
      expect(errorCode(initiativeSearch)).toBe('insufficient_scope');

      const baseDecision = await harness.client.callTool({
        name: 'orgx_inspect',
        arguments: {
          type: 'decision',
          id: 'decision-1',
          hydrate_context: false,
        },
      });
      expect(baseDecision.isError).not.toBe(true);

      // Not asking for linked context reads the record alone and says so.
      const defaultDecision = await harness.client.callTool({
        name: 'orgx_inspect',
        arguments: { type: 'decision', id: 'decision-1' },
      });
      expect(defaultDecision.isError).not.toBe(true);
      expect(defaultDecision.structuredContent).toMatchObject({ context_pack: null });
      expect((defaultDecision.structuredContent as Record<string, unknown>).context_omitted).toContain('Reconnect OrgX');

      const otherDomain = await harness.client.callTool({
        name: 'orgx_inspect',
        arguments: { type: 'initiative', id: 'initiative-1' },
      });
      expect(errorCode(otherDomain)).toBe('insufficient_scope');

      const hydratedDecision = await harness.client.callTool({
        name: 'orgx_inspect',
        arguments: { type: 'decision', id: 'decision-1', hydrate_context: true },
      });
      expect(hydratedDecision.isError).not.toBe(true);
      expect(hydratedDecision.structuredContent).toMatchObject({
        context_pack: null,
        context_omitted: expect.stringContaining('Reconnect OrgX'),
      });
    } finally {
      await closeHarness(harness);
    }
  });

  it('opens an initiative on a grant without memory, leaving linked context out', async () => {
    const harness = await createHarness({
      scope: 'decisions:read agents:read agents:write initiatives:read initiatives:write',
    });
    try {
      for (const extra of [{}, { hydrate_context: true, relations: 1 }]) {
        const result = await harness.client.callTool({
          name: 'orgx_inspect',
          arguments: { type: 'initiative', id: 'initiative-1', ...extra },
        });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toMatchObject({ context_pack: null });
      }
      const contextReads = apiMocks.callOrgxApiJson.mock.calls.filter(([, path]) =>
        /context/i.test(String(path))
      );
      expect(contextReads).toEqual([]);
    } finally {
      await closeHarness(harness);
    }
  });

  it('enforces the selected write domain inside orgx_write', async () => {
    const harness = await createHarness({ scope: 'decisions:write', profile: 'legacy' });
    try {
      expect(
        (await harness.client.listTools()).tools.map((tool) => tool.name)
      ).toContain('orgx_write');

      const blockedInitiative = await harness.client.callTool({
        name: 'orgx_write',
        arguments: {
          type: 'initiative',
          title: 'Wrong write domain',
          workspace_id: WORKSPACE_ID,
        },
      });
      expect(blockedInitiative.isError).toBe(true);
      expect(errorCode(blockedInitiative)).toBe('insufficient_scope');

      const decision = await harness.client.callTool({
        name: 'orgx_write',
        arguments: {
          type: 'decision',
          title: 'Scoped decision',
          summary: 'Written with decisions:write only',
        },
      });
      expect(decision.isError).not.toBe(true);
      const entityCall = apiMocks.callOrgxApiJson.mock.calls.find(
        ([, path, init]) =>
          path === '/api/entities' &&
          JSON.parse(String(init?.body ?? '{}')).type === 'decision'
      );
      expect(entityCall).toBeTruthy();
    } finally {
      await closeHarness(harness);
    }
  });

  it('keeps a memory-only custom grant out of initiative resources', async () => {
    const harness = await createHarness({ scope: 'memory:read' });
    try {
      const names = (await harness.client.listTools()).tools.map(
        (tool) => tool.name
      );
      expect(names).toContain('orgx_search');
      expect(names).toContain('orgx_inspect');
      expect(names).not.toContain('orgx_get_initiative_progress');
      expect(names).not.toContain('orgx_create_task');
      await expect(
        harness.client.readResource({ uri: `orgx://initiative/${INITIATIVE_ID}` })
      ).rejects.toThrow(/not found/i);
    } finally {
      await closeHarness(harness);
    }
  });

  it('reads initiative resources only with initiatives:read and forwards actor identity', async () => {
    const harness = await createHarness({ scope: 'initiatives:read' });
    try {
      const result = await harness.client.readResource({
        uri: `orgx://initiative/${INITIATIVE_ID}`,
      });
      expect(result.contents[0]).toMatchObject({
        uri: `orgx://initiative/${INITIATIVE_ID}`,
        mimeType: 'text/markdown',
      });

      const resourceCall = apiMocks.callOrgxApiJson.mock.calls.find(
        ([, path]) => path === `/api/initiatives/${INITIATIVE_ID}`
      );
      expect(resourceCall?.[3]).toEqual({
        userId: USER_ID,
        userEmail: 'oauth-user@example.com',
        orgxUserId: ORGX_USER_ID,
        clientName: 'orgx-oauth-runtime-enforcement-test',
      });
    } finally {
      await closeHarness(harness);
    }
  });

  it('fails external full closed while preserving provably internal full discovery', async () => {
    const external = await createHarness({
      scope: AUTHORIZATION_PRESETS.operate.scopes.join(' '),
      profile: 'full',
      negotiateProfile: true,
    });
    try {
      const names = (await external.client.listTools()).tools.map(
        (tool) => tool.name
      );
      expect(external.worker.props.profile).toBe('read-only');
      expect(names.sort()).toEqual([...INFORMATIONAL_SURFACE].sort());
      expect(names).not.toContain('account_status');
    } finally {
      await closeHarness(external);
    }

    const internal = await createHarness({
      scope: 'mcp:run',
      profile: 'full',
      authSource: 'run_token',
      negotiateProfile: true,
    });
    try {
      const names = (await internal.client.listTools()).tools.map(
        (tool) => tool.name
      );
      expect(internal.worker.props.profile).toBe('full');
      expect(names).toContain('account_status');
      expect(names).toContain('orgx_apply_changeset');
    } finally {
      await closeHarness(internal);
    }
  });

  it('uses initiatives:write for plan mutations and decision scopes for decision actions', async () => {
    const planningRead = await createHarness({ scope: 'initiatives:read', profile: 'legacy' });
    try {
      expect(
        (await planningRead.client.listTools()).tools.map((tool) => tool.name)
      ).toContain('orgx_plan');

      const resumed = await planningRead.client.callTool({
        name: 'orgx_plan',
        arguments: { action: 'resume' },
      });
      expect(resumed.isError).not.toBe(true);

      const blockedStart = await planningRead.client.callTool({
        name: 'orgx_plan',
        arguments: { action: 'start', feature_name: 'Unauthorized planning' },
      });
      expect(blockedStart.isError).toBe(true);
      expect(errorCode(blockedStart)).toBe('insufficient_scope');
      expect(planningRead.worker.executePlanSessionTool).not.toHaveBeenCalled();
    } finally {
      await closeHarness(planningRead);
    }

    const planning = await createHarness({ scope: 'initiatives:write', profile: 'legacy' });
    try {
      expect(
        (await planning.client.listTools()).tools.map((tool) => tool.name)
      ).toContain('orgx_plan');
      const result = await planning.client.callTool({
        name: 'orgx_plan',
        arguments: { action: 'start', feature_name: 'Scoped planning' },
      });
      expect(result.isError).not.toBe(true);
      expect(planning.worker.executePlanSessionTool).toHaveBeenCalledWith(
        'start_plan_session',
        expect.objectContaining({ action: 'start' }),
        [{ type: 'oauth2', scopes: ['initiatives:write'] }]
      );
    } finally {
      await closeHarness(planning);
    }

    const decisionsRead = await createHarness({ scope: 'decisions:read', profile: 'legacy' });
    try {
      const listed = await decisionsRead.client.callTool({
        name: 'orgx_decide',
        arguments: { action: 'list_pending' },
      });
      expect(listed.isError).not.toBe(true);

      const blockedRemember = await decisionsRead.client.callTool({
        name: 'orgx_decide',
        arguments: { action: 'remember', decision: 'Keep the scope narrow' },
      });
      expect(blockedRemember.isError).toBe(true);
      expect(errorCode(blockedRemember)).toBe('insufficient_scope');
    } finally {
      await closeHarness(decisionsRead);
    }

    const decisionsWrite = await createHarness({ scope: 'decisions:write', profile: 'legacy' });
    try {
      const remembered = await decisionsWrite.client.callTool({
        name: 'orgx_decide',
        arguments: {
          action: 'remember', decision: 'Use decision scope',
          idempotency_key: 'oauth-capture-001',
        },
      });
      expect(remembered.isError).not.toBe(true);
      const entityCall = apiMocks.callOrgxApiJson.mock.calls.find(
        ([, path]) => path === '/api/v1/decisions'
      );
      expect(entityCall).toBeTruthy();
      expect(entityCall?.[2]?.headers).toEqual({ 'Idempotency-Key': 'oauth-capture-001' });
      expect(entityCall?.[3]).toMatchObject({ userId: USER_ID, allowFallback: false });
      expect(JSON.parse(String(entityCall?.[2]?.body))).toMatchObject({
        workspace_id: WORKSPACE_ID,
        shape_context: { description: 'Use decision scope' },
        blocks_task: false,
      });
    } finally {
      await closeHarness(decisionsWrite);
    }
  });

  it('exposes named reads but refuses named writes under the default Read grant', async () => {
    const harness = await createHarness({ scope: AUTHORIZATION_PRESETS.read.scopes.join(' ') });
    try {
      const names = (await harness.client.listTools()).tools.map((tool) => tool.name);
      expect(names).toContain('orgx_read_plan');
      expect(names).toContain('orgx_list_pending_decisions');
      expect(names).not.toContain('orgx_start_plan');
      expect(names).not.toContain('orgx_capture_decision');
      expect(names).not.toContain('orgx_handoff_task');
      for (const name of ['orgx_start_plan', 'orgx_capture_decision', 'orgx_handoff_task']) {
        const result = await harness.client.callTool({ name, arguments: {} });
        expect(result.isError, name).toBe(true);
      }
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
    } finally { await closeHarness(harness); }
  });

  it('requires both write domains for the named handoff before any backend dispatch', async () => {
    for (const scope of ['agents:write', 'initiatives:write']) {
      const harness = await createHarness({ scope });
      try {
        const names = (await harness.client.listTools()).tools.map((tool) => tool.name);
        expect(names, scope).not.toContain('orgx_handoff_task');
        const result = await harness.client.callTool({ name: 'orgx_handoff_task', arguments: { task_id: INITIATIVE_ID, agent_type: 'engineering' } });
        expect(result.isError, scope).toBe(true);
        expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
      } finally { await closeHarness(harness); }
    }
    const allowed = await createHarness({ scope: 'agents:write initiatives:write' });
    try {
      const result = await allowed.client.callTool({ name: 'orgx_handoff_task', arguments: { task_id: INITIATIVE_ID, agent_type: 'engineering', idempotency_key: 'handoff-once' } });
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
      const call = apiMocks.callOrgxApiJson.mock.calls.find(([, path, init]) => path === '/api/tools/execute' && JSON.parse(String(init?.body ?? '{}')).tool_id === 'handoff_task');
      expect(call).toBeTruthy();
      expect(JSON.parse(String(call?.[2]?.body))).toMatchObject({ args: { task_id: INITIATIVE_ID, agent: 'engineering-agent' } });
    } finally { await closeHarness(allowed); }
  });

  it('does not mix initiative and decision write grants across named operations', async () => {
    const harness = await createHarness({ scope: 'decisions:write' });
    try {
      const names = (await harness.client.listTools()).tools.map((tool) => tool.name);
      expect(names).toContain('orgx_capture_decision');
      expect(names).not.toContain('orgx_create_initiative');
      expect(names).not.toContain('orgx_start_plan');
      const denied = await harness.client.callTool({ name: 'orgx_create_initiative', arguments: { title: 'No initiative grant', workspace_id: WORKSPACE_ID } });
      expect(denied.isError).toBe(true);
      expect(apiMocks.callOrgxApiJson).not.toHaveBeenCalled();
      const captured = await harness.client.callTool({ name: 'orgx_capture_decision', arguments: { decision: 'Use decision scope', idempotency_key: 'named-decision-key' } });
      expect(captured.isError, JSON.stringify(captured.content)).not.toBe(true);
      const call = apiMocks.callOrgxApiJson.mock.calls.find(([, path]) => path === '/api/v1/decisions');
      expect(call).toBeTruthy();
      expect(call?.[3]).toMatchObject({ userId: USER_ID, orgxUserId: ORGX_USER_ID, allowFallback: false });
    } finally { await closeHarness(harness); }
  });

  it('publishes a ChatGPT-loadable create-only hierarchy descriptor', async () => {
    const harness = await createHarness({
      scope: AUTHORIZATION_PRESETS.operate.scopes.join(' '),
      profile: 'chatgpt',
    });
    try {
      const descriptor = (await harness.client.listTools()).tools.find(
        (tool) => tool.name === 'orgx_create_initiative_hierarchy'
      );

      expect(descriptor).toBeDefined();
      expect(descriptor?._meta).toMatchObject({
        'openai/visibility': 'public',
        'openai/outputTemplate': expect.any(String),
        ui: {
          resourceUri: expect.any(String),
          visibility: ['model', 'app'],
        },
      });

      // Keep public descriptors beneath an explicit host-compatibility budget.
      // The previous 14.9 KB descriptor was present in OrgX tools/list but was
      // silently omitted from ChatGPT's callable schema set.
      const descriptorBytes = Buffer.byteLength(
        JSON.stringify(descriptor),
        'utf8'
      );
      expect(descriptorBytes).toBeLessThanOrEqual(8 * 1024);

      const properties = (descriptor?.inputSchema as {
        properties?: Record<string, unknown>;
      } | undefined)?.properties ?? {};
      expect(Object.keys(properties)).toEqual(
        expect.arrayContaining([
          'workspace_id',
          'idempotency_key',
          'plan',
          'source_evidence',
          '_context',
        ])
      );
      expect(properties.plan).toMatchObject({ type: 'object', properties: { initiative: { type: 'object', properties: { title: { type: 'string' } } }, workstreams: { type: 'array' } } });
      for (const routerField of ['action', 'operation', 'mode', 'response_mode', 'external_sync']) expect(properties).not.toHaveProperty(routerField);
    } finally {
      await closeHarness(harness);
    }
  });

  it('keeps the tool that saves facts and rules no larger than ChatGPT is known to call', async () => {
    const harness = await createHarness({
      scope: AUTHORIZATION_PRESETS.operate.scopes.join(' '),
      profile: 'chatgpt',
    });
    try {
      const tool = (await harness.client.listTools()).tools.find((listed) => listed.name === 'orgx_update_work');
      // The largest size ChatGPT is known to have called it at. It had grown to
      // 14,057, near the 14.9 KB at which the hierarchy tool above was dropped.
      // Describe a new field in fewer words, or see shapeInWords, before raising this.
      expect(Buffer.byteLength(JSON.stringify(tool), 'utf8')).toBeLessThanOrEqual(11_131);
      expect(JSON.stringify(tool?.inputSchema)).toMatch(/"facts".*"rules".*"stops"/);
    } finally {
      await closeHarness(harness);
    }
  });
});
