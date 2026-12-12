# scanner-2 session: docs #7918 workflow half (on ops lane's PR #7921 branch)

Date: 2026-12-12 (~04:20-05:05Z). Claimed kubestellar/docs#7918 (the
canary's PATROL_CANARY_SUMMARY placeholder: the one grep-able outcome
line carried neither detector window).

## What happened

- The ops lane had already opened PR #7921 (script half, console
  #25737 shape: stuck_status/stuck_run_count legs, vocabulary
  validation, status/count cross-check, drift pins holding the
  workflow half as recorded-broken state). My parallel script-half
  branch (scanner/canary-summary-record-7918) was refused as a
  duplicate by hive-open-pr's closes-issue guard; deleted the branch.
- Pushed the workflow half onto #7921's branch as 7aa7caa (the
  console #25737 coordination shape: script-half lane's PR carries
  both): alert-canary.yml liveness step id: patrol-liveness + count/
  detected=true GITHUB_OUTPUT before the alarm branch; stuck step
  id: stuck + one-pass two-line capture writing count=/status= before
  its alarm branch; the summary step invokes the tested patrol-summary
  mode with PATROL_STATUS (detected-flag arm: a detected dead-patrol
  window reads burst/info, not query_error), RUN_COUNT, STUCK_STATUS,
  STUCK_RUN_COUNT bound from step outputs, every default unknown.
- Flipped the runbook's canary-outcome-record section + liveness spec
  block + CHANGELOG entry to the landed state, exactly as #7921's
  drift-pin flip messages prescribe.
- Verified all pins against the tree with a local harness (no local
  test runs; CI is the verdict): 7921's canary pins flip via
  summaryStepInvokesMode(), pre-existing liveness/stuck/select-tracker
  pins unchanged, 17/17 workflow-half checks pass.

## Gotchas

- The ops lane's PR body says the workflow half waits on a
  workflows-capable lane; scanner-2's tier (trusted/merger, Workflows
  permission) can push .github/workflows/** - verified the push took.
- #7921's runbook spec block's PATROL_STATUS binding was the simple
  outcome == 'success' && 'pass' || 'query_error' shape; I extended it
  with the detected-flag arm so a detected liveness window does not
  mislabel as query_error. Both the spec block and the workflow carry
  the extended shape.
- The one pre-existing divergence I did NOT churn: the runbook's
  liveness spec block omits the workflow's CANARY_RUN_URL export line
  (predates this PR).
- PR #7921 is green-eligible once Vitest/CodeQL finish; not on the
  governor's merge-eligible list, so the next sweep merges it.
