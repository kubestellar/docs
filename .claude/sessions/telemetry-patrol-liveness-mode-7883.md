# telemetry session: docs #7883 / PR (patrol-liveness-count mode)

Date: 2026-12-10 (~15:00-15:25Z). Repo rotation: docs (least recently
covered by telemetry: last telemetry-branch merges there were #7832/
#7834 on 12-08; console #25617 12-09, kb #4136 12-10, mcp #1538-lineage
12-10, tap #838 12-10, marketplace #1263 12-09).

## Fix-before-new check

Reviewed in-flight telemetry PRs via the queue and sibling issue
states: kb #4136 MERGED (patrol canary modes), mcp #1538 MERGED
(patrol-liveness step), tap #837 still parked needs-decision
(workflows-lane). Nothing telemetry-owned was left to verify.

## Finding (issue #7883, filed 15:05Z)

docs landed its startup-failure patrol (script half #7847, workflow
half from #7856's folded spec, first run 2026-12-10 08:13 UTC, run
48504599102, which filed burst tracker #7882 as the runbook
predicted) with NO liveness leg: every mode runs only when the patrol
runs, so a patrol that stops triggering (60-day inactivity
auto-disable, dropped schedule block, manual disable, renamed file)
re-opens the burst-class blindness silently. All five siblings cover
the leg (console + marketplace via WATCHED_SCHED rows, kb #4136 and
mcp #1536 via canary steps, tap script-half #872 with its step parked
on #837). Claim relay refused the claim (filed for outside help
without --claim), so the start comment is the signal, same shape as
kb #4135 took.

## Fix (script half; the workflow half is out of reach for this lane)

- scripts/lib/startup-failure-patrol.mjs: PATROL_WORKFLOW_FILE pin
  ('startup-failure-patrol.yml'), DEFAULT_LIVENESS_WINDOW_HOURS (24,
  deliberately independent of DEFAULT_LOOKBACK_HOURS 26),
  buildPatrolLivenessUrl (per_page=1, server-side created= window,
  total_count as the count), patrolLivenessStatus (pass/stale/
  query_error; only a well-formed 0 reads stale), and
  renderPatrolLivenessBody (schedule-trigger failure-mode wording).
- scripts/startup-failure-patrol.mjs: patrol-liveness-count (prints
  run_count=<N> plus status=<v>; zero exits 0 - the alarm branch is
  the caller's; failed/unparsable query exits 1 with NO count line)
  and patrol-liveness-body (CANARY_RUN_URL appended). Header docs and
  the unknown-mode list updated.
- runbooks/pr-target-startup-failure.md: "The patrol's own liveness"
  section with the not-yet-wired caveat, the by-hand command, and the
  exact workflow-half step spec for the workflows lane (validated:
  the yaml block parses, the run block is valid bash). NOTE the spec
  block is prettier-dedented inside the fence - prettier rewrites the
  runbook, so run npx prettier --write on it after edits (main's copy
  is prettier-clean; keep it that way).
- changelog.d/added-patrol-liveness-mode.md, folded via
  scripts/assemble-changelog.mjs (the real-tree --check test pins a
  fully folded state, so every fragment must fold in its own PR).
- 20 new tests in scripts/lib/startup-failure-patrol.test.mjs (65
  total in the file): query shape, status vocabulary, CLI happy/zero/
  dead-query/unparsable/missing-env/invalid-window/NOW paths, body
  rendering, and the wiring drift pins holding the runbook's caveat
  in both directions.

## Verification

- Red-first: with the lib+CLI reverted, 17 tests fail; restored, all
  65 pass. The two drift pins also failed before the runbook section
  existed (that IS their red state).
- Live: patrol-liveness-count against the real API returned
  run_count=1, cross-checked against the direct Actions API query
  (total_count=1, the patrol's single scheduled run).
- Full suite 218 files / 2389 tests green; coverage run exit 0
  (80.79 S / 83.14 B / 91.75 F / 80.92 L, all floors held);
  duplication-check 14 = baseline; type-check clean; knip unchanged
  (2 pre-existing unused files, no new); markdownlint clean;
  assemble-changelog --check passes post-fold.

## Gotchas this session

- The test file is .mjs: NO TypeScript annotations allowed (a
  function(): string[] return type crashes rolldown's parser).
- prettier does NOT cover scripts/ in CI (npm run lint is src/ only;
  the patrol scripts are already non-prettier-clean on main) but
  DOES cover runbooks/: keep the runbook prettier-clean or the
  format:check gate fails.
- The vitest run needs NODE_OPTIONS with the iterator polyfill when
  jsdom tests run; plain `npx vitest run` from the repo works because
  package.json's test script sets it - use `npm test` or `npx vitest
  run` directly (both verified green).
- hive-gh pr list --state open is BLOCKED; use
  /data/last-actionable.json for the queue.

## Watch list for next sessions

- docs #7883 (this PR): awaiting CI + tide. The workflow half (canary
  step) stays parked on the issue for the workflows lane; the
  runbook's drift pins flip automatically when it lands.
- tap #837: same finding class, still needs-decision with two
  competing step texts (both verified equivalent by the prior
  session).
- Repo rotation next: console (telemetry merge #25617 12-09 is the
  oldest after this docs PR lands or is in flight).
