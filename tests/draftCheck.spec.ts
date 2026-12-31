import { describe, expect, it } from 'vitest';
import { projectDraftCheck } from '../src/draftCheck';
import { getToolOutputSchema } from '../src/openaiOutputSchemas';

const base = { findings: [], riskiest_claim: null, backed: [], compared_with: ['Shop numbers'], rules_checked: 0, rules_loaded: true, unconfirmed: 0, read_by: 'anthropic', seconds: 4 };
const finding = { weight: 'fix', kind: 'contradicts', problem: 'The draft says 40%.', work_says: 'Orders grew 40%', source_says: 'Orders grew 15%', source_label: 'Shop numbers', suggested_wording: 'Orders grew 15%' };

describe('projectDraftCheck', () => {
  it('puts both quotes and the corrected wording beside a finding', () => {
    const result = projectDraftCheck({ ok: true, data: { ...base, state: 'needs_a_fix', findings: [finding] } });
    expect(result.content[0].text).toContain('1 thing needs a fix');
    expect(result.content[0].text).toContain('Draft: "Orders grew 40%"');
    expect(result.content[0].text).toContain('Shop numbers: "Orders grew 15%"');
    expect(result.content[0].text).toContain('Try: "Orders grew 15%"');
    expect(result.structuredContent).toMatchObject({ status: 'needs_a_fix', human_reviewed: false, stored: false });
  });

  it('shows the riskiest claim when nothing is wrong', () => {
    const result = projectDraftCheck({ data: { ...base, state: 'no_problem_found', riskiest_claim: finding } });
    expect(result.content[0].text).toContain('No problem found against Shop numbers.');
    expect(result.content[0].text).toContain('Riskiest claim, and it holds');
  });

  it('never words a missing source as a comparison', () => {
    const text = projectDraftCheck({ data: { ...base, state: 'no_problem_found', compared_with: [] } }).content[0].text;
    expect(text).toContain('were not compared with anything');
  });

  it.each([{}, { data: null }, { data: { state: 'passed' } }, { data: { state: 'could_not_check' } }])('treats an unread or unknown answer as not checked: %j', (raw) => {
    const result = projectDraftCheck(raw as Record<string, unknown>);
    expect(result.structuredContent.status).toBe('could_not_check');
    expect(result.content[0].text).toContain('do not treat it as a pass');
  });

  it('says when saved rules could not be read', () => {
    expect(projectDraftCheck({ data: { ...base, state: 'no_problem_found', rules_loaded: false } }).content[0].text).toContain('was not checked against them');
  });

  it.each([
    { data: { ...base, state: 'needs_a_fix', findings: [finding], backed: [finding] } },
    { data: { ...base, state: 'no_problem_found', riskiest_claim: finding } },
    { data: null },
  ])('returns only what the published tool contract accepts: %#', (raw) => {
    const parsed = getToolOutputSchema('orgx_request_independent_artifact_review')!.safeParse(projectDraftCheck(raw as Record<string, unknown>).structuredContent);
    expect(parsed.error?.issues ?? []).toEqual([]);
  });
});
