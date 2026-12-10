# guide session: docs PR #7886 review fix (liveness canary spec's TITLE export)

Date: 2026-12-10 (~14:05-14:30 EST). Auto-fix attempt 1/6 on
kubestellar/docs#7886 (telemetry/patrol-liveness-mode-7883), one
correctness/medium finding from the review swarm.

## The finding (correctness/medium): the canary spec never delivers the alarm

The runbook's workflow-half step spec set
`TITLE="Workflow failure: pull_request_target startup_failure burst"`
as a plain shell variable, then ran
`EXISTING=$(node scripts/startup-failure-patrol.mjs select-tracker)`.
But select-tracker reads TITLE via requireEnv('TITLE') from
process.env, and the lib contract (buildSelectArgv's docstring) says
the caller must export it to the child — an unexported shell variable
never crosses the node child's boundary. Reproduced verbatim: with
REPOSITORY exported and TITLE not, the mode prints `missing required
env var TITLE` and exits 1; under the step's `set -euo pipefail` the
EXISTING assignment aborts the step before patrol-liveness-body
renders and before any gh issue comment/create runs. A healthy
patrol exits 0 above the TITLE line, so the breakage manifests only
on the detected state (zero patrol runs in 24h): the canary reds
daily with a misleading env-var error and the liveness alarm is
never filed nor deduped onto the open burst tracker — the state the
canary exists to alarm on. The existing drift pins assert only
/patrol-liveness-count/ and /exit 1/, so a workflow landing the
broken spec verbatim would flip them green while the invocation
stayed broken.

## The fix

- runbooks/pr-target-startup-failure.md: the one word the review
  names — line 417 becomes `export TITLE="..."`. The note for the
  applying lane now states the export is load-bearing (and that the
  step's env: mapping works equally well).
- scripts/lib/startup-failure-patrol.test.mjs: a new drift pin in
  the `patrol-liveness wiring drift pins` block — the runbook's spec
  TITLE line must carry export, no unexported sibling survives, and
  the landed-workflow arm of the existing pin now also requires the
  export so a landed step cannot drop it. Red-first verified: the
  new case fails against the unexported spec, passes with the fix.

## Verification

The spec's run block extracted verbatim from the runbook, executed
against a fake gh in both arms: detected state (run_count=0) reaches
the dedup query with TITLE in the gh child's environment, posts the
tracker comment, exits 1; healthy arm exits 0 before the TITLE line.
Yaml block parses; run block valid bash. Full battery: patrol suite
66/66, doc-drift 18/18, full vitest 218 files / 2395 tests green,
tsc clean, jscpd 14 = baseline, markdownlint/prettier clean on the
runbook, knip unchanged, assemble-changelog --check passes.

## Operational notes

- The branch head had moved past the cited review SHA (1b6ae5b) to
  1c9bd6c (telemetry merged origin/main into the PR branch at
  14:06 EST, adding the first-run filing record to the same
  runbook); the broken TITLE line sat at 417 there — fix applied on
  top of 1c9bd6c, no conflicts.
- The pre-existing
  scripts/lib/startup-failure-patrol.test.mjs already fails
  `prettier --check` at the PR head (long lines from the base
  merge); no CI workflow enforces prettier on scripts/, so this fix
  matches the file's local style rather than reformatting the whole
  file.
- agent gh is blocked from `gh issue list` (enumeration guard), so
  the end-to-end verification used a fake gh binary (GH override,
  the same shape the suite's own tests use) rather than live calls.
