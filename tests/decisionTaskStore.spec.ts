import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolResultSchema, CreateTaskResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  DecisionTaskStore, readDecisionTaskObservation, WAIT_DECISION_TOOL_ID,
  type DecisionTaskScope,
} from '../src/decisionTaskStore';
import { readDecisionWake, type DecisionWake } from '../src/decisionTaskWake';

const DECISION = '2ca58b6b-58db-4b81-9578-e570fa31653f';
const WORKSPACE = '40229c90-5eff-4a31-aa1a-0cd514317775';
const INITIAL_SCOPE = { sessionId: 'session', userId: 'authenticated-user', workspaceId: WORKSPACE };
const decisionRequest = {
  method: 'tools/call',
  params: { name: WAIT_DECISION_TOOL_ID, arguments: { decision_id: DECISION, workspace_id: WORKSPACE } },
};
const databases: DatabaseSync[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

function fixture(initialStatus = 'pending', wake?: DecisionWake) {
  const db = new DatabaseSync(':memory:');
  databases.push(db);
  // Cloudflare's exec applies statements eagerly, even when the cursor is unused.
  const sql = {
    exec(query: string, ...params: SQLInputValue[]) {
      const rows = db.prepare(query).all(...params);
      return { toArray: () => rows };
    },
  } as unknown as SqlStorage;
  const state = { scope: INITIAL_SCOPE as DecisionTaskScope | null, status: initialStatus, now: 1_000 };
  const read = vi.fn(async (id: string, workspaceId: string) => ({ id, workspace_id: workspaceId, status: state.status }));
  const open = () => new DecisionTaskStore(sql, () => state.scope, read, () => state.now, wake);
  return { db, open, store: open(), state, read };
}

describe('durable approval waits', () => {
  it('recovers after recreating the task store and checks the current decision only at its poll interval', async () => {
    const { store, open, state, read, db } = fixture();
    const task = await store.createTask({}, 1, decisionRequest, INITIAL_SCOPE.sessionId);
    expect(task).toMatchObject({ status: 'input_required', pollInterval: 15_000 });
    expect(db.prepare('SELECT user_id, workspace_id, status FROM orgx_decision_waits').get())
      .toMatchObject({ user_id: INITIAL_SCOPE.userId, workspace_id: WORKSPACE, status: 'input_required' });
    const recovered = open();
    expect(await recovered.getTask(task.taskId)).toEqual(task);
    expect(read).toHaveBeenCalledTimes(1);

    state.now += 15_000;
    state.status = 'declined';
    expect(await recovered.getTask(task.taskId)).toMatchObject({ status: 'completed' });
    expect(await open().getTaskResult(task.taskId)).toMatchObject({ structuredContent: {
      id: DECISION, workspace_id: WORKSPACE, status: 'declined',
    } });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('keeps approval waits private to the current scope and requires a canonical decision', async () => {
    const { store, state, read } = fixture('approved');
    const task = await store.createTask({}, 1, decisionRequest);
    expect(await store.getTask(task.taskId, 'another-session')).toBeNull();
    await expect(store.getTaskResult(task.taskId, 'another-session')).rejects.toThrow('unavailable');
    for (const scope of [{ ...INITIAL_SCOPE, userId: 'other' }, { ...INITIAL_SCOPE, workspaceId: DECISION }]) {
      state.scope = scope;
      expect(await store.getTask(task.taskId)).toBeNull();
      expect(await store.listTasks()).toEqual({ tasks: [] });
    }
    state.scope = INITIAL_SCOPE;
    await expect(store.createTask({}, 1, {
      ...decisionRequest, params: { ...decisionRequest.params, name: 'another-tool' },
    })).rejects.toThrow('unavailable');
    expect(() => readDecisionTaskObservation({ data: { id: DECISION, workspace_id: WORKSPACE, status: 'approved' }, meta: { workspaceId: DECISION } }, DECISION, WORKSPACE))
      .toThrow('unavailable');
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('keeps cancellation terminal when a simultaneous lookup later sees an approval', async () => {
    const { store, state, read } = fixture();
    const task = await store.createTask({}, 1, decisionRequest);
    state.now += 15_000;
    let deliver!: () => void;
    read.mockImplementationOnce((id, workspaceId) => new Promise((resolve) => {
      deliver = () => resolve({ id, workspace_id: workspaceId, status: 'approved' });
    }));
    const status = store.getTask(task.taskId);
    expect(await store.getTask(task.taskId)).toMatchObject({ status: 'input_required' });
    await store.updateTaskStatus(task.taskId, 'cancelled');
    deliver();
    expect(await status).toMatchObject({ status: 'cancelled' });
    expect(await store.getTaskResult(task.taskId)).toMatchObject({ isError: true });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('expires short leases and refuses to resurrect a task after its wait expires', async () => {
    const { store, state, read } = fixture();
    const task = await store.createTask({ ttl: 1 }, 1, decisionRequest);
    expect(task.ttl).toBe(30_000);
    state.now += task.ttl!;
    expect(await store.getTask(task.taskId)).toBeNull();
    await expect(store.storeTaskResult(task.taskId, 'completed', { ok: true })).rejects.toThrow('unavailable');
    expect(await store.listTasks()).toEqual({ tasks: [] });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('shares one event reader and confirms current status before accepting a wake', async () => {
    let finishFirst!: (value: { changed: boolean; cursor: string }) => void;
    let finishSecond!: (value: { changed: boolean; cursor: string }) => void;
    const wake = vi.fn<DecisionWake>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { finishSecond = resolve; }));
    const { store, state, read } = fixture('pending', wake);
    const task = await store.createTask({}, 1, decisionRequest);
    const disconnected = new AbortController();
    const first = store.waitForTaskResult(task.taskId, disconnected.signal);
    const second = store.waitForTaskResult(task.taskId, new AbortController().signal);
    expect(wake).toHaveBeenCalledTimes(1);
    disconnected.abort();
    await expect(first).rejects.toThrow('Request cancelled');
    expect(wake.mock.calls[0]?.[3].aborted).toBe(false);

    finishFirst({ changed: true, cursor: 'old.approval' });
    await vi.waitFor(() => expect(wake).toHaveBeenCalledTimes(2));
    expect(wake.mock.calls[1]?.slice(0, 3)).toEqual([DECISION, WORKSPACE, 'old.approval']);
    expect(await store.getTask(task.taskId)).toMatchObject({ status: 'input_required' });
    state.status = 'approved';
    finishSecond({ changed: true, cursor: 'current.approval' });
    await expect(second).resolves.toMatchObject({ structuredContent: { status: 'approved' } });
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('interrupts the active event reader when the wait is cancelled', async () => {
    const wake = vi.fn<DecisionWake>((_id, _workspace, _cursor, signal) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve({ changed: false }), { once: true });
    }));
    const { store, read } = fixture('pending', wake);
    const task = await store.createTask({}, 1, decisionRequest);
    const result = store.waitForTaskResult(task.taskId, new AbortController().signal);
    await store.updateTaskStatus(task.taskId, 'cancelled');
    await expect(result).resolves.toMatchObject({ isError: true });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('falls back to the existing decision refresh when streaming is unavailable', async () => {
    vi.useFakeTimers();
    try {
      const wake = vi.fn<DecisionWake>().mockRejectedValue(new Error('Upstream stream unavailable'));
      const { store, state, read } = fixture('pending', wake);
      const task = await store.createTask({}, 1, decisionRequest);
      const result = store.waitForTaskResult(task.taskId, new AbortController().signal);
      await vi.advanceTimersByTimeAsync(0);
      expect(read).toHaveBeenCalledTimes(1);
      state.now += 15_000;
      state.status = 'declined';
      await vi.advanceTimersByTimeAsync(15_000);
      await expect(result).resolves.toMatchObject({ structuredContent: { status: 'declined' } });
      expect(wake).toHaveBeenCalledOnce();
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('serves the persisted result through negotiated SDK Tasks methods', async () => {
    const { store, state } = fixture();
    const server = new McpServer({ name: 'orgx-fixture', version: '1' }, {
      taskStore: store, capabilities: { tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } } },
    });
    server.experimental.tasks.registerToolTask(WAIT_DECISION_TOOL_ID, {
      inputSchema: { decision_id: z.string(), workspace_id: z.string() }, execution: { taskSupport: 'required' },
    }, {
      createTask: async (_args, extra) => ({ task: await extra.taskStore.createTask({}) }),
      getTask: async (_args, extra) => extra.taskStore.getTask(extra.taskId),
      getTaskResult: async () => ({ content: [] }),
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'fixture-client', version: '1' });
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      expect(client.getServerCapabilities()?.tasks).toHaveProperty('requests.tools.call');
      const result = await client.request({ ...decisionRequest, method: 'tools/call', params: {
        ...decisionRequest.params, task: { ttl: 60_000 },
      } }, CreateTaskResultSchema);
      expect(result.task.status).toBe('input_required');
      state.now += 15_000;
      state.status = 'approved';
      const tasks = client.experimental.tasks;
      expect(await tasks.getTask(result.task.taskId)).toMatchObject({ status: 'completed' });
      expect(await tasks.getTaskResult(result.task.taskId, CallToolResultSchema)).toMatchObject({ structuredContent: { status: 'approved' } });
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe('decision wake frames', () => {
  it('handles split CRLF frames and cancels the reader after the first scoped event', async () => {
    const cancel = vi.fn();
    const encoder = new TextEncoder();
    const frames = `event: connected\r\ndata: {"workspaceId":"${WORKSPACE}"}\r\n\r\nid: resumable.cursor\r\nevent: ledger_event\r\ndata: {}\r\n\r\n`;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < frames.length; index += 3) controller.enqueue(encoder.encode(frames.slice(index, index + 3)));
      },
      cancel,
    });
    const response = new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    await expect(readDecisionWake(response, WORKSPACE, new AbortController().signal)).resolves.toEqual({
      changed: true, cursor: 'resumable.cursor',
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('refuses a mismatched connected frame instead of reconciling an unrelated decision', async () => {
    const response = new Response(`event: connected\ndata: {"workspaceId":"${DECISION}"}\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
    await expect(readDecisionWake(response, WORKSPACE, new AbortController().signal)).rejects.toThrow('Unexpected decision event stream scope');
  });
});
