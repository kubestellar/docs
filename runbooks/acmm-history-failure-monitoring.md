# Runbook: ACMM History Generation Failure Alert

## Scope

Applies to `.github/workflows/generate-acmm-history.yml` ("Generate ACMM
History"), which runs on a schedule (Sun/Mon/Wed/Fri at 02:00 UTC), in
addition to `workflow_dispatch`. It regenerates
`public/data/acmm-history.json` (the data backing the ACMM leaderboard's
sparkline trend charts) and commits it back to `main` if it changed.

## Known gap

The workflow's "Create issue on failure" step (`if: failure()`) already
opens a `[acmm-history-failure]`-tagged issue labeled `bug` when a run
fails — unlike `fuzz-mdx.yml`
(`runbooks/fuzz-mdx-failure-detection.md`), this alert does exist. Two
gaps remain in it, both requiring an edit to the workflow file (agent
tokens lack the `workflows` permission needed to write
`.github/workflows/*`, so this needs a maintainer):

1. **No runbook link.** The issue body is only
   `` Workflow run: <run URL> `` — it gives on-call no diagnosis or
   recovery steps and does not link to any runbook, unlike the pattern
   this doc now establishes.
2. **Never auto-closes.** The dedup check
   (`issues.some(i => i.title.includes(tag))`) only prevents opening a
   *second* issue while one is open — nothing closes the existing
   `[acmm-history-failure]` issue once a later scheduled run succeeds, so
   a resolved failure stays open until a human notices and closes it by
   hand. This is the same gap class documented for
   `netlify-error-reporter.yml` in
   [#6783](https://github.com/kubestellar/docs/issues/6783).

Note the alert issue is labeled `bug`, not `ci-failure`, so it is not
subject to the `ci-failure`-label stale-bot exemption gap tracked in
[#6773](https://github.com/kubestellar/docs/issues/6773) — a `bug`-labeled
issue is a normal candidate for maintainer triage, not silent
auto-close, under this repo's current stale-bot exemption list.

## Detecting a silent/unresolved failure manually

1. Search open issues for the `[acmm-history-failure]` tag. If one exists,
   check whether a scheduled run *after* it was opened has since
   succeeded (see step 2) — if so, the underlying failure is already
   resolved and the issue is safe to close with a note referencing the
   passing run.
2. Open the [Generate ACMM History workflow run history](https://github.com/kubestellar/docs/actions/workflows/generate-acmm-history.yml)
   and confirm the most recent scheduled run (Sun/Mon/Wed/Fri) completed
   with a green check. A missing run, or one that ended with a red X,
   means `public/data/acmm-history.json` may be stale.
3. Compare the `acmm-history.json` commit history against the expected
   schedule — a gap of more than one scheduled run without a
   `chore: update ACMM history data` commit (or an explicit "No changes"
   log line in a successful run) indicates the generation step itself is
   failing, not just finding no diff.
4. Check the run's step log for the `ACMM_HISTORY_SUMMARY {...}` line
   (and the Summary tab's "ACMM History Generation" table). A record
   with `"status":"degraded"` and a high `carried_pct` means the run
   completed but most tracked repos carried forward a failed scan — the
   green-but-disarmed class below, not a hard failure.

## Known gap: green-but-disarmed (carry-forward) runs

The generator's scan loop deliberately carries a failed scan forward as
the repo's last-known score (`resolveScanResult` in
`scripts/lib/acmm-history.mjs`) so a transient scan-API outage cannot
wipe the leaderboard's trend history. The cost is that a *permanent*
outage is invisible everywhere the alerting looks: the run stays green,
commits, and pushes, so the `if: failure()` issue step never fires.

This was not hypothetical, and it is still live. From the
**2026-06-03** data point onward, every scheduled run has looked
exactly like this: the console scan API
(`https://console.kubestellar.io/api/acmm/scan`) returns
`403 {"error":"Repository not allowed"}` for every non-kubestellar
repo, so **287 of 289** tracked repos' trend data is frozen while the
workflow reports success and the leaderboard page keeps rendering
`Last scanned: <today>`. **2026-12-06** is when the
`ACMM_HISTORY_SUMMARY` record landed (PR #7774), not when the outage
ended: every scheduled run since then reports the same
`status:"degraded"`, `287/289` record, and the 403 still answers
today (verified 2027-01-02; the standalone tracker for the live
outage is [#8330](https://github.com/kubestellar/docs/issues/8330)).
The frozen population has two distinct shapes, not one: 208 of the
287 external repos carry a trend row pinned at a single value, and 79
have empty rows and empty `detectedIds` (no trend data has ever
existed for them on this data path). The only trace before the record
landed was one free-text step-log line ("Done: 289 scanned, 287
failed (carried forward)"). The allowlist that rejects them lives in
the console repository
(`web/netlify/functions/_shared/repo-allowlist.ts`): its default is
the seven kubestellar repos, extended only by the
`ACMM_REPOS`/`PIPELINE_REPOS` Netlify env vars, so resolving this
class is a console-side configuration decision, not a docs-side code
fix.

The `ACMM_HISTORY_SUMMARY` record added alongside this section is the
detection step: `status` is `"degraded"` when more than half the
tracked repos carried forward (see `MAX_CARRY_FORWARD_FRAC` in
`scripts/lib/acmm-history-summary.mjs`), `"noop"` when the run exited
early as already-recorded, and `"scanned"` otherwise. The record does
not change the exit code — a degraded run is still a completed run — it
makes the disarm greppable at a glance instead of requiring the raw
step log. It is a detection step, not an alert: no workflow step,
script, or issue in this repository consumes the record yet, so the
by-hand checks below are the only standing signal while the outage is
live (the workflow half of #8330 would give the record its tracker).
The workflow half has landed since: `generate-acmm-history.yml`'s
"File or close the degraded tracker" step reads the record's
`acmm_history_status` output leg (the generator also publishes the
record to `$GITHUB_OUTPUT`) and files one deduplicated
`[acmm-history-degraded]` tracker while a run reports
`status:"degraded"`, commenting the live counts on it per run and
closing it when a run reports `status:"scanned"`. A `noop` run touches
nothing.

Detection step for this class (either works; both answer "degraded"
while the outage is live):

1. Grep the run log for `ACMM_HISTORY_SUMMARY` and read `status` /
   `carried_pct`.
2. Curl the scan API once for a non-kubestellar tracked repo:
   `curl -s -o /dev/null -w "%{http_code}\n"
   "https://console.kubestellar.io/api/acmm/scan?repo=cilium/cilium&force=true"`
   — a `403` with `{"error":"Repository not allowed"}` in the body
   confirms the allowlist signature; a timeout or 5xx points at the
   scan API or its GitHub token instead.

Current status (checked 2027-01-02): **degraded** — the 403 answers
for every external repo, every run since 2026-12-07 has reported
`status:"degraded"` with `failed: 287`, and the standing signal is the
`[acmm-history-degraded]` tracker the workflow's "File or close the
degraded tracker" step keeps open while the state holds (the original
outage tracker for the history of the finding is
[#8330](https://github.com/kubestellar/docs/issues/8330)). Update this
line, not the history above, when the state changes: a run reporting
`status:"scanned"` is the recovery boundary (it closes the tracker
automatically), and the allowlist decision (or an `ACMM_REPOS`
setting) is what moves it.

## Recovery

No rollback is required — a failed run does not affect the currently
published leaderboard data, it only means the next scheduled update did
not land. Re-run manually via `workflow_dispatch` (Actions tab →
"Generate ACMM History" → "Run workflow") to confirm whether the failure
was transient. If it fails again, investigate `scripts/generate-acmm-history.mjs`
and the `ACMM_APP_ID` / `ACMM_APP_PRIVATE_KEY` app-token secrets before
assuming the fix is a simple re-run.
