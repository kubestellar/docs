# Runbook: Detecting a Silently-Failed Health Monitor Run

## Scope

Applies to `.github/workflows/healthz-monitor.yml`, which runs every 15
minutes (`cron: '*/15 * * * *'`) and implements the production readiness
SLI/SLO defined in `runbooks/slo.md` by probing `GET /api/healthz` and
opening/closing a `[production-outage]` issue based on the result.

## Known gap (resolved)

Unlike `stale.yml`, `run-all-maintainer-audits.yml`,
`generate-leaderboard.yml`, and the other scheduled workflows in this
repo at the time, `healthz-monitor.yml` previously had no `if: failure()`
step of its own. If the job itself failed outright (for example a malformed state
file breaking the `jq -r` parse, or a `gh api` call erroring instead of
returning an empty result), the run would end with a red
X and nothing would alert a maintainer. Because this workflow **is** the
alerting mechanism for the production readiness SLO, a silent failure
here is more severe than the equivalent gap in a cosmetic scheduled job:
the site could be down and serving broken documentation with zero
automated signal, because the one check that would have caught it never
ran to completion. (The "every other" phrasing this paragraph carried
before 2026-12-06 stopped holding when #7612 added `actionlint.yml`'s
weekly leg with no alert step; that newer gap is covered by
[`actionlint-failure-monitoring.md`](actionlint-failure-monitoring.md).)

**This is now closed.** A `Create issue on monitor failure` step with
`if: failure()` files/updates a `[healthz-monitor-failure]`
`ci-failure`-labeled issue whenever the workflow itself fails, matching
the pattern the repo's other scheduled workflows used at the time.
Applied in
[#7288](https://github.com/kubestellar/docs/pull/7288), closing
[#7284](https://github.com/kubestellar/docs/issues/7284).

A second, narrower failure mode remains worth noting: if the "Save check
result for the next run" step cannot reach the Actions cache service,
`actions/cache/save` logs a warning and the run still ends green. The next
run then restores an older state (or none at all) and its
consecutive-failure comparison may be off by one cycle. No alert fires for
this case, so check the step's log if a `[production-outage]` alert seems
to have arrived one check late or early.

## Where the consecutive-failure state lives

The workflow needs the previous check's result to tell a first failure
from a second consecutive one. That state is a small JSON document
(`{"status": "healthy"|"unhealthy", "checked_at": "<UTC timestamp>"}`)
stored in the **GitHub Actions cache**, not in the repository. Nothing is
committed to `main`. (It used to be committed to `main` every 15 minutes
as `.github/state/healthz-monitor-status.json`, which started a Netlify
production build each time.)

- Each run saves its result under a unique key,
  `healthz-monitor-state-<run_id>-<run_attempt>`.
- The next run restores the most recently created cache whose key starts
  with `healthz-monitor-state-`. The "Determine consecutive-failure count"
  step logs which key it restored and its contents.
- Caches are immutable per key and GitHub evicts any cache not used for
  7 days, so old entries clean themselves up.
- A cache miss (first run, eviction, or a reset) is treated exactly like
  the old missing state file: the previous status is `unknown`, so a
  single failed check records `unhealthy` without alerting, and an
  unreachable site still alerts immediately.

To inspect the stored state:

```bash
gh cache list --repo kubestellar/docs --key healthz-monitor-state- --sort created_at --order desc --limit 5
```

To reset it (for example after a false `unhealthy` that should not count
toward the next alert), delete the matching caches. The next run then
starts from `unknown`. Delete all of them, not just the newest, or the
next run restores the next-newest one:

```bash
gh cache list --repo kubestellar/docs --key healthz-monitor-state- --limit 1000 --json id --jq '.[].id' \
  | xargs -n1 gh cache delete --repo kubestellar/docs
```

Deleting caches needs a token with `actions: write` on the repository
(a maintainer's own `gh` login is enough). You can also delete them from
the repository's Actions tab under "Caches".

## Detecting a silent failure manually

The automated `[healthz-monitor-failure]` alert (above) covers a failed
workflow run, but it cannot fire for a run that never triggers at all
(e.g. a scheduling gap) or for the narrower state-persistence case noted
above. Use the steps below to confirm the alert's result or to check
coverage independently:

1. Open the [Docs Site Health Monitor run history](https://github.com/kubestellar/docs/actions/workflows/healthz-monitor.yml)
   and confirm a run exists within the last 15–30 minutes with a green
   check. A missing recent run, or one that ended with a red X, means the
   readiness SLI in `runbooks/slo.md` is not being measured right now.
2. If a run is red, open its logs and identify which step failed — this
   determines whether a `[production-outage]` alert may have been
   missed for that cycle (if the probe step itself never ran) or whether
   only the state-persistence step failed (probe result still valid, but
   not recorded for the next run's consecutive-failure comparison).
3. Check the newest `healthz-monitor-state-` cache (see "Where the
   consecutive-failure state lives" above) for its creation time. If it
   is more than ~30 minutes old, the "Save check result for the next run"
   step has not succeeded recently even if probes are still running.
4. If a stalled/failed run is confirmed, re-run it manually via
   `workflow_dispatch` (Actions tab → "Docs Site Health Monitor" → "Run
   workflow"), and separately verify production health directly:
   `curl -sS https://kubestellar-docs.netlify.app/api/healthz`.

## Recovery

No rollback is required for a monitoring-workflow failure by itself — it
does not affect the production docs site. However, treat any confirmed
gap in monitoring coverage as reduced confidence in the SLO for that
window: if the manual check in step 4 above reveals the site was actually
unhealthy during the gap, follow `runbooks/deploy-rollback.md` immediately
and complete the "Incident Postmortem" issue template noting the delayed
detection.
