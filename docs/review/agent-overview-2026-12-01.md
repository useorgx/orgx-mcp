# Bounded agent status with truthful task counts

Claude Code returned 151,583 bytes for the default production agent-status
readout across seven agents. Repeated task bodies, task aliases, expert tool
instructions and proof continuation prompts dominated the response. Applying
this change to that same captured response produces 51,599 bytes, preserves
its summary, and passes the strict agent-status output schema. The captured
response stays private and is not included in this change.

The overview now returns three current task heads and two completed task heads
per agent. Nonidentical task aliases are merged before compaction, completed
records are deduplicated, and blocked-task observations survive the preview.
It keeps task identity, status, scope, blockers and links; every head
includes an inspect call. Artifact lists retain their existing compact heads
and all returned artifact records. Repeated task aliases and instruction prose
remain available through `view: full`. The overview supplies that exact scoped
full-read call, retaining `include_idle`, and labels task counts as observations
of returned records.

The widget uses those observed counts rather than treating the preview length
as the workload. Its overview notice explains the previews and points to the
existing Open in OrgX action. No new write action or host permission is added.

## Local evidence

- Typecheck passed. All 5,036 tests passed, with two existing skips, using four
  workers. The widget payload budget remains unchanged.
- Strict output contracts, descriptor snapshots and generated catalog/build
  metadata were refreshed. Only the agent-status descriptor hashes changed.
- Browser proof uses synthetic tasks and the actual before/after widget HTML.
  Ten current tasks and thirty completed tasks remain visible as counts while
  three and two task heads are returned. The fixture shrinks from 64,941 to
  2,736 bytes; this is separate from the production capture above.
- Eight screenshots cover 375px and 1440px, light and dark, before and after.
  The harness checked critical container bounds and recorded zero host calls.

| Theme and width | Before | After |
| --- | --- | --- |
| Dark, 375px | ![Before](evidence/agent-overview-2026-12-01/before-375.png) | ![After](evidence/agent-overview-2026-12-01/after-375.png) |
| Dark, 1440px | ![Before](evidence/agent-overview-2026-12-01/before-1440.png) | ![After](evidence/agent-overview-2026-12-01/after-1440.png) |
| Light, 375px | ![Before](evidence/agent-overview-2026-12-01/before-light-375.png) | ![After](evidence/agent-overview-2026-12-01/after-light-375.png) |
| Light, 1440px | ![Before](evidence/agent-overview-2026-12-01/before-light-1440.png) | ![After](evidence/agent-overview-2026-12-01/after-light-1440.png) |

## Production audit boundary

The authenticated Claude Code audit made 19 OrgX read calls covering workspace
context, search, entity pagination, next actions, operator brief, agent status,
initiative progress, inspection, decisions and review reads, receipts, plans,
and operation status. Populated and negative-control responses were checked.
The positive operation read correctly reported a failed terminal run and no
next poll; an agent row marked done is not evidence that its run succeeded.
Search truthfully returned degraded coverage while the core repair was still
awaiting production rollout.

Claude Code does not render these widgets or expose their UI metadata in its
text transcript. Browser rendering proof is recorded separately above. Paid
dispatches, decision rulings and business mutations were not exercised in
production. The overview change still requires CI, merge, deployment and a
fresh production read before it can be called production-proven.
