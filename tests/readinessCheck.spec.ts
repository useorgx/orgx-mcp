import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { projectActionCheck } from '../src/actionCheck';
import { checkReadinessTarget } from '../src/readinessCheck';
import { getWorkflowToolContract, resolveWorkflowInvocationSecuritySchemes } from '../src/workflowTools';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const action_id = '22222222-2222-4222-8222-222222222222';
const initiative_id = '33333333-3333-4333-8333-333333333333';
const workstream_id = '44444444-4444-4444-8444-444444444444';
const revision = 'a'.repeat(40);
const tool = getWorkflowToolContract('orgx_check_execution_readiness')!;
const answer = {
  action: 'release.mark_live', revision, authority: 'require_approval', evidence: 'pass', next: 'ask',
  reasons: ['requires_approval'], rules: [], standard: 'release-v1', performed: false,
  checked_at: '2026-12-12T10:11:12Z', serving_revision: revision,
};
const preview = {
  dispatch_status: 'blocked',
  block_reasons: [{ code: 'blueprint_not_approved', message: 'Blueprint approval is required.', severity: 'fatal', overrideable: false }],
  remediation: [{ rule_id: 'blueprint_not_approved', action: 'request_human_review', review_url: '/initiatives/example' }],
  requires_confirmation: false, recommended_execution_target: null, eligible_workers: [],
};

describe('readiness targets', () => {
  it('stays read-only and asks for agent reads only for a dispatch preview', () => {
    expect(tool.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    const scopes = (args: Record<string, unknown>) => resolveWorkflowInvocationSecuritySchemes(tool.id, args);
    expect(scopes({})).toEqual([{ type: 'oauth2', scopes: ['initiatives:read'] }]);
    expect(scopes({ target: { revision } })).toEqual(scopes({}));
    expect(scopes({ target: { initiative_id, workstream_id } }))
      .toEqual([{ type: 'oauth2', scopes: ['initiatives:read', 'agents:read'] }]);
  });

  it.each([{}, { revision: 'abcd' }, { revision, action_id }, { action_id: 'bad' }, { revision, evidence: 'pass' },
    { action_id, actor: 'user' }, { initiative_id }, { initiative_id, workstream_id, user_id: 'spoofed' }])(
    'refuses a mixed, partial or self-answered target %j', async (target) => {
      const request = vi.fn();
      expect(z.object(tool.inputSchema).safeParse({ target }).success).toBe(false);
      expect(await checkReadinessTarget({ target, workspaceId }, request)).toMatchObject({ ok: false, code: 'invalid_input' });
      expect(request).not.toHaveBeenCalled();
    });

  it('checks a release or an action with only canonical identifiers', async () => {
    const request = vi.fn().mockResolvedValueOnce(answer)
      .mockResolvedValueOnce({ ...answer, action: 'draft.create', action_id });
    expect(await checkReadinessTarget({ target: { revision: revision.toUpperCase() }, workspaceId }, request))
      .toEqual({ ok: true, fields: { action_check: answer } });
    expect(await checkReadinessTarget({ target: { action_id }, workspaceId }, request)).toMatchObject({ ok: true });
    expect(request.mock.calls.map(([path, init]) => [path, JSON.parse(init.body)])).toEqual([
      ['/api/v1/actions/check', { workspace_id: workspaceId, action: 'release.mark_live', revision }],
      ['/api/v1/actions/check', { workspace_id: workspaceId, action: 'inspect', action_id }],
    ]);
    expect(request.mock.calls[0][2]).toEqual({ allowFallback: false, timeoutMs: 10_000 });
  });

  it('needs a workspace before checking an action', async () => {
    expect(await checkReadinessTarget({ target: { revision } }, vi.fn())).toMatchObject({ ok: false, code: 'workspace_required' });
  });

  it('previews a dispatch with the caller\'s own read grant', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, data: preview });
    expect(await checkReadinessTarget({ target: { initiative_id, workstream_id } }, request))
      .toEqual({ ok: true, fields: { dispatch_preview: preview } });
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/v1/dispatch/preflight',
      { method: 'POST', body: JSON.stringify({ initiative_id, workstream_id }), signal: undefined },
      { allowFallback: false, timeoutMs: 10_000, forwardReadScopes: true });
  });

  it('refuses an answer it cannot verify', async () => {
    expect(await checkReadinessTarget({ target: { initiative_id, workstream_id } }, vi.fn().mockResolvedValue({ ok: true })))
      .toMatchObject({ ok: false, code: 'invalid_dispatch_preview_response' });
    expect(await checkReadinessTarget({ target: { revision }, workspaceId }, vi.fn().mockResolvedValue({ ...answer, performed: true })))
      .toMatchObject({ ok: false, code: 'invalid_action_check_response' });
  });

  it('keeps authority independent of evidence and strips upstream extras', () => {
    const request = { action: 'release.mark_live', revision };
    expect(projectActionCheck(request, { ...answer, private: 42 })).toEqual(answer);
    expect(projectActionCheck(request, { ...answer, revision: 'b'.repeat(40) })).toBeNull();
    expect(projectActionCheck(request, { ...answer, serving_revision: 'b'.repeat(40) })).toBeNull();
    expect(projectActionCheck(request, { ...answer, next: 'proceed' })).toBeNull();
    expect(projectActionCheck(request, { ...answer, next: 'proceed', authority: 'allow', evidence: 'mismatch' })).toBeNull();
    const inspect = { action: 'inspect', action_id };
    expect(projectActionCheck(inspect, answer)).toBeNull();
    expect(projectActionCheck(inspect, { ...answer, action_id, authority: 'allow', next: 'proceed', evidence: 'not_checked' })).toBeNull();
  });
});
