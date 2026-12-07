# SLO/SLI: Docs Site Readiness

## Scope

Applies to the production `kubestellar-docs` Netlify site
(`https://kubestellar-docs.netlify.app`), which is what
`https://docs.kubestellar.io` and `https://kubestellar.io/docs` ultimately
redirect/route to. See `runbooks/deploy-rollback.md` for deploy paths.

## SLI: readiness check success rate

**Indicator:** the fraction of `GET /api/healthz` checks against the
production site that return `200 {"status":"ok"}`, sampled every 15 minutes
by `.github/workflows/healthz-monitor.yml` (see "Alerting" below;
added in [#6701](https://github.com/kubestellar/docs/issues/6701)).

`/api/healthz` (`src/app/api/healthz/route.ts`) checks the one dependency
required to serve real traffic: the `docs/content` tree is present, is a
directory, and is non-empty. A `200` from this endpoint is a direct proxy
for "this instance can render real documentation pages," not just process
liveness — process liveness alone is checked separately by `/api/livez`
(`src/app/api/livez/route.ts`), which the Deployment's `livenessProbe` uses
instead of `/api/healthz` so a shared-cause content problem (e.g. a bad
volume mount, identical across every replica) marks instances not-ready
rather than triggering a simultaneous restart loop across the whole
Deployment.

## SLO

**Target: 99.5% of readiness checks succeed over a rolling 30-day window**
(no more than ~3.6 hours of cumulative unready time per month).

This target reflects that the docs site has no user-facing write path and a
single content dependency — the acceptable-loss budget is dominated by
deploy-time gaps and content-sync failures, not runtime request failures.

## Alerting

- **Alert condition:** two consecutive failed scheduled checks (i.e. ready
  state was lost and did not recover within the following 15-minute check),
  or any single check that cannot reach the site at all (network/DNS/TLS
  failure), opens or updates a `[production-outage]`-tagged issue via
  `.github/workflows/healthz-monitor.yml`.
- **Runbook:** every alert issue links to `runbooks/deploy-rollback.md` for
  detection/rollback steps, and to the "Incident Postmortem" issue template
  (`.github/ISSUE_TEMPLATE/incident_postmortem.yaml`) once the incident is
  resolved.
- **Recovery:** the same workflow closes the alert issue automatically with
  a resolution comment when a subsequent scheduled check reports healthy
  again — this does not change the SLO target or suppress the underlying
  signal, it only reflects that the SLI has recovered.

## Meta-monitoring of the alerting workflow itself

`healthz-monitor.yml` is itself the alerting mechanism for the SLI above.
A silent failure in the job (checkout error, state file parse error, or
the commit/push step exhausting its retries) would leave the readiness
SLI unmeasured for that cycle with no notification. This gap is now
closed: a `Create issue on monitor failure` step with `if: failure()`
files/updates a `[healthz-monitor-failure]` `ci-failure` issue whenever the
workflow itself fails, matching the pattern the repo's other scheduled
workflows used at the time (scheduled workflows added later without an
alert step of their own are covered by their own monitoring runbooks, e.g.
[`actionlint-failure-monitoring.md`](actionlint-failure-monitoring.md)).
Applied in
[#7288](https://github.com/kubestellar/docs/pull/7288), closing
[#7284](https://github.com/kubestellar/docs/issues/7284). See
[`runbooks/healthz-monitor-failure-monitoring.md`](healthz-monitor-failure-monitoring.md)
for manual detection steps, kept as a fallback reference in case this
meta-alert step itself fails to run.

## Notes on monitoring backend

No metrics/alerting backend (Prometheus, Datadog, or similar) is configured
for this repository. The check above is intentionally self-contained
(scheduled GitHub Actions workflow + `curl` + `gh issue`) so it does not
depend on, or require provisioning, any external monitoring stack. If a
metrics backend is added to this project in the future, this SLI should be
re-implemented as a proper time-series query (e.g. success-rate over the
same 30-day window) and this doc updated to reference it instead.
