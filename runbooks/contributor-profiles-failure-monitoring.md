# Runbook: Contributor Profiles Generation Failure

## Scope

Applies to the `Generate contributor profiles` step in
`.github/workflows/generate-leaderboard.yml`, which runs
`scripts/generate-contributor-profiles.mjs` on every scheduled (every 4
hours) and manually-dispatched run of that workflow.

## Failure signal

The generator is killed after 18 minutes (the step's 20-minute timeout is a
backstop) and the step has `continue-on-error: true`, so the leaderboard can
still update when profile generation fails. The workflow opens or comments on
a `[contributor-profiles-failure]` issue using the step outcome. When the step
fails, the commit step discards any profile files it wrote instead of staging
them.

**How the failure signal survives fetch-PAT quota exhaustion (fixed in
[#7818](https://github.com/kubestellar/docs/issues/7818)):**
both `if:`-gated alert steps (`Create issue on failure` and
`Create issue on contributor profiles failure`) authenticate with the
run-scoped `github.token` (job-level `issues: write`), whose quota pool is
independent of the `LEADERBOARD_GITHUB_TOKEN` PAT the data-fetch steps use.
Until this landed, a run that burned the PAT's quota killed the alert step
on its first API call with the same 403, so a red run filed no issue and left
no record anywhere (measured on run
[47838227061](https://github.com/kubestellar/docs/actions/runs/47838227061),
2026-12-07: the profile walk died at page 107 of `kubestellar/console` and
the alert step's very first `GET /repos/kubestellar/docs/issues` also 403'd
for the same user ID). Runs before the fix left no issue for that class, so
when correlating an old outage **do not treat the absence of a
`[contributor-profiles-failure]` issue as the absence of a failure**: check
the run history directly (step 1 below).

## Investigating a contributor-profiles failure

1. Open the most recent
   [`Generate Leaderboard Data` workflow runs](https://github.com/kubestellar/docs/actions/workflows/generate-leaderboard.yml)
   and check the `Generate contributor profiles` step specifically — a
   red "X" with a small "continue on error" annotation next to a
   still-green overall run indicates the profile step failed.
2. Compare the commit timestamps/content under `public/data/contributors/`
   against `public/data/leaderboard.json` (updated by the earlier,
   non-`continue-on-error` `Generate leaderboard data` step in the same
   run) — if the leaderboard data is fresh but the contributor profiles
   are stale or missing entries for recently-active contributors, this
   step likely failed or timed out on the corresponding run(s).
3. Confirm by opening the step's own log output for a stack trace, a
   `Process completed with exit code 1` (or similar) line, or a
   "The action has timed out" message despite the job overall reporting
   success.

## Known failure classes

- **Transient GitHub API 5xx mid-walk** (`Failed to fetch <repo>: GitHub
API 502: ...&page=10X` in the stack trace, `{"message": "Server Error"}`
  as the body). The step walks ~100 cursor-paginated pages per repo, so a
  single transient `502`/`503` on any page kills the whole fetch with no
  partial data. Since [#7755](https://github.com/kubestellar/docs/issues/7755)
  the walk retries retryable pages (5xx, 429, rate-limit-shaped 403) up to
  3 attempts each with exponential backoff and `Retry-After` honored, so
  this class self-heals within the run; if it still fails after 3 attempts,
  GitHub was down for the whole backoff window and re-running is the fix.
- **18-minute timeout** (`The action has timed out`, killed by
  `timeout --kill-after=30s 18m`). The O(n^3) clustering step is capped by
  `MAX_ISSUES_FOR_CLUSTERING` per contributor, so a timeout usually means
  the API walk itself is slow (see the class above: retries add up to
  ~3s per affected page).
- **Script bug** (a stack trace naming a line in
  `scripts/generate-contributor-profiles.mjs` or `scripts/lib/*.mjs` with a
  cause other than a `GitHub API <status>` error).
- **Fetch-PAT quota exhaustion** (`API rate limit
  exceeded for user ID 407614` as the body, on a 403 that survives all 3
  retry attempts). Unlike the transient class above, the quota is spent, not
  blipping: every retry also 403s and the walk dies. Since the #7818 fix
  re-pointed the alert steps at the run-scoped `github.token`, the alert
  step survives this class and files the issue even though the walk died
  (before the fix, run 47838227061 left zero record). The next
  scheduled run is usually the recovery (the quota window resets), but
  an expired/rotated PAT stays in this class until the secret is fixed; each
  affected run still shows up in the issue tracker as a filed
  `[contributor-profiles-failure]` issue.

  Since the #8041 fix, `fetchLinkedPages` also watches the
  `x-ratelimit-remaining` response header: once a page reports the quota at
  or below the floor (`REST_RATE_LIMIT_FLOOR` in
  `scripts/lib/github-fetch.mjs`) while more pages remain, the walk aborts
  immediately with a one-line
  `GitHub API rate limit exhausted for this token` error naming this
  runbook, instead of requesting (and retrying) every remaining page against
  a spent quota. Seeing that message instead of the 403 stack trace means
  the same class arrived at the guard: the diagnosis steps below are
  unchanged, and the abort also stops the walk from grinding the shared
  PAT's window even lower for whichever consumer holds it next.

## Recovery

- No rollback is required for a failed generation: profile changes from that
  step are not staged. The leaderboard and site readiness are independent.
- Re-run `scripts/generate-contributor-profiles.mjs` locally or via
  `workflow_dispatch` to refresh the stale/missing profile data once the
  underlying cause (timeout, API rate limit, script bug) is understood.
- For the transient-5xx class specifically, the next scheduled run (every 4
  hours) is the recovery: nothing is wrong with the script or the data.
