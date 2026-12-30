/**
 * A checked draft, worded for the chat that asked. The app decides what counts
 * (lib/checks/draft there); this only says it plainly and offers one next step.
 */
type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {});
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const rows = (value: unknown) => (Array.isArray(value) ? value.map(row) : []);

const sides = (one: Row) => [
  text(one.work_says) ? `Draft: "${text(one.work_says)}"` : 'Not in the draft.',
  text(one.source_says) ? `${text(one.source_label) ?? 'Source'}: "${text(one.source_says)}"` : null,
].filter(Boolean).join('\n   ');

export function projectDraftCheck(raw: Record<string, unknown>) {
  const data = row(raw.data);
  const status = ['needs_a_fix', 'look_first', 'no_problem_found'].includes(String(data.state)) ? String(data.state) : 'could_not_check';
  const findings = rows(data.findings);
  const fixes = findings.filter((one) => one.weight === 'fix').length;
  const riskiest = data.riskiest_claim ? row(data.riskiest_claim) : null;
  const compared = Array.isArray(data.compared_with) ? data.compared_with.filter((one): one is string => typeof one === 'string') : [];

  const summary = status === 'needs_a_fix'
    ? `${fixes} ${fixes === 1 ? 'thing needs' : 'things need'} a fix before this goes out.`
    : status === 'look_first'
      ? 'Nothing is plainly wrong. A person should look at what is listed.'
      : status === 'no_problem_found'
        ? compared.length ? `No problem found against ${compared.join(', ')}.` : 'No problem found in the draft itself. No source was sent, so its claims were not compared with anything.'
        : 'This could not be checked, so do not treat it as a pass.';
  const next_step = status === 'needs_a_fix'
    ? 'Show the first finding with both quotes, offer the corrected wording, and check the new version when the person agrees.'
    : status === 'could_not_check'
      ? 'Say it was not checked. Try once more with the exact source text, or compare it yourself and say OrgX did not confirm it.'
      : 'Show the riskiest claim beside the words that back it. If the person corrects anything, offer once to save it as a rule for next time.';

  const lines = [
    summary,
    ...findings.map((one, index) => `${index + 1}. ${one.weight === 'fix' ? 'Fix' : 'Look'}: ${text(one.problem) ?? 'See the quotes.'}\n   ${sides(one)}${text(one.suggested_wording) ? `\n   Try: "${text(one.suggested_wording)}"` : ''}`),
    ...(riskiest ? [`Riskiest claim, and it holds:\n   ${sides(riskiest)}`] : []),
    ...(typeof data.unconfirmed === 'number' && data.unconfirmed > 0 ? [`${data.unconfirmed} more ${data.unconfirmed === 1 ? 'objection was' : 'objections were'} left out because the quotes could not be found.`] : []),
    ...(data.rules_loaded === false ? ['Your saved rules could not be read, so the draft was not checked against them.'] : []),
    `Next: ${next_step}`,
  ];
  const structuredContent = {
    ok: true, status, summary, findings, riskiest_claim: riskiest,
    backed: rows(data.backed), compared_with: compared,
    rules_checked: typeof data.rules_checked === 'number' ? data.rules_checked : 0,
    rules_loaded: data.rules_loaded !== false,
    read_by: text(data.read_by), seconds: typeof data.seconds === 'number' ? data.seconds : null,
    // One model's reading with confirmed quotes. It is not a person's review.
    human_reviewed: false, stored: false, next_step,
  };
  return { content: [{ type: 'text' as const, text: lines.join('\n') }], structuredContent };
}
