# Work Ledger partial-source state and scoped retry

A real local core read with deliberately stalled synthetic sources returned a
partial chronicle. The widget correctly rendered the unavailable headline, but
its footer still used a green freshness check. The explorer could also claim
that nothing needed attention while sources were missing. Retry forwarded the
period without retaining the report's workspace.

Both views now label failed sources as a partial report, retain returned proof
records, and offer one explicit Retry action. Retry preserves the exact workspace
and period, and a complete response clears the partial state. Known row caps
remain distinct from source failures. No automatic retry loop or write is added.

The existing footer and note styles are reused. Eight screenshots compare the
actual before/after widget at 375px and 1440px in both themes, using the actual
server-generated synthetic report. All eight fit the viewport and caused no
automatic host calls. Each after case exercised one scoped retry and returned
to the fresh state.

| View | Before | After |
| --- | --- | --- |
| Dark, 375px | ![Before](evidence/ledger-read-health-2026-12-01/before-dark-375.png) | ![After](evidence/ledger-read-health-2026-12-01/after-dark-375.png) |
| Light, 1440px | ![Before](evidence/ledger-read-health-2026-12-01/before-light-1440.png) | ![After](evidence/ledger-read-health-2026-12-01/after-light-1440.png) |

Local targeted tests cover missing sources, successful recovery, scoped retry,
the explorer's proof counts and the row-cap negative control. Typecheck, all
5,036 tests (two existing skips), 50 payload cases and 92 host/viewport renders
passed locally with the existing widget budget unchanged. CI, deployment,
served-asset identity and production behavior still require separate receipts.
