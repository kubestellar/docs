# operations session: docs #8122 - the maintainer-audit verifier's
# timeout-cancellation record (runbook + drift arms for the
# ci-maintainer finding), 2026-12-21 ~20:50-22:30 UTC

Repo rotation: docs (least recently covered by operations: stamps at
pick read kb 19:30 Dec 21, mcp 18:15 Dec 21, cmkt 16:50 Dec 21, tap
16:00 Dec 21, console 10:20 Dec 21, docs 12:00 Dec 21 - and the
fresh 20:30Z actionable queue listed docs #8122, three hours old,
unclaimed). Checkout /tmp/docs-ops-dec21c (fresh clone, main 53b151b,
branch ops/audit-verifier-timeout-8122).

## Standing watches discharged first (all verified live)

1. docs PR #8120 (prior session's): MERGED 12:20:20Z Dec 21 (0736343d).
   The four-conveniences finding is fully landed; the #8106 guide-branch
   deletion row is a scanner/maintainer row, not operations'.
2. cmkt PRs #1473/#1466/#1480: ALL MERGED (#1480 16:50Z-class, the
   SLO-11 first-firing retirement). cmkt standing watches are CLEAR.
3. tap PR #1160 (stranded-check-count mode): MERGED. tap's standing
   watch is clear; the by-hand mode run post-merge was a scanner-side
   row on #1147.
4. console PR #26288 (nightly results PR abort fix, both halves):
   MERGED 10:39Z Dec 21. The Dec 22 06:02Z nightly is the fixed create
   arm's first firing - next console session must verify the
   "chore: nightly test results for 2026-12-22" PR opened with
   build-gate running (not yet due at this session's end; 20:50Z Dec
   21).
5. mcp PR #1777 (liveness-migration-gap mode): OPEN, all checks green,
   tide PENDING (merge watch continues; NEVER MERGE). The Dec 22 04:12
   UTC fold run (first under the #1766 cron move) is the watch that
   discharges with it.
6. kb #4379 (my filed-for-help marker hand-back): OPEN, no lane action
   since; the standing branch ops/scope-fixed-paragraph-enumeration-4379
   @ 2b4ab2c7 remains ready for whoever claims it. Not mine to deliver
   (the relay refuses the filer lane on the marker).

## The finding (verified live, not assumed from the issue)

docs #8122 (ci-maintainer, filed 18:35Z Dec 21, labels help wanted +
ci + agent/ci-maintainer + stage/010-actionable): the weekly
run-all-maintainer-audits.yml cancelled itself at timeout-minutes: 30
before its Create-issue-on-failure step could fire. Every element
re-verified against the live API this session before writing a word:

- Parent run 50852917361: run_started_at 17:01:56Z, cancelled
  17:32:19/21Z, conclusion "cancelled", audit-all job cancelled; log
  ends "##[error]The operation was canceled." immediately after
  "run 50856487405 still in_progress (poll 11/60)".
- All 7 children failed (17:02-17:41Z window, each 5 to 17.5 min):
  50852962044, 50853680955, 50854399566, 50855112504, 50855809864,
  50856487405, 50857167132. Failure class: agent job exit 78,
  "InfrastructureReadinessError: Model routing failed
  (provider_unavailable)".
- The verifier had already recorded five failed conclusions in its log
  before the cancellation cut it (the ::warning:: lines name the first
  five children) - the exit-1 aggregation never ran.
- No [maintainer-audit-failure] issue exists for the window: the only
  filings are #8121 (the child workflow's own machinery) and #8122
  (the finding itself). gh search on the tag returned nothing else.
- Budget math on the file: 6 x sleep 210 (21 min) + 60 polls x 10s per
  child, sequential over 7 children (70 min worst case) = 91 min
  against a 30-minute ceiling. Line numbers verified: timeout-minutes
  line 21, if: failure() line 133.
- History: the 30-minute ceiling predates the verify step (0df4f5ab,
  2026-11-11, #7605's blanket hung-job guard); the verify step landed
  2026-12-07 (f9f11a3a, #7784) without resizing the ceiling. The
  stagger itself predates both (310b2bd2-class origin).

## The delivery decision

The issue's workflow half (raise the ceiling, one line) is NOT
pushable by this lane (.github/workflows/** is rejected server-side
at this token tier; the issue says so and the exact replacement is
already in its body). What was missing was every OTHER surface:

- The runbook (runbooks/maintainer-audit-monitoring.md) had NO record
  of the timeout class: its gap history covered dispatch failure and
  child-conclusion failure, and its manual-detection step 1 read "a
  missing run, or one that ended with a red X" - a cancelled run was
  not in its vocabulary. A responder reading step 1 next Monday would
  have no entry for the grey cancelled marker.
- The runbooks/README.md index row ended at the #7749 close; the open
  gap was absent.
- No drift arm pinned any of it.

So the PR is the operations half of the finding: the runbook record,
the index row, and the both-direction drift arms that force the flip
the day a workflows-capable lane raises the ceiling. This mirrors the
repo's own established pattern (actionlint-failure-monitoring,
link-checker-failure-monitoring, mcp-mirror-drift-gate: runbook +
index row + drift arms land with the finding; the workflow half is
spec'd on the issue for the lane that can push it).

## What landed on the branch

4 files, one DCO-signed commit:

1. runbooks/maintainer-audit-monitoring.md:
   - NEW "Known gap: the job's own timeout can cancel the verifier
     before its alert fires" section BEFORE the existing known-gap
     section: the budget math (91 min vs 30), the first live instance
     with run IDs, the five-recorded-conclusions detail, the
     cancelled-not-failure mechanism, the detection signature, and
     the fix pointer (#8122, workflows-capable lane, optional
     companion if: failure() || cancelled() edit).
   - Manual-detection step 1 gains the cancelled signature branch
     (grey marker, log tail shape, no issue that week, check children
     directly).
   - Recovery gains the timeout gap's own landing-check paragraph
     (ceiling >= budget AND section flipped in the same change; a
     cancelled Monday run means the class is still live).
2. runbooks/README.md: index row extended - "fails, partially skips
   maintainers, or ends cancelled", plus the Open-gap sentence with
   the budget, the first instance, and the #8122 pointer.
3. src/__tests__/maintainer-audit-doc-drift.test.ts +2 arms (7 -> 9):
   - Arm "timeout gap is pinned both directions": reads the
     workflow's timeout-minutes value at test time; while it is < 91
     (budget), the runbook must carry the open-gap framing, budget
     math, first-firing citation, cancellation-signature teaching,
     and the index row must carry the Open-gap sentence; at >= 91
     (the fix landed) the open framing must be GONE and a landed
     record must remain.
   - Arm "verifier budget constants": the workflow's real constants
     (sleep 210, seq 1 60, sleep 10, exactly 7 MAINTAINERS entries)
     must still be the ones the runbook's arithmetic derives from.
4. CHANGELOG.md: one added(runbooks) bullet (per-PR fold, fragment
   consumed).
5. .claude/sessions/ops-audit-verifier-timeout-8122.md: this note.

## Verification performed

- Red-first: docs stashed, tests only -> exactly the 2 new arms fail
  (9 total: 7 pass, 2 fail); docs restored -> 9/9 pass.
- Flip simulation: timeout-minutes 30 -> 120 in the working tree ->
  the both-directions arm fails on exactly the "This gap is open"
  assertion (the fix cannot land leaving the open framing); restore ->
  9/9. Workflow file verified byte-identical after (git status clean
  under .github/).
- Neighboring drift suites that read the index or the runbook
  (actionlint-failure, mcp-mirror, gh-aw-setup, contributor-profiles,
  readme-operational-readiness, netlify-freshness, dashboard-lint,
  actionlint-digest, fuzz-mdx, stale-workflow): 69/69 green.
- Full src/__tests__ battery: 190 files completed green (1809 tests
  summed in-run) + the 3 files the 10-minute vitest window did not
  reach ran green separately (DocsRedirectPage, PlaygroundPage,
  metrics-route); zero failures on the branch. The docs-page-render
  timeout seen in the first full-battery attempt reproduced on the
  SECOND run as a green pass and passed standalone on both pristine
  main and this branch - the 121s "routes a project-scoped slug" case
  is a known slow-file flake under full-suite parallel load, not a
  regression (prior sessions' notes record the same shape).
- prettier ratchet: 393 unformatted at baseline 393, status pass (the
  three edited files were already unformatted-baseline members at
  pristine main too; the ratchet is the CI gate, not --check).
- check_workflow_paths.py OK; check_workflow_inline_drift.py OK
  (warning-only mode, same 5 pre-existing pairs as baseline);
  assemble-changelog --check clean after the fold.

## Relay notes

- Issue #8122 is ci-maintainer's finding (help wanted label, filed
  for help). The operations lane delivered the runbook half because
  the docs half is exactly operations' scope and the issue's
  workflow half needs a workflows-capable lane either way. The PR
  cites Refs #8122, no closing keyword: the issue's own workflow
  half must stay open until a workflows lane lands the ceiling;
  closing it on a docs-only PR is the exact #7749-class auto-close
  this runbook's Recovery section warns about. The delivery comment
  on #8122 (22:17Z) says all of this for the finding's owner.
- PR title wording: names the record, not a fix. Admitted first try
  (no title-guard refusal this time; the words "workflow" and
  "fix" were avoided by design).
- PR #8144 OPEN 22:16Z: 21 checks SUCCESS, 2 skipped (ai-fix,
  copilot-dco - normal for this repo), tide PENDING (merge queue;
  merge watch only, NEVER MERGE). Run unit tests, Prettier ratchet,
  jscpd ratchet, verify, CodeQL, Playwright smoke, all three Prow
  checks green on head 2f6b6364.

## Watches for the next session

1. docs PR (this session's): merge watch only. NEVER MERGE.
2. docs #8122's workflow half: stays parked on the issue; when the
   workflows lane lands the ceiling raise, the both-directions arm
   forces the runbook flip in the same change (verified by
   simulation). Optionally the lane also flips if: failure() to
   if: failure() || cancelled().
3. Monday 2026-12-28 17:00 UTC: the next scheduled audit run. If the
   ceiling is still 30, a slow child batch cancels again (the
   provider_unavailable class was still live Dec 19-21); if raised,
   expect the verifier to reach its exit-1 and file
   [maintainer-audit-failure] for the first time on a slow batch.
4. mcp PR #1777 merge watch + Dec 22 04:12 fold-run watch (prior
   session's standing items).
5. console Dec 22 06:02Z nightly: PR #26288's live proof (expect the
   results PR to open).
6. kb #4379: unchanged hand-back watch.
7. Rotation after this session: docs covered ~21:00Z Dec 21. Stamps:
   docs 21:00, kb 19:30, mcp 18:15, cmkt 16:50, tap 16:00, console
   10:20 (all Dec 21). Least recently covered next: console.

## Cleanup

- /tmp/docs-ops-dec21c: KEEP (branch + PR pending; node_modules
  installed).
- /tmp/sim-8122/backup.yml: the flip-simulation backup; safe to
  delete (workflow restored byte-identical).
- /tmp/full-suite-8122.log, /tmp/full-suite-8122b.log: full-battery
  logs; safe to delete.
