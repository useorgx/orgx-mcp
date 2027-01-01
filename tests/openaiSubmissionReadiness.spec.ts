import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { OPENAI_OUTPUT_SCHEMAS } from '../src/openaiOutputSchemas';
import { CHATGPT_PUBLIC_SURFACE, LEGACY_V2_PUBLIC_SURFACE } from '../src/toolProfiles';
import { getPublicOperationContract } from '../src/publicOperationContracts';
import { isWidgetOnlyTool } from '../src/widgetToolContract';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const submission = JSON.parse(
  readFileSync(resolve(root, 'chatgpt-app-submission.json'), 'utf8')
) as {
  $schema: string;
  app_info: {
    display_name: string;
    subtitle: string;
    description: string;
    category: string;
  };
  tools: Record<
    string,
    {
      annotations: {
        readOnlyHint: boolean;
        openWorldHint: boolean;
        destructiveHint: boolean;
      };
      justifications: Record<string, string>;
    }
  >;
  test_cases: Array<{
    user_prompt: string;
    tools_triggered: string | null;
    expected_output: string;
  }>;
  negative_test_cases: Array<{
    user_prompt: string;
    tools_triggered: string | null;
    expected_output: string;
  }>;
};

const serverJson = JSON.parse(
  readFileSync(resolve(root, 'server.json'), 'utf8')
) as {
  tools: Array<{
    name: string;
    annotations: {
      readOnlyHint: boolean;
      openWorldHint: boolean;
      destructiveHint: boolean;
    };
  }>;
};

const privacyPolicy = readFileSync(
  resolve(root, 'docs/privacy-policy.md'),
  'utf8'
);
const openaiRunbook = readFileSync(
  resolve(root, 'docs/openai-review-runbook.md'),
  'utf8'
);
const contractToolsSource = readFileSync(
  resolve(root, 'src/contractTools.ts'),
  'utf8'
);
const toolDefinitionsSource = readFileSync(
  resolve(root, 'src/toolDefinitions.ts'),
  'utf8'
);
const workerSource = readFileSync(resolve(root, 'src/index.ts'), 'utf8');
const scaffoldControlSource = readFileSync(
  resolve(root, 'src/scaffoldControl.ts'),
  'utf8'
);

type ToolHints = {
  readOnlyHint: boolean;
  openWorldHint: boolean;
  destructiveHint: boolean;
};

const expectedCriticalHints = {
  orgx_get_workspace_context: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
  orgx_search: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
  orgx_get_next_actions: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
  orgx_get_agent_status: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
  orgx_get_initiative_progress: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
  orgx_read_plan: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
  orgx_save_plan: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
  orgx_create_initiative_hierarchy: { readOnlyHint: false, openWorldHint: false, destructiveHint: true },
  orgx_start_agent_task: { readOnlyHint: false, openWorldHint: true, destructiveHint: true },
  orgx_handoff_task: { readOnlyHint: false, openWorldHint: true, destructiveHint: true },
  orgx_launch_initiative: { readOnlyHint: false, openWorldHint: true, destructiveHint: true },
  orgx_open_decision_review: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
  orgx_attach_artifact: { readOnlyHint: false, openWorldHint: true, destructiveHint: false },
  orgx_submit_work_receipt: { readOnlyHint: false, openWorldHint: false, destructiveHint: false },
  orgx_validate_work_receipt: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
  orgx_get_work_receipt: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
  orgx_widget_approve_artifact: { readOnlyHint: false, openWorldHint: true, destructiveHint: true },
} satisfies Record<string, ToolHints>;

const serverToolsByName = new Map(
  serverJson.tools.map((tool) => [tool.name, tool])
);

describe('OpenAI ChatGPT app submission readiness', () => {
  it('keeps app info concise and review-facing', () => {
    expect(submission.$schema).toBe(
      'https://developers.openai.com/apps-sdk/schemas/chatgpt-app-submission.v1.json'
    );
    expect(submission.app_info.display_name).toBe('OrgX');
    expect(submission.app_info.subtitle.length).toBeLessThanOrEqual(30);
    expect(submission.app_info.description).toContain(
      'Proof for AI-delivered work'
    );
    expect(submission.app_info.description).toContain(
      'Agents in ChatGPT, Claude, Cursor, and Codex share one record of decisions and work receipts.'
    );
    expect(submission.app_info.category).toBe('PRODUCTIVITY');
    // ChatGPT has one text about OrgX before it decides to open it, and sees
    // about 250 characters of that text. OpenAI does not say which field fills
    // it, so all three start with the same words: what people ask, and that
    // OrgX saves what they tell it.
    const plugin = JSON.parse(
      readFileSync(resolve(root, 'chatgpt-plugin/plugin.json'), 'utf8')
    ) as {
      description: string;
      extensions: { 'com.openai': { interface: { longDescription: string } } };
    };
    const seen = submission.app_info.description.slice(0, 245);
    expect(plugin.description).toBe(submission.app_info.description);
    expect(
      plugin.extensions['com.openai'].interface.longDescription.slice(0, 245)
    ).toBe(seen);
    for (const words of [
      'When do we ship?',
      'Where did we leave off on the website?',
      'What needs my decision?',
      'What did my agents finish?',
      'It saves facts and rules for them all.',
    ]) {
      expect(seen).toContain(words);
    }
  });

  it('covers every ChatGPT profile tool with matching explicit annotations', () => {
    expect(Object.keys(submission.tools).sort()).toEqual(
      [...CHATGPT_PUBLIC_SURFACE].sort()
    );

    for (const [toolName, submitted] of Object.entries(submission.tools)) {
      const serverTool = serverToolsByName.get(toolName);
      expect(serverTool, `Missing server.json tool: ${toolName}`).toBeDefined();
      expect(submitted.annotations, `${toolName} annotation drift`).toEqual(
        serverTool?.annotations
      );
      expect(Object.values(submitted.justifications)).toHaveLength(3);
      for (const justification of Object.values(submitted.justifications)) {
        expect(justification, `${toolName} has an empty justification`).toEqual(
          expect.any(String)
        );
        expect(justification.trim().length).toBeGreaterThan(20);
      }
    }
  });

  it('keeps operation effects and human authority explicit in the review inventory', () => {
    expect(CHATGPT_PUBLIC_SURFACE).toHaveLength(48);
    expect(CHATGPT_PUBLIC_SURFACE.filter((id) => isWidgetOnlyTool(id))).toHaveLength(7);
    for (const toolName of CHATGPT_PUBLIC_SURFACE) {
      const contract = getPublicOperationContract(toolName);
      expect(contract, toolName).toBeDefined();
      expect(submission.tools[toolName]?.annotations, toolName).toEqual(contract?.annotations);
      expect(serverToolsByName.get(toolName)?.annotations, toolName).toEqual(contract?.annotations);
    }
    for (const [toolName, expectedHints] of Object.entries(expectedCriticalHints)) {
      expect(submission.tools[toolName]?.annotations, toolName).toMatchObject(expectedHints);
    }
    expect(submission.tools.orgx_submit_work_receipt?.justifications.read_only_justification).toContain('producer claims');
    expect(submission.tools.orgx_widget_approve_artifact?.justifications.read_only_justification).toContain('hidden widget metadata');
  });

  it('discloses metric replacement on hierarchy creation while keeping plan validation read-only', () => {
    const id = 'orgx_create_initiative_hierarchy';
    const contract = getPublicOperationContract(id)!;
    const listed = serverToolsByName.get(id);
    expect(contract.description).toContain('number.replace');
    expect(listed).toMatchObject({
      description: contract.description,
      inputSchema: { properties: { number: { properties: { replace: { const: true } } } } },
    });
    expect(submission.tools[id].justifications.destructive_justification).toContain('previous readings');
    expect(getPublicOperationContract('orgx_validate_initiative_plan')?.annotations).toMatchObject({
      readOnlyHint: true, destructiveHint: false, openWorldHint: false,
    });
  });

  it('documents the exact read-only and metered informational hint boundary', () => {
    expect(openaiRunbook).toContain(
      'Strictly read-only tools'
    );
    expect(openaiRunbook).toContain(
      'metered MCP allowance'
    );
    expect(openaiRunbook).toContain(
      'this is not an endpoint-wide stateless guarantee'
    );
    for (const toolName of [
      'orgx_search',
      'orgx_get_next_actions',
      'orgx_get_agent_status',
      'orgx_get_initiative_progress',
    ]) {
      expect(
        submission.tools[toolName]?.justifications.read_only_justification,
        toolName
      ).toContain('metered MCP allowance usage');
    }
  });

  it('requires an exact output schema for every submitted tool', () => {
    expect(Object.keys(OPENAI_OUTPUT_SCHEMAS).sort()).toEqual(
      [...CHATGPT_PUBLIC_SURFACE].sort()
    );
    for (const toolName of CHATGPT_PUBLIC_SURFACE) {
      expect(OPENAI_OUTPUT_SCHEMAS[toolName], toolName).toBeDefined();
      expect(OPENAI_OUTPUT_SCHEMAS[toolName].safeParse, toolName).toEqual(
        expect.any(Function)
      );
    }
    expect(openaiRunbook).toContain('blocking current-release gate');
    expect(openaiRunbook).toContain(
      'all 48 `chatgpt` profile tools publish exact,\n' +
        'tool-specific schemas'
    );
    expect(openaiRunbook).toMatch(/exact,\s+tool-specific `outputSchema`/i);
    expect(openaiRunbook).toMatch(/permissive\s+catch-all `outputSchema`/);
    expect(openaiRunbook).toContain('Do not submit or resubmit');
  });

  it('ties elevated hints to implemented overwrite, dispatch, lifecycle, and external-sync modes', () => {
    expect(contractToolsSource).toMatch(
      /id: 'orgx_bootstrap',[\s\S]*?annotations: \{ readOnlyHint: false, destructiveHint: false, openWorldHint: false \}/
    );
    expect(contractToolsSource).toMatch(
      /id: 'orgx_bootstrap',[\s\S]*?'openai\/visibility': 'public'/
    );
    const bootstrapBranch = workerSource.match(
      /case 'orgx_bootstrap': \{[\s\S]*?case 'orgx_inspect':/
    )?.[0];
    expect(bootstrapBranch).toContain('resolvedContext.changed');
    expect(bootstrapBranch).toContain('await this.saveSessionContext()');
    expect(contractToolsSource).toContain(
      "live_visibility: z.enum(['private', 'public'])"
    );
    expect(workerSource).toContain("if (operation === 'update')");
    expect(workerSource).toContain('buildEntityUpdateRequest({');
    expect(workerSource).toContain(
      "`/api/entities/${encodeURIComponent(String(args.type))}/${encodeURIComponent(String(args.id))}/${encodeURIComponent(String(resolvedAction))}`"
    );
    expect(toolDefinitionsSource).toMatch(
      /id: 'manage_lifecycle',[\s\S]*?destructiveHint: true/
    );
    expect(contractToolsSource).toMatch(
      /id: 'orgx_decide',[\s\S]*?annotations: \{ readOnlyHint: false, destructiveHint: false, openWorldHint: false \}/
    );
    expect(contractToolsSource).toMatch(
      /id: 'approve_agent_work',[\s\S]*?annotations: \{ readOnlyHint: false, destructiveHint: false, openWorldHint: false \}/
    );
    expect(workerSource).toContain("case 'approve_agent_work':");
    expect(workerSource).toContain('directHumanDecisionActionRequired(');
    expect(toolDefinitionsSource).toContain("id: 'approve_decision'");
    expect(toolDefinitionsSource).toContain("id: 'reject_decision'");
    expect(workerSource).toContain(
      'which handles MCP context, stream continuation, and agent resumption.'
    );
    expect(scaffoldControlSource).toContain(
      "const mode = legacyLaunch === false ? 'scaffold' : 'launch';"
    );
    expect(workerSource).toContain("'/api/integrations/work-graph/mirror'");
  });

  it('does not submit internal transports, redundant aliases, or PR consolidation', () => {
    const submittedTools = new Set(Object.keys(submission.tools));
    const excludedTools = [
      'orgx_emit_activity',
      'orgx_request_attention',
      'orgx_poll_attention',
      'orgx_ack_attention',
      'orgx_request_question',
      'orgx_poll_question',
      'orgx_emit_execution_graph',
      'query_org_memory',
      'recall_memory',
      'recommend_next_action',
      'track_project_progress',
      'delegate_agent_task',
      'spawn_agent_task',
      'consolidate_pr',
      'orgx_write', 'orgx_act', 'orgx_plan', 'orgx_spawn', 'orgx_decide',
      'manage_lifecycle', 'approve_decision', 'reject_decision', 'approve_agent_work', 'scaffold_initiative',
    ];

    for (const toolName of excludedTools) {
      expect(submittedTools.has(toolName), `${toolName} should be excluded`).toBe(
        false
      );
    }
  });

  it('submits deterministic positive and negative test cases', () => {
    expect(submission.test_cases).toHaveLength(5);
    expect(submission.negative_test_cases).toHaveLength(3);

    for (const testCase of submission.test_cases) {
      expect(testCase.tools_triggered, testCase.user_prompt).toEqual(
        expect.any(String)
      );
      expect(
        serverToolsByName.has(testCase.tools_triggered as string),
        `${testCase.user_prompt} references missing tool ${testCase.tools_triggered}`
      ).toBe(true);
      expect(testCase.expected_output.length).toBeGreaterThan(60);
      expect(openaiRunbook).toContain(testCase.user_prompt);
      expect(openaiRunbook).toContain(testCase.tools_triggered as string);
    }

    for (const testCase of submission.negative_test_cases) {
      expect(testCase.tools_triggered).toBeNull();
      expect(testCase.expected_output).toMatch(/should not|must not|refuse/i);
      expect(openaiRunbook).toContain(testCase.user_prompt);
    }
  });

  it('documents enabled-surface and output privacy verification for reviewers', () => {
    const requiredRunbookPhrases = [
      'ChatGPT web/desktop',
      'Codex',
      'every enabled ChatGPT and Codex review surface',
      'including mobile if the portal',
      'tool responses',
      'nested widget payloads',
      'raw access tokens',
      'internal request IDs',
      'Do not mark the plugin ready for resubmission',
    ];

    for (const phrase of requiredRunbookPhrases) {
      expect(openaiRunbook).toContain(phrase);
    }
  });

  it('documents the optional fail-closed OpenAI domain challenge binding', () => {
    const requiredRunbookPhrases = [
      '/.well-known/openai-apps-challenge',
      'OPENAI_APPS_CHALLENGE_TOKEN',
      '404',
      'no-store',
      'portal issues a new challenge',
    ];

    for (const phrase of requiredRunbookPhrases) {
      expect(openaiRunbook).toContain(phrase);
    }
  });

  it('publishes complete privacy disclosures for current tool inputs and outputs', () => {
    const requiredPolicyPhrases = [
      'Tool inputs',
      'Tool outputs',
      'OAuth and MCP session data',
      'Operational telemetry',
      'Data Recipients And Processors',
      'OpenAI',
      'ChatGPT',
      'Retention',
      'User Controls',
      'access tokens',
      'refresh tokens',
      'workspace',
      'decisions',
      'initiatives',
      'agent',
      'artifacts',
      'GitHub pull request URLs',
      'We do not sell',
    ];

    for (const phrase of requiredPolicyPhrases) {
      expect(privacyPolicy).toContain(phrase);
    }
  });
});
