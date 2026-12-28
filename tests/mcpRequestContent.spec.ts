import { describe, expect, it } from 'vitest';
import { cleanText, cleanValue } from '../src/contentCleaning';
import { CHANGE_REQUEST_TOOLS, readMcpRequestContent, REQUEST_CONTENT_LIMIT } from '../src/mcpRequestContent';

// Joined at run time so no secret scanner reads this file as a leak.
const j = (...parts: string[]) => parts.join('');
const body = 'Ab3dEf6hIj9kLm2nOp5q';

describe('content cleaning', () => {
  it.each([
    ['OpenAI key', j('sk-', 'proj-', body)],
    ['Anthropic key', j('sk-', 'ant-api03-', body)],
    ['Stripe key', j('sk_', 'live_', body)],
    ['OrgX key', j('oxk', '_', body)],
    ['GitHub token', j('ghp', '_', body)],
    ['Slack token', j('xox', 'b-1234567890-', body)],
    ['AWS key id', j('AKIA', 'IOSFODNN7EXAMPLE')],
    ['JWT', j('eyJ', 'hbGciOiJIUzI1', '.eyJ', 'zdWIiOiIxMjM0', '.', body)],
    ['env line', `SUPABASE_SERVICE_KEY=${body}`],
    ['prose password', `the password is ${body}`],
    ['link token', `https://x.test/cb?token=${body}`],
    ['cut-off private key', j('-----BEGIN RSA ', 'PRIVATE KEY-----\n', body)],
  ])('removes a %s', (_label, secret) => {
    const cleaned = cleanText(`before ${secret} after`);
    expect(cleaned).not.toContain(body);
    expect(cleaned).not.toContain('IOSFODNN7EXAMPLE');
    expect(cleaned).toContain('[removed: secret]');
    expect(cleaned.startsWith('before ')).toBe(true);
  });

  it('removes a login inside a link and keeps the host', () => {
    expect(cleanText('use postgres://app:hunter2pass@db.test:5432/prod')).toBe('use postgres://[removed: secret]db.test:5432/prod');
  });

  it('removes contact and account details', () => {
    const counts = {};
    const text = cleanText('Mail pat@example.com, call +1 415-555-0137 or (415) 555-0137, card 4242 4242 4242 4242, SSN 078-05-1120', counts);
    expect(text).toBe('Mail [removed: email], call [removed: phone] or [removed: phone], card [removed: account], SSN [removed: account]');
    expect(counts).toEqual({ email: 1, phone: 2, account: 2 });
  });

  it('leaves ordinary work text alone', () => {
    const text = 'Task 07bc6dfe-1c2d-4e5f-8a9b-0c1d2e3f4a5b, commit e51d522aa91b, PR https://github.com/useorgx/orgx-mcp/pull/711, 2026-12-28, 1,240 tests, v1.27.3, $48,000, 10.0.0.1, the token budget is 4000, key results: ship it';
    expect(cleanText(text)).toBe(text);
  });

  it('blanks fields named like a secret at any depth, not token counts', () => {
    expect(cleanValue({ fields: { apiKey: 'abc', max_tokens: 50, items: [{ password: 1234 }] }, title: 'Ship' })).toEqual({
      fields: { apiKey: '[removed: secret]', max_tokens: 50, items: [{ password: '[removed: secret]' }] }, title: 'Ship',
    });
  });
});

describe('change request contents', () => {
  const args = { type: 'task', _context: { client: { name: 'codex' } }, fields: { description: `Plan. Mail pat@example.com ${j('sk-', 'proj-', body)}` } };

  it('is off unless the setting says changes', () => {
    for (const setting of [undefined, 'off', 'all']) expect(readMcpRequestContent({ setting, toolName: 'orgx_update_work', args })).toBeNull();
  });

  it('keeps changes, and nothing for lookups, setup or unknown tools', () => {
    const kept = (toolName: string) => readMcpRequestContent({ setting: 'changes', toolName, args });
    expect(CHANGE_REQUEST_TOOLS.has('orgx_create_task')).toBe(true);
    for (const tool of ['orgx_search', 'orgx_inspect', 'orgx_get_next_actions', 'orgx_bootstrap', 'workspace', 'account_upgrade', 'something_new']) expect(kept(tool)).toBeNull();
    const content = kept('orgx_update_work')!;
    expect(content.request).toContain('Plan. Mail [removed: email] [removed: secret]');
    expect(content.request).not.toContain('_context');
    expect(content.removed).toEqual({ email: 1, secret: 1 });
  });

  it('cleans before it cuts, so half a key never survives', () => {
    const secret = j('sk-', 'proj-', body.repeat(3));
    const lead = 'x'.repeat(REQUEST_CONTENT_LIMIT - 30);
    const content = readMcpRequestContent({ setting: 'changes', toolName: 'orgx_update_work', args: { t: `${lead} ${secret}` } })!;
    expect(content.request).not.toContain('sk-');
    const cut = readMcpRequestContent({ setting: 'changes', toolName: 'orgx_update_work', args: { t: 'x '.repeat(REQUEST_CONTENT_LIMIT) } })!;
    expect(cut.shortened).toBe(true);
    expect(cut.request).toHaveLength(REQUEST_CONTENT_LIMIT);
  });

  it('keeps the cleaned reply', () => {
    const content = readMcpRequestContent({ setting: 'changes', toolName: 'orgx_update_work', args,
      response: { result: { content: [{ type: 'text', text: 'Saved for pat@example.com' }] } } });
    expect(content?.reply).toBe('Saved for [removed: email]');
  });
});
