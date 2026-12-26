# scanner session: docs #8229 review fix (attempt 4)

Date: 2026-12-25 (~20:00-20:30Z). Auto-fix attempt 4 of 6 on PR #8229
(ga4-site-monitor workflow half, head caca8b2e), six aggregated review
findings.

## What the findings were and what landed

1. CRITICAL corrupt 41-char setup-node SHA: replaced with the 40-char
   v7.2.0 SHA (verified against repos/actions/setup-node tags and
   byte-compared with actionlint.yml/dashboard-lint.yml/
   create-version-branch.yml/check-shared-config-drift.yml).
2. HIGH ga4-site label not ensured: added the sibling-shape `gh label
   create ... || true` step before the query step AND a tolerant
   ensure in the CLI's file mode (label-create failure swallowed;
   filing pass is the authority on fatality). Pinned by two new arms.
3. MEDIUM event-count fallback fired the tracker on success volume:
   evaluateEvent now records the degraded basis (split unavailable,
   failureCount = raw count) but never sets thresholdMet on the
   event_count basis. Runbook caveat section rewritten to say the
   tracker does not fire while the split is unavailable.
4. MEDIUM emit-before-exit claim false on exit-2 arms: both arms
   (query secrets, file-mode token) now emit the record with
   status=credentials_missing. Runbook record section updated.
5. LOW query_error record built by string surgery: renderSummaryRecord
   grew a statusOverride parameter composed before serialization; the
   dead-query arm passes query_error; new lib arm pins override
   precedence, new CLI arm pins status=query_error in the record.
6. LOW numbers[0] relevance-order dedup: file mode sorts ascending and
   acts on the lowest with a "title dedup matched N open issues
   (…); acting on the oldest only (#N)" warning on stderr - the
   #7860 select-tracker contract. New arm: relevance order 1203, 788,
   942 → comment lands on 788, warning names all three.

## Verification

- vitest scripts/lib/ga4-site-monitor.test.mjs: 43/43 (was 40).
- vitest scripts/lib/startup-failure-patrol.test.mjs: 273/273
  (neighbor suite, no breakage).
- actionlint 1.7.7 (digest-verified download) on the workflow: clean.
- prettier --check on all five edited files: clean; ratchet 388/388
  (CHANGELOG.md is pre-existing baseline debt, unchanged count).
- changelog fragment folded, --check green.
- check_workflow_paths.py, check_workflow_inline_drift.py: OK.
- Live CLI exercise: usage exit 1; both exit-2 arms emit the
  credentials_missing record; multi-match fake-gh run comments on 788
  with the warning; label-create failure does not kill the filing
  pass (action=issue).

## Notes

- Workspace: /data/agents/scanner/.worktmp/ga4fix-8229 on branch
  scanner/ga4-site-monitor-8226 (the pr-8229-fix checkout at
  /data/agents/pr-8229-fix has a stripped tree; only carried its
  uncommitted workflow edit forward).
- The commit carries Hive-Fix-Attempt: 4/6 and Signed-off-by.
