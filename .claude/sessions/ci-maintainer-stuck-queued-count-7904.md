# ci-maintainer session: docs #7904 / stuck-queued-count mode port

Date: 2026-12-11 (~13:00-13:30Z). Repo rotation: docs (least-recently
covered after the mcp dedicated pass earlier in the kick).

## Finding

Dedicated docs CI health sweep found main fully green (zero failures on
push/schedule runs since Dec-8; every red since Dec-9 is a PR-branch
mid-iteration head whose PR later merged green - 7896, 7897, 7881,
7884). Typo Checker nightly green Dec-10/Dec-11 after #7870's Dec-10
14:39Z landing (Dec-8/Dec-9 failures predate the fix). The gap: 27
workflow runs stuck in `queued` with zero jobs, oldest 2026-05-12, and
no detector in docs covers the run-that-never-starts class (the
canary counts the patrol's own runs; list-runs queries concluded
startup_failure). The mcp sibling closed the same gap with
stuck-queued-count (#1551/#1552).

## The port

Filed #7904 (script half specced, workflow half named for a
workflows-capable lane, owner cancel loop included). The relay refused
the claim (filed-for-help marker, same as mcp #1551's flow), so the PR
is the start signal, same as the mcp precedent.

Implementation: `stuck-queued-count` mode in
scripts/startup-failure-patrol.mjs + buildStuckQueuedUrl and
DEFAULT_STUCK_THRESHOLD_HOURS (6) in the lib, stuckQueuedStatus
exported from the CLI (clean/stuck/query_error). 18 new test cases in
scripts/lib/startup-failure-patrol.test.mjs (suite 68 -> 86), red-first
proven: 16 failed on unpatched main, all pass on the patched tree.
Runbook section "A run that never starts (stuck queued)" under the
patrol runbook's liveness area, with both-directions wiring drift pins.
CHANGELOG fragment folded.

## Verification

- vitest scripts/ + doc-drift: 691/691; src/__tests__: 1754/1754
- assemble-changelog --check green after the fold
- markdownlint on the runbook: 0 issues
- mode live: run_count=27 status=stuck exit 0; malformed threshold
  exit 1; custom threshold moves the window boundary (test-pinned)
- eslint on scripts/ is not in CI scope (typecheck paths exclude
  scripts/**; the pre-existing main tree carries 33 no-undef errors in
  the same files, so the added process references are the established
  shape)

## Not done (deliberately)

- the workflow half (canary step): needs workflows write access, specced
  on #7904 for the workflows lane
- the 27 zombie cancels: maintainer step, the loop is on #7904

## Post-push repair (af361802e)

The first CI run failed the jscpd duplication ratchet (17 clones >
baseline 14): the port's mode body and test helpers near-copied the
liveness suite's. Second commit extracted the shared mechanics
(queryRunCount in the CLI, runLivenessCliWithMode + delegating
makeFakeStuckGh in the tests) and strengthened two test bodies to
assert the mode-scoped diagnostic instead of the generic line, which
both removed the clones and improved the pin. Ratchet 14/14 pass,
vitest scripts/ + doc-drift 691/691, pushed. Local-vs-CI note: a
local jscpd run on main with the modified test file present reads 16;
CI's checkout reads the committed tree only, which is what the
baseline compares - always judge the ratchet from a clean tree.
