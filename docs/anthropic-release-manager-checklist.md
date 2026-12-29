# Anthropic Release Manager Checklist

This is the final release and support checklist for OrgX MCP directory submission and follow-up review.

## Before deploy

Run from `Code/orgx-mcp`:

```bash
pnpm type-check
pnpm test:anthropic-review
pnpm build
pnpm directory:preflight
```

Run the OrgX-side reviewer support verification from the deployed app:

1. Sign in to `https://useorgx.com` as the dedicated Anthropic reviewer account.
2. Visit `https://useorgx.com/api/review/sessions/<token>/status`.
3. If the workspace is missing or drifted, run `bootstrap` or `reset` per the reviewer runbook.

## After deploy

Run against the deployed worker:

```bash
MCP_BASE_URL=https://mcp.useorgx.com pnpm directory:preflight
```

Then verify the reviewer environment:

1. `GET /api/review/sessions/<token>/status`
2. Confirm `baselineReady === true`
3. Confirm `workspaceIsClean === true`
4. Confirm the seeded counts still match the expected baseline
5. Connect to `https://mcp.useorgx.com/claude`
6. Confirm `tools/list` exposes 41 model tools and seven app-only callbacks for an Operate grant. Check titles, hints and exclusion of writes for Read
7. Confirm `prompts/list` is empty and `resources/list` exposes all 14 MCP Apps pages exactly once. Verify the shared scripts and styles load
8. Confirm an invalid-Origin POST returns `403`, trusted Claude Origin receives
   `Access-Control-Allow-Origin: https://claude.ai`, and no-Origin CLI traffic
   reaches the normal OAuth challenge
9. Bootstrap the exact reviewer workspace and read back its seeded initiatives.
   Confirm an inaccessible workspace returns `404` without replacing the previous
   binding; primary lookup failure must return `503`.
10. Verify every workspace accessible to the reviewer identity is safe for
    external review; the directory profile does not isolate workspace access.

## Claude smoke

Use the reviewer account in Claude and run the full workflow prompt matrix from
[docs/anthropic-reviewer-runbook.md](./anthropic-reviewer-runbook.md).

Capture authenticated post-deploy evidence for:

- memory search results returned
- initiative pulse widget mounted
- agent status widget mounted
- morning brief widget mounted
- operator chronicle returned proof context
- 3–5 real response PNGs, each at least 1000 px wide and cropped to the Claude
  app response only, for the exact search, agent-status, initiative-pulse, and
  morning-brief prompts; generated fixtures, local renders, video, and GIF are
  not acceptable submission evidence

## Submission package

Confirm all of the following are ready:

- reviewer credentials shared out of band
- hosted Claude and random-port Claude Code OAuth callbacks verified with fresh evidence
- protected MCP request returned `401` with `WWW-Authenticate`
- PKCE `S256` and Dynamic Client Registration verified
- privacy, support, and security docs reachable
- reviewer runbook linked in the internal handoff
- one support owner assigned during the review window
- directory scan separates reads from writes, entity creation from update,
  delegation checks from dispatch, and human decision review from recording;
  safety hints and OAuth checks match the real side effects
- directory scan contains no incompatible prompts, skill packs, or unrelated widgets
- every advertised operation has an authenticated functional receipt, including
  bounded reviewer writes, scope denial, idempotent retries, and proof readback
- paid execution tests have an explicit cap; estimates are not dispatch proof
- HTTPS Origin validation receipt captured for invalid, trusted, and no-Origin requests
- 3–5 authenticated post-deploy response PNGs have been captured from real
  Claude runs, are at least 1000 px wide, are cropped to the app response only,
  are paired with exact prompts, and are retained for the provider upload
- permanent slug, 1–5 categories, documentation URL, company website, primary
  review contact, and allowed owned link origins match the current portal
- API ownership, PHI, sponsored-content, and other data-handling answers are
  complete, all seven portal acknowledgements are checked, and the submission
  receipt is retained

## During review

- Keep the reviewer account active.
- Do not repurpose the dedicated review workspace.
- If the reviewer mutates the workspace, use the authenticated `reset` route to restore baseline data before the next session.
