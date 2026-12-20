# Runbook: Detecting a Failed Stale Issues/PRs Run

## Scope

Applies to `.github/workflows/stale.yml`, which runs the stale-issue/PR
triage daily (`cron: '0 0 * * *'`) and via `workflow_dispatch`. It
delegates the triage itself to the reusable workflow
`kubestellar/infra/.github/workflows/reusable-stale.yml` and carries its
own `alert-on-failure` job alongside it.

## Automated failure signal (landed 2026-09-13)

`stale.yml`'s `alert-on-failure` job (`needs: [stale]`,
`if: failure()`) opens or updates a `[stale-workflow-failure]`
`ci-failure`-labeled issue when the daily run fails (reusable-workflow
regression, API rate-limiting, a bad token, etc.), so a failed triage is
no longer only a red X in the Actions tab. On subsequent failures the
same job comments `Still failing as of <date>` with a link to the run on
the already-open issue instead of filing a duplicate. Landed in
[#6919](https://github.com/kubestellar/docs/pull/6919), closing
[#6729](https://github.com/kubestellar/docs/issues/6729); the gap this
runbook originally documented (neither the caller nor the reusable
workflow alerted on failure) is closed at the caller, since a
reusable-workflow job cannot take extra steps of its own.

## Detecting a failure manually

The automated alert covers a run that fails. These checks cover the
residual window the alert cannot see (a run that never starts, or the
alert job itself failing):

1. Open the [Stale Issues workflow run history](https://github.com/kubestellar/docs/actions/workflows/stale.yml)
   and confirm a run exists for today (or the most recent day) with a
   green check. A missing run means the daily triage did not fire at
   all (a disabled workflow, a dropped `schedule:` block); a red X means
   it fired and failed, and the `alert-on-failure` job should already
   have filed or commented on the tracker this runbook's README row
   names.
2. Spot-check a handful of long-inactive issues/PRs that should already
   carry a `stale` label per the repo's configured staleness policy. If
   several qualifying items are missing the label despite being inactive
   well past the threshold, the daily run has likely been failing or not
   firing for multiple days.
3. If either check indicates a stalled or failed run, re-run it manually
   via `workflow_dispatch` (Actions tab, "Stale Issues", "Run
   workflow") and, if it fails again, read the alert-on-failure job's
   own log in the same run; a failure there means the tracker was never
   filed, and one should be opened by hand describing both failures.

## Recovery

No rollback is required. A failed stale-triage run does not affect the
production docs site or its content. The impact is limited to a growing
backlog of untriaged stale issues/PRs until the next successful (or
manually re-triggered) run.
