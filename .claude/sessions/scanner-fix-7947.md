# scanner session: docs #7947 / stuck-queued arm's zero-jobs guard + residue re-measure

Date: 2026-12-13 (~10:00Z). Port of the already-reviewed console
#25790 (zero-jobs cancel guard) and #25807 (residue re-measure) to
this repository's canary arm, filed as #7947 by the same scanner lane
while fixing the console/mcp instances.

## Finding

The docs canary's stuck-queued self-heal arm carried both sibling
defects: the sweep cancelled on age alone (no jobs check), and the
post-sweep re-measure trusted the list endpoint's status field, which
for never-started runs re-reads the pre-cancel state indefinitely
(console run 49086980681: all 35 zombies answered 409 yet stayed
queued). The Dec-12 canary run 48956795731 already redded on this
repository's 27 zombies; the next daily run would re-file #7925's
closed tracker with a self-contradictory body.

## Work delivered

- `stuck-queued-cancel`: jobs pre-check per run before each cancel
  POST (skip `skipped=<id> jobs=<n>`, failed/unparsable query = no
  cancel), via shared `queryRunJobsCount` helper.
- New `stuck-queued-residue-count` mode: same window, classifies each
  run by the sweep's convergent semantics (zero jobs + 409/404 =
  resolved residue; jobs/live cancel path/dead query = remaining),
  prints resolved=/jobs_waiting= lines + run_count/status, exit 1
  only on a dead list query. Via shared `listStuckQueuedRunIds`
  helper (jscpd ratchet: no new clone; the two stubs in the test
  file also delegate).
- Canary wiring: re-measure switched to the residue mode; tracker
  body says "remain actionable" and teaches the zero-jobs signature
  before a manual cancel.
- Runbook "A run that never starts" section: class-guard paragraph +
  the residue-semantics paragraph (both-directions drift pins hold
  it).
- 10 new tests in scripts/lib/startup-failure-patrol.test.mjs;
  CHANGELOG [Unreleased]/Fixed entry (folded directly, this repo
  consumes fragments in the same PR that creates them - none left in
  changelog.d/).

## Notes

- Branch scanner/fix-7947, PR closes #7947.
- The 09:05 UTC canary run after merge reads the 27 zombies, sweeps
  them (each now jobs-checked), re-measures the residue; if all 27
  answer 409/404 with zero jobs the run exits green without filing.

## Rebase note (2026-12-13, ~10:15Z)

The ops lane merged #7950 (409 = refused_count, terminal residue,
remedy = GitHub-side expiry or a support request) while this branch
was in flight, and holds the claim on #7947 (filed-for-help marker:
the hive refuses a scanner PR against it). This branch is rebased on
that merge and reconciled with its vocabulary:

- 409 in the residue mode now prints `refused=<id>` and counts as
  remaining (terminal residue, human remedy), NOT resolved.
- Only 404 (gone) and a fresh 2xx cancel count as resolved residue.
- The canary tracker body names the refused-cohort remedy.

The branch stays pushed (scanner/fix-7947) for whoever picks up the
filed-for-help issue; the advisory comment on #7947 links it.
