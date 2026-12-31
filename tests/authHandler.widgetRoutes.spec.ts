import { describe, expect, it, vi } from 'vitest';

import serverManifest from '../server.json';
import { authHandler } from '../src/authHandler';
import {
  OUTPUT_TEMPLATE_URIS,
  WIDGET_RESOURCES,
  WIDGET_URIS,
} from '../src/toolDefinitions';
import { toSkybridgeResourceUri } from '../src/widgetConfig';

describe('authHandler widget compatibility routes', () => {
  it.each([
    [
      '/.well-known/oauth-protected-resource',
      'resource_documentation',
      'https://docs.useorgx.com/docs/api/mcp-protocol#oauth-scopes',
    ],
    ['/codex', 'documentation', 'https://docs.useorgx.com/docs/guides/toolkit'],
    [
      '/cursor',
      'documentation',
      'https://docs.useorgx.com/docs/guides/cursor-mcp-setup',
    ],
  ])('sends readers of %s to a docs page that exists', async (path, key, url) => {
    const response = await authHandler.fetch(
      new Request(`https://mcp.useorgx.com${path}`),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ [key]: url });
  });

  it('normalizes a PEM Ed25519 key to the registry raw-key record', async () => {
    const raw = Uint8Array.from({ length: 32 }, (_, index) => index + 1);
    const spkiPrefix = Uint8Array.from([
      0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21,
      0x00,
    ]);
    const pemPayload = Buffer.concat([spkiPrefix, raw]).toString('base64');
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/.well-known/mcp-registry-auth'),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
        MCP_REGISTRY_PUBKEY: `-----BEGIN PUBLIC KEY-----\n${pemPayload}\n-----END PUBLIC KEY-----`,
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(
      `v=MCPv1; k=ed25519; p=${Buffer.from(raw).toString('base64')}`
    );
  });

  it('rejects malformed registry public keys', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/.well-known/mcp-registry-auth'),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
        MCP_REGISTRY_PUBKEY: 'not-a-key',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(503);
  });

  it('serves a derived Smithery server card from the worker origin', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/.well-known/mcp/server-card.json'),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = (await response.json()) as {
      serverInfo?: { name?: string; version?: string };
      authentication?: { required?: boolean; schemes?: string[] };
      tools?: Array<{ name?: string; inputSchema?: { type?: string } }>;
      resources?: Array<{ uri?: string }>;
    };
    expect(body.serverInfo?.name).toBe(
      'OrgX MCP — Proof for AI-Delivered Work'
    );
    expect(body.serverInfo?.version).toBeTruthy();
    expect(body.authentication).toEqual({
      required: true,
      schemes: ['oauth2'],
    });
    expect(body.tools?.length).toBeGreaterThan(0);
    expect(body.tools?.[0]?.inputSchema?.type).toBe('object');
    const scaffoldResource = body.resources?.find(
      (resource) => resource.uri === WIDGET_URIS.scaffoldedInitiative
    );
    const scaffoldSkybridgeResource = body.resources?.find(
      (resource) => resource.uri === OUTPUT_TEMPLATE_URIS.scaffoldedInitiative
    );
    expect(scaffoldResource).toBeTruthy();
    expect(scaffoldSkybridgeResource).toBeTruthy();
    for (const widget of WIDGET_RESOURCES) {
      expect(
        body.resources?.some((resource) => resource.uri === widget.uri),
        `${widget.name} missing from server card resources`
      ).toBe(true);
      expect(
        body.resources?.some(
          (resource) => resource.uri === toSkybridgeResourceUri(widget.uri)
        ),
        `${widget.name} skybridge resource missing from server card resources`
      ).toBe(true);
    }
  });

  it('serves the live server.json manifest from the worker origin', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/server.json'),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = (await response.json()) as typeof serverManifest;
    expect(body.name).toBe('com.useorgx/orgx-mcp');
    expect(body.websiteUrl).toBe('https://useorgx.com');
    expect(body.auth).toEqual(serverManifest.auth);
    const resources = new Set(body.resources.map((resource) => resource.uri));
    expect(body.tools.map((tool) => tool.name)).toEqual(
      serverManifest.tools.map((tool) => tool.name)
    );
    for (const [index, tool] of body.tools.entries()) {
      const original = serverManifest.tools[index]._meta;
      for (const [uri, previous] of [
        [tool._meta.ui.resourceUri, original.ui.resourceUri],
        [tool._meta['openai/outputTemplate'], original['openai/outputTemplate']],
      ]) {
        expect(uri?.split('?')[0], tool.name).toBe(previous?.split('?')[0]);
        if (uri) expect(resources, tool.name).toContain(uri);
      }
    }
    expect(
      body.resources?.some(
        (resource) => resource.uri === WIDGET_URIS.scaffoldedInitiative
      )
    ).toBe(true);
    expect(
      body.resources?.some(
        (resource) => resource.uri === 'ui://widget/scaffolded-initiative.html'
      )
    ).toBe(false);
    for (const widget of WIDGET_RESOURCES) {
      expect(
        body.resources?.some((resource) => resource.uri === widget.uri),
        `${widget.name} missing from server.json resources`
      ).toBe(true);
      expect(
        body.resources?.some(
          (resource) => resource.uri === toSkybridgeResourceUri(widget.uri)
        ),
        `${widget.name} skybridge resource missing from server.json resources`
      ).toBe(true);
    }
  });

  it('serves Glama connector ownership metadata from the well-known route', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/.well-known/glama.json'),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = (await response.json()) as {
      $schema?: string;
      maintainers?: Array<{ email?: string }>;
    };
    expect(body.$schema).toBe('https://glama.ai/mcp/schemas/connector.json');
    expect(body.maintainers).toContainEqual({ email: 'reviewers@useorgx.com' });
  });

  it('serves a well-known MCP manifest with integration discovery tools', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/.well-known/mcp.json'),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = (await response.json()) as {
      version?: string;
      public_discovery?: string;
      integration_walkthrough?: string;
      llms?: string;
      server_manifest?: string;
      primary_tools?: string[];
      integration_tool_chain?: string[];
      answer_engine_topics?: string[];
    };

    expect(body.version).toBeTruthy();
    expect(body.public_discovery).toBe('https://mcp.useorgx.com/public');
    expect(body.integration_walkthrough).toBe('https://mcp.useorgx.com/hope-ux');
    expect(body.llms).toBe('https://mcp.useorgx.com/llms.txt');
    expect(body.server_manifest).toBe('https://mcp.useorgx.com/server.json');
    expect(body.primary_tools).toEqual(
      expect.arrayContaining([
        'orgx_create_initiative_hierarchy',
        'orgx_get_initiative_progress',
        'orgx_get_operator_brief',
        'orgx_submit_work_receipt',
      ])
    );
    expect(body.integration_tool_chain).toEqual([
      'orgx_get_workspace_context',
      'orgx_validate_initiative_plan',
      'orgx_create_initiative_hierarchy',
      'orgx_get_initiative_progress',
      'orgx_get_operator_brief',
      'orgx_submit_work_receipt',
    ]);
    expect(body.answer_engine_topics).toContain('OrgX MCP integration');
  });

  it('proxies /api/chatgpt/widgets requests through the assets binding', async () => {
    const assetsFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      expect(url).toBe(
        'https://mcp.useorgx.com/widgets/scaffolded-initiative.html'
      );
      return new Response('<html>scaffolded</html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const response = await authHandler.fetch(
      new Request(
        'https://mcp.useorgx.com/api/chatgpt/widgets/scaffolded-initiative.html',
        {
          headers: { accept: 'text/html' },
        }
      ),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
        ASSETS: {
          fetch: assetsFetch,
        },
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toContain('scaffolded');
    expect(assetsFetch).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('returns an OAuth challenge for non-browser GET / discovery requests', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/', {
        headers: { accept: 'application/json' },
      }),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain(
      'resource_metadata="https://mcp.useorgx.com/.well-known/oauth-protected-resource"'
    );
    const body = (await response.json()) as {
      error?: string;
      error_description?: string;
    };
    expect(body.error).toBe('invalid_token');
    expect(body.error_description).toContain('Re-authorize the OrgX MCP connection');
  });

  it('keeps GET / browser navigations on the landing page', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/', {
        headers: {
          accept: 'text/html',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
          'upgrade-insecure-requests': '1',
        },
      }),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://mcp.useorgx.com/index.html'
    );
  });

  it('keeps text/html callers on the landing page even without browser navigation headers', async () => {
    const response = await authHandler.fetch(
      new Request('https://mcp.useorgx.com/', {
        headers: { accept: 'text/html' },
      }),
      {
        MCP_SERVER_URL: 'https://mcp.useorgx.com',
        ORGX_WEB_URL: 'https://www.useorgx.com',
      },
      {} as ExecutionContext
    );

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://mcp.useorgx.com/index.html'
    );
  });
});
