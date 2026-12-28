import { z } from 'zod';
import { describeNumberStep, type NumberStep } from './outcomeNumber';

type Row = Record<string, unknown>;
type Read = (path: string) => Promise<Row>;
const row = (value: unknown): Row | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : null;

/** The record is already saved, so naming what comes next never holds the answer up for longer than this. */
const NEXT_TASK_WAIT_MS = 3_000;

export const nextTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  initiative_id: z.string(),
  workstream: z.string().nullable(),
  checks: z.array(z.string()),
  /** OrgX cannot run it for this account, so this chat is where it gets done. */
  do_in_chat: z.boolean().optional(),
  how: z.string(),
  finish_with: z.object({ tool: z.literal('orgx_complete_work_with_proof'), args: z.object({ type: z.literal('task'), id: z.string() }).strict() }).strict(),
}).strict();
export type NextTask = z.infer<typeof nextTaskSchema>;

const HOW =
  'If the person wants to carry on, do this task here with the tools and files you already have, and hold the work to every check. ' +
  'Then finish it with finish_with, adding check: the finished work, what you told the person, and the sources you used. Starting it needs no launch and no paid run.';

export const finishStepSchema = z.object({
  how: z.string(),
  tool: z.literal('orgx_complete_work_with_proof'),
  args: z.object({ type: z.literal('task'), id: z.string() }).strict(),
}).strict();

const FINISH_HOW =
  'An update never finishes a task. If the work is done, finish the task with this tool, adding check: the finished work, what you told the person, and the sources you used. If work remains, carry on.';

const CLOSED = new Set(['done', 'completed', 'cancelled', 'canceled', 'archived']);

/** An agent can keep notes on a task forever without closing it, so a saved task update says how to finish it. */
export function withFinishStep<T extends { content?: unknown; structuredContent?: unknown; isError?: boolean }>(result: T, taskId: unknown): T {
  const saved = row(result.structuredContent);
  if (result.isError || !saved || typeof taskId !== 'string' || !taskId) return result;
  const status = (row(saved.data) ?? row(saved.entity))?.status;
  if (typeof status === 'string' && CLOSED.has(status)) return result;
  const finish = { how: FINISH_HOW, tool: 'orgx_complete_work_with_proof' as const, args: { type: 'task' as const, id: taskId } };
  return {
    ...result,
    content: [...(Array.isArray(result.content) ? result.content : []),
      { type: 'text', text: `${FINISH_HOW} Tool: ${finish.tool} type="task" id="${taskId}".` }],
    structuredContent: { ...saved, finish_with: finish },
  };
}

/** What OrgX named, with how to do it and how to finish it. Anything malformed is left out. */
export function describeNextTask(value: unknown, extra: { do_in_chat?: boolean } = {}): NextTask | null {
  const task = row(value);
  if (!task || typeof task.id !== 'string' || !task.id) return null;
  const parsed = nextTaskSchema.safeParse({
    id: task.id,
    title: task.title,
    description: task.description ?? null,
    initiative_id: task.initiative_id,
    workstream: task.workstream ?? null,
    checks: task.checks ?? [],
    ...extra,
    how: HOW,
    finish_with: { tool: 'orgx_complete_work_with_proof', args: { type: 'task', id: task.id } },
  });
  return parsed.success ? parsed.data : null;
}

/** Launch's answer when nothing starts by itself: why, and the first task to do here. */
export const launchStartSchema = z.object({
  starts_by_itself: z.boolean(),
  reason: z.string(),
  message: z.string(),
  next_task: nextTaskSchema.optional(),
});

/** The launch is already saved, so a malformed part is left out and never turns the answer into an error. */
export function withLaunchStart(raw: Row): Row {
  if (!('launch_start' in raw)) return raw;
  const { launch_start, ...rest } = raw;
  const { next_task, ...start } = row(launch_start) ?? {};
  const next = describeNextTask(next_task);
  const parsed = launchStartSchema.safeParse({ ...start, ...(next ? { next_task: next } : {}) });
  return parsed.success ? { ...rest, launch_start: parsed.data } : rest;
}

/** Finishing a task names the next one; say how to do it, or leave it out. */
export function withNextTask(raw: Row): Row {
  const data = row(raw.data);
  if (!data || !('next_task' in data)) return raw;
  const { next_task, ...rest } = data;
  const next = describeNextTask(next_task);
  return { ...raw, data: { ...rest, ...(next ? { next_task: next } : {}) } };
}

async function quietly(read: Read, path: string): Promise<Row | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('took too long')), NEXT_TASK_WAIT_MS);
  });
  try {
    return await Promise.race([read(path), limit]);
  } catch (error) {
    console.warn('[next-task] could not be read', { error: error instanceof Error ? error.message : String(error) });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type Look = { read: Read; initiativeId: string | null | undefined; workspaceId: string | null | undefined; launching?: boolean };

/**
 * What the chat looking at an initiative can do next: its first task, and
 * anything still owed on the number it is meant to move.
 *
 * While OrgX is being asked to launch, the task belongs to OrgX's own run, so
 * it is named only when OrgX has said it cannot run agents for this account.
 * Two workers on one task is worse than naming none.
 */
export async function nextStepsFor(input: Look): Promise<{ next_task?: NextTask; number?: NumberStep }> {
  if (!input.initiativeId || !input.workspaceId) return {};
  const workspace = encodeURIComponent(input.workspaceId);
  const [next, status] = await Promise.all([
    quietly(input.read, `/api/v1/work/next?workspace_id=${workspace}&initiative_id=${encodeURIComponent(input.initiativeId)}`),
    quietly(input.read, `/api/client/credentials/status?workspace_id=${workspace}`),
  ]);
  const allowed = row(row(status?.data)?.agent_start)?.allowed;
  const task = input.launching && allowed !== false ? null : describeNextTask(next?.data, allowed === false ? { do_in_chat: true } : {});
  const number = describeNumberStep(next?.number, input.initiativeId);
  return { ...(task ? { next_task: task } : {}), ...(number ? { number } : {}) };
}

export async function firstTaskFor(input: Look): Promise<NextTask | null> {
  return (await nextStepsFor(input)).next_task ?? null;
}

/** With no task left to hand over, a finished task may have finished the initiative: ask what its number says now. */
export async function withNumberStep(raw: Row, read: Read): Promise<Row> {
  const data = row(raw.data);
  const initiativeId = row(row(data?.card)?.initiative)?.id;
  const workspaceId = row(raw.meta)?.workspaceId;
  if (!data || data.completed !== true || data.next_task || typeof initiativeId !== 'string' || typeof workspaceId !== 'string') return raw;
  const next = await quietly(read, `/api/v1/work/next?workspace_id=${encodeURIComponent(workspaceId)}&initiative_id=${encodeURIComponent(initiativeId)}`);
  const number = describeNumberStep(next?.number, initiativeId);
  return number?.ask === 'read_again' ? { ...raw, data: { ...data, number } } : raw;
}
