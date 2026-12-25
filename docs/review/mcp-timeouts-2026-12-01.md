# MCP timeout and partial-search repair — December 1, 2026

This continues MCP PR 633 and OrgX PR 4562. The older September repairs are already merged; the current public tool names and live failures were checked again.

## Reproduced problems and repairs

- Keyword memory reads had no shared deadline although semantic, interpretation and ledger reads did. The OrgX repair applies the existing three-second search budget to each physical keyword query, cancels timed-out requests, keeps completed source matches and discloses missing coverage. Ordinary database and authorization errors still fail rather than becoming empty results.
- The app PR returns `complete=false` for incomplete retrieval, but the MCP adapter previously discarded everything except rows. It now preserves completion, retrieval coverage, a readable message and the partial-data signal. Strict output schemas and text summaries declare the same contract. Coverage on populated result metadata is retained too.
- Search widgets previously rendered an incomplete empty result as “nothing matches.” They now show “Search incomplete,” retain usable matches, offer retry and clear availability notices after a successful retry. Desktop and 375px checks cover both themes, empty/populated partial results, recovery and overflow.
- The session-less bootstrap PR repaired the transport's missing-session refusal but could itself wait indefinitely or replay after a failed acknowledgement. Bootstrap now has a bounded opening phase, consumes a JSON or SSE initialize result, uses the negotiated protocol, preserves the original refusal on failed opening and dispatches only once after acknowledgement. Existing-session and unrelated-error responses remain distinct. An execution failure after dispatch is propagated.

## Evidence and limits

The current authenticated connector returned context and three read families. Parallel client observations were approximately nine seconds for memory search, twenty for next actions and twenty-seven for an overview brief. These elapsed times include connector/queue overhead and are not server-only timings or proof of a production improvement.

Cloudflare access works through its installed API connector. The current production Worker deployment was uploaded November 26. Retained broad log queries were adaptively sampled; sampled timeout records include a five-second primary-header timeout and an exhausted response-body budget. These records cannot certify every timeout or its initiating tool. A read-only Supabase ledger query was blocked by the workspace approval floor and filed decision `36837b20-6cd5-443a-9309-af4eef920d54`; it was not retried through another route.

OrgX PR 4562's existing CI failure was the runner preflight: less than 15 GiB free, before its impacted tests ran. The branch has been updated from current main without replacing user work. Current-head CI and workspace merge/deployment approvals remain required before shipping. This report does not claim the candidate code is deployed or production-proven.

Validation receipts are attached to the PRs. The complete MCP suite passed 5,025 tests with two existing skips; typecheck passed. The app's six targeted suites passed 83 tests, including physical keyword cancellation and incomplete-empty regression cases. The widget payload harness passed 50 checks. Session-bootstrap tests cover SSE, stalled opening, failed acknowledgement, exact refusal matching, preserved execution failures and dispatch-once behavior. The MCP descriptor snapshots intentionally update only `orgx_search` for the newly declared fields.

## Safe screenshot fixtures

These are actual widget renders with synthetic data, not private production response bodies.

![Before at 375px](evidence/mcp-timeout-2026-12-01/search-before-375.png)
![After at 375px](evidence/mcp-timeout-2026-12-01/search-after-375.png)
![Before on desktop](evidence/mcp-timeout-2026-12-01/search-before-1440.png)
![After on desktop](evidence/mcp-timeout-2026-12-01/search-after-1440.png)
