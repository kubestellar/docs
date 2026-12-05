# telemetry session: docs #7745 / PR #7746 (DocsPageCompileFallbackSustained)

Date: 2026-12-05 (~21:00-21:15Z). Repo rotation: docs (least recently
covered by telemetry: last telemetry merge there #7726 12-05 06:34Z;
console #25302 08:35Z; kb/mcp/tap/marketplace all had in-flight PRs
from 12-04/05 sessions, all still green and awaiting tide).

## Fix-before-new check (nothing to do)

All 6 in-flight telemetry PRs checked via hive-gh pr view: #4037/#4035/
#4031 (console-kb), #1426 (mcp), #852/#850 (tap), #1120 (marketplace)
all OPEN, MERGEABLE, UNSTABLE (tide pending), all checks green on head.
tap #845 and marketplace #1120 MERGED since last session.

## Finding (issue #7745, filed 21:08Z)

compile_fallback is the one degraded render outcome with a metric and
dashboard panel but NO alert rule. not_found got
DocsPageNotFoundSustained (#7693/#7694); the #6261 unstyled-pages
class (compileMdx throws, page serves raw-markdown <pre> dump with a
200 status) remained watch-a-Grafana-panel-only. Blast radius strictly
larger than the i18n fallback counter, which DOES have its own
sustained alert. No other detector sees it: healthz 200 (content tree
+ nav intact), docs_api_* flow normally, pages return 200 (no
user-visible error either).

## Fix (PR #7746, branch telemetry/compile-fallback-alert, commit b802ffa)

- cluster-objects/alerts.yaml: DocsPageCompileFallbackSustained,
  mirroring the sibling exactly (count-based, 15m window, for: 15m,
  warning, same runbook URL), over outcome="compile_fallback" by
  (project). No new metric/exporter/backend.
- runbooks/page-render-404s.md: Scope names both alerts; bullet block
  for the new alert; step 5 promoted from passive parenthetical into
  the detection path with project-label scoping guidance.
- runbooks/README.md: one-line row update naming the alert. NOTE:
  runbooks/README.md is NOT prettier-clean on main - running
  prettier --write reformats all 22 table rows. I restored and patched
  the single line by script instead, keeping the diff 1 insertion /
  1 deletion. Do not prettier-format this file in future PRs.
- src/__tests__/alerts-page-render-coverage.test.ts (new, 10 tests):
  pins that BOTH degraded outcomes keep a sustained alert rule that
  evaluates the right arm, holds 15m, and links the runbook. The
  existing lint only checks rules reference known metrics - deleting
  either alert passed it.

## Verification

- Red-first: 4 assertions fail with alerts.yaml reverted (all 4 for
  DocsPageCompileFallbackSustained); 6 pass (not_found untouched).
- npm test: 195 files / 2038 passed.
- npm run lint:dashboard, duplication-check (14/14 baseline),
  tsc --noEmit, eslint on the new test: all clean.

## Gotchas this session

- GIT_AUTHOR_NAME=telemetry is exported by the environment while
  git config user.name=hivecommons-hive[bot]; the commit records
  author "telemetry <280983584+hivecommons-hive[bot]@...>" and the
  DCO trailer "Signed-off-by: telemetry <...>". This matches main's
  existing convention (e.g. "Signed-off-by: quality <...>" on merged
  hive PRs) - not a defect, do not amend.
- hive-gh pr list --state open is BLOCKED (enumeration disabled);
  use /data/last-actionable.json for the pre-filtered queue, or
  gh search issues/prs --repo without --author.
- gh search issues --repo kubestellar/docs "<terms>" works for
  duplicate-checking findings (no --author needed).

## Watch list for next sessions

- docs #7746 (this PR): awaiting CI + tide.
- console-kb #4037/#4035/#4031, mcp #1426, tap #852/#850,
  marketplace #1120: green, awaiting tide/prow.
- Repo rotation next: console (telemetry merge #25302 12-05 08:35Z is
  the oldest remaining after this docs PR lands or is in flight).
