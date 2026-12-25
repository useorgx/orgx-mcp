import { z } from 'zod';
import { idempotencyKeySchema } from './idempotencyKeySchema';

/**
 * The one number an initiative is meant to move: what it is, where it is read,
 * what it said before the work and what it says after. Mirrors the app's
 * OutcomeNumberInputSchema. Readings are what the person or their tools
 * reported, and OrgX says so rather than claiming to have measured them.
 */
type Row = Record<string, unknown>;
type Request = (path: string, init?: { method: string; body: string; headers: Record<string, string> }) => Promise<Row>;
const row = (value: unknown): Row | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : null;

export const outcomeNumberInputSchema = z
  .object({
    measure: z.string().trim().min(3).max(160).optional().describe("What should change, in the person's words."),
    read_from: z.string().trim().min(3).max(240).optional().describe('Where it can be read again.'),
    unit: z.string().trim().min(1).max(40).optional(),
    goal: z.number().finite().optional(),
    reading: z.number().finite().optional().describe('What it says today, never an estimate. The first is kept as the starting point.'),
    replace: z.literal(true).optional().describe('Drop the old number and its readings.'),
  })
  .strict()
  .refine((value) => Object.entries(value).some(([key, field]) => key !== 'replace' && field !== undefined), 'Name the number or give a reading.');

/** `fields` for orgx_update_work on an initiative. On its own, so a refused number never hides a saved edit. */
export const initiativeNumberFields = z.object({ number: outcomeNumberInputSchema }).strict();
export const isNumberUpdate = (args: Row): boolean => row(args.fields)?.number !== undefined;

export function validateNumberUpdate(args: Row): void {
  if (args.type !== 'initiative') throw new Error('fields.number applies to type initiative only.');
  z.string().uuid().parse(args.id);
  initiativeNumberFields.parse(args.fields);
}

const readingSchema = z.object({ value: z.number(), at: z.string() });
const numberSchema = z.object({
  measure: z.string(), read_from: z.string(), unit: z.string().nullable(), goal: z.number().nullable(),
  before: readingSchema.nullable(), latest: readingSchema.nullable(),
});
export const numberStepSchema = z.object({
  measure: z.string().optional(), read_from: z.string().optional(), unit: z.string().nullable().optional(), goal: z.number().nullable().optional(),
  before: readingSchema.nullable().optional(), latest: readingSchema.nullable().optional(),
  change: z.number().nullable(),
  ask: z.enum(['name', 'first_reading', 'read_again']).nullable(),
  how: z.string().optional(),
  save_with: z.object({
    tool: z.literal('orgx_update_work'),
    args: z.object({ type: z.literal('initiative'), id: z.string() }).strict(),
  }).strict().optional(),
  /** Set when the initiative was made and only its number was not saved. */
  not_saved: z.string().optional(),
}).strict();
export type NumberStep = z.infer<typeof numberStepSchema>;

const HOW: Record<NonNullable<NumberStep['ask']>, string> = {
  name: 'Ask the person once, in one line, which one number this should move and where it can be read. If they have none, carry on without it. Save it with save_with, adding fields.number with measure, read_from and, when it can be read now, reading.',
  first_reading: 'Before the work changes anything, read this number from read_from, or ask the person what it says today. Save it with save_with, adding fields.number.reading. Never estimate it.',
  read_again: 'The work is finished. Read this number again from read_from, or ask the person, and save it with save_with, adding fields.number.reading. If it needs time to move, say when to look. Then tell the person what it was and what it is now, without claiming the work caused it.',
};

/** What the app said about the number, with what to do next. Malformed, or from an app without it: nothing. */
export function describeNumberStep(value: unknown, initiativeId: string): NumberStep | null {
  const step = row(value);
  if (!step) return null;
  const number = step.number === null || step.number === undefined ? null : numberSchema.safeParse(step.number);
  if (number && !number.success) return null;
  const ask = z.enum(['name', 'first_reading', 'read_again']).nullable().safeParse(step.ask ?? null);
  if (!ask.success || (!number && !ask.data)) return null;
  return {
    ...(number?.data ?? {}),
    change: typeof step.change === 'number' ? step.change : null,
    ask: ask.data,
    ...(ask.data ? { how: HOW[ask.data], save_with: { tool: 'orgx_update_work', args: { type: 'initiative', id: initiativeId } } } : {}),
  };
}

async function save(request: Request, input: { initiativeId: string; workspaceId?: string; number: unknown; key: string }) {
  const raw = await request('/api/v1/work/number', {
    method: 'POST',
    headers: { 'Idempotency-Key': input.key },
    body: JSON.stringify({ ...(input.workspaceId ? { workspace_id: input.workspaceId } : {}), initiative_id: input.initiativeId, number: input.number }),
  });
  const data = z.object({ initiative_id: z.string(), number: numberSchema, change: z.number().nullable() }).parse(raw.data);
  if (data.initiative_id !== input.initiativeId) throw new Error('The saved number belongs to a different initiative.');
  return { raw, data };
}

const said = (value: number, unit: string | null) => `${value}${unit ? ` ${unit}` : ''}`;
function message({ number, change }: { number: z.infer<typeof numberSchema>; change: number | null }): string {
  if (number.before && number.latest) {
    const moved = change === 0 ? 'It did not move.' : `It moved by ${said(change ?? 0, number.unit)}.`;
    return `${number.measure}: ${said(number.before.value, number.unit)} before, ${said(number.latest.value, number.unit)} now. ${moved}`;
  }
  if (number.before) return `${number.measure} starts at ${said(number.before.value, number.unit)}. Read it again when the work is finished.`;
  return `${number.measure} is saved. It still needs its first reading, before the work changes it.`;
}

export async function executeNumberUpdate(args: Row, request: Request) {
  validateNumberUpdate(args);
  const { raw, data } = await save(request, {
    initiativeId: String(args.id),
    ...(args.workspace_id === undefined ? {} : { workspaceId: z.string().uuid().parse(args.workspace_id) }),
    number: initiativeNumberFields.parse(args.fields).number,
    key: idempotencyKeySchema.parse(args.idempotency_key),
  });
  return {
    _v2_tool: 'orgx_write' as const, operation: 'update' as const, ok: true, updated: true, type: 'initiative', id: data.initiative_id,
    data: { number: data.number, change: data.change }, message: message(data), ...(raw.meta ? { meta: raw.meta } : {}),
  };
}

/** The initiative is already made, so a number that will not save is reported and never fails the creation. */
export async function saveFirstNumber(request: Request, input: { initiativeId: string; workspaceId?: string; number: unknown; key: string }): Promise<string | null> {
  try {
    await save(request, input);
    return null;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn('[outcome-number] not saved', { initiativeId: input.initiativeId, error: reason });
    return `The initiative was made, but its number was not saved: ${reason}`.slice(0, 400);
  }
}
