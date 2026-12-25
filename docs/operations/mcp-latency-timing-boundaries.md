# MCP latency timing boundaries

Measure a useful completed tool response, alongside the installed host's end-to-end duration. Opening an SSE stream or returning headers is not the completed result. A long-running command needs a durable acknowledgement after commit; its execution duration is separate.

Worker transport events preserve the existing `full_response_ms`: it starts at the authenticated MCP handler, **after** OAuth verification and outer request-body checks. It must not be subtracted from an installed host duration to label the remainder entirely as host overhead.

The new `worker_full_response_ms` starts at the exported Worker fetch entry, outside Sentry and OAuth, and ends when the bounded response observer consumes the response stream. `worker_pre_transport_ms` records time from that entry to the authenticated transport. `worker_response_headers_ms` and `worker_first_response_byte_ms` use the same entry boundary. These are server observations; they do not measure delivery through the client network or host processing. Long-lived/resumed event streams and unobserved results are unsuitable completed-tool samples.

`session_contract_ms` measures the fresh persisted identity/grant/profile preflight. Its `mcp_session_contract` Server-Timing entry is also returned on successful dispatch. The preflight uses one direct read-only Durable Object RPC; the MCP SDK owns transport naming and initialization. No authority is cached.

The origin emits these fixed numeric Server-Timing stages when executed:

- `orgx_mcp_identity`, `orgx_mcp_run_binding`, `orgx_mcp_rate_limit`
- `orgx_mcp_metering`, `orgx_mcp_allowance`, `orgx_mcp_envelope`
- `orgx_mcp_execution`, `orgx_mcp_delegation`, `orgx_mcp_total`

The Worker exposes `origin_<stage>_ms` and `origin_<stage>_count` in `orgx/performance` and transport telemetry. The duration is a **sum across timed API attempts**, including retries and concurrent calls. The count is per phase: absent or malformed stages are absent, never zero. These sums are not wall-clock critical paths and must not be added to one another; `total` includes its origin sub-stages. Origin total ends at Response creation, before body transfer. Likewise, existing `api_headers_ms` is summed across API attempts. `tool_execution_ms` retains its independent handler wall-clock measurement.

For `orgx_get_next_actions`, inspect `origin_execution_ms`, `origin_total_ms` and their sample counts for the ranking request through the tool executor. For hydrated `orgx_inspect`, clients that retain MCP result metadata can match `_meta['orgx/diagnostics'].trace_id` to the Worker’s `orgx_api_attempt` logs. A host that drops this metadata needs another recorded exact correlation ID to attribute an individual call. Timestamps alone leave that attribution unknown. An attempt on the context-pack route can report `context_prepare_ms` for the app’s preparation timer and `context_scope_ms` for the owner and ancestry check inside it. Each duration belongs to that single upstream attempt. A missing phase has no sample. The app starts its preparation timer on handler entry and captures it when building the response headers. Serialization and delivery observation can still run afterward. Use `worker_full_response_ms` for the complete observed Worker response.

Header projection accepts only the listed canonical stages and finite nonnegative durations up to 300 seconds. Oversized headers, quoted values/descriptions, duplicates, and malformed durations contribute no corresponding samples. Arbitrary names and server text are not retained.

Use `source_revision` (the deployment-injected full Git SHA) for source cohorts and `cloudflare_version` for the independent Worker version UUID. A secret synchronization can publish another Worker version for the same source. A semver label with an abbreviated SHA is not accepted as an exact source revision. Older events without source revision need an explicit deployment-version mapping.

Before claiming a sub-500ms p95, collect representative, release-bound warm and cold samples for each relevant tool, with errors and authorization refusals identified. Report the sample count and whether the SLI is origin, complete Worker response, or installed host end-to-end. A single canary cannot establish a percentile or prove a speedup.

## First tool result, connection and upstream waits

Use these wall-clock fields for opted-in HTTP tool calls. A missing field means the boundary was unobserved. A measured zero is valid.

| Field | Observation |
| --- | --- |
| `first_result_ms` | Time from MCP transport entry to a matching JSON-RPC result or error. For SSE, the blank line completing the event sets the time. Keepalives and progress events do not qualify. For JSON, the last content chunk counts only after the complete document validates. |
| `connection_ms` | Time from transport entry to observed response body EOF. This measures the Worker response stream. It excludes subsequent parsing and does not measure the lifetime of the client socket. |
| `worker_first_result_ms`, `worker_connection_ms` | The same boundaries measured from the outer Worker entry when available. |
| `api_upstream_wall_ms` | Union of measured OrgX API fetch and body-read intervals within one tool invocation. Retries contribute, overlapping calls count once, and gaps between calls are excluded. An open interval prevents reporting a partial total. |

An SSE result observed before the clone's 30-second deadline can have a first-result sample without a connection sample. The parser keeps the existing 2 MiB prefix limit. Calls acknowledged on one stream and completed elsewhere have no first-result timing here. The timing observer matches numeric and string IDs separately. Batch members share a connection duration, so count it once per request. Separate errors from successful results when estimating latency percentiles.

Keep Cloudflare CPU time as a separate platform measurement. Subtracting upstream waits from elapsed time leaves other I/O and scheduling delays in the remainder. Never substitute that remainder for CPU time or use it to calculate CPU charges.
