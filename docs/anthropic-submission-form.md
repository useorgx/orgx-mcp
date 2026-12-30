# Anthropic MCP Directory — Submission Form Copy

Paste-ready answers for the submission form at
<https://claude.ai/directory/manage> (Submit new → MCP connector).
Keep the submitted profile aligned with `src/toolProfiles.ts`, the operation registry, and the reviewer runbook.

## Server basics

| Field | Value |
|-------|-------|
| Server name | OrgX |
| Fallback name | OrgX Agent Work (use only if review declines `OrgX`; an earlier review flagged `OrgX MCP`) |
| Tagline | Stop checking everything your AI agents hand you. OrgX gives Claude, ChatGPT, Codex and Cursor the same goals, decisions and standards, so your organization carries on from one to the next. |
| Server URL | `https://mcp.useorgx.com/claude` |
| Transport | Streamable HTTP (primary) · SSE (fallback) |
| Auth | OAuth 2.0 + PKCE · Dynamic Client Registration |
| Permanent slug | `agent-handoffs-and-work-receipts` |
| Categories (1–5) | `Tickets & tasks` · `Notes & memory` · `Department: Engineering` · `Department: Product` (labels seen on live listings; use the portal’s own spelling) |
| Company website | <https://useorgx.com> |
| Documentation | <https://docs.useorgx.com/docs/api/mcp-protocol> |
| Support URL | <https://useorgx.com/support> |
| Primary review contact | reviewers@useorgx.com |
| Directory surface | 48 captured tools: 41 model-visible operations and seven app-only widget operations; 40 core workflows plus one plan-edit journal operation; separate reads, writes, and execution controls |
| OAuth scopes | Read scopes: `decisions:read`, `agents:read`, `initiatives:read`, `memory:read`. Operate adds `decisions:write`, `agents:write`, `initiatives:write`. |
| Capabilities | Memory, planning, work creation/update, delegation, human decision review, artifact attachment, portable receipt validation/import/read/review, and proof completion; 14 shared widget families; no prompts or skill packs |
| HTTPS Origin validation | Yes — every present MCP transport `Origin` is exact-allowlisted before auth/dispatch; invalid origins return `403`; no-`Origin` CLI traffic remains supported |
| Publisher | [Knodible, Inc.](https://useorgx.com/about/brand-facts), operator of OrgX |
| Support email | reviewers@useorgx.com |
| Privacy policy | <https://useorgx.com/privacy> |
| Security docs | <https://github.com/useorgx/orgx-mcp/blob/main/docs/security-data-handling.md> |
| Allowed owned link origins | `https://useorgx.com` · `https://mcp.useorgx.com` |

Keep the publisher aligned with the company on the brand facts page. Use the clean `/claude` endpoint for both the listing and the connector used to refresh its tools.

The previous directory contract remains under `?profile=claude-directory-legacy`
with 37 descriptors: its original 29 tools plus eight required widget
dependencies. Submit the current 48-tool endpoint above, and confirm actual
authenticated discovery after deployment before using these counts in the
portal.

## Branding assets (verify 200 on submission day)

| Purpose | URL |
|---------|-----|
| Transparent mark (640 × 640) | <https://useorgx.com/orgx-logo%20Medium.png> |
| Favicon (multi-res .ico) | <https://mcp.useorgx.com/favicon.ico> |
| Open Graph preview | <https://mcp.useorgx.com/screenshots/orgx-mcp-share.jpg> |

Response screenshots are **pending authenticated post-deploy capture**. Upload
3–5 PNG files that are at least 1000 px wide, cropped to the Claude app
response only, and paired with the exact prompt text. Capture them only from
real Claude responses against the deployed `/claude`
endpoint and dedicated reviewer workspace. Local fixtures, synthetic renders, and generic demo images are not submission evidence and must not be uploaded.
Video and GIF files are also outside the accepted screenshot format.

## Data and ownership answers

Use these answers only if the current portal asks the corresponding question;
the live form wording is authoritative.

| Question | Answer |
|---|---|
| API ownership | OrgX owns and operates the first-party API and hosted MCP service. |
| Protected health information | No. OrgX MCP is not intended for PHI workflows. |
| Sponsored content | No. The connector does not inject sponsored content. |
| Other data handling | Private organizational execution context and standard MCP usage accounting, as disclosed in the privacy and security documents above. |

## Description (long-form)

Agents say "done". Then you read all of it, find what's missing, and explain it again to the next one. Claude knows one part of your company, ChatGPT another, Codex a third. The only thing connecting them is you.

OrgX is the organization they share. Your goals, decisions, standards and proof live in one place, so work can move between people, agents, models and tools and still be the same work. Change the AI. Keep the organization.

Key features:
• One organization, many AIs - Connect Claude, ChatGPT, Claude Code, Codex, Cursor and OpenClaw to one workspace.
• Pick up where another agent stopped - Start from the goal, what was decided, and what's still open.
• Teach it once - Save a correction as a rule, and OrgX checks later agent work against it, whichever model did it.
• Plan and set the finish line - Turn a goal into tasks and agree what "done" means before anyone starts.
• Choose who does the work - OrgX can run agents on Claude, GPT or lower-cost models, inside a spending limit you set.
• See the proof, not only the claim - What was delivered, what was checked, and what's missing.
• Answer what needs you - Open decisions come with their context. Claude can't approve them for you.

Try asking:
"Take our onboarding redesign from goal to done in OrgX. Plan it, agree the finish line with me, then price the work."
"Run my day in OrgX: what finished, what's stuck, what needs me, and which three tasks agents could start next."
"Pick up the launch work in OrgX where the last agent stopped. Do the next task and save the proof."
"Check this week's finished work in OrgX against what we agreed. Turn my corrections into rules."

Free for one active project, no card. Having OrgX run agents needs a paid plan and uses your OrgX budget.

Choose Read to look things up, or Operate to save work and start agents. Some lookups count toward usage. OrgX knows what was recorded there. How much each tool records still differs, and picking up work across some pairs of tools is in beta.

### Permissions summary

Read projects, tasks, decisions, agent status, and work receipts you can access in OrgX. Operate also lets you change work, attach evidence, and start paid agent tasks. Approvals stay in OrgX.

## Use-case prompts and pictures

Popular listings with pictures, such as Canva and Amplitude, pair each one with a short prompt. Use these four, in this order, in the reviewer workspace.

| Picture | Prompt | What it should show |
| --- | --- | --- |
| 1. The whole job | Take our onboarding redesign from goal to done in OrgX. Plan it, agree the finish line with me, then price the work. | A short plan, what done means for each task, and an estimated cost |
| 2. The day | Run my day in OrgX: what finished, what's stuck, what needs me, and which three tasks agents could start next. | Finished work, one blocker, one decision and three suggested tasks |
| 3. The pick-up | Pick up the launch work in OrgX where the last agent stopped. Do the next task and save the proof. | The work another tool started, its decision, and the next task finished with proof |
| 4. The check | Check this week's finished work in OrgX against what we agreed. Turn my corrections into rules. | Finished work beside its agreed requirements, with one not met |

Each prompt uses several parts of OrgX in one request, so people see what it can do beyond a lookup. All four need matching sample records in the workspace. For picture 3, record the first half of the work from another tool, such as Codex, so the answer shows a real change of agent. Prompts 1, 3 and 4 need Operate to save anything. Prompt 2 uses Read. Start no agents while capturing.

## OAuth callback support

OAuth is handled through Dynamic Client Registration. Before submission,
capture a fresh hosted-Claude and Claude Code login receipt proving that the
client-supplied redirect URI is accepted, PKCE uses `S256`, and an
unauthenticated protected request returns `401` with `WWW-Authenticate`.

Claude Code uses random loopback ports. Validate both
`http://localhost:<random-port>/...` and
`http://127.0.0.1:<random-port>/...`; do not treat fixed port `6274` as the
complete callback contract. Use the exact hosted callback supplied by the
current Claude client rather than copying a stale URL from this document.

The authorization server's well-known metadata is shared across profiles and
advertises the full server scope vocabulary. The directory endpoint itself
filters the operation-specific tool surface by the connection's granted read and write scopes.
Profile-specific
well-known scope reduction is not claimed because query-scoped issuer metadata
would be unsafe with a shared, cacheable OAuth issuer.

## Reviewer credential delivery

The reviewer URL and password are delivered **out of band** — never in this
file or the public repository. At submission time, use Anthropic's designated
private reviewer-credential field or another approved secure channel, then
retain the delivery confirmation in private operational evidence.

The URL template the reviewer receives:
`https://useorgx.com/review/anthropic/<token>` (password-gated landing page
that seeds the demo workspace in one click, offers a copy-paste Claude MCP
URL, tracks prompt progress, and lets the reviewer reset state at any time).

See `docs/reviewer-invite-template.md` for the full email copy.

## Submission checklist (run before hitting submit)

- [ ] `pnpm type-check && pnpm test:anthropic-review && pnpm build && pnpm directory:preflight` green locally.
- [ ] `MCP_BASE_URL=https://mcp.useorgx.com pnpm directory:preflight` green against production.
- [ ] An authenticated `tools/list` for `/claude` returns all 41 model tools and seven app-only callbacks for an Operate grant, with titles, exact input/output schemas and accurate safety hints. A Read grant excludes write operations.
- [ ] Every submitted tool has a current human-readable `title`, matching `annotations.title`, and all
  applicable tool hints in the portal scan.
- [ ] `prompts/list` is empty and `resources/list` contains only the 14 MCP Apps pages. Verify the combined HTML is below 2 MB and all versioned scripts and styles load from the MCP origin.
- [ ] Invalid-Origin POST returns `403`; trusted Claude Origin is echoed (not `*`); a no-Origin CLI request reaches the normal OAuth flow.
- [ ] Every branding asset URL in the table above returns 200 (curl -I).
- [ ] Three to five authenticated response PNGs, each at least 1000 px wide,
  were captured after deployment from real Claude runs, cropped to the app
  response only, matched to their exact prompts, and stored as private
  provider-upload evidence; no local fixture, video, or GIF is used.
- [ ] Existing dedicated reviewer session is active, owner-bound, populated, and tested end-to-end; new credentials are not required unless the existing account fails.
- [ ] Reviewer URL + password delivered out of band and confirmation captured.
- [ ] server.json version matches the latest deployed worker version.
- [ ] Permanent slug, 1–5 categories, documentation URL, company website,
  primary review contact, and allowed owned link origins are confirmed in the
  current portal.
- [ ] API ownership, PHI, sponsored-content, and other data-handling questions
  are answered truthfully.
- [ ] All seven compliance acknowledgements shown by the current portal are
  completed, and the final dashboard receipt is retained.

Current first-party references: [connector submission requirements](https://claude.com/docs/connectors/building/submission)
and the [Connector Directory overview](https://claude.com/docs/connectors/directory).

## After submission

Retain the provider confirmation screenshot and submission ID in private
operational evidence. Do not mark the connector approved or published until a
separate provider receipt proves that state.
