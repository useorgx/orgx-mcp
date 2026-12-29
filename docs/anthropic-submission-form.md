# Anthropic MCP Directory — Submission Form Copy

Paste-ready answers for the submission form at
<https://claude.ai/directory/manage> (Submit new → MCP connector).
Keep the submitted profile aligned with `src/toolProfiles.ts`, the operation registry, and the reviewer runbook.

## Server basics

| Field | Value |
|-------|-------|
| Server name | OrgX |
| One-liner (≤200 chars) | See what your team decided, what needs you, and what your AI agents finished. Plan work, hand it off, and keep a receipt for what comes back. |
| Server URL | `https://mcp.useorgx.com/mcp?profile=claude-directory` |
| Transport | Streamable HTTP (primary) · SSE (fallback) |
| Auth | OAuth 2.0 + PKCE · Dynamic Client Registration |
| Permanent slug | `orgx-mcp` |
| Categories (1–5) | AI models and agents · Tickets and tasks · Notes and memory · Automation and workflows · Engineering (use the closest label the portal offers) |
| Company website | <https://useorgx.com> |
| Documentation | <https://docs.useorgx.com/docs/api/mcp-protocol> |
| Support URL | <https://useorgx.com/support> |
| Primary review contact | reviewers@useorgx.com |
| Directory surface | 48 captured tools: 41 model-visible operations and seven app-only widget operations; 40 core workflows plus one plan-edit journal operation; separate reads, writes, and execution controls |
| OAuth scopes | Read scopes: `decisions:read`, `agents:read`, `initiatives:read`, `memory:read`. Operate adds `decisions:write`, `agents:write`, `initiatives:write`. |
| Capabilities | Memory, planning, work creation/update, delegation, human decision review, artifact attachment, portable receipt validation/import/read/review, and proof completion; 14 shared widget families; no prompts or skill packs |
| HTTPS Origin validation | Yes — every present MCP transport `Origin` is exact-allowlisted before auth/dispatch; invalid origins return `403`; no-`Origin` CLI traffic remains supported |
| Publisher | OrgX (`com.useorgx/orgx-mcp` in the official MCP Registry) |
| Support email | reviewers@useorgx.com |
| Privacy policy | <https://useorgx.com/privacy> |
| Security docs | <https://github.com/useorgx/orgx-mcp/blob/main/docs/security-data-handling.md> |
| Allowed owned link origins | `https://useorgx.com` · `https://mcp.useorgx.com` |

The slug is a permanent identifier: confirm `orgx-mcp` is available before
submitting and do not change it to solve a listing-copy issue. Anthropic's MCP
Connector Directory does not require a separate DNS or `.well-known`
domain-ownership challenge; the owned link origins still need to be declared
for widget deep links.

The previous directory contract remains under `?profile=claude-directory-legacy`
with 37 descriptors: its original 29 tools plus eight required widget
dependencies. Submit the current 48-tool endpoint above, and confirm actual
authenticated discovery after deployment before using these counts in the
portal.

## Branding assets (verify 200 on submission day)

| Purpose | URL |
|---------|-----|
| Square logo (1024 × 1024) | <https://mcp.useorgx.com/orgx-logo.png> |
| Favicon (multi-res .ico) | <https://mcp.useorgx.com/favicon.ico> |
| Open Graph preview | <https://mcp.useorgx.com/screenshots/orgx-mcp-og.png> |

Response screenshots are **pending authenticated post-deploy capture**. Upload
3–5 PNG files that are at least 1000 px wide, cropped to the Claude app
response only, and paired with the exact prompt text. Capture them only from
real Claude responses against the deployed `?profile=claude-directory`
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

## Description (≤2,000 chars)

Plain text for the portal. Keep release and compatibility notes out of it.

```text
Give Claude your team's working record: what was decided, what is in progress, what waits for you, and what evidence came back with finished work. OrgX keeps that record in one workspace, so work started in one chat can continue in the next, or in another AI tool you connect.

With OrgX, Claude can:
• Find past decisions, tasks and deliverables, with the reasons behind them
• Show what needs your decision, and which agents are running or stuck
• Turn a plan into an initiative with workstreams, milestones and tasks
• Estimate what a task would cost before an agent starts it
• Hand a task to an agent, then pause, resume, retry or cancel the work
• Attach the finished document, link or pull request, and keep a receipt of the evidence

Try asking:
• "What needs my decision in OrgX today?"
• "What did we decide about pricing, and why?"
• "Turn this launch plan into an OrgX initiative with milestones and tasks."
• "Estimate what it would cost to give this task to an agent. Don't start it."
• "Which agents are running right now, and is anything stuck?"
• "Attach this document to the task and complete it with proof."

You stay in control. You choose the workspace and the access when you sign in. Claude can open a decision for review, but it cannot approve or reject one for you. A receipt shows what was claimed and the evidence attached, so you can check it yourself.

You need an OrgX account. You can start on the free plan without a card. Starting, resuming or retrying agent work can use paid credits, within your plan and workspace limits.
```

## Primary use cases

```text
1. Decide what needs you. Ask "What needs my decision in OrgX today?" Claude lists open decisions with their context and opens one for you to approve or reject.

2. Pick up earlier work. Ask "What did we decide about pricing, and why?" Claude searches your workspace for the decision, its reasons and linked work.

3. Plan and hand off. Ask "Turn this launch plan into an OrgX initiative with milestones and tasks." Then ask what a task would cost before an agent starts it.

4. Finish with evidence. Ask "Attach this document to the task and complete it with proof." OrgX keeps the deliverable and its evidence together. If a required check is missing, the task stays open and Claude says why.
```

## What people need before connecting

```text
An OrgX account and a workspace. Sign up at https://useorgx.com; the free plan needs no card. When you connect, sign in to OrgX in the browser, choose the workspace and approve the access you want Claude to have. A new workspace starts empty, so begin by asking Claude to turn a plan into an initiative. Starting agent work can use paid credits. Reading, planning and estimating do not start agent work.
```

## Reviewer test prompts

Send these with the reviewer instructions, not in the public listing. They match the reviewer runbook and the seeded reviewer workspace baseline.

1. *"What did we decide about Search Copilot readiness?"*
   Expected: memory search results with prior decision context and linked artifacts.
2. *"Give me the pulse for the Search Copilot Readiness initiative."*
   Expected: initiative-pulse widget with health + milestones + recent activity.
3. *"Show me what the OrgX agents are doing right now."*
   Expected: agent-status widget with the seeded roster.
4. *"Create a reviewer test task, record a plan, attach the verification URL, and complete it with proof."*
   Expected: scoped durable records, linked artifact, and completion only when
   the task's canonical verification and acceptance gates pass; otherwise
   preserved proof and an explicit blocked or failed result.
5. *"Estimate engineering delegation for the reviewer test task without starting work."*
   Expected: candidate routes and cost context, no dispatched run.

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
- [ ] An authenticated `tools/list` for `?profile=claude-directory` returns exactly the 48 documented tools for an Operate grant, with titles, exact input/output schemas, and accurate safety hints; a Read grant excludes write operations.
- [ ] Every submitted tool has a current human-readable `title`, matching `annotations.title`, and all
  applicable tool hints in the portal scan.
- [ ] `prompts/list` is empty and `resources/list` contains only the 14 documented shared widget families (including their version/host compatibility variants).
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
