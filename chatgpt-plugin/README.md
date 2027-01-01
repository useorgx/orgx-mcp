# OrgX ChatGPT plugin 1.2.0 candidate

This is the next version of the OrgX plugin in ChatGPT. It has not been uploaded, scanned or published. Version 1.1.0 is the published one.

## What 1.2.0 changes

The description and the listing start with the same 245 characters, because ChatGPT sees only about 250 when it decides whether to open OrgX. They say that OrgX answers questions about a person's business and work, name four of them, from “When do we ship?” to “What did my agents finish?”, and say that it saves facts and rules.

Two new skills are named after what a person asks for:

- `answer-questions-about-my-business` looks in OrgX for the answer to a question such as “When do we ship?”.
- `remember-for-all-my-ai-apps` saves a fact or a rule once, so every connected AI app has it.

The first example prompt checks a draft against its source, because that works in a new, empty workspace. The second shows what the person's AI apps already know.

What ChatGPT reads first is the app description, the text under **Apps** on the plugin's page. Tried in an account with many plugins, it saw OrgX with that text alone, because its list of skills was cut short before it reached OrgX's. In 1.1.0 neither that text, nor the listing, nor a skill name said that OrgX holds facts about a person's business. This version says it in the listing and in two skill names. OpenAI's guide does not say whether an upload also changes the text under **Apps**, so read that text after publishing.

The skill names help where ChatGPT can see them: by default it can pick a skill when the skill's `name` matches the task ([Build skills](https://learn.chatgpt.com/docs/build-skills)). The [review runbook](https://github.com/useorgx/orgx-mcp/blob/main/docs/openai-review-runbook.md) has the prompts that measure whether ChatGPT opens OrgX by itself, and the check that the new description arrived.

The three existing skills, most of the long description and the third prompt carry the published 1.1.0 wording, read from the plugin's own page in ChatGPT, because that upload is not in this repository. The draft check comes from this repository and is not in 1.1.0.

## The package

The published ChatGPT 1.0.0 ZIP was downloaded from the existing OrgX publisher entry on October 9, 2026. Its normalized manifest names `app-6a1083cac4788191a47b657dc58c4315` and verified developer `Knodible`; this candidate preserves both. The published export contains the three skills and no MCP configuration; the authenticated publisher entry separately records the authorized, domain-verified endpoint `https://mcp.useorgx.com/mcp`.

This package uses the portable Agent Plugins format in the [official plugin submission documentation](https://developers.openai.com/plugins/deploy/submission): root `plugin.json` declares the portable schema and puts listing fields in `extensions.com.openai.interface`; root `mcp.json` declares its schema, a `streamable-http` server and, under `extensions.com.openai.auth`, the addresses where a person signs in. OpenAI asks for those addresses in every ZIP, also when only the listing or a skill changes. The package check compares them with `src/index.ts`. The portable format discovers `skills/` and `mcp.json` automatically. It contains no Codex compatibility manifest or component declarations. The optional onboarding entry runs the included initiative skill with a read-only workspace introduction and a concrete first prompt naming OrgX. The five skills use explicit OrgX operations and distinguish receipt claims, verification, human judgment, and observed outcomes. The hosted MCP profile provides the tool schemas and widgets; this ZIP does not deploy that server.

The MCP URL preserves `https://mcp.useorgx.com/mcp`, recorded by the October 5 portal audit. Confirm that exact URL and the original plugin identity against the existing listing before uploading. The provider does not support changing an existing MCP URL through a package update; contact provider support if the portal record differs. The current default and ChatGPT profiles expose the same operations, with host negotiation supplying ChatGPT metadata. Domain verification, publisher verification, reviewer access, and provider scans remain portal setup; this ZIP contains no credentials or new app identity.

The skills use the current operations directly. Deploy the OrgX core routes and MCP server first, then update the installed plugin and reconnect to refresh the tools imported by ChatGPT. Widgets show a refresh message when a tool is missing. A failed write is never automatically replayed through another tool.

Source lineage:

- Published package evidence: [`docs/openai-mcp-update-audit-2026-10-05.md`](https://github.com/useorgx/orgx-mcp/blob/main/docs/openai-mcp-update-audit-2026-10-05.md), recording ChatGPT version 1.0.0 and the three installed skills. The October 9 publisher export independently confirms the package identity and verified developer; it omits the separately managed MCP configuration.
- Related earlier source: [`hopeatina/openai-plugins`, `codex/add-orgx-plugin`, commit `c868b33ff252f016a048fcacd12bc9e9eeb73aa9`](https://github.com/hopeatina/openai-plugins/tree/c868b33ff252f016a048fcacd12bc9e9eeb73aa9/plugins/orgx). Its manifest is Codex version 0.1.2, a separate package.
- Listing fields and assets: local OrgX Codex package 0.1.22 supplied existing first-party metadata and artwork. Both image files match the earlier source Git blob `ed6d538f471158b4aadb76754a3a75c59caa34a0`. The skills are written for the current operations rather than copied from the older routing instructions.
- Current operation contracts: `src/workflowTools.ts` and `src/receiptOperationTools.ts` in this repository. The [architecture plan](https://github.com/useorgx/orgx-mcp/blob/main/docs/architecture/orgx-mcp-operation-boundary-2026-10-08.md) records implemented paths and remaining parity and durability work. These repository links describe source lineage; newly added paths remain local until committed and published.

From this directory:

```sh
python3 scripts/verify_package.py
python3 -m unittest discover -s scripts -p 'test_*.py'
python3 scripts/build_package.py --verify-reproducible
```

The build writes `artifacts/orgx-chatgpt-plugin-1.2.0.zip` beneath the repository root, with sorted entries, fixed timestamps, and a SHA-256 checksum. Only the manifest, MCP configuration, this README, the five skills, and verified artwork enter the ZIP. The local build scripts remain source tooling. No hooks, new registered app mappings, local executor files, OAuth credentials, or secret headers are bundled.

Local validation checks portable manifest and MCP field paths, submission text limits and all four listing URLs, component paths, skill names, description lengths and tool references, PNG dimensions and provenance, color contrast, potential credentials, and deterministic packaging. Regression checks reject the previous hybrid layout, shadow Codex files, an overlong subtitle, missing support metadata, and endpoint changes. These are local known-contract checks, not the provider's Scan Tools result. The server implementation must be tested and deployed, the connector refreshed, and the authenticated hosted tool profile checked before a publisher creates version 1.2.0 and requests a new scan. Existing review materials must be checked in the portal: dedicated reviewer access, five positive cases, three negative cases, and an accessible demo are required for MCP review and are not supplied by this package. The release notes are in the package, and the check makes them name its version. Tool review holds and provider findings can only be resolved through that actual review workflow.
