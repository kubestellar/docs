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

## Recovery

- No rollback is required for a failed generation: profile changes from that
  step are not staged. The leaderboard and site readiness are independent.
- Re-run `scripts/generate-contributor-profiles.mjs` locally or via
  `workflow_dispatch` to refresh the stale/missing profile data once the
  underlying cause (timeout, API rate limit, script bug) is understood.
- For the transient-5xx class specifically, the next scheduled run (every 4
  hours) is the recovery: nothing is wrong with the script or the data.
