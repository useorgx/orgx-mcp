# Measuring OrgX requests

Run from the repository root with the installed dependencies. The probes use fixed production URLs. Public checks validate health and discovery. Authenticated checks read five IDs and titles each for initiatives, tasks and artifacts. Use a benchmark account with five visible records per collection. Keep one client, region, account, scope, iteration count and session strategy across a comparison.

```sh
node scripts/latency/run.mjs public 20
node scripts/latency/run.mjs all 20 > before.json
node scripts/latency/run.mjs report before.json
node scripts/latency/run.mjs compare before.json after.json
node scripts/latency/server.mjs after.json before.json
```

Supply MCP_BENCHMARK_AUTH_TOKEN through the operator's protected environment for authenticated reads. Keep the reports outside version control. Capture the API deployment and Worker version independently before and after the rollout. The SDK version string alone cannot identify a Cloudflare deployment. Run the same all command into after.json following deployment. The SDK reuses one session and reports connection setup and first calls separately. Measure installed connector wall time independently with the same arguments, including policy checks and host session setup. These client classes cannot be compared directly.

The existing scheduled contract check reports public operations and warns when authenticated coverage is missing. An available benchmark secret enables all six. The comparison command fails on missing coverage, failed samples, unequal sample counts, mixed API revisions, budget misses or a p95 increase over both 20% and 25 ms. The first request is outside the warm comparison. The runner exits unsuccessfully for any failed request, including that first request. At least 20 successful samples are needed to show p95 and 100 for p99. These minima do not establish a production SLO.

## Investigation

Launch the local stdio server with a current report and optionally a baseline. Use a dedicated process per operator account. The files are read once at startup. Only enable the token for a client authorized to see that account's records.

1. Use orgx_list_issues and orgx_inspect_issue to find affected operations and sample indexes. orgx_get_performance returns all budgets.
2. Call orgx_get_trace for a sample. A trace ID can be checked against origin attempt logs or the admin observability API using traceId. An absent field means unknown. The upstream interval includes overlapping waits once. The origin sum is comparable only for one timed attempt. The remaining time includes network, scheduling and other work.
3. orgx_reproduce_issue repeats one fixed read. orgx_get_service_health checks public health. Neither changes application records.
4. Use orgx_compare_releases and orgx_verify_fix on matched reports. Confirm deployment identity, authorization and output correctness separately before closing an issue.
5. With credentials, orgx_refresh_context rechecks all three pages concurrently in one session. Pass its revision as since to receive changed records and ordered membership. A changed page can reflect ranking or lost visibility. It cannot establish deletion. If any read fails discard that refresh. An old revision requests a full snapshot.

Run node --test scripts/latency/latency.test.mjs for deterministic checks including an SDK stdio round trip.
