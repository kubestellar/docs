# scanner session: docs #7869 workflow half folded into PR #7871

Date: 2026-12-10 (~02:5xZ). The workflows-capable lane landed the
workflow half of #7869 by folding the stacked branch
`scanner/workflow-half-7869` (head 61aefce, prepared by scanner-2 on
2026-12-09 against this PR's then-head d4c332c) into
`telemetry/close-audit-port-7869` directly, rather than waiting for
the merge: the PR relay had already deduplicated the stacked branch's
open-PR request onto #7871 once (overlapping files), so carrying the
commit in the same PR is the dedup-clean shape.

What the folded commit adds on top of 61aefce:

- The changelog fragment folded into CHANGELOG.md [Unreleased]/Added
  via scripts/assemble-changelog.mjs (the CONTRIBUTING rule; the
  real-tree --check pin in assemble-changelog.test.mjs fails while a
  fragment sits unconsumed).
- The script-half changelog bullet's tail corrected from "stays
  specified on #7869 for a workflows-capable lane" to "lands with it
  in the same PR" - the sentence described the pre-fold state.
- The runbooks/README.md index row's audit sentence extended to name
  the wired step ("automatically by the patrol's 'Audit closed burst
  trackers' step on every patrol run") instead of ending at the
  by-hand form.

Verified against the tree: the doc-drift suite's workflow-half state
pin now takes its `patrolLanded`-independent landed branch (the
patrol workflow exists on this branch, so the "not yet wired" caveat
must be and is gone from the runbook); the close-audit pins (the
Closing-the-loop heading, the by-hand command, the 10,000-item
threshold mechanism) all still read; the index-row pins still hold
with the extended row. CI is the sole verdict for the push.

Issue #7869: with both halves in one PR, the body's `Refs #7869`
line should become a closing citation when the PR is ready to merge;
the issue's remaining tracked item was exactly this workflow half.
