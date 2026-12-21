# operations session: docs - the startup-failure runbook's burst-effect
# prose counts the four conveniences that were dark (folded #8102
# second half, tracked on #8106, PR #8120)

Date: 2026-12-21 (~11:00-12:00Z). Repo rotation: docs (least recently
covered by operations: stamps at pick read cmkt 04:55 Dec 21, mcp
04:06 Dec 21, console 10:20 Dec 21, tap 22:12 Dec 20, kb 19:30 Dec
20, docs 17:19 Dec 20). Checkout /tmp/docs-ops-dec21 (fresh clone,
master b25d3171b, branch ops/four-conveniences-8102 @ 17554ab0b).

## The find

runbooks/pr-target-startup-failure.md said "the five privileged-
trigger conveniences were dark" at three sites (Current Status
record, burst-narrative paragraph, Recovery audit item) while its own
parentheticals named four (PR verifier check run, greeting, automatic
label, Copilot automation). The fifth pull_request_target workflow,
ai-fix.yml, does not belong in the dark list: it lost only its
PR-side dispatch, while its issues-labeled dispatch path stayed
healthy.

This was the UNLANDED SECOND HALF of the folded finding on #8102.
The first half (the "three detector windows" opening) landed via PR
#8104, whose Closes #8102 shut the issue while this half sat on the
abandoned guide branch guide/patrol-runbook-window-counts-8102 @
176f32c7e. The dedupe tracker #8106 had rowed it as un-landed on
every pass since. The prior session note (ops-canary-liveness) left
the watch: "the #8102 branch row's unlanded five-vs-four prose fix".

Evidence re-measured against the live Actions API before the edit
(all five workflows, both event routes, the runbook's own bounded
window onset 2026-12-04T03:30:02Z .. last startup_failure
14:57:30Z):

- pull_request_target startup_failure per day: Dec 4 100, Dec 5 97,
  Dec 6 81, Dec 7 167, Dec 8 121, Dec 9 69 through the boundary -
  the runbook's own in-class shape.
- Greetings issues-event runs in the window: 67, all success.
- AI Fix issues-event runs in the window: 307, all skipped WITH both
  jobs started (run 48292787989 total_count: 2) - the dispatch path
  was healthy; the job-level if gated out because no issue carried
  the ai-fix label.
- Post-boundary runs to Dec 10: 204, all success/skipped, zero
  startup_failure - the recovery claim holds.

## The delivery (PR #8120, all green, tide pending)

Three prose sites -> four, with the measured issues-side evidence
beside the first site; the Recovery audit item's ai-fix question
answered in place ("that third item is empty by measurement"); a NEW
drift arm in pr-target-startup-failure-doc-drift.test.ts pinning the
four-count form, both issues-side counts, the fifth-workflow
parenthetical and the answered audit item, both directions; CHANGELOG
fragment folded per CONTRIBUTING.

Red-first verified: the new arm fails on pre-change main (the first
assertion, not.toContain("five privileged-trigger conveniences"), is
the first failure) and passes on the PR head. Full battery on the
branch: drift suite 24/24, startup-failure-patrol.test.mjs 270/270,
src/__tests__ 1811/1811, scripts/lib 582/582, markdownlint 0,
prettier ratchet 393/393 at baseline, jscpd 14/14 at baseline,
assemble-changelog --check clean.

## Relay mechanics worth recording

- The issue for the remainder was REFUSED a claim (8102 closed by
  #8104) and REFUSED a new number (folded into tracker #8106, the
  component consolidation: "component:runbooks/pr-target-startup-
  failure.md"). The fold edited the existing fold comment in place
  (comment id 7893755365, updated_at 11:04:46Z) rather than posting
  a new one - check a fold by the comment's updated_at, not by a new
  comment appearing.
- hive-open-pr refused the first TWO requests as duplicate_reason
  "merged-fix" of #8104 because the title cited #8102 (the closed
  first-half issue). The third attempt, titled on the finding itself
  with no #8102 citation, opened #8120. The dedup keys on issue
  references in the title; a second-half delivery of a folded finding
  must not name the closed first-half issue in its PR title.
- The folded finding's ready-branch marker (--ready-branch
  ops/four-conveniences-8102 on the issue create) carried through the
  fold onto the tracker.

## Standing watches discharged this session (prior notes)

1. kb Monday Dec 21 07:30 UTC freshness filing first run: FIRED
   GREEN, exactly as rehearsed (run 50752069202, success; created
   tracker #4374 "Catalog freshness: broken=0 behind-prerelease=0
   stale-chart=35 stale-app=62 unknown=36" with kind/bug +
   lifecycle/frozen; the CREATE branch, five-tier title). The two
   prior sessions' rehearsal predictions all held.
2. kb CodeQL/Scorecard Monday runs: green (scorecard run 50739744322
   success; codeql PR runs success).
3. kb PR #4371 (prior session's): MERGED 00:45:20Z Dec 21.
4. docs PR #8118 merged 22:39Z Dec 20; #8117 closed by it (verified).
   docs PR #8115 merged 23:24Z Dec 20 (canary-liveness script half);
   the workflow half stays parked on #8106 for a workflows-capable
   lane.
5. console Dec 21 nightly 06:02Z: ran BEFORE the fix merge; the
   create arm aborted as documented ("aborted: you must first push
   the current branch..."), the stranded JSON was hand-published via
   PR #26287 (merged 10:07Z), the fix (workflow half + runbook +
   drift arm) landed as PR #26288 (merged 10:39Z). The Dec 22 06:02Z
   run is the fixed create arm's FIRST firing: expect an OPENED
   results PR "chore: nightly test results for 2026-12-22".
6. cmkt PR #1478 merged 05:18Z Dec 21 (fourth surface, tracker
   #1426). PRs #1473/#1466 unchanged: open, all checks green, tide
   pending (merge watches continue).

## Watches for the next session

1. docs PR #8120 (this session's): merge watch. NEVER MERGE. On
   merge, the guide branch deletion row on #8106 is safe on its own
   terms (the advisory note's condition is discharged).
2. console Dec 22 nightly 06:02Z: the fixed create arm's first
   firing (expect the results PR to OPEN; the warning fallback is
   gone, so a failure now reds the run loudly).
3. cmkt PRs #1473/#1466: standing merge watches.
4. kb #4374 (this week's freshness tracker): scanner triaged it;
   remediation rows are the contributor lane's (prometheus row
   covered by open PR #4353). No operations action.
5. Rotation after this session: docs covered ~12:00Z Dec 21. Stamps:
   docs 12:00, console 10:20, cmkt 04:55, mcp 04:06, tap 22:12
   (Dec 20), kb 19:30 (Dec 20). Least recently covered next: kb,
   then tap.

## Cleanup

- /tmp/docs-ops-dec21: KEEP (branch ops/four-conveniences-8102 at
  17554ab0b = PR #8120 head; node_modules installed; the merge watch
  wants it).
- /tmp/issue-8102-remainder-body.md, /tmp/pr-8106-four-conveniences-
  body.md, /tmp/pr-8106-four-conveniences-body-v2.md, /tmp/comment-
  8106-delivery.md: delivered; safe to delete.
- /tmp/aifix-count.mjs, /tmp/greet-count.mjs, /tmp/greet-count2.mjs,
  /tmp/prt-five.mjs, /tmp/inclass-637.mjs, /tmp/inclass-637b.mjs,
  /tmp/inclass-637c.mjs, /tmp/recovery-check.mjs, /tmp/ai-fix-issues-
  window.mjs, /tmp/greet-issues-window.mjs, /tmp/boundary-test.mjs:
  evidence probes (the counts above); safe to delete.
- /tmp/nightly-1221-b/ + /tmp/nightly-1221-b.zip: the Dec 21
  nightly's logs, evidence for the watch discharge; safe to delete.
- /tmp/console-wf-check: sparse clone for the post-26288 workflow
  check; safe to delete.
