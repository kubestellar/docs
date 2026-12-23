# telemetry session: docs #8154 - the canary-liveness workflow half's carrier repoint (doc half)

Date: 2026-12-22 (~03:30-04:20Z). Branch
`telemetry/canary-liveness-carrier-doc`, head ffdfba9, DCO-signed.
Issue #8154 (this lane's filing, claimed 03:54Z).

## Repo rotation

docs (telemetry's least recently covered repo: the Dec 21-22 mcp work
#1780/#1782 was the latest, console #26170 Dec 20-21, marketplace
#1471 Dec 20, tap #1142 Dec 19, kb #4355 Dec 19; telemetry's own last
docs work was #8067-era Dec 17-18). Fresh clone /tmp/docs-tel (the
old /tmp/docs is scanner's; /tmp/docs-kb-telemetry is gone).

## The finding (#8154, filed 03:53Z)

The alert canary's own-liveness detector has a tested script half on
main (PR #8115, modes canary-liveness-count/body) and a fully-specced
workflow half whose ONLY carrier was dedupe advisory #8106 - which
CLOSED 2026-12-21 20:09Z by the hive's advisory-close sweep. The
folded finding comment on #8106 carried the exact step YAML; the
runbook said "the exact step spec is carried on #8106"; the drift pin
`expect(runbookText).toMatch(/#8106/)` hard-coded the closed number;
CHANGELOG named #8106 as the spec's live home. Every surface pointed
a workflows-capable lane at a closed issue while the four canary
windows (patrol liveness, stuck-queued, unvalidated merges,
event-callers) stayed unobserved. This is the #7846/#7856
collateral-close class in its advisory-close variant: the advisory
sweep resolves the rows it can and closes the tracker, taking folded
findings' live carriers with it.

Verified live before filing: canary runs green (50768209200 Dec 21),
`canary-liveness-count` works against the real API (run_count=1
status=pass), the patrol workflow carries no canary-liveness step.

## What shipped (doc half; the workflow half stays for the workflows lane)

- runbooks/pr-target-startup-failure.md: both #8106 citations repoint
  to #8154 (the section's founding citation and the spec-home
  sentence).
- scripts/lib/startup-failure-patrol.test.mjs: the pin's regex moves
  to #8154 and gains a NEW red-first arm, `not.toMatch(/#8106/)` -
  the runbook must never again cite the closed advisory as the live
  spec home (a citation of #8106 here is the founding gap back). The
  section-header comment moves too.
- scripts/lib/startup-failure-patrol.mjs (3 sites) and
  scripts/startup-failure-patrol.mjs (2 sites): the mode's
  documentation comments repoint.
- CHANGELOG folded fragment (changed-).

## Red-first verification

- Runbook stashed, new pin kept: the naming-the-mode test FAILS on
  pre-change main (the not.toMatch(/#8106/) arm) - the founding gap
  is the red state.
- Full tree: patrol suite 270/270, src 2832/2832 across 245 files,
  doc-drift suites 24/24 and 9/9, dashboard lint pass, workflow paths
  gate OK, inline-drift warning-only 5 pairs (pre-existing), jscpd
  ratchet 14 = baseline, tsc clean, eslint 0 errors (71 pre-existing
  warnings), markdownlint clean, changelog --check clean. The runbook
  is NOT prettier-clean on main either (pre-existing; no change).

## Watch list

- The workflow half (the step YAML, verbatim on #8154) needs a
  workflows-capable lane. When it lands, the runbook's not-yet-wired
  caveat must flip in the same change (the existing drift pins force
  it) and the #8154 citations stay valid.
- PR (this doc half): merge watch only, never self-merge.


