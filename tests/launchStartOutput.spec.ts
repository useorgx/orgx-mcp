import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it } from 'vitest';
import { withLaunchStart } from '../src/nextTask';
import { installToolResultGuidanceWrapper } from '../src/toolResultRegistration';

const task = { id: 'task-1', title: 'Check the first area', description: null, initiative_id: 'init-1', workstream: null, checks: [] };
const start = { starts_by_itself: false, reason: 'automatic_work_not_set_up', message: 'OrgX has not started any work.' };
const saved = {
  message: start.message, type: 'initiative', transition: { from: 'draft', to: 'active' }, data: { id: 'init-1', status: 'active' },
  initiative_activation: { initiative_id: 'init-1', activated: true, created_stream_count: 0, redispatched_stream_count: 0 },
  _v2_tool: 'orgx_act', _action: 'launch', entity_type: 'initiative', entity_id: 'init-1',
};

async function launchThroughValidator(structuredContent: Record<string, unknown>) {
  const server = new McpServer({ name: 'launch-output-regression', version: '1' });
  installToolResultGuidanceWrapper(server, null, undefined, undefined, false, 'legacy');
  server.registerTool('orgx_launch_initiative', { inputSchema: {} }, async () => ({ content: [], structuredContent }));
  const client = new Client({ name: 'launch-contract-client', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  try { await client.listTools(); return await client.callTool({ name: 'orgx_launch_initiative', arguments: {} }); }
  finally { await Promise.allSettled([client.close(), server.close()]); }
}

describe('launch when nothing starts by itself', () => {
  it('reaches the client with the first task and how to finish it', async () => {
    const result = await launchThroughValidator(withLaunchStart({ ...saved, launch_start: { ...start, next_task: task } }));
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      launch_start: { ...start, next_task: { id: 'task-1', finish_with: { tool: 'orgx_complete_work_with_proof', args: { type: 'task', id: 'task-1' } } } },
    });
  });

  it.each([
    ['no first task', start, start],
    ['a malformed first task', { ...start, next_task: { id: 7 } }, start],
    ['a malformed answer', 'later', undefined],
  ])('still reports the saved launch with %s', async (_name, launch_start, expected) => {
    const result = await launchThroughValidator(withLaunchStart({ ...saved, launch_start }));
    expect(result.isError).not.toBe(true);
    expect((result.structuredContent as Record<string, unknown>).launch_start).toEqual(expected);
    expect(result.structuredContent).toMatchObject({ entity_id: 'init-1', transition: { to: 'active' } });
  });

  it('leaves an ordinary launch answer as it is', () => {
    expect(withLaunchStart(saved)).toBe(saved);
  });
});
