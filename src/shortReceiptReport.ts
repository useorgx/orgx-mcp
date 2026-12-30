import { z } from 'zod';

/**
 * A short report of finished work that OrgX turns into a portable Agent Work
 * Receipt. The portable document has about a dozen required parts; an agent
 * that knows only what it did, how it ended and what shows it can still file
 * one. The rule for every part the report leaves out: record that it is
 * unknown, unverified or estimated, never a claim nobody made.
 *
 * The document is a pure function of the report and the caller, with no clock
 * and no random id, so a retry with the same key sends the same document.
 */
const text = (max: number) => z.string().trim().min(1).max(max);

export const shortReceiptReportInput = z.object({
  summary: text(2000).describe('What was done, in one or two sentences.'),
  status: z.enum(['completed', 'partly_completed', 'failed', 'blocked', 'cancelled']).describe('How the work ended.'),
  finished_at: z.string().datetime({ offset: true }).describe('When the work ended, with a time zone, for example 2026-01-31T14:05:00Z.'),
  evidence: z.array(text(2000)).min(1).max(50)
    .describe('What shows the result, one item per string: a link, a file path, a command and its output, or a plain note.'),
  started_at: z.string().datetime({ offset: true }).optional().describe('When the work began, if known. Not after finished_at.'),
  task_id: z.string().guid().optional().describe('OrgX task this work belongs to. Filing a report does not complete the task.'),
}).strict().superRefine((report, context) => {
  if (report.started_at && Date.parse(report.started_at) > Date.parse(report.finished_at)) {
    context.addIssue({ code: 'custom', path: ['started_at'], message: 'started_at must not be after finished_at.' });
  }
});
export type ShortReceiptReport = z.infer<typeof shortReceiptReportInput>;

const ENDINGS = {
  completed: { action: 'completed', outcome: 'succeeded' },
  partly_completed: { action: 'completed', outcome: 'partially_succeeded' },
  failed: { action: 'failed', outcome: 'failed' },
  blocked: { action: 'blocked', outcome: 'blocked' },
  // The standard has no cancelled action; skipped is work not carried out.
  cancelled: { action: 'skipped', outcome: 'cancelled' },
} as const;

function evidenceItem(item: string, index: number, observedAt: string) {
  const link = /https?:\/\/[^\s<>"']+/.exec(item)?.[0].replace(/[).,;:!?\]]+$/, '');
  return {
    id: `evidence-${index + 1}`, kind: link ? 'link' : 'note', summary: item, observed_at: observedAt,
    ...(link ? { ref: { system: 'url', type: 'link', id: link.slice(0, 512), uri: link } } : {}),
  };
}

export function receiptFromReport(report: ShortReceiptReport, receiptId: string, caller: { client?: string | null } = {}): Record<string, unknown> {
  const ending = ENDINGS[report.status];
  const client = caller.client?.trim().slice(0, 512) || null;
  const at = report.finished_at;
  return {
    schema_version: 'agent-work-receipt/v0.2',
    receipt_id: receiptId,
    intent: { summary: report.summary },
    actor: { type: 'agent', id: client ?? 'unnamed-agent', ...(client ? { runtime: { name: client } } : {}) },
    authority: { mode: 'unknown', status: 'unknown', scope: { actions: [], resources: [] } },
    actions: [{
      id: 'work', type: 'work', summary: report.summary, status: ending.action,
      ...(report.started_at ? { started_at: report.started_at } : {}), completed_at: at,
    }],
    artifacts: [],
    evidence: report.evidence.map((item, index) => evidenceItem(item, index, at)),
    outcome: { status: ending.outcome, summary: report.summary },
    verification: { status: 'unverified', method: 'Reported by the agent that did the work. Nobody has checked it.', checks: [], evidence_ids: [] },
    cost: { currency: 'USD', total: 0, estimated: true, metadata: { reported: false } },
    lineage: {
      parent_receipt_refs: [],
      references: report.task_id ? [{ relationship: 'attests_to', ref: { system: 'orgx', type: 'task', id: report.task_id } }] : [],
    },
    human_interventions: [],
    timestamps: { started_at: report.started_at ?? at, completed_at: at, issued_at: at },
    provenance: [
      { path: '/outcome/status', basis: 'declared' },
      { path: '/cost/total', basis: 'inferred', method: 'Cost was not reported; zero is a placeholder.' },
      ...(report.started_at ? [] : [{ path: '/timestamps/started_at', basis: 'inferred', method: 'Start was not reported; set to the finish time.' }]),
    ],
  };
}
