import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { installIdempotencyKeyGuard } from '../src/idempotencyKeys';
import { refusedArgumentIssues } from '../src/mcpValidationTelemetry';

async function refuse(inputSchema: z.ZodType, args: unknown): Promise<string> {
  const server = new McpServer({ name: 'union-error', version: '1' });
  installIdempotencyKeyGuard(server);
  const validate = (server as unknown as { validateToolInput: (tool: unknown, args: unknown, name: string) => Promise<unknown> }).validateToolInput;
  return validate({ inputSchema }, args, 'orgx_update_work').then(() => 'accepted', (error: Error) => error.message);
}
const schema = z.object({
  id: z.string(),
  fields: z.union([
    z.object({ number: z.object({ value: z.number() }) }).strict(),
    z.object({ title: z.string().optional(), priority: z.enum(['low', 'high']).optional() }).strict(),
  ]),
});

describe('a refused field that accepts several shapes', () => {
  it('names the field inside it and the values it takes', async () => {
    const message = await refuse(schema, { id: 'a', fields: { title: 'T', priority: 'urgent' } });
    expect(message).toContain('at fields.priority');
    expect(message).toContain('low');
    expect(message).not.toContain('Invalid input at fields');
    expect(refusedArgumentIssues([{ text: message }])).toEqual([{ code: 'invalid_value' }]);
  });

  it('leaves other refusals and good input alone', async () => {
    expect(await refuse(schema, { fields: { title: 'T' } })).toContain('expected string, received undefined at id');
    expect(await refuse(schema, { id: 'a', fields: { title: 'T' } })).toBe('accepted');
  });
});
