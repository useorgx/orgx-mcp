// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { D1, mountPanel, snapshot } from './fixtures/panel';

const command = 'gh pr merge 123 && echo "Done. Approve  now <em>."\nprintf "ok."';
const widget_actions = { kind: 'decision', actions: ['approve', 'reject'], labels: { approve: 'Allow once', reject: 'Deny' }, reject_requires_reason: false };

it('renders only the private command verbatim and never accepts a bare or stale token', async () => {
  const m = await mountPanel({}, {});
  try {
    const doc = m.dom.window.document;
    const data = snapshot();
    const structuredContent = { ...data, focus: { ...data.focus, widget_actions, detail: 'Command: gh pr merge 999' } };
    const show = async (meta: Record<string, unknown>) => {
      m.app().ontoolresult({ structuredContent, _meta: { 'orgx/widgetApproval': meta } });
      await m.flush();
    };
    const footer = () => doc.querySelector('ox-footer[data-id]');
    await show({ approval_tokens: { [D1]: 'legacy' } });
    expect(footer()).toBeNull();
    await show({ approval_tokens: {}, command_reviews: { [D1]: { command, token: 'exact' } } });
    const code = doc.querySelector('.q-cmd code')!;
    expect(code.textContent).toBe(command);
    expect(code.children).toHaveLength(0);
    const press = () => footer()!.dispatchEvent(new m.dom.window.CustomEvent('ox-primary', { bubbles: true, composed: true }));
    code.textContent = 'clipped';
    press();
    expect(JSON.stringify(m.calls.callServerTool.mock.calls)).not.toContain('orgx_widget_decide');
    code.textContent = command;
    press();
    await m.flush();
    expect(m.calls.callServerTool).toHaveBeenCalledWith(expect.objectContaining({
      name: 'orgx_widget_decide', arguments: expect.objectContaining({ approval_token: 'exact' }),
    }));
  } finally { m.dom.window.close(); }
});
