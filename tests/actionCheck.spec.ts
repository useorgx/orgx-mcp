import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { projectActionCheck } from '../src/actionCheck';
import { getWorkflowToolContract, resolveWorkflowInvocationSecuritySchemes } from '../src/workflowTools';
import { resolveProfileToolSet } from '../src/toolProfiles';

const workspace_id = '11111111-1111-4111-8111-111111111111';
const action_id = '22222222-2222-4222-8222-222222222222';
const revision = 'a'.repeat(40);
const release = { workspace_id, target: { revision } };
const action = { workspace_id, target: { action_id } };
const tool = getWorkflowToolContract('orgx_check_action')!;
const parse = (args: unknown) => z.object(tool.inputSchema).strict().parse(args);
const answer = {
  action: 'release.mark_live', revision, authority: 'require_approval', evidence: 'pass', next: 'ask',
  reasons: ['requires_approval'], rules: [], standard: 'release-v1', performed: false,
  checked_at: '2026-12-12T10:11:12Z', serving_revision: revision,
};

describe('orgx_check_action', () => {
  it('uses the same narrow read grant in discovery and at invocation', () => {
    for (const profile of ['v2', 'extended', 'chatgpt', 'claude-directory', 'commander', 'executor']) {
      expect(resolveProfileToolSet(profile)?.has(tool.id), profile).toBe(true);
    }
    expect(resolveProfileToolSet('unknown')?.has(tool.id)).toBe(false);
    expect(tool.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
    expect(tool.securitySchemes).toEqual([{ type: 'oauth2', scopes: ['initiatives:read'] }]);
    for (const args of [release, action]) {
      expect(resolveWorkflowInvocationSecuritySchemes(tool.id, args)).toEqual(tool.securitySchemes);
    }
  });

  it('sends only a canonical target and workspace, even for direct calls', () => {
    expect(tool.backendRequest!({ ...parse({ workspace_id, target: { revision: revision.toUpperCase() } }),
      _context: { user: 'other' }, action: 'execute', authority: 'allow', performed: true,
    })).toEqual({ method: 'POST', path: '/api/v1/actions/check', body: { workspace_id, action: 'release.mark_live', revision } });
    expect(tool.backendRequest!(parse(action))).toEqual({
      method: 'POST', path: '/api/v1/actions/check', body: { workspace_id, action: 'inspect', action_id },
    });
  });

  it.each([{}, { revision: 'abcd' }, { revision, action_id }, { action_id: 'bad' }, { revision, evidence: 'pass' },
    { action_id, actor: 'user' }])('rejects ambiguous or client-supplied claims %j', (target) => {
    expect(() => parse({ workspace_id, target })).toThrow();
  });

  it('retains authority independent of evidence and strips upstream extras', () => {
    const request = tool.backendRequest!(release).body!;
    expect(projectActionCheck(request, { ...answer, private: 42 })).toEqual(answer);
    expect(projectActionCheck(request, { ...answer, performed: true })).toBeNull();
    expect(projectActionCheck(request, { ...answer, revision: 'b'.repeat(40) })).toBeNull();
    expect(projectActionCheck(request, { ...answer, serving_revision: 'b'.repeat(40) })).toBeNull();
    expect(projectActionCheck(request, { ...answer, next: 'proceed' })).toBeNull();
    expect(projectActionCheck(request, { ...answer, next: 'proceed', authority: 'allow', evidence: 'mismatch' })).toBeNull();
    const inspect = tool.backendRequest!(action).body!;
    expect(projectActionCheck(inspect, answer)).toBeNull();
    expect(projectActionCheck(inspect, { ...answer, action_id, authority: 'allow', next: 'proceed', evidence: 'not_checked' })).toBeNull();
    expect(projectActionCheck(inspect, { ...answer, action_id, action: 'draft.create' })?.action_id).toBe(action_id);
  });
});
