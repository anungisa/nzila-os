# Operational Evidence Snapshot

> Generated: 2026-12-08T13:53:44.217Z
> Policy: fields without measurable evidence remain null and include source_needed.

## Metrics (30-day window unless noted)

| Metric | Value | Unit | Source |
|---|---:|---|---|
| deploy_frequency_30d | null | deploys/week | ops/outputs/dora-metrics.json |
| build_success_rate_30d | null | % | GitHub Actions API |
| median_build_minutes | null | minutes | GitHub Actions API |
| change_failure_rate_30d | null | % | ops/outputs/dora-metrics.json |
| mttr_minutes | null | minutes | ops/outputs/dora-metrics.json |
| uptime_30d | null | % | Azure Monitor / Application Insights uptime SLO exporter |
| p50_latency_ms | null | ms | Application Insights latency export |
| p95_latency_ms | null | ms | Application Insights latency export |
| auth_success_rate | null | % | platform-auth auth event rollup |
| error_rate | null | % | Application Insights / Sentry error metric export |
| monthly_infra_cost_estimate | null | USD/month | ops/outputs/cost-allocation.json |
| incidents_last_30d | null | count | Incident registry export (GitHub issues/PagerDuty) |

## Missing Source Wiring

- deploy_frequency_30d: Historical or invalid DORA export (2026-08-25T20:47:21.481Z); excluded from current 30-day values.
- build_success_rate_30d: No completed ci.yml workflow runs found for the last 30 days.
- median_build_minutes: No completed ci.yml workflow runs found for the last 30 days.
- change_failure_rate_30d: Historical or invalid DORA export (2026-08-25T20:47:21.481Z); excluded from current 30-day values.
- mttr_minutes: Historical or invalid DORA export (2026-08-25T20:47:21.481Z); excluded from current 30-day values.
- uptime_30d: No committed uptime export in repository. Wire Azure Monitor export to ops/outputs/uptime.json.
- p50_latency_ms: No committed route latency export found. Publish p50/p95 rollup to ops/outputs/latency.json.
- p95_latency_ms: No committed route latency export found. Publish p50/p95 rollup to ops/outputs/latency.json.
- auth_success_rate: No auth rollup artifact found. Add monthly auth success export to ops/outputs/auth-metrics.json.
- error_rate: No error-rate rollup artifact found. Add monthly app error export to ops/outputs/error-rate.json.
- monthly_infra_cost_estimate: Historical or invalid cost export (2026-08-25T20:47:41.069Z); excluded from current 30-day values.
- incidents_last_30d: No incident registry artifact found in repository for 30d count.

## Inputs Used

- ops/outputs/dora-metrics.json
- ops/outputs/cost-allocation.json
- GitHub Actions API (when token/repo context is available)
