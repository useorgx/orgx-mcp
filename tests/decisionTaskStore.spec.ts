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

const DECISION = '2ca58b6b-58db-4b81-9578-e570fa31653f';
const WORKSPACE = '40229c90-5eff-4a31-aa1a-0cd514317775';
const INITIAL_SCOPE = { sessionId: 'session', userId: 'authenticated-user', workspaceId: WORKSPACE };
const decisionRequest = {
  method: 'tools/call',
  params: { name: WAIT_DECISION_TOOL_ID, arguments: { decision_id: DECISION, workspace_id: WORKSPACE } },
};
const databases: DatabaseSync[] = [];
afterEach(() => { for (const db of databases.splice(0)) db.close(); });

function fixture(initialStatus = 'pending') {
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
  const open = () => new DecisionTaskStore(sql, () => state.scope, read, () => state.now);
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
