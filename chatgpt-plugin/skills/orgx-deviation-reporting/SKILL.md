---
name: orgx-deviation-reporting
description: Log a material change, failed check, blocker or correction in an OrgX receipt when asked. Use runtime reporting for evidence questions.
---

## Decide whether to record

“What evidence is missing?” calls for a read-only comparison using the runtime reporting skill. “Log the missing mobile evidence” authorizes recording that gap for the identified work. It does not assign a task, notify anyone or start another agent. If the affected revision is unclear, resolve it before writing.

## Describe the difference

State the original requirement, observation, source, impact, next check and known owner. Distinguish a failed test from an unperformed test. If attaching a screenshot was required and none was delivered, the attachment requirement is unmet while the page’s behavior remains unknown.

Example: “The brief requires a mobile screenshot. The submitted bundle contains only desktop images. Mobile layout remains unverified. The next step is to capture the same revision at phone width. No owner is recorded.”

## Save and read back

Check the existing receipt before retrying. Preserve the event sequence and identify which evidence changed. After a successful import, return the ledger ID and the remaining check. On rejection, report the reason and leave the entry marked unsaved.

When the user has authorized recording work, follow the runtime reporting skill: prepare a complete Agent Work Receipt, prefer `agent-work-receipt/v0.2`, and preserve its identified criteria, evidence-linked results, provenance, and supported review or lineage extensions. Use `orgx_validate_work_receipt` and then `orgx_submit_work_receipt`. A failed import remains a failed import; never retry through an unrelated operation to bypass policy. Inspect the admitted result using `orgx_get_work_receipt`.

Record criterion results as met, unmet, or unknown according to the evidence. Producer confidence, reported verification, and a proposed outcome are producer assertions. Receipt storage does not independently verify work, update human trust, confirm acceptance, or change the task's status. If an accountable choice is required, use `orgx_capture_decision` and `orgx_open_decision_review` within the user's authorized scope. People make their calls through the review surface.

For a correction, preserve the original receipt and the supported relation to the corrected report. Report both identities and the reason for the correction. Do not overwrite human judgment, invent a verified source, or claim that a corrected receipt retroactively completed work.
