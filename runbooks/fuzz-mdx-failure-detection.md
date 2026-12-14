# Runbook: Detecting a Silently-Failed Fuzz MDX Sanitizer Run

## Scope

Applies to `.github/workflows/fuzz-mdx.yml` ("Fuzz MDX Sanitizer"), which
runs the mutation-based fuzz harness for `sanitizeHtmlForMdx` weekly
(`cron: '0 3 * * 1'`), in addition to `pull_request` (when the sanitizer or
this workflow changes) and `workflow_dispatch` triggers. See
[#6223](https://github.com/kubestellar/docs/issues/6223) for why the harness
exists.

## The alert (landed; closed the original gap)

A failed scheduled run opens or comments on a `[fuzz-mdx-failure]`
`ci-failure`-labeled issue automatically. The workflow's `Create issue on
failure` step (added by PR
[#6917](https://github.com/kubestellar/docs/pull/6917), merged 2026-09-13;
the trackers that asked for it were #6715 and #6807) runs under
`if: failure() && github.event_name == 'schedule'`, authenticates as the
run's own `github.token`, searches the open `ci-failure`-labeled issues for
the `[fuzz-mdx-failure]` tag, comments `Still failing as of <date>` on the
one it finds, and otherwise creates it - the same dedupe-on-open-issue
shape `generate-leaderboard.yml` and `run-all-maintainer-audits.yml` use.
The issue body links the run, names the `fuzz-failure-log` artifact as the
detail source, and carries the `gh workflow run` re-run command. A
`workflow_dispatch` re-run that succeeds after a scheduled failure is the
close evidence for the tracker.

The step has not yet had a live firing: every scheduled run since it landed
has been green (checked 2026-12-14 back to 2026-11-08; the run history's
last scheduled failure predates the step). First firing is untested in
production - if a scheduled run goes red and NO `[fuzz-mdx-failure]` issue
appears, that is a new finding (the step failed to fire), not the recorded
state.

## Residual gap (the `pull_request` failure class)

The alert's `if` gates on `github.event_name == 'schedule'`, so a
`pull_request` run that changes the sanitizer or the workflow and fails
opens NO issue: the red X sits on the PR itself, where the PR author sees
it. That is the intended scope (a PR-scoped failure has a human already
looking at it), but it means "the fuzz harness is red" evidence on a
feature branch never reaches the tracker. A PR that lands while its fuzz
run is red is the shape to watch for in review, not in this runbook's
alert.

## Detecting a silent failure manually

The automated alert is the first signal; these steps are for confirming
what it fired on (or for the residual `pull_request` class above):

1. Check the open `ci-failure`-labeled issues for a
   `[fuzz-mdx-failure]` title. If one exists, its body links the failing
   run - start there. If a scheduled run is red and no issue exists, the
   alert step itself failed; file that separately (it is a new finding,
   not this runbook's recorded state).
2. Open the [Fuzz MDX Sanitizer workflow run history](https://github.com/kubestellar/docs/actions/workflows/fuzz-mdx.yml)
   and confirm a run exists for the most recent Monday with a green check.
   A missing run, or one that ended with a red X, means the weekly fuzz
   pass did not complete.
3. If a run failed, download the `fuzz-failure-log` artifact from that run
   (before its 14-day retention window expires) and inspect it — a failure
   can mean either a broken harness/dependency (transient) or that the
   fuzzer found an actual `sanitizeHtmlForMdx` crash or sanitization bypass
   (a real security-relevant regression that needs immediate triage, not
   just a re-run).
4. Re-run manually via `workflow_dispatch` (Actions tab → "Fuzz MDX
   Sanitizer" → "Run workflow") to distinguish a transient failure from a
   reproducible one. If it fails again with the same finding, open a
   tracking issue describing the failure mode (crash input, stack trace,
   or harness error) so a maintainer can investigate before the artifact
   expires.

## Recovery

No rollback is required — a failed fuzz run does not itself affect the
production docs site. The risk is a missed real sanitizer regression: if
the fuzzer found a crash or bypass and nobody notices before the next
scheduled run overwrites/expires the artifact, that finding can be lost.
Treat any failed run as worth investigating before assuming it was
transient.
