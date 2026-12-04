# Runbook: Detecting a Silently-Failed Netlify Freshness Check

## Scope

Applies to the `check-deploy-freshness` job in
`.github/workflows/netlify-error-reporter.yml`, which runs every 6 hours
(`cron: '0 */6 * * *'`) and is the scheduled fallback that detects a
production Netlify deploy going stale — specifically the case where the
Netlify↔GitHub `status`-event integration itself has gone silent
(revoked/misconfigured GitHub App, broken webhook, Netlify-side outage),
so the workflow's primary, event-reactive `report-netlify-failure` job
never runs at all. See the job's own header comment and
`runbooks/netlify-build-failure.md` for the normal (event-driven) alert
path.

## Known gap

Unlike `fuzz-mdx.yml`, `generate-acmm-history.yml`,
`generate-leaderboard.yml`, `healthz-monitor.yml`,
`run-all-maintainer-audits.yml`, `scorecard.yml`, `stale.yml`, and
`sync-console-release-versions.yml` — every other scheduled, alerting
workflow in this repo — `netlify-error-reporter.yml` has no step with
`if: failure()` anywhere in it. If the `check-deploy-freshness` job fails
outright (a `checkout` failure, or an unexpected non-zero exit from
`jq`/`curl` in a code path not already guarded by the script's own
`|| { ...; exit 0; }` fallbacks), the run ends with a red X and nothing
alerts a maintainer.

Because this job is itself the *backup* detection path for a dead
Netlify↔GitHub integration, a silent failure here is compounding, not
independent: both the primary (event-driven) and the fallback (scheduled)
signal can be down at once with zero automated indication, while the live
site may be serving stale content with no alert of either problem.

This gap is tracked in
[kubestellar/docs#7377](https://github.com/kubestellar/docs/issues/7377),
which includes the exact replacement workflow step to close it. That
change touches `.github/workflows/netlify-error-reporter.yml` and must be
applied by a maintainer or an `ISSUES_PRS_MERGE`-mode agent — it cannot be
delivered as a PR from a `contributor`-tier token.

> **Status (2026-12-04): the gap is still unfixed, and both #7377 and its
> successor #7699 were closed by collateral auto-close, not by fixes.**
> Issue #7377 was closed on 2026-10-13T04:37:47Z by
> `github-actions[bot]`, not by a fix landing: the Netlify *deploy preview*
> of PR #7378 (the runbook you are reading) posted a success `status`
> event, and `netlify-error-reporter.yml`'s then-current close step matched
> #7377's title through a tokenized GitHub issue-search query and closed
> it as if a production deploy of `main` had succeeded ("Resolved: a
> direct-to-main deploy succeeded … commit `5efc12cc`" — that commit is
> PR #7378's head, not on `main`). PR #7684 (2026-12-01) since gated the
> close steps on a `production` deploy of a `main`-contained commit, which
> stops that specific trigger.
>
> The successor tracker, #7699, was itself closed on
> 2026-12-04T08:16:16Z by a different collateral mechanism: a
> closing-reference `ConnectedEvent` was created linking PR #7700 — the
> docs-half runbook fix, whose body's last line read "Does not close it:
> the workflow edits cannot ride in this PR" — to the tracker, so when
> Prow merged #7700 at 08:16:12Z, GitHub auto-closed #7699 as `completed`
> two seconds later. No closing keyword appeared in the PR body or commit
> message; the reference was minted by the hive relay when it labeled the
> PR `stage/040-covered-by-pr`. The `hive/workflows-lane` hand-off label
> was removed from the closed issue a minute later, severing the path that
> was supposed to apply the workflow half.
>
> The fix was never applied to `netlify-error-reporter.yml` itself:
> `grep -c "if: failure()"` over the workflow on `main` still returns `0`,
> the freshness probe still sends the masked `Authorization: ******`
> header, and the `in:title` tag searches are unchanged (verified on
> `main` at `c8439dd35`, 2026-12-04). The replacement step text from
> #7377 is preserved verbatim below, and the current tracker (which also
> covers the search-query over-match that closed #7377, the unauthenticated
> API call in this job's probe, and the closing-reference close of #7699)
> is [kubestellar/docs#7716](https://github.com/kubestellar/docs/issues/7716).
> A regression test (`src/__tests__/netlify-freshness-doc-drift.test.ts`)
> pins the workflow facts this runbook asserts, so the runbook and the
> workflow cannot drift silently again. Treat any `completed` close of
> these trackers as unverified until the grep above returns `1`.

## The missing self-failure alert step (preserved from #7377)

For the workflows lane or a maintainer applying #7716, this is the step
that closes the gap this runbook exists for, unchanged from #7377 except
for one correction: its dedup search below is written as a title search,
which has the same tokenized over-match that closed #7377 itself; use a
dedicated label (e.g. `label:netlify-freshness-check-failure`, created
alongside the step) instead of `in:title "[netlify-freshness-check-failure]"`
when applying it.

```yaml
      - name: Create issue on freshness-check failure
        if: failure()
        env:
          GH_TOKEN: ${{ github.token }}
        run: |
          TAG="[netlify-freshness-check-failure]"

          EXISTING=$(gh api -X GET search/issues \
            -f q="repo:${{ github.repository }} is:issue is:open in:title \"${TAG}\"" \
            --jq '.items[0].number' 2>/dev/null || true)

          BODY="The \`check-deploy-freshness\` job in \`netlify-error-reporter.yml\` itself failed on run [${{ github.run_id }}](https://github.com/${{ github.repository }}/actions/runs/${{ github.run_id }}) at $(date -u +%Y-%m-%dT%H:%M:%SZ).

          This job is the scheduled fallback that detects a silent Netlify↔GitHub integration outage (see the job's header comment). While this job is failing, neither the event-reactive \`report-netlify-failure\` job nor this watchdog can be trusted to catch a stale/failed production deploy.

          See \`runbooks/netlify-freshness-check-failure-monitoring.md\` for manual verification steps."

          if [ -n "$EXISTING" ] && [ "$EXISTING" != "null" ]; then
            gh api "repos/${{ github.repository }}/issues/${EXISTING}/comments" -f body="$BODY"
            echo "Commented on existing issue #${EXISTING}"
            exit 0
          fi

          gh label create "ci-failure" --color "b60205" --description "CI/CD pipeline failure" \
            --repo "${{ github.repository }}" 2>/dev/null || true

          gh issue create \
            --repo "${{ github.repository }}" \
            --title "${TAG} netlify-error-reporter.yml's check-deploy-freshness job failed" \
            --label "ci-failure,kind/bug" \
            --body "$BODY"
```

The step is a sibling of the `check-deploy-freshness` job's existing
steps (same indentation as `Checkout repository` / `Compare latest
Netlify deploy against HEAD of main` / `Open or update issue for stale
deploy`), with no `if:` condition narrowing which prior step must have
run — `if: failure()` alone fires whenever any earlier step in the job
failed.

## Detecting a silent failure manually

Until the workflow-level alert above lands, use these steps to confirm
whether `check-deploy-freshness` is running and succeeding on schedule:

1. Open the
   [netlify-error-reporter.yml run history](https://github.com/kubestellar/docs/actions/workflows/netlify-error-reporter.yml)
   and filter for `schedule`-triggered runs. Confirm one exists within the
   last 6–7 hours with a green check on the `check-deploy-freshness` job
   specifically (the `report-netlify-failure` job is skipped on schedule
   triggers by design — that is expected, not a failure).
2. If the most recent scheduled run is red, open its logs and identify
   which step failed. A failure before the freshness comparison completes
   means this cycle could not tell you whether the production deploy is
   stale or fresh.
3. Independent of the workflow's own status, verify deploy freshness
   directly: compare the latest Netlify deploy's commit (the Netlify
   dashboard's deploys list for the site, or the Netlify API's
   `sites/SITE_ID/deploys` endpoint) against `git rev-parse origin/main`.
   A mismatch with no in-progress deploy for
   `main`'s HEAD means the production site may be serving stale content
   regardless of whether this workflow is alerting on it.
   Note the probe's API call is currently unauthenticated (see the status
   note above and #7716), so an unauthenticated manual check behaves the
   same way the scheduled one does — including inheriting its blind spot
   if Netlify ever restricts anonymous reads of a site's deploy list.
4. If a stalled/failed run is confirmed, re-run it manually via
   `workflow_dispatch` (Actions tab → "Netlify Deploy Failure Reporter" →
   "Run workflow"), and treat any confirmed staleness found in step 3 per
   `runbooks/netlify-build-failure.md` and `runbooks/deploy-rollback.md`.

## Recovery

No rollback is required for a monitoring-workflow failure by itself — it
does not affect the production docs site directly. However, treat any
confirmed gap in this watchdog's coverage as reduced confidence in deploy
freshness for that window: if step 3 above reveals the site was actually
stale during the gap, follow `runbooks/netlify-build-failure.md` and
`runbooks/deploy-rollback.md` immediately.
