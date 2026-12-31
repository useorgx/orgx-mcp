---
name: answer-questions-about-my-business
description: Answer a question about the person's own business or work, such as "When do we ship?", from what they told ChatGPT, Claude or another AI app. Look in OrgX before you ask them.
---

## Look before you ask

People tell one AI app something about their business and expect the next one to know it. OrgX keeps those facts and rules in one place.

When someone asks about their own business, shop, team, customers or work, and this chat does not hold the answer, call `orgx_get_workspace_context` with `projection` set to `onboarding`. Do this before you ask which business they mean, and before you answer from your own memory. The saved facts and rules are under `memory`.

These questions call for it: “When do we ship?” “What time do we close on Wednesdays?” “What do we charge for gift wrap?” “Who approves refunds?”

If the answer is not there, call `orgx_search` once with the words of the question.

## Answer in a sentence

Give the answer first. Then say which app saved it and when, if OrgX returns that.

Example: “You ship on Fridays. You told Claude on Tuesday.”

- When your own memory says something else, give the answer from OrgX, say that the two differ, and ask which is right.
- When a fact is unconfirmed or marked to check again, say so in a few words.
- When a saved rule fits what they ask for, follow it and say so.
- When OrgX holds nothing on it, say that in one sentence and ask the person. Offer once to save their answer for all their AI apps, and use the skill for remembering if they agree.

## Leave OrgX out of other questions

General knowledge, other companies, calendars, email and personal preferences do not need OrgX. Answering a question never saves anything, changes a record or starts work.
