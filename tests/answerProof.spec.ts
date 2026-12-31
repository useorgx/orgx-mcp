import { describe, expect, it } from 'vitest';
import { withoutAnswerProof } from '../src/answerProof';
import { leanToolResult } from '../src/leanAnswers';

const passkey = { credentialId: 'cred-1', authenticatorData: 'auth-1', clientDataJSON: 'client-1', sig: 'sig-1', userHandle: 'user-1' };
const decision = () => ({
  id: 'd1', title: 'Block price changes?', status: 'approved', resolved_by: 'person-1', resolved_at: '2026-12-30T04:00:00Z',
  metadata: {
    resolution: { option_id: 'yes', note: 'Ask me first.', context: { passkey, edits: ['src/prices.json'] } },
    interaction: { outcome: { selected_option_id: 'yes' }, continuation: { state: 'completed', claim_token: 'claim-1' }, history: [{ claimToken: 'claim-2', at: 1 }] },
  },
});
const secrets = /cred-1|auth-1|client-1|sig-1|user-1|claim-1|claim-2/;

describe('what an answered decision tells an app', () => {
  it('keeps who answered, when and what they chose, and drops the proof and the claim token', () => {
    const row = decision();
    const seen = withoutAnswerProof(row);
    expect(JSON.stringify(seen)).not.toMatch(secrets);
    expect(seen).toEqual({
      id: 'd1', title: 'Block price changes?', status: 'approved', resolved_by: 'person-1', resolved_at: '2026-12-30T04:00:00Z',
      metadata: {
        resolution: { option_id: 'yes', note: 'Ask me first.', context: { edits: ['src/prices.json'] } },
        interaction: { outcome: { selected_option_id: 'yes' }, continuation: { state: 'completed' }, history: [{ at: 1 }] },
      },
    });
    expect(row.metadata.resolution.context.passkey).toBe(passkey);
  });
  it('returns a record without them unchanged', () => {
    const row = { id: 'd2', metadata: { note: 'No passkey was used.', list: [1, null] } };
    expect(withoutAnswerProof(row)).toBe(row);
  });
  it('cleans list rows, in the structured answer and in its text copy', () => {
    const data = { type: 'decision', search_mode: 'typed_collection', results: [decision()] };
    const result = leanToolResult('orgx_search', { type: 'decision' }, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
    expect(JSON.stringify(result)).not.toMatch(secrets);
    expect(result.structuredContent.results[0].status).toBe('approved');
  });
});
