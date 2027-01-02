import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  CURRENT_PANEL_SNAPSHOT_TOOL_CONTRACT,
  PANEL_SNAPSHOT_TOOL_CONTRACT,
  PANEL_TOOL_ID,
  PANEL_TOOL_META,
  registerPanelSurface,
  type PanelSurfaceHost,
} from '../src/panelSurface';
import { getKnownToolContract } from '../src/contractTools';
import {
  CHATGPT_TOOL_DEFINITIONS,
  SECURITY_SCHEMES,
  WIDGET_RESOURCES,
  WIDGET_URIS,
} from '../src/toolDefinitions';
import {
  CHATGPT_PUBLIC_SURFACE,
  CLAUDE_DIRECTORY_SURFACE,
  CLAUDE_PLUGIN_SURFACE,
  resolveProfileToolSet,
} from '../src/toolProfiles';
import { getOpenAiOutputSchema } from '../src/openaiOutputSchemas';
import serverManifest from '../server.json';

const workerSource = readFileSync(resolve(process.cwd(), 'src/index.ts'), 'utf8');

type Registration = {
  name: string;
  config: Record<string, unknown> & {
    _meta: Record<string, unknown>;
    inputSchema: Record<string, z.ZodTypeAny>;
    annotations: Record<string, boolean>;
  };
};

function captureRegistration(allowed: ReadonlySet<string> | null = null, currentOperations = false): Registration[] {
  const registrations: Registration[] = [];
  const server = {
    registerTool: vi.fn((name: string, config: Registration['config']) => {
      registrations.push({ name, config });
      return {};
    }),
  };
  registerPanelSurface(server as never, allowed, {} as PanelSurfaceHost, undefined, currentOperations);
  return registrations;
}

describe('orgx_panel_snapshot registration', () => {
  it('keeps panel descriptions independent of the host application', () => {
    for (const contract of [PANEL_SNAPSHOT_TOOL_CONTRACT, CURRENT_PANEL_SNAPSHOT_TOOL_CONTRACT]) {
      expect(contract.description).not.toMatch(/ChatGPT|Claude|Copilot|Gemini|Grok|Codex|Cursor/i);
    }
  });

  it('registers one app-only, read-only tool with the global and thread entrypoints', () => {
    const [registration] = captureRegistration();
    expect(registration?.name).toBe('orgx_panel_snapshot');
    const meta = registration!.config._meta;
    expect(meta.ui).toEqual({ resourceUri: WIDGET_URIS.orgxPanel, visibility: ['app'] });
    expect(meta['openai/ui']).toEqual({
      entrypoints: [{ type: 'global' }, { type: 'thread' }],
    });
    expect(meta['mcp/securitySchemes']).toEqual(SECURITY_SCHEMES.entityReadRequiresAuth);
    expect(registration!.config.annotations).toEqual({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
    expect(WIDGET_URIS.orgxPanel).toMatch(/^ui:\/\/widget\/orgx-panel\.html\?v=/);
  });

  it('takes an optional decision focus, a view, a range, a ledger query or receipt id, and nothing else (no workspace_id)', () => {
    const [registration] = captureRegistration();
    const input = z.object(registration!.config.inputSchema).strict();
    expect(Object.keys(registration!.config.inputSchema)).toEqual(['focus', 'view', 'range', 'query', 'receipt_id']);
    expect(input.safeParse({ view: 'work' }).success).toBe(true);
    expect(input.safeParse({ view: 'history', range: '30d' }).success).toBe(true);
    expect(input.safeParse({ view: 'history', range: 'forever' }).success).toBe(false);
    expect(input.safeParse({ view: 'receipts', query: 'pr:3236' }).success).toBe(true);
    expect(input.safeParse({ view: 'receipt', receipt_id: 'rcpt-1' }).success).toBe(true);
    // view is a plain string so ChatGPT's saved copy of the schema never refuses a
    // newer view; the server ignores views it does not know.
    expect(input.safeParse({ view: 'everything' }).success).toBe(true);
    expect(input.safeParse({ view: 'x'.repeat(40) }).success).toBe(false);
    expect(input.safeParse({}).success).toBe(true);
    expect(
      input.safeParse({ focus: { type: 'decision', id: '3f1c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c' } }).success
    ).toBe(true);
    expect(input.safeParse({ focus: { type: 'artifact', id: '3f1c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c' } }).success).toBe(false);
    expect(input.safeParse({ focus: { type: 'decision', id: 'not-a-uuid' } }).success).toBe(false);
    expect(input.safeParse({ workspace_id: '3f1c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c' }).success).toBe(false);
  });

  it('respects the profile allowlist', () => {
    expect(captureRegistration(new Set(['orgx_search']))).toEqual([]);
    expect(captureRegistration(new Set([PANEL_TOOL_ID]))).toHaveLength(1);
  });

  it('registers the current panel contract with named receipt guidance and a closed panel-only input', () => {
    const [registration] = captureRegistration(new Set([PANEL_TOOL_ID]), true);
    expect(registration!.config.description).toBe(CURRENT_PANEL_SNAPSHOT_TOOL_CONTRACT.description);
    expect(registration!.config.annotations).toEqual(CURRENT_PANEL_SNAPSHOT_TOOL_CONTRACT.annotations);
    expect(registration!.config._meta['mcp/securitySchemes']).toEqual(CURRENT_PANEL_SNAPSHOT_TOOL_CONTRACT.securitySchemes);
    const input = registration!.config.inputSchema as unknown as z.ZodObject<z.ZodRawShape>;
    expect(Object.keys(input.shape)).toEqual(['focus', 'view', 'range', 'output_id']);
    expect(input.safeParse({ view: 'work' }).success).toBe(true);
    expect(input.safeParse({ view: 'history', range: '30d' }).success).toBe(true);
    for (const args of [
      { view: 'receipts' },
      { query: 'pr:3236' },
      { view: 'outputs', query: '3f1c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c' },
      { view: 'outputs', output_id: 'pr:3236' },
      { view: 'outputs', output_id: 'x'.repeat(300) },
      { receipt_id: 'rcpt-1' },
      { workspace_id: 'workspace' },
    ]) {
      expect(input.safeParse(args).success).toBe(false);
    }
  });

  it('accepts the Outputs summary read the panel makes for the selected output', () => {
    const [registration] = captureRegistration(new Set([PANEL_TOOL_ID]), true);
    const input = registration!.config.inputSchema as unknown as z.ZodObject<z.ZodRawShape>;
    const panelApp = readFileSync(resolve(process.cwd(), 'public/widgets/shared/panel/panel-app.js'), 'utf8');
    // The panel's own call shape: the selected output id as `output_id` on view "outputs"
    // (`query` stays retired from current contracts).
    expect(panelApp).toContain("R.callToolResult('orgx_panel_snapshot', { view: 'outputs', output_id: id })");
    expect(input.safeParse({ view: 'outputs', output_id: '3f1c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c' }).success).toBe(true);
    expect(input.safeParse({ view: 'outputs' }).success).toBe(true);
  });

  it('is app-only on the shared ChatGPT, v2 and directory surfaces, with an exact output schema and manifest entry', () => {
    expect(CHATGPT_PUBLIC_SURFACE).toContain(PANEL_TOOL_ID);
    expect(resolveProfileToolSet('v2')?.has(PANEL_TOOL_ID)).toBe(true);
    expect(CLAUDE_DIRECTORY_SURFACE).toContain(PANEL_TOOL_ID);
    expect(CLAUDE_PLUGIN_SURFACE).not.toContain(PANEL_TOOL_ID as never);
    expect(getKnownToolContract(PANEL_TOOL_ID)?.securitySchemes).toEqual(
      PANEL_SNAPSHOT_TOOL_CONTRACT.securitySchemes
    );
    expect(getOpenAiOutputSchema(PANEL_TOOL_ID)).toBeDefined();
    expect(PANEL_TOOL_META.ui).toMatchObject({ visibility: ['app'] });
    const manifest = serverManifest.tools.find((tool) => tool.name === PANEL_TOOL_ID);
    expect(manifest?.annotations).toEqual(CURRENT_PANEL_SNAPSHOT_TOOL_CONTRACT.annotations);
    expect(manifest?.description).toBe(CURRENT_PANEL_SNAPSHOT_TOOL_CONTRACT.description);
  });

  it('is wired from index.ts with one call, never touches session state, and grants only its own feed', () => {
    expect(workerSource.match(/registerPanelSurface\(/g)).toHaveLength(1);
    const adapterStart = workerSource.indexOf('private panelSurfaceHost(): PanelSurfaceHost {');
    const adapterEnd = workerSource.indexOf('private maybeUpdateSessionInitiativeContext(', adapterStart);
    expect(adapterStart).toBeGreaterThan(0);
    const adapter = workerSource.slice(adapterStart, adapterEnd);
    expect(adapter).toContain('_widget_meta_channel: true');
    expect(adapter).not.toMatch(/maybeUpdateSessionInitiativeContext|saveSessionContext|signStreamToken/);
    // The one grant it mints is the panel feed, refreshed by re-reading itself.
    expect(adapter.match(/buildStreamGrant\(/g)).toHaveLength(1);
    expect(adapter).toContain('feedType: PANEL_FEED_TYPE');
    expect(adapter).toContain("refreshTool: 'orgx_panel_snapshot'");
    // Both reads are marked as a live refresh, which the app exempts from the allowance.
    expect(adapter.match(/usage_class: LIVE_REFRESH_USAGE_CLASS/g)).toHaveLength(2);
    const panelSource = readFileSync(resolve(process.cwd(), 'src/panelSurface.ts'), 'utf8');
    expect(panelSource).not.toMatch(/maybeUpdateSessionInitiativeContext|buildStreamGrant|signStreamToken/);
  });

  it('publishes the panel resource through the shared widget path with its display modes', () => {
    const panel = WIDGET_RESOURCES.find((widget) => widget.uri === WIDGET_URIS.orgxPanel);
    expect(panel).toMatchObject({
      name: 'orgx-panel-widget',
      contentMeta: { 'openai/ui': { availableDisplayModes: ['inline', 'fullscreen'] } },
    });
    expect(workerSource).toContain("'contentMeta' in widget ? (widget.contentMeta as Record<string, unknown>) : null");
    expect(PANEL_TOOL_META['openai/widgetAccessible']).toBe(true);
  });

  it('leaves the existing decision tools and their widget contract unchanged', () => {
    const byId = new Map(CHATGPT_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]));
    const pending = byId.get('get_pending_decisions') as { _meta: Record<string, unknown> } | undefined;
    expect(pending?._meta.ui).toEqual({ resourceUri: WIDGET_URIS.decisions });
    expect(pending?._meta['openai/ui']).toBeUndefined();
    const decide = byId.get('orgx_widget_decide') as { _meta: Record<string, unknown> } | undefined;
    expect(decide?._meta['openai/widgetAccessible']).toBe(true);
    for (const tool of CHATGPT_TOOL_DEFINITIONS) {
      expect((tool._meta as Record<string, unknown>)['openai/ui'], tool.id).toBeUndefined();
    }
  });
});
