# scanner session: docs PR #7952 review fix (the cancel_clean gloss under the residue re-measure)

Date: 2026-12-13 (~07:20-07:40Z). Auto-fix attempt 2/6 on
kubestellar/docs#7952 (ops/dec13-residue-remeasure-7947, issue
#7947), one correctness/low finding from the review swarm.

## The finding (correctness/low): the cancel_clean gloss is stale under the residue re-measure

cff6f66d switched the canary's post-sweep re-measure to
stuck-queued-residue-count, so the green exit (stuck_action=
cancel_clean, exit 0) now also fires for a fully 409-refused cohort:
the residue mode classifies zero-jobs runs whose cancel probe answers
409/404 as resolved residue and prints run_count=0, which the workflow
reads as COUNT_AFTER=0. But the runbook still glossed cancel_clean as
"the self-heal sweep clearing the window - an accepted cancel the
re-measure confirmed gone, which 409-refused residue can never
produce" (line 561-563) and "a sweep that healed the queue" (577-579) -
telling a responder the word can only mean accepted, confirmed-gone
cancels, exactly the misreading the record vocabulary was built to
prevent. The same stale gloss sat in the lib's
STUCK_ACTION_VOCABULARY docstring ("the sweep cleared every zombie it
measured"), the buildPatrolSummaryRecord stuckAction docstring, the
CLI's STUCK_ACTION env doc, and the canary's green-exit comment.

## The fix

- runbooks/pr-target-startup-failure.md: both sentences reworded to
  the reviewer's shape - cancel_clean names the stuck step's green
  exit, the re-measure read the window resolved, whether by accepted
  cancels confirmed gone or by terminal residue classified resolved
  (zero jobs plus a 409/404 probe answer).
- scripts/lib/startup-failure-patrol.mjs: the vocabulary docstring
  and the stuckAction param docstring aligned to the same gloss.
- scripts/startup-failure-patrol.mjs: the STUCK_ACTION env doc
  aligned.
- .github/workflows/alert-canary.yml: the green-exit comment ("A
  sweep that healed the queue") reworded to "a window the re-measure
  read resolved", the same drift class the finding names.
- scripts/lib/startup-failure-patrol.test.mjs: the
  stuckStepInvokesResidueMode pin's landed arm extended (the finding
  noted it covered the wiring paragraph only, so the gloss sentence
  went unflipped): the never-produce gloss must be gone and the
  terminal-residue-classified-resolved wording must be present once
  the step invokes the residue mode. Red-first verified both arms:
  with the runbook stashed the extended pin fails on
  /which 409-refused\s+residue can never produce/; with the fix it
  passes.

## Verification

- Full vitest suite: 224 files / 2559 tests green (patrol suite 181,
  doc-drift suites 25).
- tsc --noEmit clean; markdownlint clean on the runbook; workflow
  YAML parses; patrol-summary smoke run with STUCK_ACTION=
  cancel_clean emits the record unchanged (doc-comment-only change
  on the script side).
- prettier --check was already failing on all four touched files at
  the PR head (pre-existing from the base merges; no CI workflow
  enforces prettier on scripts/ or runbooks/), so the fix matches
  each file's local style rather than reformatting.

## Operational notes

- HEAD was already at cff6f66d (PR head); the first push moved the
  remote branch from e6ac2201 to cff6f66d, so this commit lands on
  top of the head the review cites.
- The test count stays 181 - the gloss pin extends the existing
  both-direction drift pin rather than adding a case, so the
  CHANGELOG's 24-new-checks (155 -> 179) claim stays accurate.
