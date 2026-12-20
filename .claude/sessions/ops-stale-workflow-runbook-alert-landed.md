# operations session: docs - stale-workflow-monitoring runbook body caught up to the alert that landed 2026-09-13

Date: 2026-12-20 (~21:00-22:15Z). Repo rotation: docs (least recently
covered by operations: the 8115 note covered docs Dec 20 ~20:45Z but
before this session's pick the stamps read cmkt 12:07, console 06:01,
tap 22:30 Dec 19, mcp 16:39, kb 16:00, docs 10:56 - docs was the pick;
the 8115 session was telemetry-reviewer-adjacent work on the same day).

## The find

runbooks/stale-workflow-monitoring.md landed 2026-09-05 (PR #6734)
documenting stale.yml's missing failure alert as a LIVE gap. PR #6919
landed the alert-on-failure job 2026-09-13 (closing #6729). The
runbooks/README.md index row was corrected 2026-09-26 (#7094) to
describe the alert. The runbook BODY was never touched again (verified:
only one commit ever touched the file, e5e30edd2). For 3+ months the
catalog's own page said "nothing notifies a maintainer" and "Until the
automated alert is added" while the alert existed and both indexes
around it described it. No test suite reads this runbook (the doc-drift
family covers actionlint, link-checker, netlify-freshness,
maintainer-audit, fuzz-mdx, typo-checker, contributor-profiles,
pr-target-startup-failure - never this one).

Root cause of the drift shape: the fix PR #6919 closed the FINDING
(#6729) but nobody owned updating the runbook the finding's delivery
PR (#6734) had left behind; #7094 later swept the INDEX rows only
(its own body says "Eight rows in the runbooks index"), not the
runbook bodies.

## The delivery (branch ops/stale-workflow-runbook-alert-landed)

- runbooks/stale-workflow-monitoring.md rewritten: title drops
  "Silently-", "Known gap" section replaced by "Automated failure
  signal (landed 2026-09-13)" naming the job, the tracker tag, the
  follow-up comment, PR #6919 and issue #6729; "Detecting" section
  rescoped to the residual window the alert cannot see (a run that
  never starts; the alert job's own failure, with a step telling the
  reader to read the alert job's own log); Recovery unchanged in
  substance.
- runbooks/README.md row: "added in #6729" (the finding) now cites
  "added in #6919, closing #6729" (the landing PR), so the index
  cannot re-drift to a finding-only citation.
- NEW src/__tests__/stale-workflow-doc-drift.test.ts (8 checks):
  extraction-alive arm pins the workflow still carries the job
  (alert-on-failure:, if: failure(), issues: write, needs: [stale],
  the tag, the Still-failing comment); forward arm requires the
  runbook's landed framing; negative arm forbids the four pre-landing
  phrases while the alert exists; manual-checks arm requires the
  residual-window teaching; scope arm requires both the reusable
  workflow and the caller-side alert named; README-row arm requires
  the #6919 citation and forbids "added in [#6729]"; root-README arm
  pins the third index surface; mirror arm fails the landed framing
  if the job is ever removed.
- CHANGELOG.md: one fixed(runbooks) bullet, folded from
  changelog.d/fixed-stale-workflow-runbook-alert-landed.md in the
  same change per CONTRIBUTING.

## Verification

- Red-first both directions: pristine runbook + README -> 6/8 fail
  (the two passing arms are the workflow-keyed extraction arm and the
  root-README arm, correct: they do not read the reverted files);
  pre-6919 stale.yml (checked out 48d528730~1) -> 2/8 fail (the
  extraction arm and the mirror arm, the exact both-directions
  honesty the family exists for). Fixed tree 8/8.
- Full battery: vitest 244 files / 2809 tests green; prettier ratchet
  393/393 baseline (the new test file formatted; runbooks/README.md's
  prettier warn is pre-existing baseline, unchanged by the row edit);
  markdownlint 0 on both edited runbook surfaces (the rollout-checker
  MD031 findings are pre-existing baseline in a file this PR does not
  touch); internal links 679/0 broken; jscpd 19 clones = baseline;
  changelog fold --check green (no fragments left).

## Notes

- The earlier one-failed full-suite run was a race: it started while
  the red-first stash was mid-pop (the log's failed file was
  startup-failure-patrol.mjs, not this suite). The clean rerun is the
  verdict: 244/244.
- The workflow half is NOT in this PR: stale.yml already carries the
  alert (landed by #6919, a maintainer PR). This is docs-only truth
  repair; nothing is parked.
