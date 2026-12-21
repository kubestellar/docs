# Runbook: Detecting a Silently-Failed/Partial Maintainer Audit Run

## Scope

Applies to `.github/workflows/run-all-maintainer-audits.yml`, which runs
weekly (`cron: "0 17 * * 1"`, Mondays 12:00 PM Eastern) and sequentially
triggers `maintainer-metrics.lock.yml` for each of 7 maintainers via
`gh workflow run`, sleeping 3.5 minutes between dispatches.

## Alerting that has landed

The `audit-all` job has had a `Create issue on failure` step with
`if: failure()` since 2026-09-13
([#6913](https://github.com/kubestellar/docs/pull/6913)), plus the
`issues: write` permission it needs: if the dispatch loop itself fails
(a `gh workflow run` call errors, so the step `exit 1`s partway through
the `MAINTAINERS` array), the step opens or comments on a
`[maintainer-audit-failure]`-tagged `ci-failure` issue, deduping by tag
the same way `generate-leaderboard.yml` and
`generate-acmm-history.yml` do. The earlier gaps
([#6759](https://github.com/kubestellar/docs/issues/6759),
[#6714](https://github.com/kubestellar/docs/issues/6714),
[#6896](https://github.com/kubestellar/docs/issues/6896),
[#6902](https://github.com/kubestellar/docs/issues/6902)) are all
closed by this; the "no `if: failure()` step" claim this runbook used to
carry stopped being true when #6913 merged.

## Known gap: the job's own timeout can cancel the verifier before its alert fires

> **This gap is fixed as of 2026-12-21**
> ([#8122](https://github.com/kubestellar/docs/issues/8122), landed by
> [#8123](https://github.com/kubestellar/docs/pull/8123)); the section
> below is kept as the historical record of what the outage looked like.
> Both halves of the fix landed: the `audit-all` job's ceiling is now
> `timeout-minutes: 120` (above the verifier's 91-minute worst-case
> budget), and the alert step's gate is now `if: failure() || cancelled()`
> so even a future cancellation files the tracking issue.

The `audit-all` job carried `timeout-minutes: 30` from 2026-11-11
([#7605](https://github.com/kubestellar/docs/pull/7605), a blanket
hung-job guard across 20 jobs), but the work the job does grew past it:
the dispatch loop sleeps 210 s between each of 7 maintainers (6 sleeps =
21 minutes fixed), and the `Verify dispatched audits completed
successfully` step polls up to 60 x 10 s = 10 minutes per child,
sequentially over 7 children (worst case 70 minutes). Total worst case
91 minutes against a 30-minute ceiling — the ceiling predates the verify
step by four weeks (#7784, 2026-12-07, landed it without resizing).

The 2026-12-21 run [50852917361](https://github.com/kubestellar/docs/actions/runs/50852917361)
hit it on the first live firing of a slow batch: every dispatched child
failed in its `agent` job with `InfrastructureReadinessError: Model
routing failed (provider_unavailable)` (exit 78, the engine-side class
the nightly Typo Checker has hit since Dec 19, child runs
[50852962044](https://github.com/kubestellar/docs/actions/runs/50852962044)
through [50857167132](https://github.com/kubestellar/docs/actions/runs/50857167132),
each taking 5 to 17.5 minutes to conclude), the verifier had recorded
five failed conclusions and was polling the sixth child at poll 11/60
when the job hit the 30.4-minute mark and GitHub cancelled it. GitHub
Actions records a timeout cancellation as `cancelled`, not `failure`, so
the `if: failure()` gate on `Create issue on failure` never fired: the
exact green-dispatch/red-children class the verify step was built to
report (the #7749 class) produced no `[maintainer-audit-failure]` issue
from this workflow. The only issue that window filed came from the child
workflow's own machinery ([#8121](https://github.com/kubestellar/docs/issues/8121)).

The pre-fix detection signature, kept for auditing a historical run: the
Monday 17:00 UTC run shows a grey cancelled marker (not a red X), the
`audit-all` job's log ends `##[error]The operation was canceled.`
immediately after a `run <id> still in_progress (poll N/60)` line, and
no `[maintainer-audit-failure]` issue exists for that week. After the
fix, a run that hits the (now 120-minute) ceiling still cancels, but the
`|| cancelled()` arm of the alert gate files the issue anyway — so a
cancelled run in the history is no longer by itself evidence of a
reporting gap; check for the issue the gate should have filed, and only
treat a cancellation with no issue as this class recurring.

## Known gap: the dispatch alert cannot see child-run failures

> **This gap is fixed as of 2026-12-07**
> ([#7749](https://github.com/kubestellar/docs/issues/7749)); the section
> below is kept as the historical record of what the outage looked like.
> Both halves of the fix landed:

- The child workflow now carries a `fetch-failure-alert` sibling job in
  both the `.md` source and the compiled lock
  (`if: always() && needs.fetch-data.result == 'failure'`), so a failed
  `Fetch GitHub Data` no longer dies silently behind the skipped
  `conclusion` job: the sibling opens or comments on a
  `[maintainer-metrics-failure]`-tagged `ci-failure` issue, deduping by
  tag the same way the orchestrator's dispatch alert does.
- The orchestrator now has a `Verify dispatched audits completed
  successfully` step after the dispatch loop: it captures each `gh
  workflow run` URL, polls each dispatched run's conclusion, and exits 1
  if any child did not conclude `success`, which makes the existing
  `Create issue on failure` step fire for the green-dispatch/red-children
  class it was built for.

The rest of this section describes the world **before** that fix; it is
preserved because a fresh regression would look exactly like it.

The dispatch alert above fired only when a **dispatch** failed. A week in
which all 7 dispatches succeeded but every dispatched
`maintainer-metrics.lock.yml` run failed was reported by the orchestrator
as a green run (`audit-all` ends `success`, the log prints
`Successfully triggered audit for <maintainer>` seven times and
`🎉 All maintainer audits have been triggered!`), and the child workflow's
own alerting never fired for its dominant failure class, because:

- the child's only issue-opening surface was its compiled
  `conclusion` job (`Handle agent failure` / `Report failed jobs`,
  `GH_AW_FAILURE_REPORT_AS_ISSUE: "true"`), and
- on a `fetch-data` failure the `conclusion` job was **skipped**: its
  `if` required `needs.agent.result != 'skipped'` (or one of the
  activation-failure flags), but `agent` needs `fetch-data`, so a failed
  `fetch-data` skipped `agent`, which skipped `conclusion`. Verified on
  every 401-stricken run of the 2026-10-26 → 2026-11-30 window (e.g.
  runs [41490734538](https://github.com/kubestellar/docs/actions/runs/41490734538),
  [46472817626](https://github.com/kubestellar/docs/actions/runs/46472817626)):
  `Fetch GitHub Data failure`, every downstream job including
  `conclusion` `skipped`, no issue filed.

This exact hole swallowed six consecutive weekly cycles: every dispatched
run from 2026-10-26 through 2026-11-30 failed (42 runs, the
unauthenticated-`gh search` 401s tracked in
[#7569](https://github.com/kubestellar/docs/issues/7569), plus one
`GH_AW_INFO_WORKFLOW_SHA` activation error on 2026-11-23 and the
`curl: (22) 404` agent failure on 2026-10-26), the last successful audit
batch was 2026-10-19, and no `[maintainer-audit-failure]` or
`[aw]` issue was ever opened for any of it — #7569 was filed by a human
triage pass two weeks into the outage. The job-level `GH_TOKEN` fix
landed 2026-12-05
([#7722](https://github.com/kubestellar/docs/pull/7722)).

## Detecting a silent or partial failure manually

Both halves of the former gap now alert on their own (the child's
`fetch-failure-alert` job, and the orchestrator's verification step
feeding the `Create issue on failure` step). The manual checks below are
the fallback when the alerts themselves look wrong:

1. Open the [Run All Maintainer Audits run history](https://github.com/kubestellar/docs/actions/workflows/run-all-maintainer-audits.yml)
   and confirm a run exists for the most recent Monday with a green
   check. A missing run, or one that ended with a red X, means the weekly
   dispatch did not complete for all 7 maintainers (the step logs
   `❌ Failed to trigger audit for $maintainer` right before `exit 1`;
   every maintainer after that one in the list got no audit dispatched
   that week — this is the class the landed alert now covers). A red X
   from the `Verify dispatched audits completed successfully` step with a
   green dispatch loop means one or more child runs failed: the
   `Create issue on failure` step should have filed or commented on a
   `[maintainer-audit-failure]` issue in the same run. A **cancelled**
   run (grey marker, not a red X) with the log ending
   `##[error]The operation was canceled.` right after a
   `run <id> still in_progress (poll N/60)` line is the timeout class
   above: since #8123 the alert gate catches cancellations too, so a
   cancelled run **must** carry a `[maintainer-audit-failure]` issue —
   check for it, then check the child runs' conclusions directly
   (step 2); a cancellation with no issue means the `|| cancelled()`
   arm of the gate regressed (or the run predates 2026-12-21's fix, when
   the 30-minute ceiling cut the verifier off and no issue was filed at
   all — the 2026-12-21 run 50852917361 is the recorded instance).
2. Open the [maintainer-metrics.lock.yml run history](https://github.com/kubestellar/docs/actions/workflows/maintainer-metrics.lock.yml)
   for the same date and check the **conclusions of the dispatched
   runs**, not just that 7 exist. Seven red runs behind a green
   orchestrator was the signature of the pre-fix gap; with the
   verification step landed, that state now turns the orchestrator red
   too. A green conclusion alone is still not health: the dispatched
   runs must show `agent` and `send_email` as `success` (not
   `skipped`) — an all-skipped downstream behind a green run is the
   success-path skip chain this runbook's sibling-fix closed
   ([#8037](https://github.com/kubestellar/docs/issues/8037): the
   v1.4.8 recompile wired `fetch-failure-alert` into the compiled
   `agent` job's `needs`, and the sibling's job-level failure-only
   `if:` skipped it — and with it `agent`, `detection`,
   `safe_outputs`, `send_email` and `conclusion` — on every
   successful fetch, so the weekly batch read green while delivering
   zero metrics emails, live from the 2026-12-14 batch until the
   fix).
3. For a red child run, check which job failed before anything else: a
   `Fetch GitHub Data` failure now trips the `fetch-failure-alert` job
   (check for its `[maintainer-metrics-failure]` issue; if that job was
   skipped on a run whose `fetch-data` failed, the sibling was removed or
   mis-scoped and this runbook is stale), while an `agent`/`conclusion`
   failure is covered by the compiled failure-reporting machinery in
   `conclusion`. A `send_email` failure means the metrics email itself
   did not go out (the 2026-12-07 batch: 3 of 7 children died at `Send
   via Postmark` with `Postmark error: 401 - Request does not contain a
   valid Server token` while the other 4 died earlier at
   `Fetch GitHub Data`); a Postmark 401 is a `POSTMARK_API_TOKEN`
   problem, which is owner-side the way a `GH_AUDIT_TOKEN` 401 is.
4. A `[maintainer-audit-failure]` issue body now names which class the
   run hit and lists each dispatched child run with its conclusion
   (landed 2026-12-08, after the first firing of the verification step
   [#7791](https://github.com/kubestellar/docs/issues/7791) had shown
   the fixed body text describing only the dispatch-loop class while
   all 7 dispatches had succeeded). Older issue bodies and comments say
   "check the run log for the maintainer it stopped at" regardless of
   class; for those, the run log's failed step (dispatch loop vs
   `Verify dispatched audits completed successfully`) is the class.
5. If a failed batch is confirmed, fix the underlying cause first (the
   401s were the compiled-workflow `GH_TOKEN` drop fixed by #7722; a
   fresh 401 means `GH_AUDIT_TOKEN` needs re-checking, which is
   owner-side), then verify the fix the way #7569's close condition
   requires: one manual `workflow_dispatch` of _Maintainer Metrics
   Tracker_ for any maintainer whose `Fetch GitHub Data` step passes.
6. Only after a dispatched run succeeds end-to-end (through
   `send_email`, ~3 minutes) consider the weekly cycle restored; a run
   that clears `fetch-data` but dies in `agent`/`detection` is a
   different failure class and still produces no metrics email.

## Recovery

No rollback is required — a failed or partial audit run does not affect
the production docs site or its content. The impact is limited to one or
more maintainers missing their weekly metrics audit until the next
successful (or manually re-triggered) run.

The durable fix for the former gap landed 2026-12-07
([#7749](https://github.com/kubestellar/docs/issues/7749)): the
`fetch-failure-alert` sibling job in the child (carried in the `.md`
source and hand-mirrored into the compiled lock, with the frontmatter
hash recomputed the way `scripts/check-aw-lock-drift.mjs` does), plus
the orchestrator's `Verify dispatched audits completed successfully`
step. That tracker also carries the four Done conditions; its closed
state is not the landing check — this section's flip to landed wording
is, which the doc-drift test
(`src/__tests__/maintainer-audit-doc-drift.test.ts`) forces.

History worth keeping for the next auto-close: #7749 was closed three
times by automation while the workflow half was still unlanded (first
by the #7750 merge's closing-reference linkage, then twice by PR-claim
metadata that read the docs-only #7750 as the full fix, most recently
2026-12-07), and reopened each time with evidence that the Done
conditions were unmet. Do not treat a tracker's closed state as "the
fix landed" for this class: the landing check is a runbook section
flipping to landed wording in the same change that adds the workflow
arm, which the doc-drift test forces. If this gap's alerts look wrong,
verify the workflow state directly (the checks in "Detecting a silent
or partial failure manually") before re-filing.

The timeout gap above (#8122, closed by #8123) followed the same rule
and satisfied it: the workflow's `audit-all` job ceiling rose to
`timeout-minutes: 120` (above the verifier's 91-minute worst-case
budget) with the alert gate widened to `if: failure() || cancelled()`,
and this runbook's timeout section flipped to landed wording in the same
change window — the doc-drift test's both-direction arm forces that
pairing, and it reddened live when #8123 landed on `main` while this
runbook still carried the open-gap framing. A future reversion (a
ceiling dropped back under the budget, or the `|| cancelled()` arm
removed) reddens the same arm and forces this section back to open-gap
wording in the same change.
