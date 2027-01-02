# scanner session: docs PR #8315 review fix (the daily sync's prune-refusal)

Date: 2026-12-31. Auto-fix attempt 1/6 on kubestellar/docs#8315
(scanner/fix-8314), one correctness/high finding from the review
swarm, blocking and carried from the prior head.

## The finding (correctness/high): the daily sync still re-adds the
seven pruned entries

The PR prunes seven permanently-diverged `docs/console/*` entries
from the picker (`0.1.0`, `0.3.6`, `0.3.19`, `0.3.20`, `0.3.23`,
`0.3.24`, `0.3.25`; issue #8314) and pins the prune with a drift
test. But the seven remain stable console releases, so the daily
sync's `historical` loop calls `scripts/update-version.js` for every
one of them on each run - and neither the workflow nor the script
was in the delta. Reproduced verbatim: `node
scripts/update-version.js --project console --version 0.3.19 ...`
against the PR head re-adds the entry to both `console.ts` and
`shared.json` (status=updated). The first daily run after merge
would open the sync PR with all seven back, and the PR's own drift
suite would fail on the automation's PR.

## The fix (three lists, pinned against each other)

1. `scripts/update-version.js`: `PRUNED_DIVERGED_CONSOLE_VERSIONS`
   + `isPrunedDivergedConsoleEntry(project, version)`, consulted at
   all four entry-addition arms (the TS-table write: the
   --set-latest version, the previous-latest preservation, the
   historical-loop arm; the shared.json write: same pair). Every arm
   is warn-and-continue (countWarning, status=partial) so a daily
   run keeps updating every OTHER version; exit 0 always. The guard
   is (project, version)-scoped: kubestellar 0.3.19 still lands.
2. The workflow's `Ensure console version branches exist` step: a
   `PRUNED_DIVERGED` case-statement skip before the branch loop, so
   a deleted pruned branch is not resurrected. The diverged-branch
   never-rewrite arm is untouched - existing branches stay as-is.
3. `version-picker-diverged-branch-drift.test.ts` grows two cases
   pinning the script-side list (every member, all >= 4 guard
   consults, the warn wording) and the workflow-side list (every
   member, the skip message, the preserved never-rewrite arms), so
   the three lists cannot drift apart member by member.

`scripts/update-version.test.ts` gains five behavioral cases
(console-shaped fixture): refused on both surfaces with exit 0 and
status=partial/warnings=2; all seven refused; non-pruned console
version still added; kubestellar 0.3.19 still added; --set-latest
away from a pruned outgoing latest repoints but does not preserve
the pruned historical entry. Runbook section gains "The sync no
longer undoes the prune" recording all three points and the healthy
seven-warnings shape. Changelog fragment folded per CONTRIBUTING.

## Verification

- Reproduction: pre-fix loop over the seven re-adds (status=updated,
  entry back in config); post-fix loop over the seven leaves BOTH
  surfaces byte-identical (diff -q clean), status=partial x7. New
  release 0.4.4 still lands on both surfaces in a scratch tree.
- Red-first: guard removal fails the new drift case; workflow skip
  removal fails the other; dropping one member from either list
  fails the per-member assertions.
- vitest: update-version 31/31, diverged-branch drift 6/6, freeze
  doc-drift + record doc-drift + workflow drift gates 99/99 across
  8 files; full src/__tests__ 1874/1874 (200 files); full scripts
  1194/1194 (61 files). tsc clean. prettier ratchet green (382/384,
  ratchet_down), jscpd 13 vs baseline 14, assemble-changelog --check
  green, markdownlint clean on the runbook, eslint clean on the
  modified test.
- Workflow YAML parses; step body bash -n clean; case-statement
  skip logic exercised standalone (7 skip, 2 process).

## Operational notes

- Worked in .worktmp/pr8315 (own workspace; node_modules copied from
  the readable /tmp/docs-rel tree - same dependency set, no mutation
  of the other agent's checkout). The /tmp/docs-rel tree is the ops
  agent's in-flight #8317 branch with its own uncommitted edits to
  the SAME workflow file - left untouched; expect a merge conflict
  there if both land (their all-projects fast-forward step and this
  prune-skip both touch `Ensure console version branches exist`).
- The prior heads had already dropped the CHANGELOG trailing blank
  line for the prettier ratchet; the fold re-adds content only, and
  prettier --write on CHANGELOG.md restored the ratchet-clean shape.
- prettier/jscpd report ratchet_down (two baseline files now
  formatted; one clone gone) - left the baselines untouched rather
  than regenerate them in this fix commit; a maintainer may ratchet
  both down in a follow-up.
