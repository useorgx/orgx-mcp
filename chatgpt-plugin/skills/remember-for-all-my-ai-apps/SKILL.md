---
name: remember-for-all-my-ai-apps
description: Save a fact or a rule about the person's business once, so that ChatGPT, Claude and their other connected AI apps all know it. Use when they ask to remember something for every AI app, or say that something must not happen without asking them.
---

## Save it once, in their words

Read `orgx_get_workspace_context` with `projection` set to `onboarding` for the workspace ID and for what is already saved. Then call `orgx_update_work` with `type` set to `workspace`, that ID, and one new `idempotency_key`. Put everything they named into one call.

- A fact is something every app should know, such as “We ship on Fridays.” Add it to `fields.facts` with a short `key`, such as `shipping_day`, and their sentence as `text`.
- A rule is something every app should follow, such as “Nobody changes our prices without asking me.” Add it to `fields.rules` with their sentence as `statement`. Add `about` only when it concerns one client or subject.

A request to remember something for their AI apps is permission to save it. When they only mention something, offer once and save it only if they agree. Never save passwords, keys, tokens or private details about other people. Personal preferences, such as how they like their coffee, stay in this app's own memory.

To forget something, send its `key` or `statement` again with `remove` set to `true`.

## When a rule should also stop coding tools

Some rules can stop a coding tool from making the change. Do not ask for a file name. Leave `stops` out unless the person named a file or a command, because OrgX looks for the file in the repositories they linked.

Then read the rule's `block.status` and say what it means:

- `needs_you`: nothing is stopped yet. Give them the link from the answer, where they approve it.
- `on`: they approved this before, and it still holds. Say what it stops. Do not say that you switched it on.
- `off`: they chose not to block this. Do not ask again.
- `not_proposed`, or no `block`: the rule is saved, and it stops nothing in a coding tool.

Only the person can approve a block or turn it off. Never do it for them, and never call a rule blocked or enforced unless its status is `on`.

## Say what you saved

Repeat it in one or two sentences, in their words, and name the workspace when they have more than one.

Example: “Saved for your connected AI apps: you ship on Fridays, and nobody changes your prices without asking you.”

If the save was refused, say that nothing was saved, and why. If you cannot tell whether it worked, send the same call again with the same `idempotency_key`.
