# Operate as the default OAuth offer

Claude Code omits the optional OAuth scope list. OrgX substituted the Read preset,
then correctly limited every consent control to that list. Operate therefore could
not be selected. New requests with no URL or parser-resolved scope now offer the
canonical seven-scope Operate preset. The consent notice explains the default and
lets the person select Read or custom access before final authorization.

Explicit Read requests, empty/unsupported requests, old grants, in-flight Read
sessions, runtime enforcement, and offline access retain their existing boundaries.
No grant is upgraded during deployment. An existing Read connection needs a new
OAuth consent round trip to obtain Operate access.

## Local proof

- 97 focused authorization and browser tests passed.
- Full suite: 5,027 passed, two existing skips. Typecheck passed.
- Actual consent page at 375px and 1440px: Operate selected, all three write choices
  visible, no horizontal overflow, logos loaded, Read selection removes write scopes.
- Backend flow tests check the narrowed final grant and reject an unoffered
  offline_access scope even when the client omitted its scope list.

![Consent at 375px](evidence/oauth-operate-2026-12-01/operate-default-375.png)
![Consent at 1440px](evidence/oauth-operate-2026-12-01/operate-default-1440.png)

## Timeout release verification, December 1

MCP PR #633 merged as a7620ea. Production workflow 46606599085 succeeded, including
endpoint checks and MCP-to-core signing parity. Cloudflare bound mcp.useorgx.com to
orgx-mcp-production. The deploy uploaded version edd367cc-fd22-425d-960f-fa4a769ac882;
the following secret-sync deployment produced version e4036e05-2241-40e2-94c8-f734dbfab201.
The live search widget SHA-256 matches the reviewed file exactly:
0266f4b4b21e24baf2bf2c64e098daf7920ab580f8e961ecc91101b7d36128d8.

An authenticated Claude Code session completed six read-only calls with no errors:
workspace context, mixed memory search, two distinct initiative pages, next actions,
and operator brief. Search preserved complete=false and degraded=true with five
results when the interpretations source was unavailable. Typed pagination returned
three distinct rows per page and next offsets 3 and 6. This receipt covers Worker
release a7620ea; the core timeout PR was still awaiting CI/deployment at this point.

## Log coverage and remaining limits

The requested 14-day Cloudflare query was clamped by the provider to seven days
(November 24 through December 1). Broad queries used sampling interval 10; their
counts are estimates, not exact failure totals. The timeout sample contained a
5,000ms header deadline and a body timeout with only 43ms remaining. Fourteen sampled
API error/failure log rows included HTTP 400/401/404/500 and cancelled calls. These
rows do not carry enough endpoint context to attribute every failure. Authentication
and input errors must not be called product bugs without a reproducer.

A separate core database log query remains approval-gated. No blanket claim that
all production calls or the complete requested two-week history were verified is
supported. This change does not perform business dispatches or certify paid work.
