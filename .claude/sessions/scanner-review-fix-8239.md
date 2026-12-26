# scanner session: docs #8239 review fix (attempt 2)

Date: 2026-12-26. Auto-fix attempt 2 of 6 on PR #8239 (the #7738
edit 1: both gh-aw nightlies flipped to report-failure-as-issue:
true, head 8fecdfa8), three aggregated review findings.

## Finding 1 (correctness/medium): flag=true/expires=0 lock mirror

The lock mirror flipped GH_AW_FAILURE_REPORT_AS_ISSUE to "true" but
left the compiler-DERIVED env GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS
at "0" — a state `gh aw compile` cannot produce. Verified against the
compiler source (github/gh-aw v1.0.1 and v1.4.8,
pkg/workflow/notify_comment_conclusion_helpers.go: expiresHours = 0
only when the flag is false, else repo-config/default 168
(DefaultActionFailureIssueExpiresHours = 24*7,
pkg/workflow/config.go); all four sibling locks compiled with the
flag true carry "168") and the runtime handler
(gh-aw-actions/setup v1.0.1 and v1.4.8 handle_agent_failure.cjs:
getActionFailureIssueExpiresHours returns 0 for "0", and
`if (expiresHours > 0)` guards the expiration node, so 0 writes no
gh-aw-expires stamp and the daily agentics-maintenance.yml
close-expired-issues job never closes the filed issues).

Fix: flipped the env to "168" in both locks (link-checker.lock.yml:1446,
typo-checker.lock.yml:1760). Env line is lock body, not frontmatter,
so check-aw-lock-drift stays green with no hash change (verified).
Runbook anchors updated: the bounded-noise claim at line 36 now names
the 168-hour stamp and the maintenance job; the item-1 spec now
teaches mirroring the compiler-derived PAIR, not the one env line.

New drift arm pins the pairing in both locks (claim 1b), the one
guard the hash-only check-aw-lock-drift gate cannot provide.
Mutation-verified: flipping one lock back to "0" reddens exactly the
claim-1 test.

## Finding 2 (correctness/low): typo runbook misclassified exit-78

The new text said the exit-78 class "kills the session before any
safe-output can fire, so it needs the runbook's manual steps (and
edit 2) either way" — conflating safe-outputs with the conclusion
job's failure handling. Verified from the Dec 25 typo run 51736555240's
own conclusion log (downloaded via gh api): "Agent emitted 1
report_incomplete signal(s) - activating failure handling" then
"Failure issue reporting is disabled (report-failure-as-issue:
false), skipping failure issue creation" — the step reached the flag
check and was blocked only by the flag. Same shape on the
link-checker's Dec 25 run 51737646042. The v1.4.8 handler activates
failure handling on agent-job failure / collector-classified
engine_driver_failure + report_incomplete regardless of safe-outputs.

Fix: reworded the runbook passage to state the exit-78 class now
files via edit 1 (Dec 25 log cited) and reserved the
manual-steps/edit-2 residual for the activation class.

## Finding 3 (correctness/low): vacuous wrapped-phrase guard

The drift test's `not.toContain("skipping failure issue creation")`
passed only because prettier's 80-col wrap broke the phrase across
lines in the runbook's verbatim historical quote (verified: plain
absent, newline-joined present). Fixed BOTH ways: the why-cannot-alert
quote is now paraphrased (the Dec 25 logs are the citation, run ids
named) so the phrase genuinely does not appear in any wrapping, and
the guard is now wrapping-insensitive (unwrapped() helper,
s.replace(/\s+/g, " ")). Mutation-verified: re-inserting the wrapped
quote reddens the claim-1 test.

## Gates

vitest: affected suites green (link-checker-failure-doc-drift 11,
typo-checker-network-coverage-doc-drift 9, plus maintainer-audit,
gh-aw-setup-contract-drift, actionlint-failure,
mcp-mirror-drift-gate, aw-lock-body-hash-wiring — 193 tests across
21 files). check-aw-lock-drift 6/6 green. markdownlint 0 issues.
jscpd ratchet 14/14 baseline pass. internal-links 679 green.
tsc clean. eslint clean on the edited test. assemble-changelog
--check green. prettier: the edited test file formatted (runbook
files were already in the unformatted baseline, still within
baseline). AcmmLeaderboardPage 1-arm failure pre-exists at HEAD
(DOM timeouts, environment; verified by stashing edits and re-running
at HEAD — not caused by this change).

## Accident note

A `git checkout <runbook>` during mutation-testing reverted the
finding-1/3 runbook edits; caught it because the diff stat shrank,
re-applied all four edits, and re-verified the guarded phrases in
both plain and joined forms before re-running the suites.

# rebase onto night-8 main (2026-12-26, kick 3)

Main landed #8246 (the outage record's night-8 re-measurement) after
this PR's head, dirtying the runbooks. Rebased both commits onto
4727d83fe6; both conflicts were CHANGELOG.md only (same anchor, two
entries) - resolution keeps main's #8246 entry and this PR's entry,
with the PR entry's "seven-night Dec 19-25 outage" phrase refreshed to
the eight-night record main just landed (both commits). The runbook
and test hunks auto-merged cleanly; the merged record already carries
main's night-8 run ids (51907467098, 51906702485) and the
eight-nights/16-of-16 counts, so no staleness survived the merge.

Carried forward the uncommitted typo-runbook activation-class
correction found in the session's worktree (verified before landing):
the typo lock was recompiled with the v1.4.8 compiler (#7870), whose
conclusion-job condition carries needs.activation.result == 'failure'
beside seven flag checks (verified: lock lines 1546-1549 - lockdown,
oauth_token_check, stale_lock_file, secret_verification, daily
credits, and two guardrail-status values) and whose Handle agent
failure step passes GH_AW_ACTIVATION_RESULT (lock line 1755); the
v1.4.8 handler's hasActivationFailure gate (activation failed without
any guardrail flag) is one of the arms that defeat its
skip-if-nothing-failed return (handle_agent_failure.cjs lines
4740-4750, 4949), and activation_failed is one of its filing
categories (line 360). The link-checker lock is still compiler v1.0.1
with neither half, so the edit-2 residual stays that runbook's open
spec. Corrected the draft's "eight activation-failure flags" count to
the seven flag checks the condition actually carries. The verbatim
Dec-25 conclusion-log quote stays in the typo runbook as cited
evidence; the wrapped-phrase guard reads the link runbook only
(link-checker-failure-doc-drift.test.ts:181, RUNBOOK = the link
runbook), verified unaffected.

Static checks only (no local test run): every toContain literal in
typo-checker-network-coverage-doc-drift.test.ts resolves against its
target file (runbook/index/lock/_typos.toml), no not.toContain
violation; prettier-ratchet at baseline 388/388. CI is the verdict on
the push.
