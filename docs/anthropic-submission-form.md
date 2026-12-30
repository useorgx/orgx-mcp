# Anthropic MCP Directory — Submission Form Copy

Paste-ready answers for the submission form at
<https://claude.ai/directory/manage> (Submit new → MCP connector).
Keep the submitted profile aligned with `src/toolProfiles.ts`, the operation registry, and the reviewer runbook.

## Server basics

| Field | Value |
|-------|-------|
| Server name | Agent Handoffs and Work Receipts |
| Tagline | Pick up where agents left off, check their work, and hand off the next task in OrgX. |
| Server URL | `https://mcp.useorgx.com/claude` |
| Transport | Streamable HTTP (primary) · SSE (fallback) |
| Auth | OAuth 2.0 + PKCE · Dynamic Client Registration |
| Permanent slug | `agent-handoffs-and-work-receipts` |
| Categories (1–5) | `Productivity` (add another current portal category only if its exact label applies) |
| Company website | <https://useorgx.com> |
| Documentation | <https://github.com/useorgx/orgx-mcp#readme> |
| Support URL | <https://useorgx.com/support> |
| Primary review contact | reviewers@useorgx.com |
| Directory surface | 48 captured tools: 41 model-visible operations and seven app-only widget operations; 40 core workflows plus one plan-edit journal operation; separate reads, writes, and execution controls |
| OAuth scopes | Read scopes: `decisions:read`, `agents:read`, `initiatives:read`, `memory:read`. Operate adds `decisions:write`, `agents:write`, `initiatives:write`. |
| Capabilities | Memory, planning, work creation/update, delegation, human decision review, artifact attachment, portable receipt validation/import/read/review, and proof completion; 14 shared widget families; no prompts or skill packs |
| HTTPS Origin validation | Yes — every present MCP transport `Origin` is exact-allowlisted before auth/dispatch; invalid origins return `403`; no-`Origin` CLI traffic remains supported |
| Publisher | [Knodible, Inc.](https://useorgx.com/about/brand-facts), operator of OrgX |
| Support email | reviewers@useorgx.com |
| Privacy policy | <https://github.com/useorgx/orgx-mcp/blob/main/docs/privacy-policy.md> |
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

When an agent marks a task done, ask Claude, “What did it deliver, and what still needs my review?” OrgX connects the answer to the original task, the decisions behind it, and the evidence the agent submitted.

Catch up on a project. See what changed since yesterday, who owns each blocker, and which decisions are holding up the next step.

Review the work. Open a work receipt to find the deliverable, see which checks ran, and spot missing evidence. See what’s been accepted and what’s still waiting for review.

Hand off the next task. With Operate access, create a task, estimate the cost of agent work, and pass along the decisions and evidence the next agent needs.

Connect an OrgX workspace with OAuth. Read lets you inspect work. Operate can change records and start paid agent work under your workspace budget. Approvals stay with people in OrgX. Four lookup tools count toward usage without changing work records.

### Permissions summary

Read projects, tasks, decisions, agent status, and work receipts you can access in OrgX. Operate also lets you change work, attach evidence, and start paid agent tasks. Approvals stay in OrgX.

## Use-case prompts

| Task | Prompt |
| --- | --- |
| Catch up on a project | What changed in my active OrgX projects since yesterday? Show the top three blockers, who owns each one, and the next decision needed. |
| Review an agent’s work | Open the latest OrgX work receipt awaiting review. What did the agent deliver, which checks are recorded, and what evidence is missing? |
| Prepare a handoff | Draft a handoff for my most recent active project in OrgX. Include the last decision, links to the work, and the next task. Don’t assign or start anything. |

The examples use Read access. The second needs a workspace with at least one receipt awaiting review.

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
