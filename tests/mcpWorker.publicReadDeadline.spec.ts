import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock('agents/mcp', () => ({ McpAgent: class {
  static serve() { return { fetch: vi.fn() }; }
  static serveSSE() { return { fetch: vi.fn() }; }
} }));
vi.mock('../src/oauth', () => ({ OAuthState: class {} }));
vi.mock('@sentry/cloudflare', () => ({
  wrapMcpServerWithSentry: <T>(server: T) => server,
  withSentry: <T>(_options: unknown, worker: T) => worker,
}));
vi.mock('@cloudflare/workers-oauth-provider', () => ({ default: class {} }));
vi.mock('../src/orgxApi', async (original) => ({
  ...await original<typeof import('../src/orgxApi')>(),
  callOrgxApiJson: api.json,
}));

import { OrgXMcp } from '../src/index';
import { WORKFLOW_OUTPUT_SCHEMAS } from '../src/workflowTools';

function workerFixture() {
  const worker = Object.create(OrgXMcp.prototype) as any;
  worker.env = { ORGX_API_URL: 'https://primary.example.test' };
  worker.resolveUserId = () => 'authenticated-user';
  worker.resolveUserEmail = () => 'reader@example.test';
  worker.resolveOrgxUserId = () => 'internal-user';
  worker.delegationClaims = () => ({ workspaceId: 'signed-workspace', runId: 'signed-run', scopes: ['orgx_get_workspace_context'] });
  return worker;
}

describe('public operation read transport', () => {
  beforeEach(() => {
    api.json.mockReset().mockImplementation(async () => Response.json({ data: { workspace: { id: 'signed-workspace' } } }));
  });

  it('caps reads while retaining signed actor/run scope and the original request signal', async () => {
    const worker = workerFixture();
    const controller = new AbortController();

    await worker.requestPublicOperation('/api/v1/workflows/workspace-context', { signal: controller.signal });

    expect(api.json).toHaveBeenCalledWith(worker.env, '/api/v1/workflows/workspace-context', { signal: controller.signal }, {
      userId: 'authenticated-user', userEmail: 'reader@example.test', orgxUserId: 'internal-user',
      workspaceId: 'signed-workspace', runId: 'signed-run', scopes: ['orgx_get_workspace_context'], timeoutMs: 10_000,
    });
  });

  it('keeps the existing write budget and explicit no-fallback policy', async () => {
    const worker = workerFixture();

    await worker.requestPublicOperation('/api/v1/workflows/save-plan', { method: 'POST', body: '{}' }, { allowFallback: false });

    expect(api.json.mock.calls[0][3]).toMatchObject({ allowFallback: false });
    expect(api.json.mock.calls[0][3]).not.toHaveProperty('timeoutMs');
  });

  function register(worker: any, tool: string) {
    const handlers = new Map<string, (...args: any[]) => Promise<any>>();
    worker.server = { registerTool: (name: string, _config: unknown, handler: (...args: any[]) => Promise<any>) => handlers.set(name, handler) };
    worker.usesLegacyDirectoryContracts = () => false;
    worker.withClientContext = (schema: unknown) => schema;
    worker.buildAuthRequiredResponse = vi.fn(() => null);
    worker.withOrgx = (runner: () => unknown) => runner();
    worker.registerPublicOperations(new Set([tool]), new Map());
    return handlers.get(tool)!;
  }

  it('forwards the SDK cancellation signal through the registered context operation', async () => {
    const worker = workerFixture();
    const handler = register(worker, 'orgx_get_workspace_context');
    const controller = new AbortController();

    await handler({}, { signal: controller.signal });

    expect(api.json.mock.calls[0][2].signal).toBe(controller.signal);
    expect(api.json.mock.calls[0][3].timeoutMs).toBe(10_000);
  });

  it('returns the shared preflight response in one read-only request with the OAuth grant', async () => {
    const worker = workerFixture();
    worker.delegationClaims = () => ({});
    worker.resolveGrantedOAuthScopes = () => ['agents:read'];
    const handler = register(worker, 'orgx_preflight');
    const input = {
      initiative_id: '11111111-1111-4111-8111-111111111111',
      workstream_id: '22222222-2222-4222-8222-222222222222',
    };
    const blocked = {
      ok: true,
      data: {
        dispatch_status: 'blocked',
        block_reasons: [{
          code: 'blueprint_not_approved',
          message: 'Blueprint approval is required.',
          severity: 'fatal',
          overrideable: false,
        }],
        remediation: [{
          rule_id: 'blueprint_not_approved',
          action: 'request_human_review',
          review_url: '/initiatives/example',
        }],
        requires_confirmation: false,
        recommended_execution_target: null,
        eligible_workers: [],
      },
    };
    api.json.mockResolvedValueOnce(Response.json(blocked));
    const signal = new AbortController().signal;
    const result = await handler({ ...input, action: 'dispatch', user_id: 'spoofed' }, { signal });

    expect(worker.buildAuthRequiredResponse).toHaveBeenCalledWith(expect.objectContaining({
      toolId: 'orgx_preflight',
      securitySchemes: [{ type: 'oauth2', scopes: ['agents:read'] }],
    }));
    expect(api.json).toHaveBeenCalledExactlyOnceWith(
      worker.env, '/api/v1/dispatch/preflight',
      { method: 'POST', body: JSON.stringify(input), signal },
      expect.objectContaining({ scopes: ['agents:read'], timeoutMs: 10_000 }),
    );
    expect(WORKFLOW_OUTPUT_SCHEMAS.orgx_preflight.parse(result.structuredContent)).toEqual(blocked);
  });

});
