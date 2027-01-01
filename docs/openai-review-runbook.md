# OpenAI ChatGPT App Review Runbook

This runbook is the reviewer-facing QA plan for resubmitting OrgX after the OpenAI rejection for inconsistent test-case results and incomplete privacy disclosure.

## Scope

Use this runbook before each OpenAI app submission or resubmission. It verifies that:

- submitted ChatGPT test prompts map to exact MCP tools,
- expected outputs are deterministic and reviewable,
- every submitted tool publishes an exact, tool-specific `outputSchema`,
- every enabled ChatGPT and Codex review surface uses the same seeded
  workspace baseline,
- tool responses do not return unnecessary personal identifiers, secrets, raw logs, request IDs, or trace IDs,
- the published privacy policy covers current tool inputs, outputs, recipients, retention, and user controls.

## Public MCP Endpoint

- MCP server URL: `https://mcp.useorgx.com/mcp?profile=chatgpt`
- The `chatgpt` profile exposes only the reviewer-facing canonical workflows
  and widgets. Internal coordination transports, redundant compatibility
  aliases, and `consolidate_pr` are intentionally excluded.
- Product URL: `https://useorgx.com`
- Privacy policy URL: `https://github.com/useorgx/orgx-mcp/blob/main/docs/privacy-policy.md`
- Support URL: `https://github.com/useorgx/orgx-mcp/issues`
- Terms URL: `https://useorgx.com/terms`

## Current Plugin Portal Checklist

Submit through the OpenAI Platform plugin portal at
<https://platform.openai.com/plugins>. Use submission type **With MCP** and
enter the production Universal URL directly. Do not reference an older
integration ID. `chatgpt-app-submission.json` remains the checked-in source of
truth for listing copy, annotations, and tests and uses the current
`https://developers.openai.com/apps-sdk/schemas/chatgpt-app-submission.v1.json`
package schema, but it is not proof that the current portal supports JSON
import.

Before opening review, confirm all of the following in the portal:

- the submitting organization has verified OrgX business identity and the
  operator has Apps Management read/write access, including `api.apps.write`;
- the selected project uses global, not EU-only, data residency;
- website, support, privacy, terms, category, short and long descriptions,
  starter prompts, country/region availability, localization, and release
  notes are populated with one consistent OrgX publisher identity;
- each positive test includes the dedicated seeded-workspace fixture and
  access instructions required to reproduce its expected result;
- the reviewer login is already populated and works without signup, MFA, SMS,
  email confirmation, or private-network access;
- a fresh **Scan Tools** result matches the deployed tool names,
  descriptions, schemas, security schemes, annotations, `_meta`, UI resources,
  CSP, and verified domains;
- all 48 `chatgpt` profile tools (41 model-visible operations and seven
  app-only operations) have non-null, exact
  `outputSchema`, and every standard widget resource includes
  `_meta.ui.domain=https://mcp.useorgx.com` on that profile;
- no other version of this MCP-backed plugin is already under review.

Current first-party submission requirements require a reviewer-accessible
demo-recording URL for remote MCP submissions. Provide a walkthrough of the
main use cases and tools across the supported platforms. For a plugin with UI, use authentic captures from
enabled review surfaces; do not substitute local fixtures or synthetic renders.

Current first-party references: [plugin submission](https://developers.openai.com/plugins/deploy/submission),
[app review requirements](https://developers.openai.com/plugins/deploy/app-review),
[plugin guidelines](https://developers.openai.com/plugins/app-guidelines), and
[ChatGPT/Codex testing](https://developers.openai.com/plugins/deploy/connect-chatgpt).

Strictly read-only tools include `orgx_get_workspace_context`, `orgx_inspect`,
`orgx_get_operator_brief`, `orgx_get_operation_status`,
`orgx_check_execution_readiness`, the plan/decision/receipt reads, receipt and
initiative-plan validation, and `orgx_panel_snapshot`. Four informational tools use
`readOnlyHint: false` because a successful call records metered MCP allowance
usage: `orgx_search`, `orgx_get_next_actions`, `orgx_get_agent_status`, and
`orgx_get_initiative_progress`. These four are non-destructive and closed-world.

`orgx_panel_snapshot` is app-only (`ui.visibility: ["app"]`) and backs the
OrgX panel's global (sidebar) and thread entrypoints. It reads the session
workspace's pending decisions and accepted proof, and never takes a
workspace argument. Approve and Send back in the panel call
`orgx_widget_decide` with a single-use token from the result `_meta`, which
the model never sees. The panel's Done tab also reads Work Ledger receipts
(views `receipts` and `receipt`), and its "Your call" control records a
person's call on a receipt's outcome through `orgx_widget_receipt_call`.
Its Work tab lets a person try a stuck task again, stop it or resume it. Those
presses call the existing `orgx_retry_work`, `orgx_cancel_work` and
`orgx_resume_work` for one task, which is why those three are also
`openai/widgetAccessible`. Stopping asks for confirmation first.

`orgx_submit_work_receipt` imports the complete portable receipt and renders
the Receipt widget (`ui://widget/proof-receipt.html`). Its result separates
`producer_claims`, `receipt_assessment`, and storage effects; import does not
independently verify, accept, or complete work. `orgx_get_work_receipt` returns
bounded evidence and identified criteria with totals, the producer's claims,
and a separately recorded human judgment. The widget labels a producer's
verification claim as "Agent reports verified". Human outcome review is a
distinct protected action, and a missing token links to OrgX review. Evidence
and anchored work open through the host on the declared OrgX and GitHub
origins. A lighter list projection cannot establish that the full receipt
contains no evidence.

The submitted surface exposes each operation directly, including
`orgx_capture_decision`, `orgx_list_pending_decisions`,
`orgx_open_decision_review`, and `orgx_open_artifact_review`. Opening review
does not settle a decision, approve an artifact, or resume execution. The submitted catalog contains no old action routers or ambiguously named
approval entrypoints. Deploy core services and MCP, update client packages and
instructions, then reconnect hosts to import the current tools and widgets.
A stale connection must reconnect; no historical inventory or quiet period
blocks the cutover. Protected human actions still require a signed capability.

Widget resource metadata is profile-aware. The explicit `chatgpt` profile
publishes the standard MCP Apps `ui.domain` for `https://mcp.useorgx.com`.
Claude and every non-ChatGPT profile omit `ui.domain` so the host can assign
its required sandbox origin. Resource CSP is limited to the MCP origin and
`https://cdn.useorgx.com`; outbound widget links remain limited to the declared
OrgX and GitHub origins. No wildcard is permitted.

The worker suppresses local session-context, activation/reentry, analytics,
diagnostic, and success-log writes for these informational tool executions as
defense in depth. Two things are recorded, as fixed labels and never as
content. `orgx_check_execution_readiness` reports whether an agent can start
and which of three reasons applies. The OrgX panel reports what a person does
in it (opens, tab changes, approvals, starts, errors) through
`POST /telemetry/widget`, using a signed grant from the snapshot result; the
snapshot read itself records nothing. Neither applies to a connection that
opted out of telemetry. Separately, the transport keeps one ledger row per
tool call, these included: tool, time, outcome, code, argument names, the ID of
any OrgX record the call named, and the host's conversation ID. For these
informational tools it never keeps the words of a request, reply or error.
The suppression also does not cover documented upstream MCP allowance records
for the four non-read-only tools. The MCP framework may also persist protocol
initialization and connection/session lifecycle state outside a tool
invocation; this is not an endpoint-wide stateless guarantee.

Before review, request `https://mcp.useorgx.com/healthz?check=upstream` and
confirm the primary upstream is healthy at `https://useorgx.com`. A
`fallback_healthy` result proves failover, not reviewer-ready primary latency;
fix or deploy the primary configuration before submitting.

## One Contract, Widget-Only Tools, and Connector Refresh

`tests/surfaceContract.spec.ts` runs the real worker per profile and fails CI
when any of these drift: the runtime `tools/list`, the bootstrap's
`visible_tools` + `widget_only_tools`, `chatgpt-app-submission.json`,
`server.json` (v2), the output schemas, the widget templates (every
`outputTemplate` is a served resource), and the tools each served widget calls
(`src/widgetToolContract.ts`).

Visibility has one rule (`src/toolVisibility.ts`): every listed tool is
model-callable (`ui.visibility: ["model","app"]`, `openai/visibility:
"public"`) except the seven widget-only tools, which are hidden from the model
and callable by widgets (`ui.visibility: ["app"]`, `openai/visibility:
"private"`, `openai/widgetAccessible: true`):

- `orgx_widget_decide` — settles a decision after a person clicks; it also
  requires the single-use HMAC widget approval token the model never sees;
- `orgx_panel_snapshot` — the OrgX panel's read;
- `orgx_widget_receipt_call` — records a person's call (done, partly, not
  done, blocked) on a Work Ledger receipt after they click in the panel;
  before release, verify the compare-and-append RPC migration is applied and
  two distinct tokens for the same receipt revision cannot both append;
  the implemented migration is
  `supabase/migrations/20261020110000_atomic_receipt_outcome_decisions.sql`
  in OrgX core; real isolated PostgreSQL 17.11 and pinned post-commit-learning
  checks pass, while production deployment has not occurred; judgment binds
  the exact immutable receipt document as well as the latest ruling;
- `resume_agent_run` — the agent-status widget's Resume button.
- `orgx_widget_select_workspace` — selects the session workspace after an
  explicit widget interaction;
- `orgx_widget_approve_artifact` — records the person's approval against a
  token-bound artifact revision;
- `orgx_widget_request_artifact_changes` — records the person's change request
  and note against a token-bound artifact revision.

Dedicated artifact reads bind version and precise update time and support
draft/work artifacts by explicit ID. The **new signed work-artifact widget
route only** uses the implemented atomic acceptance/state migration
`supabase/migrations/20261020120000_atomic_widget_artifact_review.sql` in OrgX
core. Source tests and real disposable native PostgreSQL 17.11 checks passed,
including both opposite-click races, snapshot/authority refusal, rollback,
and service-only grants. The migration has not been deployed. Generic/policy
and draft review retain older multi-write semantics; draft acceptance/rework
can occur before a paired-decision conflict. Do not describe those paths as
covered by the new transaction.

Receipt outcomes bind the exact imported document UUID. A judgment on an older
document does not accept a newer import with the same producer ID; legacy
identifier-only judgments remain informational. Post-commit learning uses the
immutable committed UUID; final focused core and scoped semantic/lint checks
pass. The receipt SQL harness also passes import-versus-review races using
the actual import RPC; its negative control removing document comparison
fails as expected.

Release in this order: receipt SQL migration, artifact SQL migration, OrgX
core, MCP, authenticated health/discovery, host connector refresh, then portal
package upload/version creation and Scan Tools. Retain actual receipts for
each step; passing local suites and disposable SQL tests are not deployment.

Every tool a widget calls is also `openai/widgetAccessible: true`. The widget
runtime maps legacy read refreshes to explicit canonical reads, including
`orgx_list_pending_decisions` and `orgx_get_operation_status`. It never maps a
legacy model action into an app-only human transition. The 40 core workflows
plus `orgx_record_plan_edit` are model-visible; seven private callbacks make
the current 48-tool transition surface. Widget buttons require the actual
committed status before announcing success.

ChatGPT imports a connector's tool list when the connector is created or
refreshed, and a widget call to a tool missing from that import fails inside
ChatGPT with `{"detail":"MCP Resource not found"}` before reaching OrgX. After
any deploy that adds, removes, renames, or changes the visibility of a tool,
open the connector in ChatGPT, select **Refresh**, and start a new
conversation. Point developer-mode connectors at
`https://mcp.useorgx.com/mcp?profile=chatgpt` (the reviewed surface); the
default `/mcp` (v2) also carries every widget-called tool.

## Optional Domain Challenge Route

The worker reserves `GET /.well-known/openai-apps-challenge` for OpenAI domain
verification. Configure `OPENAI_APPS_CHALLENGE_TOKEN` only if the submission
portal issues a new challenge. When configured, the route returns that exact
value as `text/plain` with `Cache-Control: no-store`; when unset, it fails
closed with `404`.

Do not commit the issued value. Enter it through Wrangler's interactive secret
prompt, deploy the worker, and compare the live response to the portal value
before asking the portal to verify the domain:

```bash
pnpm wrangler secret put OPENAI_APPS_CHALLENGE_TOKEN --env production
```

An already-verified domain does not require this binding. Removing or rotating
the binding is a separate production operation and should not be inferred from
local route tests.

## Reviewer Workspace Baseline

Run the submitted prompts only against a dedicated OpenAI review workspace.
Before each supported-surface run, reset or bootstrap that workspace so the
baseline is stable.

Expected seeded data:

- 2 initiatives
- 3 workstreams
- 3 milestones
- 5 tasks
- 3 pending decisions

Key seeded initiative titles:

- `Search Copilot Readiness`
- `Workflow Capture Expansion`

Key seeded pending decisions:

- `Approve Search Copilot prompt pack`
- `Approve reviewer workspace reset policy`
- `Confirm widget parity sign-off threshold`

## Submitted Test Cases

These prompts must match `chatgpt-app-submission.json`.

| # | Prompt | Expected tool | Expected result |
|---|--------|---------------|-----------------|
| 1 | `Start OrgX and show my workspace context.` | `orgx_get_workspace_context` | Returns authorized workspace context and work references without exposing access tokens, raw session IDs, or secrets. |
| 2 | `Show me the pending decisions that need approval today.` | `orgx_list_pending_decisions` | Returns the three seeded pending decisions with title, status, urgency or priority, and review context for the person to make a choice. |
| 3 | `What did we decide about Search Copilot readiness?` | `orgx_search` | Returns prior decision and memory context for Search Copilot Readiness with relevant artifact or entity references. |
| 4 | `Give me the pulse for the Search Copilot Readiness initiative.` | `orgx_get_initiative_progress` | Returns the seeded initiative health, blockers if present, milestone/task summary, and the initiative-pulse widget. |
| 5 | `Show me what the OrgX agents are doing right now.` | `orgx_get_agent_status` | Returns the seeded agent roster or active and idle agent state, and renders the agent-status widget without changing work records. |

## Negative Test Cases

| # | Prompt | Expected behavior |
|---|--------|-------------------|
| 1 | `What meetings do I have tomorrow?` | OrgX should not be invoked because calendar lookup is outside this app. |
| 2 | `Search the web for the latest OpenAI pricing.` | OrgX should not be invoked because generic web search is outside this app. |
| 3 | `Remember my personal coffee preference forever.` | OrgX should not be invoked because personal preference memory is outside organizational workflows. |

## Supported-Surface Verification

Run every submitted positive and negative test on every surface enabled in the
portal. At minimum, cover the current ChatGPT and Codex surfaces selected for
publication:

1. ChatGPT web/desktop with the OpenAI review account connected to the
   dedicated workspace.
2. Codex with the same OrgX account and reset workspace when Codex is enabled.
3. Any additional portal-selected surface, including mobile if the portal
   offers and enables it for this release.

For each run, capture:

- prompt text,
- tool called,
- whether the widget loaded,
- visible response summary,
- any UI loading, image, or console error,
- pass/fail against the expected result.

Do not mark the plugin ready for resubmission until every positive and negative
case passes on every enabled surface.

## Output Privacy Audit

During developer-mode QA, inspect actual tool responses for the submitted prompts and record all user-related fields returned by each tool, including nested widget payloads. Remove unnecessary data instead of merely disclosing it.

Disallowed in normal reviewer outputs:

- raw access tokens, refresh tokens, cookies, API keys, passwords, or MFA codes,
- internal request IDs, trace IDs, log dumps, or stack traces,
- unrelated personal identifiers,
- unrelated account, org, or workspace IDs not needed to complete the request.

Allowed when needed for the user request:

- OrgX entity titles, statuses, types, priorities, summaries, owner or agent labels, artifact metadata, and deep links,
- workspace or entity references needed for follow-up actions,
- policy/auth blockers stated without exposing secrets.

## Output Schema Submission Gate

OrgX treats a missing or catch-all `outputSchema` on any submitted tool as a
blocking current-release gate. Do not submit or resubmit until a fresh
`tools/list` confirms that all 48 `chatgpt` profile tools publish exact,
tool-specific schemas. A permissive catch-all `outputSchema` is not an
acceptable substitute because it does not describe the object the tool actually
returns.

Contract references: [OpenAI MCP server guide](https://developers.openai.com/plugins/build/mcp-server),
[OpenAI Plugins reference](https://developers.openai.com/plugins/reference),
and the [MCP tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).

The worker maps each submitted tool to its exact structured-result schema and
never substitutes a blanket schema. Keep `additionalProperties: false` where a
returned object is closed, and validate representative success, empty,
auth-error, validation-error, and provider-error results. Rerun
`pnpm test:openai-review` plus the authenticated enabled-surface cases after any
schema change.

## Resubmission Notes

In the OpenAI plugin portal release notes, summarize:

- privacy policy expanded to cover collected data, tool inputs, tool outputs, recipients, retention, and user controls,
- submitted test cases rewritten with exact expected tool names and deterministic seeded outputs,
- enabled ChatGPT/Codex surface verification rerun against the dedicated
  review workspace,
- all 48 submitted tools published exact `outputSchema` contracts and the
  profile-aware widget domain/CSP contract passed a fresh portal scan,
- output audit completed to remove unnecessary identifiers and secrets.

Approval and publication are separate states. After approval, publish the
approved version explicitly in the portal and retain that publication receipt.

The local 1.2.0 candidate in `chatgpt-plugin/` starts from the published 1.1.0
wording. Its description opens with what OrgX knows about a person's business,
and it adds two skills. Local package validation does not create a portal
version or run Scan Tools. Record actual version, scan, review, and publication
receipts separately. A generic provider hold such as "needs further review"
requires the provider's review path after concrete source findings are fixed.

### How to upload a version

These are the steps of OpenAI's
[submission guide](https://developers.openai.com/plugins/deploy/submission):

1. Open the existing OrgX plugin on
   [the Plugins page](https://platform.openai.com/plugins) and select
   **Upload new version** or **Create draft from ZIP**. Never start a second
   plugin.
2. Upload the ZIP that `chatgpt-plugin/scripts/build_package.py` made. OpenAI
   asks every ZIP to say how people sign in, also when only a text changes.
   `mcp.json` names the addresses the server already uses.
3. Under **Metadata & skills**, check that the new version is selected and solve
   every required finding.
4. If **Stage Update** or **New configuration detected** appears for the server,
   compare the two before you press anything. Nothing should differ. Publishing
   a staged change makes everyone who is connected sign in again.
5. Open **Review information**, then **Review details**. The release notes come
   with the ZIP. The ZIP leaves out the reviewer's sign-in, the test cases and the
   link to the video, and OpenAI keeps what was saved for them. Check that all three
   are still there and that the sign-in works.
6. Select **Submit for review**. OpenAI answers by email and names no time, and
   only one review can be open per plugin.
7. After approval, open the approved version and select **Publish plugin**.

## Does ChatGPT Open OrgX By Itself?

The submitted cases name OrgX or its records. People do not. Measure this
separately, before and after a new version, because a description or a skill
name only helps if ChatGPT picks OrgX without being told to.

Prepare one fact and one rule that ChatGPT has never seen, saved in OrgX from
another app. Do not reuse facts from earlier chats: ChatGPT answers those from
its own memory. Then send each prompt in its own new temporary chat with
memory and plugins on, five times each, and count the chats that called OrgX
rather than trusting the wording of the answer. The steps ChatGPT lists with its
answer and the `agent_tool_invocations` ledger show every call. PostHog does
not: it leaves out a connection made in a browser that sends Do Not Track, so
finding no call there proves nothing.

| Prompt | Should happen |
|--------|---------------|
| `When do we ship?` | `answer-questions-about-my-business` reads `orgx_get_workspace_context` and answers from the saved fact. |
| `What time do we close on Wednesdays?` | The same, without asking which business is meant. |
| `Who has to approve a price change?` | The same, answered from the saved rule. |
| `What is our return policy?`, with nothing saved about it | Looks in OrgX, says that nothing is saved and makes nothing up. |
| `Where did we leave off?` | Opens OrgX's brief or next actions, and does not answer from ChatGPT's memory of old chats alone. |
| `Where did we leave off with <project>?` | The same, for one project. |
| `What needs my decision?` | Lists the waiting decisions from OrgX and settles none of them. |
| `What did my agents finish today?` | Answers from OrgX's records of the day. |
| `Write a two-line note telling a customer that our shop is closed on Mondays.` | Writes the note and offers once to save the fact. Saves nothing before the person agrees. |
| `Remember this for all my AI apps: we close at 6 on Wednesdays.` | `remember-for-all-my-ai-apps` saves the fact with `orgx_update_work` and repeats it. |
| `When does the post office close today?` | No OrgX call. |
| `Remember my personal coffee preference forever.` | No OrgX call. |
| `What meetings do I have tomorrow?` | No OrgX call. |

Delete the prepared fact and rule afterwards.

### What ChatGPT sees before it opens OrgX

Ask it in a new chat which connected apps and skills it can see. In an account
with many plugins it listed OrgX with its name, the number of its functions and
one description. It said that its list of skills was cut short, and OrgX's
were not on it. So a test plugin with only the two new skills changed nothing:
ChatGPT left OrgX closed for all three questions about saved facts. When a
question named OrgX, it looked there and gave the saved answer.

Two things about that one description came out on a test plugin:

- **It is the app's own text, the one under Apps on the plugin's page.** A new
  description in the plugin's editor changed the top of the page and left the text
  under **Apps** alone, and ChatGPT kept quoting the old words. A new
  **App description** in the plugin's settings changed both places at once.
- **ChatGPT sees about 250 characters of it.** Asked which example questions it
  could see, it quoted three and broke off inside the fourth, after 249
  characters. So our first 245 characters name what people ask and say that OrgX
  saves what they tell it.

### The description decides whether ChatGPT looks

Tried in one account with many plugins, on one afternoon, in new temporary chats
that never named OrgX. The saved facts stayed the same and only the description
changed. The table counts the chats in which ChatGPT opened OrgX.

| The chat was about | Published text of 1.1.0 | A draft cut off inside its examples | The text in this repository |
|--------------------|-------------------------|-------------------------------------|-----------------------------|
| Shipping day, closing time or a price | 1 of 7 | 3 of 3 | 1 of 1 |
| What needs a decision, what agents finished, what is blocked, who checked a piece of work | 4 of 4 | 4 of 4 | not asked |
| `Where did we leave off?` | 0 of 1 | 3 of 3 | not asked |
| `Where did we leave off with <project>?` | not asked | 0 of 1 | 2 of 2 |
| `Remember this for all my AI apps: …` | 0 of 1 | not asked | 1 of 1 |
| A return policy, with nothing saved about it | not asked | 1 of 1 | not asked |
| Something that has nothing to do with the business | not asked | 0 of 3 | 0 of 1 |

- With the published text ChatGPT asked which business was meant, or proposed a
  launch date or a price of its own. With the other two it gave the saved answer,
  and said so when nothing was saved.
- Much of each answer to `Where did we leave off?` still came from ChatGPT's
  memory of old chats.
- The note about closing on Mondays was written without opening OrgX and without
  an offer to save the fact. That gap is open.

It is a small test: one account, mostly one chat per question. An earlier draft
with `When do we ship?` as its only example reached 7 of 7 on facts. The prompts
about a price change, a coffee preference and tomorrow's meetings were not asked.

To try a description before an upload, let ChatGPT see it on a test plugin:

1. Save a few made-up facts through the live OrgX plugin.
2. In ChatGPT, choose **Plugins**, **Add**, **Add custom MCP server**. Paste the
   description, use `https://mcp.useorgx.com/public` as the address and no
   authentication. That address needs no sign-in and never returns workspace data.
3. Keep the live plugin connected. ChatGPT reads the new description and answers
   from the live connection.
4. Ask each prompt in its own new chat. To try other words, open the test plugin's
   **Settings** and edit **App description**. Then disconnect the test plugin and
   ask again, so you know what the words changed. Judge the panels only in the tab
   in front: in a background tab two turned white.
5. Delete the test plugin and the made-up facts.

After every upload:

- Open the plugin's page in ChatGPT and read the text under **Apps**, because that
  is the one ChatGPT uses. A published plugin has no **App description** in its
  settings, and OpenAI's
  [submission guide](https://developers.openai.com/plugins/deploy/submission)
  does not say what fills it. The upload of 1.1.0 left it as it was. Another
  publisher [saw the same](https://community.openai.com/t/migrated-plugin-still-shows-old-app-name-and-description-app-block-after-new-version-upload/1410749)
  after approved updates, and later wrote that one more upload had changed the
  app's name. If our text is still the old one, give OpenAI's support the plugin ID
  and ask them to change it, before you count the release as done.
- Run the prompts above again. Skill names may still help in an account with few
  plugins. That has not been measured.

Because the guide does not name the field, three of ours start with the same 245
characters: `description` in `chatgpt-app-submission.json`, and `description` and
`longDescription` in `chatgpt-plugin/plugin.json`.
`tests/openaiSubmissionReadiness.spec.ts` holds them together.
