# Pick up an agent’s work in Claude

An agent says it fixed a bug. You need to know which test passed, which case it missed and who can approve the release. OrgX lets Claude follow the task back to the decisions, deliverables and checks your team recorded.

[Connect Claude](#connect-claude) · [Try a handoff](#from-a-receipt-to-a-handoff) · [Claude Code](#claude-code) · [Messages API](#messages-api) · [Troubleshooting](#troubleshooting)

## Connect Claude

You need an OrgX account, access to a workspace and permission to use connectors in Claude.

1. In Claude’s connector settings, add a custom connector named **OrgX** with the URL `https://mcp.useorgx.com/claude`. If you already connected OrgX from Claude’s directory (listed until now as **Agent Handoffs and Work Receipts** by Knodible, Inc.), use that connection.
2. Sign in to OrgX, check the workspace and choose **Read** for the examples below.
3. Enable the connector in a chat. If you have more than one workspace, name the one you want.

> Which OrgX workspace can you see? Find my most recently updated task there. Give me its title, owner and a link to the record. Flag anything missing. Keep this in chat and don’t change any records or start an agent.

Check the workspace and open the record. If the workspace is empty, try a project where your team has already saved work.

## From a receipt to a handoff

**Example.** Fernhill Ferries is a fictional team. Passengers sometimes receive two booking confirmations. One agent has reported a fix, and a second agent needs to pick up the investigation. Replace “duplicate booking emails” with a topic from your workspace.

The screenshots show OrgX widgets rendered locally with fictional records in a simulated MCP Apps host. The prompts illustrate what to ask in Claude.

### 1. Catch up

> Find the OrgX work on duplicate booking emails. What changed since yesterday? Give me the blocker, its owner and the next decision. Link the records you used. Read only.

A useful answer might identify the retry fix and a pending decision about notifying affected passengers. Ask which facts came from a decision and which came from a task update.

<details>
<summary>See the project and the two open questions</summary>

<img src="./images/claude/01-fernhill-entity-card.png" width="704" alt="Fernhill has completed one of two tasks. A pending decision and a cancellation test are linked to the initiative.">

</details>

### 2. Check the evidence

> Open the latest work receipt for the fix in OrgX. Pair each claim with the evidence behind it. What’s still untested? Is there a recorded acceptance decision? Leave the review open.

<img src="./images/claude/02-fernhill-proof-receipt.png" width="704" alt="The retry produced a single confirmation. The canceled booking check remains unmarked and acceptance is pending.">

| Question | What the example records show |
| --- | --- |
| What did the agent report? | It fixed duplicate confirmations. |
| What did the test show? | Retrying one booking sent exactly one email. |
| What remains unknown? | The receipt has no test result for a canceled booking. |
| Who accepted the change? | No acceptance decision appears in the records reviewed. |

A receipt links the work to evidence. Open the evidence before relying on a claim. If an agent reports success and a reviewer later asks for changes, keep both facts in the handoff.

### 3. Prepare the next step

> Draft a handoff in this chat using those OrgX records. Include the goal, links to the task and test, the gap in coverage, the open decision and one next action. Don’t save, assign or start work.

**Too little to act on**

> Email bug fixed. Ready to ship.

**A handoff the next agent can use**

> Prevent duplicate booking emails. The retry test passed with one confirmation. Check the linked task and test run, then cancel a booking during a retry and record how many emails are sent. Acceptance is still pending. The support lead needs to decide whether to notify affected passengers.

Ask Claude to include the actual task and test links from your workspace. If a link is missing, ask it to mark that gap explicitly.

<details>
<summary>See the decision the next agent should leave to a person</summary>

> Show me the pending decision about duplicate confirmations. What does guest services recommend? Leave it open.

<img src="./images/claude/03-fernhill-decisions.png" width="704" alt="Guest services recommends reassuring passengers that they have just one reservation. The notification decision is awaiting human review.">

</details>

## Permissions, cost and approvals

- **Read** covers the examples above. Claude can retrieve records available to your account and authorization. Some lookups count toward OrgX usage. Claude usage also applies.
- **Operate** can create or change work and delegate to agents. Starting, launching, resuming or retrying work can incur charges. Ask for an estimate before requesting a run.
- **Human review** remains a separate step. Opening a decision or drafting a handoff does not approve it. Review the evidence and the proposed action before confirming.
- **Administrators** can check the [tool and permission reference](./anthropic-directory.md#directory-endpoint-and-contract) and [privacy policy](./privacy-policy.md). The full connector has 41 tools available to Claude and seven actions used by interactive pages. Actual access depends on the grant.

## Claude Code

From the project directory, register the HTTP connector and sign in.

```sh
claude mcp add --transport http orgx https://mcp.useorgx.com/claude
claude mcp login orgx
```

In Claude Code, open `/mcp` to check the connection. Try the first prompt above. If an entry named `orgx` already exists, inspect it with `claude mcp get orgx` before changing anything. [Claude Code setup and scopes](https://code.claude.com/docs/en/mcp)

## Messages API

Use the [Anthropic MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector) with the `anthropic-beta: mcp-client-2025-11-20` header. Add the fields below to a Messages request containing your model, token limit and messages. Supply the user’s authorized OrgX access token on your server. Keep it out of prompts, source control and client-side code.

```json
{
  "mcp_servers": [
    {
      "type": "url",
      "name": "orgx",
      "url": "https://mcp.useorgx.com/claude",
      "authorization_token": "<USER_ORGX_OAUTH_ACCESS_TOKEN>"
    }
  ],
  "tools": [
    {
      "type": "mcp_toolset",
      "mcp_server_name": "orgx",
      "default_config": { "enabled": false },
      "configs": { "orgx_search": { "enabled": true } }
    }
  ]
}
```

This example enables only `orgx_search`. Try “Find up to three OrgX tasks about duplicate booking emails. List their titles and links.” The API returns tool results without rendering the interactive pages. Search stays within authorized OrgX records. It cannot inspect your mail service or source repository.

## Troubleshooting

| Symptom | First check |
| --- | --- |
| Sign-in never finishes | Reconnect using the exact `/claude` URL and complete browser sign-in. In Claude Code, check `/mcp`. |
| No matching records | Verify the workspace, shorten the search or supply a task link. Check that your OrgX account can open it. |
| A tool is missing | Check the grant and your organization’s connector policy. Read access hides tools that change work. |
| A card doesn’t appear | Ask for the linked records in text. Check whether the client supports MCP Apps. |
| A result seems wrong | Ask for the source of each claim. Compare it with the original artifact, check or review decision. |

[Get help from OrgX](https://useorgx.com/support) · [How work receipts work](https://docs.useorgx.com/docs/platform/prove) · [Back to the repository](../README.md)
