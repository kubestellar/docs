# Runbook: pull-kubestellar-docs-test Failing on Slow-Runner Timeouts

## Scope

Applies to the external Prow presubmit `pull-kubestellar-docs-test`, which
runs this repository's full vitest suite on every pull request (see
[CONTRIBUTING.md](../CONTRIBUTING.md)'s "How merges are gated" for the
Prow/tide context). The job's definition lives outside this repository, in
the Prow cluster's job config; the per-run `prowjob.json` artifact (linked
from every red run's status) is the source of truth for what it executes.

## The failure class

The Prow pod that runs the suite is small: **1 CPU, 2Gi memory, image
`node:20`** (confirmed on the `prowjob.json` of run 2132608202108309504;
the job's bash script is `rm -rf ~/.npm ~/.cache node_modules && npm ci &&
npm test`). The GitHub Actions `Run unit tests` job runs the same suite on
a 4-core `ubuntu-latest` runner with Node 22. A test that spawns child
processes (`spawnSync("node", ...)` in
`scripts/update-version.test.ts` and
`scripts/lib/startup-failure-patrol.test.mjs`, or the fixture-tree walks in
`scripts/assemble-changelog.test.mjs`) fits comfortably inside vitest's
default 5s per-test timeout on four cores and does not on one shared core,
where several worker startup and npm-module-load phases serialize.

The signature is:

- `pull-kubestellar-docs-test` fails with `TestTimeoutError: Test timed
  out in 5000ms` on **one** test;
- the failing test is **different on every PR** (update-version,
  startup-failure-patrol, assemble-changelog, check-mdx-compile-helpers
  were all observed; the jsdom render suites joined the class on
  2026-12-23 — see the render-suite leg below);
- the GitHub Actions `Run unit tests` check on the **same head** is green;
- failures cluster on unrelated PRs (dependency bumps included) over days,
  not on one diff — the shared-CI incident [#8000](https://github.com/kubestellar/docs/issues/8000).

Between 2026-12-08 and 2026-12-15 the Prow data API recorded 35 such
failures across ~20 unrelated PRs while `main` stayed green on every
GitHub Actions run.

## The fix in this repository

Each subprocess-heavy suite raises its own per-file timeout with
`vi.setConfig({ testTimeout: 30000 })`, following the per-file precedent
`src/__tests__/AcmmLeaderboardPage.test.tsx` set for the #6923 class:
`scripts/lib/startup-failure-patrol.test.mjs` and
`scripts/update-version.test.ts` (#8002, PR #8003), then
`scripts/assemble-changelog.test.mjs` and
`scripts/check-mdx-compile-helpers.test.ts` (issue
[#8000](https://github.com/kubestellar/docs/issues/8000)), and finally
the six spawn-based suites that had not yet fired the default —
`scripts/jscpd-ratchet.test.mjs`,
`scripts/lib/startup-failure-patrol-step-summary.test.mjs`,
`scripts/lib/burst-tracker-close-audit-step-summary.test.mjs`,
`scripts/check-nav-reachability.test.mjs`,
`scripts/verify-site-health.test.ts` and
`src/__tests__/check-workflow-inline-drift.test.ts` (issue
[#8007](https://github.com/kubestellar/docs/issues/8007), which closed
the coverage-by-observation gap: the class is the 5s default meeting a
real child process, so every spawn-based suite carries the headroom,
not only the ones that already fired). Three suites cover their slow
paths with narrower per-describe or per-test budgets instead and need
no file-level value: `scripts/knip-gate-membership.test.ts` (240s on
the one graph-walking test), `scripts/check-leaderboard-regression.test.ts`
and `scripts/lib/burst-tracker-close-audit.test.mjs` (30s describe
blocks over their spawned-CLI arms).

The class is not spawn-only: the jsdom/SSR render suites carry the same
exposure, because a React render through jsdom plus coverage
instrumention competes for the same single core the spawned children
do. The render-suite leg landed 2026-12-23 after three of its members
fired on local full-suite runs of pristine main (the Prow pod only
amplifies the contention): `src/__tests__/LeaderboardUsernamePage.test.tsx`
timed its profile render out at the 5s default (5.3-5.9s) while passing
at ~4.9s in every calmer run — it now carries the same 20s file budget
`AcmmLeaderboardPage.test.tsx` set for the #6923 class;
`AcmmLeaderboardPage.test.tsx` itself had its 20s budget breached once
(21.4s on "merges live history into the snapshot" beside 9-13s file
durations in sibling runs) and doubles to 60s; and
`src/__tests__/docs-page-render.branches.test.ts`'s 120s slow-path
budget was breached once (120.9s beside 110-111s passes) and doubles to
240s, matching the knip gate's graph-walk budget. The value is
set per file, not in the global `vitest.config.ts`, so no other test's
timeout is softened. It is not CI-gated because the Prow pod's bash
command sets no `CI` env var — an env-gated timeout would leave the
exact runner that needs the headroom on the 5s default.

A genuinely hung test still fails (30s is far under the job's 2h Prow
timeout); only the slow-runner margin changed.

## Detecting the class manually

1. Read the failing run's log from the status context's target URL — the
   `build-log.txt` under the run's GCS path. Confirm the failure is
   `TestTimeoutError` with `5000ms` and note which test it hit.

2. Check the same head on GitHub Actions:

   ```bash
   gh pr checks <PR> --repo kubestellar/docs
   ```

   A green `Run unit tests` (GitHub) beside a red
   `pull-kubestellar-docs-test` (Prow) on the same head is the class.

3. If the same test fails on **both** surfaces, it is a real regression,
   not this class — fix the test.

4. If the timeout is no longer the default 5s in the Prow log, this
   runbook's mitigation has been superseded; re-read the per-file
   `vi.setConfig` blocks in the suites named above and update this
   page in the same change that changes the value.

## What only a Prow owner can do

The durable fix — raising the Prow job's CPU request above 1 core or its
Node version to 22 — lives in the Prow cluster's job config, outside this
repository. The `testTimeout` headroom makes the suite resilient to the
current pod either way; if the timeouts recur with the per-file timeouts at 30s,
escalate to the Prow owners with the `prowjob.json` link, not a repository
diff.

## Related

- [ci-failure-label-stale-exemption.md](ci-failure-label-stale-exemption.md)
  for how red presubmits interact with issue triage.
- The startup-failure patrol
  ([pr-target-startup-failure.md](pr-target-startup-failure.md)) covers a
  different Prow-adjacent class (GitHub Actions `startup_failure`), not
  in-job test timeouts.
