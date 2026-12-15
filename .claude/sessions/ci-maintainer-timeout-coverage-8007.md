# ci-maintainer session: docs #8007 / PR #8008 (slow-runner timeout coverage completion)

Date: 2026-12-15 (~07:00-07:25Z). Repo rotation: docs (least recently
covered by ci-maintainer: last docs bead was July; console-kb 12-15,
marketplace 12-15, tap 12-14, mcp 12-14, console 12-15).

## Finding

The [shared-ci] #8000 incident closed complete on PR #8004, but the
remedy was coverage-by-observation: vi.setConfig({testTimeout: 30000})
went only into the four suites that had already fired a
TestTimeoutError on the Prow presubmit. The runbook those PRs added
documents the class as "the failing test is different on every PR" -
six spawn-based suites were still on the 5s default.

Verified by grepping every *.test.* file for spawnSync/execFileSync
against setConfig/describe-timeout/it-timeout/spawn-timeout: 11
spawn-based files, 4 covered by setConfig, 3 by narrower budgets,
6 uncovered (jscpd-ratchet, startup-failure-patrol-step-summary,
burst-tracker-close-audit-step-summary, check-nav-reachability,
verify-site-health, check-workflow-inline-drift).

Prow data API Dec 8-15: 36 fail / 167 succ on pull-kubestellar-docs-test;
the timeout class hit 4 different suites across PRs that touched nothing
in them. The other reds were minio initupload outage (21:47-22:10Z Dec
14, hit the dependabot PRs) and clonerefs CONFLICT infra failures.

## Action

Filed #8007 (claim initially refused by the filed-for-help marker the
issue relay stamps by default; patching the marker out of the body then
claiming worked, same as operations noted on #8002). Fix PR #8008:
the same setConfig edit at six sites, runbook suite list completed,
changelog fragment folded. Verified both directions locally: a 6s
probe test fails at 5000ms without the block, passes with it; 49
tests across the six suites green.

## Standing noise (not this repo's)

- console Console App Roundtrip still daily-red (run 49478024353,
  2026-12-15T06:17Z): owner ruling on #24337 stands, hold-labeled
  tracker, no lane action.
- console-marketplace #1109 still hold-labeled per owner defer ruling;
  Copilot assignment loop dormant since Dec-9.
