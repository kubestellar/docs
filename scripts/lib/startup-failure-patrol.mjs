/**
 * startup-failure-patrol.mjs (lib half)
 *
 * Pure query-shaping, filtering and rendering helpers for the
 * Actions-API `startup_failure` patrol (issue #7846, the script half;
 * the workflow half is the folded spec on that issue): the only viable
 * detector for the correlated `pull_request_target` `startup_failure`
 * burst class documented in runbooks/pr-target-startup-failure.md.
 *
 * Why a patrol at all: a `workflow_run`-triggered arm can never observe
 * a source run that concluded `startup_failure` — GitHub does not start
 * the downstream run for such a source (proven in
 * kubestellar/console-kb#3980, re-verified 2026-12-04) — so no
 * workflow_run-based monitor can be extended to cover the burst class.
 * The only working detection shape is a scheduled workflow querying the
 * Actions API over a lookback window; that workflow (the folded spec on
 * #7846, unlanded until a workflows-capable lane applies it) calls this
 * module through the thin CLI in scripts/startup-failure-patrol.mjs.
 *
 * The shape is the same patrol all five sibling repositories already
 * run (kubestellar/console #25210/#25554, kubestellar/console-kb#4048,
 * kubestellar/homebrew-tap#817/#905, kubestellar/console-marketplace,
 * kubestellar/kubestellar-mcp), ported to this repository's
 * lib-module-plus-thin-CLI convention (scripts/lib/acmm-history.mjs +
 * scripts/generate-acmm-history.mjs) so the pure functions are
 * unit-testable in-process with Vitest while the CLI holds the process
 * plumbing.
 *
 * No exporter, metrics backend, or off-box data flow: the callers print
 * stdout only. The query helper builds a URL; the caller decides how
 * to fetch it (the CLI uses `gh api`, overridable for tests).
 */

/**
 * Runs the Actions API will return per page (the API's maximum).
 */
export const PER_PAGE = 100

/**
 * Sanity cap on pagination so a pathological result set cannot loop a
 * scheduled job forever (the 2026-12-04/05 burst put 1000+ runs in
 * sibling repositories; this repository's own window is smaller but the
 * cap is kept identical so every sibling patrol reports the same
 * ceiling and the bodies stay comparable).
 */
export const MAX_PAGES = 10

/**
 * Default lookback window in hours: slightly more than a day so a
 * daily patrol never misses a burst that straddles two patrol runs.
 */
export const DEFAULT_LOOKBACK_HOURS = 26

/**
 * The workflow file the patrol-liveness mode watches: the startup-failure
 * patrol itself (issue #7883, the docs port of the landed sibling modes
 * kubestellar-mcp's `patrol-liveness-count` #1536 and console-kb's
 * `patrol-canary-run-count` #4136 carry). Exported so tests and the
 * runbook's workflow-half spec can pin the one file the liveness query
 * must never silently drift away from: counting any other workflow
 * would report a healthy patrol while the patrol is dead — the exact
 * false negative the mode exists to prevent. A renamed patrol file
 * makes the pinned URL 404, which the mode reads as a failed query
 * (exit 1), never as a clean window.
 */
export const PATROL_WORKFLOW_FILE = 'startup-failure-patrol.yml'

/**
 * The workflow file the canary-liveness mode watches: the alert canary
 * itself (issue #8300, the docs instance of the homebrew-tap #1136
 * mirror-observer class; the workflow half's tracker of record,
 * re-filed after #8154 closed via PR #8155's closing keyword while
 * the step stayed unlanded). Exported so tests and the runbook's
 * workflow-half spec can pin the one file the canary-liveness query
 * must never silently drift away from: counting any other workflow
 * would report a healthy canary while the canary is dark — the exact
 * false negative the mode exists to prevent (the canary is the sole
 * detector for the patrol-liveness, stuck-queued, unvalidated-merge
 * and event-caller windows, so a dark canary takes all four dark
 * together). A renamed canary file makes the pinned URL 404, which
 * the mode reads as a failed query (exit 1), never as a clean window.
 *
 * The observer runs in the patrol (`Check alert canary ran in last
 * 24h`, the tap #1136 shape), not in the canary: a dead canary runs
 * no step, so the canary cannot watch itself. The mutual-watch pair
 * (patrol watches canary, canary watches patrol) is loop-free by
 * construction — each observes the other's runs, never its output.
 */
export const ALERT_CANARY_WORKFLOW_FILE = 'alert-canary.yml'

/**
 * The workflow file the maintenance-liveness mode watches: the gh-aw
 * generated agentic maintenance workflow (issue #8318, the docs
 * operations finding - the one scheduled workflow in the repository
 * whose own failure or silence produces no signal anywhere: it is the
 * ONLY expiry mechanism for the standing gh-aw failure trackers, it
 * carries no `if: failure()` step, it is not a `*.lock.yml` so every
 * gh-aw monitoring runbook's audit loop skips it, and no liveness leg
 * watches it - a dead run leaves expired trackers accumulating with
 * nothing red anywhere a responder looks). Exported so tests and the
 * runbook's workflow-half spec can pin the one file the
 * maintenance-liveness query must never silently drift away from:
 * counting any other workflow would report a healthy maintenance
 * workflow while the expiry mechanism is dead - the exact false
 * negative the mode exists to prevent. A renamed maintenance file
 * makes the pinned URL 404, which the mode reads as a failed query
 * (exit 1), never as a clean window.
 *
 * The observer runs in the patrol (`Check agentic maintenance ran in
 * last 24h`), not in the maintenance workflow itself: the maintenance
 * workflow is the watched party, and a maintenance workflow that
 * never runs executes no step of its own. Unlike the canary leg this
 * is a one-way watch, not a mutual pair: the maintenance workflow is
 * gh-aw-generated ("DO NOT EDIT") and cannot be given a mirror step
 * back, so the patrol is the single observer.
 */
export const AGENTICS_MAINTENANCE_WORKFLOW_FILE = 'agentics-maintenance.yml'

/**
 * Default liveness window in hours for the patrol-liveness mode. Any
 * run of the patrol in the window counts, whatever its conclusion:
 * the patrol runs on a daily cron (08:13 UTC), so 24h is one full
 * slot plus slack for GitHub's schedule jitter; a window materially
 * longer than the cadence would let a dead patrol coast on
 * yesterday's run, a materially shorter one false-alarm on ordinary
 * jitter. The window is deliberately independent of
 * DEFAULT_LOOKBACK_HOURS (the burst window the patrol queries), the
 * same separation the sibling modes keep.
 */
export const DEFAULT_LIVENESS_WINDOW_HOURS = 24

/**
 * The default stuck-run threshold for `stuck-queued-count`, in hours:
 * how old a run still in `queued` must be before it counts as stuck
 * (issue #7904, the port of kubestellar-mcp's stuck-queued-count
 * #1552). This repository's queue latency is ~0s (`run_started_at ==
 * created_at` on every recent completed run), so 6h is far above any
 * legitimate delay while still catching a same-day zombie. The
 * threshold is deliberately independent of the liveness and lookback
 * windows, the same separation the sibling modes keep.
 */
export const DEFAULT_STUCK_THRESHOLD_HOURS = 6

/**
 * Default lookback window in hours for `merged-fork-unvalidated-count`
 * (issue #7929, the merged-without-validation class). The window is a
 * plain lookback over the PR-run history: the class's runs conclude at
 * PR merge time, so a window that spans the daily canary slot plus
 * schedule-jitter slack (26h, the same value the burst window uses)
 * keeps one unvalidated merge visible to at least one canary run. It
 * is deliberately independent of the stuck threshold and the liveness
 * window, the same separation every count mode keeps.
 */
export const DEFAULT_UNVALIDATED_WINDOW_HOURS = 26

/**
 * The candidates-page fetch bound for `merged-fork-unvalidated-count`,
 * in hours: how far BACK of the mode's real window the server-side
 * `created=` lower bound sits. The real window ("merged within the
 * window") keys on the run's FLIP time (`updated_at`, the instant the
 * zero-job run concludes `failure` at merge), but GitHub's runs
 * endpoint provides no server-side `updated=` filter (verified live
 * in the console-kb #4536 investigation: adding `updated=<range>` to
 * the query is ignored - the endpoint returned all 639 matching runs
 * for a 2-hour range), so the fetch must widen to cover a run CREATED
 * (pushed) earlier that flips inside the window. 96h sits above the
 * longest observed push-to-merge gap on a never-approved fork PR
 * (71.1h, console-marketplace PR #1527; console-kb measured 51.5h on
 * PR #4479) plus slack; the client-side `updated_at` filter
 * (filterUnvalidatedCandidatesToWindow) then restores the real 26h
 * semantics, so a candidate pushed before the fetch bound but
 * flipping inside the window still counts and one flipping outside it
 * never does. Deliberately independent of
 * DEFAULT_UNVALIDATED_WINDOW_HOURS: the fetch bound widens with
 * observed merge latency while the window itself stays the canary
 * cadence (issue #8306, the console-kb #4536 / #4537 fix shape).
 */
export const DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS = 96

/**
 * The candidates page's fetch bound: the real window's lower bound
 * pushed back by DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS, floored at
 * the window itself (a window-hours override larger than the fetch
 * slack needs no push-back at all, so the fetch never sits inside
 * the real window). This is the value the server-side `created=`
 * filter reads; the real window is restored client-side on each
 * row's `updated_at` by filterUnvalidatedCandidatesToWindow.
 *
 * Issue #8306 (the console-kb #4536 fix shape): the class's runs
 * conclude `failure` at MERGE time while `created=` keys on PUSH
 * time, and GitHub's runs endpoint ignores a server-side `updated=`
 * filter (verified live), so a fork PR waiting more than the window
 * between push and merge is invisible to every canary without the
 * wider fetch: the canaries that covered its creation ran before the
 * flip (the runs were not yet `failure`), and the canaries after the
 * flip have already scrolled its creation out of the fetch bound.
 *
 * @param {number} windowHours - the mode's real window
 *        (unvalidatedWindowHours's output)
 * @param {Date} now - the mode's clock (envNow's output)
 * @param {number} [fetchWindowHours] - the fetch slack, overridable
 *        for tests; defaults to DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS
 * @returns {string} an ISO-8601 UTC instant at second precision
 */
export function unvalidatedFetchCutoff(windowHours, now, fetchWindowHours = DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS) {
  const fetchHours = Math.max(windowHours, fetchWindowHours)
  return lookbackCutoff(fetchHours, now)
}

/**
 * Filters parsed unvalidated-candidate rows to the mode's REAL window
 * on the row's `updated_at` (the flip-to-`failure` instant, which for
 * the zero-job class is the merge time to the second).
 *
 * Window re-key in one place: the server-side `created=` bound (the
 * #8306 wider fetch) exists only because the endpoint has no
 * `updated=` filter, so this client-side filter is what restores the
 * mode's own semantics - "merged within the window", not "pushed
 * within the window". A row whose `updated_at` is missing or
 * unparsable is KEPT, not dropped: a row the wider fetch surfaced
 * with no parseable flip time cannot be shown to be in or out of the
 * window, and a dropped row would read as a clean window (the same
 * polarity the class's unresolved-PR-resolution path carries: an
 * unknown never excludes).
 *
 * @param {Array<{id: string, head_sha: string, head_branch: string, head_repository: string, html_url: string, updated_at: string}>} rows
 *        the parsed candidates rows
 * @param {number} windowHours - the mode's real window
 * @param {Date} now - the mode's clock
 * @returns {Array<typeof rows[number]>} the rows whose flip time
 *   falls inside the window (or cannot be shown to fall outside it)
 */
export function filterUnvalidatedCandidatesToWindow(rows, windowHours, now) {
  if (!Array.isArray(rows)) return []
  const cutoffMs = now.getTime() - windowHours * 3600 * 1000
  return rows.filter((row) => {
    if (typeof row?.updated_at !== 'string' || row.updated_at === '') return true
    const updatedMs = Date.parse(row.updated_at)
    if (Number.isNaN(updatedMs)) return true
    return updatedMs >= cutoffMs && updatedMs <= now.getTime()
  })
}

/**
 * The default page-walk bound for the `stuck-queued-cancel` sweep
 * (the self-heal half of the run-that-never-starts class, issue
 * #7925, the owner-approved direction): how many pages of stuck run
 * ids one sweep may list and cancel, at PER_PAGE ids per page. A
 * count beyond the walk is cancelled by later canary runs over the
 * same window, so a partial sweep converges instead of growing
 * without bound.
 */
export const DEFAULT_STUCK_CANCEL_MAX_PAGES = 10

/**
 * Default page-walk bound for `check-run-stuck-count` (issue #8329,
 * the check-run-stuck-in_progress class): how many pages of open PR
 * heads the walk may fetch before cap exhaustion is fatal. The walk
 * reads `repos/<repo>/pulls?state=open` (one head sha per open PR),
 * and this repository's open-PR population sits in the low tens, so
 * 10 pages x PER_PAGE heads covers any real window with the same
 * headroom MAX_PAGES gives the burst walk. A separate constant from
 * MAX_PAGES so the two walks' bounds can move independently, the
 * same separation DEFAULT_STUCK_CANCEL_MAX_PAGES keeps.
 */
export const CHECK_RUN_STUCK_MAX_PAGES = 10

/**
 * The `--jq` projection for one head's check-runs page (the
 * `check-run-stuck-count` mode's per-head query, issue #8329): one
 * TSV line per non-completed check-run —
 * `<name>\t<check-run-id>\t<suite-id>` — plus the page's raw
 * check-run count, the same marker convention UNVALIDATED_CANDIDATES_JQ
 * carries. The suite id rides the projection so the caller can run
 * the second stage - the per-suite `status` lookup - without a
 * second check-runs query; a non-completed check-run whose suite is
 * ALSO non-completed is an ordinary in-flight check the walk must
 * not count, while one whose suite is `completed` is the stuck class
 * (the platform closed the suite but never flipped the check-run's
 * `status` to `completed` - the exact GitHub-side transition failure
 * the live instance proved: run 53226282478 success, job 164828576086
 * success, check-run `in_progress` with `completed_at` set, suite
 * 143981555848 `completed`/`success`).
 */
export const CHECK_RUN_STUCK_JQ = `(.check_runs
  | (. | length | "# page_runs " + tostring),
    (map(select(.status != "completed")
      | [(.name // ""), (.id | tostring), (.check_suite.id | tostring)] | @tsv)
    | .[]))`

/**
 * The `--jq` projection for one suite's status (the
 * `check-run-stuck-count` mode's second-stage query, issue #8329):
 * the suite's own `status` field only, `none` when the suite cannot
 * be resolved - the dead-lookup polarity every count mode carries (a
 * dead suite lookup never reads as an in-flight suite, which would
 * silently exclude a stuck check-run from the count).
 */
export const CHECK_SUITE_STATUS_JQ = '.status // "none"'

/**
 * Builds the Actions API endpoint whose page holds one head's
 * check-runs (the `check-run-stuck-count` mode's first-stage query,
 * issue #8329).
 *
 * Why open PR heads and not all runs: the impact surface of a stuck
 * check-run is the merge gate - any check-reading consumer (the hive
 * automerge sweep, `gh pr checks`, the PR page) reads the PR as
 * eternally pending, which is exactly what blocked PR #8322's
 * otherwise fully green head - so the window that matters is the set
 * of heads a merge decision can be made on. Scoping to open PR heads
 * also keeps the query bounded (a handful of SHAs, one page each,
 * at most CHECK_RUN_STUCK_MAX_PAGES pages of heads) where an
 * all-commits or all-runs shape would page the repository's whole
 * history for the same signal.
 *
 * `per_page=100` (not 1): this class needs per-check-run detail
 * (the name, id and suite id of every NON-completed check-run), not
 * just a total - the same reason UNVALIDATED_CANDIDATES_JQ rides a
 * full page.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} headSha - the commit whose check-runs are read
 * @returns {string} the `gh api` path+query
 */
export function buildCheckRunsUrl(repository, headSha) {
  return `repos/${repository}/commits/${headSha}/check-runs?per_page=${PER_PAGE}`
}

/**
 * Builds the Actions API endpoint whose `.status` is one check
 * suite's own status (the `check-run-stuck-count` mode's
 * second-stage query, issue #8329): a check-run stuck
 * `in_progress` on a suite the platform already closed. The suite
 * id comes from the first stage's projection (CHECK_RUN_STUCK_JQ's
 * third TSV field), so this stage never re-reads the check-runs
 * page.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string|number} suiteId - the check suite's id
 * @returns {string} the `gh api` path+query
 */
export function buildCheckSuiteStatusUrl(repository, suiteId) {
  return `repos/${repository}/check-suites/${suiteId}`
}

/**
 * Builds the open-PR-heads page URL (the `check-run-stuck-count`
 * mode's head walk, issue #8329): `repos/<repo>/pulls?state=open`
 * at PER_PAGE heads per page. The projection (PULLS_HEAD_SHA_JQ)
 * keeps the page to one sha per open PR, so the walk reads only the
 * impact surface a merge gate actually reads.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {number} [page] - 1-based page number
 * @returns {string} the `gh api` path+query
 */
export function buildOpenPrHeadsUrl(repository, page = 1) {
  const pagePart = page > 1 ? `&page=${page}` : ''
  return `repos/${repository}/pulls?state=open&per_page=${PER_PAGE}${pagePart}`
}

/**
 * The `--jq` projection for the open-PR-heads page: one TSV line
 * per open PR - `<number>\t<head-sha>` - plus the page's raw PR
 * count, the same marker convention every walk projection carries.
 * The PR number rides the projection so a detected window's tracker
 * body can name the PR a stuck check-run blocks without a second
 * pulls query.
 */
export const PULLS_HEAD_SHA_JQ = `(. | length | "# page_runs " + tostring),
  (map([(.number | tostring), (.head.sha // "")] | @tsv)
  | .[])`

/**
 * The closed vocabulary of the record's `stuck_action` leg (issue
 * #7932): what the canary's stuck step did about the window it
 * measured. Mirrors the burst window's `action` semantics word for
 * word where the arms behave identically (`none` is a MEASURED clean
 * window, never an absent measurement — that is `unknown`), and adds
 * the one outcome only the stuck step's green exit can produce
 * (`cancel_clean`: the post-sweep re-measure read the window
 * resolved — accepted cancels confirmed gone, or terminal residue
 * classified resolved — so the alarm branch never ran). Kept as a
 * constant so the CLI's validation and the tests' vocabulary
 * assertions cannot drift apart.
 */
export const STUCK_ACTION_VOCABULARY = ['none', 'issue', 'comment', 'cancel_clean', 'unknown']

/**
 * The closed vocabulary of the record's `unvalidated_action` leg
 * (issue #7932): what the canary's unvalidated step did about the
 * window it measured. Same semantics as the stuck arm's vocabulary
 * minus the sweep word — the unvalidated class has no self-heal (the
 * runs cannot start now that the PR merged; the record is the
 * triage marker, not an alarm to clear), so its alarm arm is
 * file-or-comment only.
 */
export const UNVALIDATED_ACTION_VOCABULARY = ['none', 'issue', 'comment', 'unknown']

/**
 * The closed vocabulary of the record's run-wide `action` leg (issue
 * #7973, the tap sibling's #1028 class): what the workflow's own
 * burst arm did about the window the burst legs measured. One member
 * wider than either alarm arm's vocabulary because the run-wide arm
 * owns two states neither alarm arm can reach: `clean_window` (the
 * clean-window resolution step's all-clear comment, which only runs
 * when the count is zero) and `skipped` (the documented value for a
 * run whose filing steps were skipped). `none` is a MEASURED
 * did-nothing, never an absent measurement — that is `unknown`.
 * Kept as a constant beside the two arm vocabularies so the CLI's
 * validation and the tests' vocabulary assertions cannot drift
 * apart, and shared by both callers (the patrol workflow's own
 * summary step and the canary's, whose PATROL_ACTION binding stays
 * unbound today and reads `unknown`, never `none`).
 */
export const PATROL_ACTION_VOCABULARY = ['none', 'issue', 'comment', 'clean_window', 'skipped', 'unknown']

/**
 * The closed vocabulary of the record's `event_caller_action` leg
 * (issue #8067, the #7932 class's event-caller instance): what the
 * canary's event-caller step did about the window it measured. Same
 * semantics as the unvalidated arm's vocabulary verbatim — the
 * event-caller class has no self-heal sweep either (a
 * `startup_failure` run already concluded; the tracker is the
 * triage record, not an alarm to clear), so its alarm arm is
 * file-or-comment only, and `none` is a MEASURED clean window,
 * never an absent measurement — that is `unknown`. Kept as a
 * constant beside the other arm vocabularies so the CLI's
 * validation and the tests' vocabulary assertions cannot drift
 * apart.
 */
export const EVENT_CALLER_ACTION_VOCABULARY = ['none', 'issue', 'comment', 'unknown']

/**
 * The closed vocabulary of the record's `push_dispatch_action` leg
 * (issue #8319, the #7932 class's push/dispatch instance): what the
 * canary's push/dispatch step did about the window it measured.
 * Same semantics as the event-caller arm's vocabulary verbatim - the
 * push/dispatch class has no self-heal sweep either (a
 * `startup_failure` run already concluded; the tracker is the
 * triage record, not an alarm to clear), so its alarm arm is
 * file-or-comment only, and `none` is a MEASURED clean window,
 * never an absent measurement - that is `unknown`. Kept as a
 * constant beside the other arm vocabularies so the CLI's
 * validation and the tests' vocabulary assertions cannot drift
 * apart.
 */
export const PUSH_DISPATCH_ACTION_VOCABULARY = ['none', 'issue', 'comment', 'unknown']

/**
 * The closed vocabulary of the record's `check_run_stuck_action` leg
 * (issue #8329, the check-run-stuck class's action leg): what the
 * canary's check-run-stuck step did about the window it measured -
 * `none` for a MEASURED clean window (never an absent measurement,
 * which is `unknown`), `issue`/`comment` for its alarm branch's
 * tracker filing, `unknown` when no binding or a dead query. Kept as
 * a constant so the CLI's validation and the tests' vocabulary
 * assertions cannot drift apart, the same discipline the other
 * action vocabularies keep. No `cancel_clean`: the check-run-stuck
 * class has no self-heal sweep (the remedy is a maintainer re-run or
 * a push, both mint a fresh check-run server-side).
 */
export const CHECK_RUN_STUCK_ACTION_VOCABULARY = ['none', 'issue', 'comment', 'unknown']

/**
 * The watch table for `event-caller-failure-count` (issue #8062, the
 * docs port of the org-wide class console-kb #4311, console #26039,
 * kubestellar-mcp #1712 and homebrew-tap #1108 already carry): the
 * eight event-triggered workflows that delegate their ENTIRE job body
 * to a `kubestellar/infra` reusable at a pinned SHA and so sit
 * outside every startup-failure detector this repository runs - the
 * patrol's list-runs (its `--jq` projection filters to the
 * `pull_request_target` burst event server-side, by design), the
 * canary's liveness window (it counts the patrol workflow's own
 * runs, and an event-triggered workflow has no cadence to be late
 * against), the stuck-queued window (a `startup_failure` run has
 * CONCLUDED, so it is not in the still-`queued` window), the
 * merged-fork-unvalidated window (it reads `pull_request` runs
 * concluded plain `failure`, not `startup_failure`), and any
 * `workflow_run`-triggered arm (GitHub never starts the downstream
 * run for a `startup_failure` source, the console-kb#3980 constraint
 * this repository's own runbook cites, so no watch list is the
 * vehicle for this class at any conclusion).
 *
 * `file` is the `.github/workflows/` filename the drift suite pins
 * presence-and-shape for (a deleted workflow file leaves a stale
 * entry; a shape drift - no infra call, no event trigger - leaves a
 * stale entry; a ninth class-shaped caller lands un-enumerated);
 * `name` is the workflow name as the Actions API serves it (verified
 * via `/actions/workflows`), the membership set the mode's `--jq`
 * projection inlines. Both fields are required per entry: the
 * projection keys on names because a run's payload carries `name`
 * (not its file), and the drift pin keys on files because a name
 * alone cannot prove the file still exists.
 *
 * The table is keyed on the EVENT, not the file: a workflow that
 * ALSO carries a `pull_request_target` trigger (`ai-fix.yml`,
 * `greetings.yml`) is covered for that trigger's runs by the burst
 * projection but its `issues`-event runs are dropped by the same
 * server-side `.event` select, so it needs the table for the other
 * arm - the #8092 correction (the mcp #1716 / marketplace #1440
 * sibling shape, with its own confirmed instance: 21 Greetings
 * `issues`-event `startup_failure` runs over 151.9 hours in the
 * June-July #6171 window, zero of which the five-member table the
 * mode shipped with counted). A `workflow_dispatch` trigger breaks
 * prt-only the same way a class trigger does (#8319's dispatch
 * member, the mcp #1914 / tap #1295 sibling shape): a dispatched
 * run's event is `workflow_dispatch`, never `pull_request_target`,
 * so the burst projection's event-scoped select drops it exactly
 * like an `issues` run - which is why `copilot-automation.yml`
 * (`pull_request_target` + `workflow_dispatch`, whole job body one
 * kubestellar/infra reusable) joined the table with this widening.
 * Only a `pull_request_target`-ONLY file with no class trigger and
 * no dispatch trigger (`pr-verifier.yml`) stays out: every run it
 * can produce sits inside the burst projection.
 *
 * The class has two confirmed real-world instances in this repository
 * (33 runs total on the five single-trigger files, no tracker ever
 * filed for any of them - the recorded history exists only because a
 * person re-queried the API): 2026-06-26T07:30:11Z through
 * 2026-06-28T01:16:10Z (41.8 hours, 28 `label-helper.yml` runs plus
 * 3 `feedback.yml` runs, every one `startup_failure` with zero jobs -
 * the stale `1a04a3fd` infra pin, the same class as the greetings
 * breakage #6171 filed on July 2; the pin was refreshed by PR #6120
 * within the hour and the window closed), and
 * 2026-12-07T19:31:39Z/19:32:13Z (2 `assignment-helper.yml` runs,
 * the org-wide burst tail). The #6171 window ALSO held 21 Greetings
 * `issues`-event `startup_failure` runs spanning 151.9 hours -
 * recorded only because #6171's author re-noticed on July 2, six
 * days after onset (#8092's widening instance). The failure mode is
 * structural - all eight files are near-identical across the
 * kubestellar repos - so a pin bump, a callee contract change, or
 * another permissions reshape lands each file back in the June
 * shape, which is why the table is enumerated here rather than
 * derived from the workflows directory at run time (a derived table
 * would silently drop a deleted-then-restored caller; an enumerated
 * one makes the drift suite's both-directions pin the enforcement).
 */
export const EVENT_CALLER_WATCH_TABLE = [
  { file: 'add-help-wanted.yml', name: 'Add Help Wanted Label' },
  { file: 'ai-fix.yml', name: 'AI Fix with Copilot' },
  { file: 'assignment-helper.yml', name: 'Assignment Helper' },
  { file: 'copilot-automation.yml', name: 'Copilot PR Automation' },
  { file: 'copilot-dco.yml', name: 'Copilot DCO' },
  { file: 'feedback.yml', name: 'Feedback Wanted' },
  { file: 'greetings.yml', name: 'Greetings' },
  { file: 'label-helper.yml', name: 'Label Helper' },
]

/**
 * The watch table's workflow names as a plain array (the membership
 * set the mode's `--jq` projection inlines via buildEventCallerJq).
 * Kept beside the table it derives from so the two cannot drift
 * apart.
 */
export const EVENT_CALLER_WATCH_NAMES = EVENT_CALLER_WATCH_TABLE.map((e) => e.name)

/**
 * The default window for `push-dispatch-failure-count`, in hours
 * (issue #8319, the push/dispatch member of the homebrew-tap #1294
 * class). The same 26h shape DEFAULT_EVENT_CALLER_WINDOW_HOURS
 * carries (one daily canary slot plus schedule-jitter slack), kept a
 * SEPARATE constant so widening one window never silently widens
 * another. Overridable via PUSH_DISPATCH_WINDOW_HOURS (validated by
 * the same every-window-env contract).
 */
export const DEFAULT_PUSH_DISPATCH_WINDOW_HOURS = 26

/**
 * The page-walk bound for `push-dispatch-failure-count`: the same
 * 10-page x PER_PAGE cap the event-caller walk carries, so an
 * incident window larger than 1000 runs fails loudly instead of
 * silently truncating (the tap #905 contract).
 */
export const PUSH_DISPATCH_MAX_PAGES = 10

/**
 * The `--jq` projection for one page of the
 * `push-dispatch-failure-count` walk (issue #8319): the event-keyed
 * twin of buildEventCallerJq. Same marker-plus-select split
 * (EVENT_CALLER_JQ_PREFIX/SUFFIX), with the EVENT membership test
 * riding the projection instead of the name membership test, and the
 * same deliberate absence of a `# window_total` marker (the
 * repository-wide startup_failure total includes the
 * pull_request_target runs the burst projection already owns - the
 * two arms PARTITION the startup_failure space, so neither may read
 * the other's number as its window total).
 *
 * Output contract, one value per line:
 *   - the pagination marker `# page_runs <n>` (the page's RAW run
 *     count, before the event filter - pagination keys on it);
 *   - one line per push-or-dispatch run: the run id, the only field
 *     the count consumes.
 *
 * @param {string[]} events - the event values to select, e.g.
 *        ["push", "workflow_dispatch"]
 * @returns {string} the jq program for `gh api --jq`
 */
export function buildPushDispatchJq(events) {
  const membership = events
    .map((event) => `.event == ${JSON.stringify(event)}`)
    .join(' or ')
  return `${EVENT_CALLER_JQ_PREFIX}${membership}${EVENT_CALLER_JQ_SUFFIX}`
}

/**
 * Builds the Actions API endpoint one page of the
 * `push-dispatch-failure-count` mode queries (issue #8319): the
 * event-caller twin keyed on the event instead of the name.
 * Repository-wide, `status=startup_failure`, the window bounded
 * server-side in `created=<since>..<until>` at per_page=PER_PAGE,
 * with the event filter riding the call's `--jq` projection (see
 * buildPushDispatchJq) - the same server-side/client-side split
 * RUNS_JQ and buildEventCallerFailureUrl established.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} sinceIso - the window's lower bound, an ISO-8601
 *        UTC instant at second precision (lookbackCutoff's output)
 * @param {number} [page] - 1-based page number
 * @param {string} [untilIso] - the window's upper bound (the walk's
 *        NOW floored to the second); defaults to open-ended `*`,
 *        which only a caller with no clock may use
 * @returns {string} the `gh api` path+query
 */
export function buildPushDispatchFailureUrl(repository, sinceIso, page = 1, untilIso = null) {
  return buildStartupFailureRunsUrl(repository, sinceIso, page, untilIso)
}

/**
 * The default window for `event-caller-failure-count`, in hours
 * (issue #8062). 26h mirrors DEFAULT_LOOKBACK_HOURS's
 * slightly-more-than-a-day shape so a daily canary never misses a
 * window straddling two slots, and is deliberately a SEPARATE
 * constant from the burst lookback, the stuck threshold and the
 * unvalidated window: the classes' evidence windows bound different
 * questions, and coupling them would widen one by widening another.
 * Overridable via EVENT_CALLER_WINDOW_HOURS (validated by the same
 * malformed-value-fails-loudly contract the other windows carry).
 */
export const DEFAULT_EVENT_CALLER_WINDOW_HOURS = 26

/**
 * The page-walk bound for `event-caller-failure-count`: how many
 * pages of PER_PAGE raw runs the count walk may fetch before the cap
 * exhaustion is fatal. This repository's worst recorded
 * `startup_failure` day served 60 matching runs in a two-day window
 * (the June 2026 class window; the whole repository holds ~2500 on
 * record), so 10 pages x 100 runs covers any real window with the
 * same headroom MAX_PAGES gives the burst walk; beyond it the mode
 * fails loudly (never reports a truncated window as a clean one -
 * the homebrew-tap #905 contract this repository's capped-walk modes
 * already carry). A separate constant from MAX_PAGES so the burst
 * walk's bound and this walk's bound can move independently.
 */
export const EVENT_CALLER_MAX_PAGES = 10

/**
 * The burst class the patrol scopes to: only `pull_request_target`
 * runs. Ordinary scheduled or push startup failures are the alert
 * workflow's own (live) coverage question, not this patrol's.
 */
export const PATROL_EVENT = 'pull_request_target'

/**
 * The API path of the repository's Actions policies list (the
 * "Allow pull_request_target for PR automation workflows" repository
 * policy the 2026-12-09 remediation created in each managed repo,
 * policy ids 28092-28097; docs is policy 28095). Its `created_at` is
 * the activation instant the burst cutoff is derived from (issue
 * #7894, the console #25668 canonical fix ported).
 * @param {string} repository - e.g. "kubestellar/docs"
 * @returns {string}
 */
export function buildPoliciesUrl(repository) {
  return `repos/${repository}/actions/policies`
}

/**
 * The API path of one policy's detail (the list endpoint omits the
 * `rules` array, where the allowed-events list lives).
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string|number} policyId
 * @returns {string}
 */
export function buildPolicyUrl(repository, policyId) {
  return `repos/${repository}/actions/policies/${policyId}`
}

/**
 * Parses the policies-list response into the fields the cutoff needs
 * (`id`, `created_at`, `enforcement`). Throws on anything that is not
 * the documented `{total_count, policies: [...]}` shape: a caller that
 * cannot read the list must fall back to its configured cutoff, not
 * read a malformed response as "no policy".
 * @param {string} json - the raw response body
 * @returns {Array<{id: string|number, created_at: string, enforcement: string}>}
 */
export function parsePolicyList(json) {
  let parsed
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('policies response is not JSON')
  }
  if (!parsed || !Array.isArray(parsed.policies)) {
    throw new Error('policies response carried no policies array')
  }
  return parsed.policies.map((policy) => ({
    id: policy.id,
    created_at: typeof policy.created_at === 'string' ? policy.created_at : '',
    enforcement: typeof policy.enforcement === 'string' ? policy.enforcement : '',
  }))
}

/**
 * Whether one policy's rules allow `event`. Only `restrict_action_events`
 * rules constrain which events may start a workflow, and their
 * `allowed_events` is an allow-list, so a policy without such a rule
 * (or with a list that omits the event) does not permit it.
 * @param {object} policy - a policy DETAIL object (with `rules`)
 * @param {string} [event] - defaults to PATROL_EVENT
 * @returns {boolean}
 */
export function policyAllowsEvent(policy, event = PATROL_EVENT) {
  if (!policy || !Array.isArray(policy.rules)) return false
  return policy.rules.some(
    (rule) =>
      rule &&
      rule.type === 'restrict_action_events' &&
      rule.parameters &&
      Array.isArray(rule.parameters.allowed_events) &&
      rule.parameters.allowed_events.includes(event),
  )
}

/**
 * Resolves the burst cutoff, in epoch milliseconds, from the repository's
 * policy details: the EARLIEST `created_at` among active policies whose
 * rules allow `pull_request_target` (issue #7894, the console #25668
 * canonical fix ported).
 *
 * Earliest, not latest: the cutoff marks the instant the event became
 * allowed, and a `pull_request_target` run created before that instant
 * could not start under the then-current policy - it is settled history,
 * not evidence of a current burst (the 2026-12-10 re-filing: five repos
 * re-filed runs created 15:01-15:14Z against policies created 15:27Z).
 * A second, later-enabling policy must not push the cutoff forward past
 * genuine post-activation failures.
 *
 * Returns null when no active policy allows the event (the caller falls
 * back to its configured cutoff): "no enabling policy" is a state the
 * caller must name explicitly, never silently treat as "no cutoff".
 * @param {Array<object>} policyDetails - policy detail objects
 * @param {string} [event] - defaults to PATROL_EVENT
 * @returns {number|null} epoch ms, or null
 */
export function resolvePolicyCutoffMs(policyDetails, event = PATROL_EVENT) {
  if (!Array.isArray(policyDetails)) return null
  let earliest = null
  for (const policy of policyDetails) {
    if (!policy || policy.enforcement !== 'active') continue
    if (!policyAllowsEvent(policy, event)) continue
    const ms = Date.parse(policy.created_at ?? '')
    if (!Number.isFinite(ms)) continue
    if (earliest === null || ms < earliest) earliest = ms
  }
  return earliest
}

/**
 * Fallback burst cutoff (ISO-8601, whole seconds UTC), used only when
 * neither the repository's Actions policy API nor the POLICY_CUTOFF env
 * override yields an instant. The value is the earliest activation
 * instant recorded for the fleet's "Allow pull_request_target for PR
 * automation workflows" policies (2026-12-09T15:27:20Z), so a run
 * created before the remediation can never re-file a settled burst even
 * on a runner whose token cannot read the policies endpoint.
 */
export const DEFAULT_POLICY_CUTOFF_ISO = '2026-12-09T15:27:20Z'

/**
 * The env var a caller uses to override the cutoffs above (the
 * "configurable date" fallback): an ISO-8601 instant. Empty/unset
 * means "use the policy API, then DEFAULT_POLICY_CUTOFF_ISO". Epoch 0
 * (1970-01-01T00:00:00Z) legitimately disables the cutoff for the
 * window-filter tests.
 */
export const POLICY_CUTOFF_ENV = 'POLICY_CUTOFF'

/**
 * Prefix of the pagination marker line RUNS_JQ emits first per page.
 */
export const PAGE_RUNS_PREFIX = '# page_runs '

/**
 * Prefix of the window-total marker line RUNS_JQ emits when the API
 * response carries `total_count` (the server-computed count of ALL
 * `startup_failure` runs matching the same window query, not just the
 * fetched page). The cap-exhaustion contract (homebrew-tap #905's
 * shape, the contract the accepted #25472 class names) compares this
 * against the fetched total so a capped walk can distinguish
 * "the window is bigger than the cap" (fatal, both numbers named) from
 * "the cap exactly covered the window" (full report, exit 0).
 */
export const WINDOW_TOTAL_PREFIX = '# window_total '

/**
 * The server-side `gh api --jq` projection for one runs page (the
 * sibling-repo #846/#4049 shape).
 *
 * Why project at all: the raw runs page for the 2026-12-04/05 burst
 * exceeded 1 MiB, past `execFileSync`'s default `maxBuffer`, which
 * kills `list-runs` with `spawnSync gh ENOBUFS` on page 1, before any
 * pagination logic runs, on exactly the burst day the patrol exists
 * for. Projecting to the four TSV fields the CLI actually consumes
 * (plus the pagination marker line) keeps the child's stdout in
 * kilobytes regardless of window size.
 *
 * Output contract, one value per line:
 *   - the window-total marker `# window_total <n>` on the first page
 *     (and only there; later pages repeat the same total, which the
 *     reader overwrites idempotently), where <n> is the API response's
 *     server-computed `total_count` for the SAME window query - every
 *     `startup_failure` run the API matches, not just the fetched
 *     pages. Emitted only when the response carries a numeric
 *     `total_count`; see pageWindowTotal;
 *   - the pagination marker `# page_runs <n>`, where <n> is the page's
 *     RAW run count (all `startup_failure` runs the API returned,
 *     BEFORE the event filter; see hasMorePages);
 *   - one `@tsv` line per `pull_request_target` run:
 *     `id\tname\tcreated_at\thead_branch` (the same four fields
 *     renderRunTsv emits; null names/branches render as empty fields).
 *
 * The burst-class event filter lives HERE, in the same --jq projection,
 * because the projected page no longer carries the `event` field
 * client-side; the lookback window stays client-side
 * (filterRunsToWindow) for the defense-in-depth reasons documented
 * there.
 */
export const RUNS_JQ = `(if .total_count then "# window_total " + (.total_count | tostring) else empty end),
  (.workflow_runs
  | (. | length | "# page_runs " + tostring),
    (map(select(.event == "${PATROL_EVENT}"))
    | map([(.id | tostring), .name, .created_at, .head_branch // ""] | @tsv)
    | .[]))`

/**
 * `maxBuffer` for the `gh api` child call, in bytes.
 *
 * 16 MiB: the projection keeps a real page in kilobytes, so this bound
 * only matters for the degenerate case (a window so large that even
 * the projected TSV passes the 1 MiB default, tens of thousands of
 * runs), and it must stay well under the runner's memory budget while
 * leaving headroom above the ~1 MB raw-page size that broke the 1 MiB
 * default.
 */
export const MAX_BUFFER_BYTES = 16 * 1024 * 1024

/**
 * Builds the Actions API runs URL for one page of `startup_failure`
 * runs created after `sinceIso`.
 *
 * The window is applied server-side via the API's `created=<since>..*`
 * parameter so a page is bounded by the API rather than by the
 * newest-first ordering a single page happens to have; the event filter
 * rides in the same call's --jq projection (see RUNS_JQ).
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} sinceIso - ISO-8601 instant, e.g. "2026-12-07T09:00:00Z"
 * @param {number} [page] - 1-based page number
 * @returns {string} the `gh api` path (no leading slash)
 */
export function buildRunsUrl(repository, sinceIso, page = 1) {
  const pagePart = page > 1 ? `&page=${page}` : ''
  return `repos/${repository}/actions/runs?status=startup_failure&created=${sinceIso}..*&per_page=${PER_PAGE}${pagePart}`
}

/**
 * The lookback cutoff for `LOOKBACK_HOURS` hours before `now`,
 * as an ISO-8601 instant with a trailing Z.
 * @param {number} lookbackHours
 * @param {Date} [now] - overridable for unit tests
 * @returns {string}
 */
export function lookbackCutoff(lookbackHours, now = new Date()) {
  return new Date(now.getTime() - lookbackHours * 3600 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
}

/**
 * The upper bound of a page-walking window, from the walk's own clock
 * floored to the second: an open-ended `..*` page serves the
 * repository's NEWEST matching runs, so with 2500+ startup_failure
 * runs on record a historical by-hand run (NOW set to a past instant)
 * would page through every newer run first and never reach its own
 * window (measured live: the open-ended June-window query served
 * December runs on page 1). Both page-walking count modes (the
 * event-caller and push-dispatch walks) share this bound.
 * @param {Date} now - the walk's own clock
 * @returns {string} ISO-8601 instant with a trailing Z
 */
export function windowUntilIso(now) {
  return new Date(Math.floor(now.getTime() / 1000) * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
}

/**
 * Builds the Actions API endpoint whose `.total_count` is the patrol's
 * own in-window run count (the `patrol-liveness-count` mode, issue
 * #7883).
 *
 * Why the runs endpoint with `per_page=1` and a `created=` range, not
 * `gh run list --limit N`: the count must be the API's own
 * server-computed `total_count` for the window, not a count of the
 * runs a client happens to fetch (a fetched page is capped by whatever
 * limit fetched it, so counting it can only ever produce a page
 * count — the page-ceiling class the patrol's own list-runs walk and
 * the #4049 maxBuffer fix both guard against, one tier up). The
 * window is stated once, server-side, in the `created=<since>..*`
 * parameter, so no client-side clock-skew filter has to agree with a
 * server boundary, and the one run body `per_page=1` ships keeps the
 * wire small while the total stays exact no matter how many runs the
 * window holds.
 *
 * The workflow path is the lib-pinned PATROL_WORKFLOW_FILE (not a
 * caller parameter): the liveness question is always about this one
 * file, and a caller-configured path is exactly how a liveness check
 * comes to count some other workflow's runs and report a healthy
 * patrol while the patrol is dead.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} sinceIso - the window's lower bound, an ISO-8601
 *   UTC instant at second precision (lookbackCutoff's output)
 * @returns {string} the `gh api` path+query
 */
export function buildPatrolLivenessUrl(repository, sinceIso) {
  return `repos/${repository}/actions/workflows/${PATROL_WORKFLOW_FILE}/runs?created=${sinceIso}..*&per_page=1`
}

/**
 * Builds the Actions API endpoint whose `.total_count` is the alert
 * canary's own in-window run count (the `canary-liveness-count` mode,
 * issue #8300 — the mirror-observer half of the tap #1136 class: the
 * patrol counts the canary's runs the same way the canary's own
 * patrol-liveness step counts the patrol's).
 *
 * Same mechanism as buildPatrolLivenessUrl (server-computed
 * `total_count`, the window stated once server-side in the
 * `created=<since>..*` parameter, one run body on the wire), with the
 * watched workflow pinned to the lib constant ALERT_CANARY_WORKFLOW_FILE
 * for the same reason: the liveness question is always about this one
 * file, and a caller-configured path is exactly how a liveness check
 * comes to count some other workflow's runs and report a healthy
 * canary while the canary is dark.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} sinceIso - the window's lower bound, an ISO-8601
 *   UTC instant at second precision (lookbackCutoff's output)
 * @returns {string} the `gh api` path+query
 */
export function buildCanaryLivenessUrl(repository, sinceIso) {
  return `repos/${repository}/actions/workflows/${ALERT_CANARY_WORKFLOW_FILE}/runs?created=${sinceIso}..*&per_page=1`
}

/**
 * Builds the Actions API endpoint whose `.total_count` is the agentic
 * maintenance workflow's own in-window run count (the
 * `maintenance-liveness-count` mode, issue #8318).
 *
 * Same mechanism as buildPatrolLivenessUrl and
 * buildCanaryLivenessUrl (the API's server-computed `total_count`,
 * the window stated once server-side in the `created=<since>..*`
 * parameter, one run body on the wire), with the watched workflow
 * pinned to the lib constant AGENTICS_MAINTENANCE_WORKFLOW_FILE for
 * the same reason: the liveness question is always about this one
 * file, and a caller-configured path is exactly how a liveness check
 * comes to count some other workflow's runs and report a healthy
 * maintenance workflow while the expiry mechanism is dead.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} sinceIso - the window's lower bound, an ISO-8601
 *   UTC instant at second precision (lookbackCutoff's output)
 * @returns {string} the `gh api` path+query
 */
export function buildMaintenanceLivenessUrl(repository, sinceIso) {
  return `repos/${repository}/actions/workflows/${AGENTICS_MAINTENANCE_WORKFLOW_FILE}/runs?created=${sinceIso}..*&per_page=1`
}

/**
 * Builds the Actions API endpoint whose `.total_count` is the
 * repository's count of runs still `queued` older than the threshold
 * (the `stuck-queued-count` mode, issue #7904, the port of
 * kubestellar-mcp's stuck-queued-count #1552 - the run-that-never-starts
 * class).
 *
 * Why `per_page=1` and a `created=*..<before>` range: the count must
 * be the API's own server-computed `total_count` for the window, not
 * a count of the runs a client happens to fetch (the same
 * exact-total mechanism buildPatrolLivenessUrl uses). The window
 * upper bound is stated once, server-side, in the `created` parameter
 * - every run created before it and still `queued` counts, so
 * legitimately-queued young runs are excluded by the API itself, not
 * by a client-side filter that could disagree with the server's
 * boundary.
 *
 * Unlike buildPatrolLivenessUrl there is no workflow filter: the
 * stuck-run class spans every workflow in the repository (this
 * repository's 27 live instances cover Label Helper, Vitest, CodeQL,
 * netlify-error-reporter and more), and pinning one workflow would
 * read as a clean window while a zombie sat on every other workflow.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} beforeIso - the window's upper bound (now minus the
 *   stuck threshold), an ISO-8601 UTC instant at second precision
 *   (lookbackCutoff's output)
 * @returns {string} the `gh api` path+query
 */
export function buildStuckQueuedUrl(repository, beforeIso) {
  return `repos/${repository}/actions/runs?status=queued&created=*..${beforeIso}&per_page=1`
}

/**
 * The shared repository-wide startup_failure runs page URL both
 * page-walking count modes (event-caller and push-dispatch) query:
 * the status, the BOTH-bounds-server-side `created=` range (an
 * absent upper bound is the open-ended `*`, which only a caller
 * with no clock may use), and the page size.
 */
function buildStartupFailureRunsUrl(repository, sinceIso, page, untilIso) {
  const pagePart = page > 1 ? `&page=${page}` : ''
  const createdRange = untilIso === null ? `${sinceIso}..*` : `${sinceIso}..${untilIso}`
  return `repos/${repository}/actions/runs?status=startup_failure&created=${createdRange}&per_page=${PER_PAGE}${pagePart}`
}

/**
 * Builds the Actions API runs endpoint one page of the
 * `event-caller-failure-count` mode queries (issue #8062, the docs
 * port of the org-wide class): repository-wide,
 * `status=startup_failure`, the window bounded server-side in
 * `created=<since>..<until>` at per_page=PER_PAGE, with the
 * watch-table name filter riding the call's `--jq` projection (see
 * buildEventCallerJq) - the same server-side/client-side split
 * RUNS_JQ established for the burst class, one filter over.
 *
 * Why not `?workflow_id=` per watched file: the runs endpoint
 * exposes no server-side name filter, and one call per file would
 * need one query per table entry (eight today) where one
 * query plus a projection serves; the projection also keeps the
 * page small, server-side-truncated at the fields the mode
 * consumes.
 *
 * Why BOTH window bounds server-side (not the open-ended
 * `created=<since>..*` shape buildRunsUrl uses): an open-ended page
 * serves the repository's NEWEST matching runs, not the window's -
 * with 2500+ `startup_failure` runs on record, a June-window
 * by-hand query would page through every newer run first and count
 * zero watched names, reading the exact false clean the mode exists
 * to prevent (measured live: the open-ended June-window query
 * served December runs on page 1). The upper bound is the walk's
 * own NOW floored to the second, so a historical by-hand run (NOW
 * set) counts exactly its window, and a scheduled run counts
 * nothing created after its own clock.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} sinceIso - the window's lower bound (now minus
 *        EVENT_CALLER_WINDOW_HOURS), an ISO-8601 instant at second
 *        precision (lookbackCutoff's output)
 * @param {number} [page] - 1-based page number
 * @param {string} [untilIso] - the window's upper bound (the walk's
 *        NOW floored to the second); defaults to open-ended `*`,
 *        which only a caller with no clock may use (tests that pin
 *        the lower bound alone)
 * @returns {string} the `gh api` path+query
 */
export function buildEventCallerFailureUrl(repository, sinceIso, page = 1, untilIso = null) {
  return buildStartupFailureRunsUrl(repository, sinceIso, page, untilIso)
}

/**
 * The `--jq` projection for one page of the
 * `event-caller-failure-count` walk (issue #8062): the same
 * marker-plus-select split RUNS_JQ established for the burst class,
 * one filter over, with the watch table's workflow NAMES riding the
 * projection (the membership set buildEventCallerJq renders from
 * EVENT_CALLER_WATCH_NAMES) instead of the burst event.
 *
 * Deliberately NO `# window_total` marker (unlike RUNS_JQ): the
 * response's server-computed total_count is the repository-wide
 * `startup_failure` total for the window, ALL workflow names,
 * watched or not - emitting it as a "window total" would invite
 * reading the wrong number as the mode's count. The mode's count is
 * the sum of the projected id lines; this mode's capped walk is
 * fatal, never silently partial (a tier down from the burst walk's
 * total-anchor machinery, which exists to distinguish exact-boundary
 * caps).
 *
 * Output contract, one value per line:
 *   - the pagination marker `# page_runs <n>` (the page's RAW run
 *     count, BEFORE the name filter - a full mixed page is the
 *     incident shape, the June window interleaved Label Helper with
 *     Greetings runs, so pagination must key on the raw count the
 *     same way hasMorePages does for RUNS_JQ pages);
 *   - one line per watched-name run: the run id
 *     (`(.id | tostring)`), the only field the count consumes.
 *
 * The constants must stay line-oriented and idempotent across pages
 * (pageRunCount/stripPageMarkers read the markers exactly as they do
 * for RUNS_JQ pages).
 */
export const EVENT_CALLER_JQ_PREFIX = `(.workflow_runs
  | (. | length | "# page_runs " + tostring),
    (map(select(`

/**
 * The suffix appended to EVENT_CALLER_JQ_PREFIX after the name
 * membership test the watch table renders (kept as its own constant
 * so the drift suite can pin the projection's tail shape while the
 * membership set stays derived from the table).
 */
export const EVENT_CALLER_JQ_SUFFIX = `))
    | .[] | (.id | tostring)))`

/**
 * Renders the full `event-caller-failure-count` projection for a
 * watch table's names: the marker header plus the name-membership
 * select (one `or` chain over the table's names).
 * @param {string[]} names - the watch table's workflow names, as the
 *        Actions API serves them
 * @returns {string} the jq program for `gh api --jq`
 */
export function buildEventCallerJq(names) {
  const membership = names
    .map((name) => `.name == ${JSON.stringify(name)}`)
    .join(' or ')
  return `${EVENT_CALLER_JQ_PREFIX}${membership}${EVENT_CALLER_JQ_SUFFIX}`
}

/**
 * The event-caller verdict from a measured watched-runs count (the
 * `event-caller-failure-count` mode's classification, issue #8062).
 *
 * `detected` is the detected state - one or more watched-name runs
 * concluded `startup_failure` in the window, the alarm a caller
 * exists to file - not a mode failure, so a well-formed non-zero
 * count is a valid output the mode prints (`run_count=N`,
 * `status=detected`, exit 0); the alarm branch (filing the issue,
 * exiting 1 to red the caller) belongs to the caller, the same
 * polarity rule `stuckQueuedStatus` applies to the stuck window and
 * `unvalidatedStatus` applies to the unvalidated window. `clean` is
 * the healthy window. `query_error` is a failure of the mode's own
 * query and must never read as either: an empty or non-numeric count
 * is a broken query result, not a zero - a dead query must never
 * report a false all-clear, and never a false alarm either (both
 * cost an operator trust in the one detector the class has).
 *
 * The classification rule is `unvalidatedStatus`'s verbatim (the
 * `clean`/`detected`/`query_error` vocabulary, detected-stays-exit-0,
 * only-a-well-formed-zero-reads-clean): the two classes share the
 * rule, so this is a delegate, not a restated copy - the jscpd
 * ratchet counts a restated copy as a new clone, and a drifted copy
 * as a stale one.
 *
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'clean'|'detected'|'query_error'} the status vocabulary
 */
export function eventCallerStatus(runCount) {
  return unvalidatedStatus(runCount)
}

/**
 * The push/dispatch verdict from a measured watched-runs count (the
 * `push-dispatch-failure-count` mode's classification, issue #8319).
 * The event-caller rule verbatim (the clean/detected/query_error
 * vocabulary, detected-stays-exit-0, only-a-well-formed-zero-reads-
 * clean): the two arms PARTITION the startup_failure space, so they
 * share the classification rule the same way eventCallerStatus
 * delegates to unvalidatedStatus - a restated copy is jscpd debt and
 * a drifted copy is a stale one.
 *
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'clean'|'detected'|'query_error'} the status vocabulary
 */
export function pushDispatchStatus(runCount) {
  return unvalidatedStatus(runCount)
}

/**
 * Builds the Actions API endpoint whose page holds the
 * `pull_request` runs concluded `failure` the
 * `merged-fork-unvalidated-count` mode's first-stage query fetches
 * (issue #7929, the merged-without-validation class).
 *
 * Why `status=failure` with an `event=pull_request` filter and a
 * server-side `created=` window, at the API's page size rather than
 * `per_page=1`: unlike the liveness and stuck-queued counts, this
 * class needs per-run detail (the jobs count), so the mode fetches
 * the candidate page and classifies each run against its jobs
 * endpoint. The candidates are bounded three ways server-side —
 * conclusion `failure`, event `pull_request`, and the created window
 * — so the page a healthy window returns is small (an ordinary
 * failing PR produces runs WITH jobs, which the classifier discards;
 * the zero-job shape this mode hunts only appears at a fork merge).
 * The pagination cap MAX_PAGES and the projection that extracts only
 * `id,head_sha,head_branch,head_repository,html_url,updated_at` keep
 * the fetch bounded the same way list-runs bounds its walk.
 *
 * No `head_repo` filter exists server-side (the runs endpoint does
 * not expose one): the fork restriction is applied by the mode's
 * caller-side classification (a zero-job `pull_request` failure), not
 * by this URL — the same split the burst window's event filter once
 * had before RUNS_JQ moved it into the projection.
 *
 * The fetch bound is WIDER than the mode's real window (issue #8306,
 * the console-kb #4536 fix shape): the class's `failure` conclusion
 * only arrives at merge time, while `created=` keys on push time, and
 * the endpoint has no server-side `updated=` filter - so a run pushed
 * outside the window that flips (merges) inside it would otherwise
 * scroll out of every canary's fetch before its conclusion exists to
 * filter on. The caller passes `fetchSinceIso` (now minus
 * DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS, or the window itself under
 * an `UNVALIDATED_WINDOW_HOURS` override larger than the fetch slack
 * - whichever is later) and restores the real window client-side on
 * the row's `updated_at` (filterUnvalidatedCandidatesToWindow).
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} fetchSinceIso - the FETCH window's lower bound (the
 *   real window's bound pushed back by
 *   DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS), an ISO-8601 UTC instant
 *   at second precision (lookbackCutoff's output)
 * @param {number} [page] - 1-based page number
 * @returns {string} the `gh api` path+query
 */
export function buildUnvalidatedCandidatesUrl(repository, fetchSinceIso, page = 1) {
  const pagePart = page > 1 ? `&page=${page}` : ''
  return `repos/${repository}/actions/runs?status=failure&event=pull_request&created=${fetchSinceIso}..*&per_page=${PER_PAGE}${pagePart}`
}

/**
 * The `--jq` projection for the unvalidated-candidates page: one TSV
 * line per candidate run —
 * `id\thead_sha\thead_branch\thead_repository\thtml_url\tupdated_at`
 * — plus the page's raw run count and the server-computed window
 * total, the same marker convention RUNS_JQ carries. `head_sha` rides
 * the projection (issue #7953) so the caller can run the third stage
 * - the `commits/<head_sha>/pulls` final-head comparison - without a
 * second runs query; `head_repository` (`<owner>/<repo>` of the run's
 * head, empty when the API reports none) rides it for the fork
 * fallback: `commits/<sha>/pulls` returns `[]` for fork-PR head
 * commits, so an empty answer falls back to
 * `pulls?head=<owner>:<branch>` (see buildPullsByHeadUrl). The jobs
 * classification is a separate per-run query (see
 * buildRunJobsCountUrl), so this projection stays small and
 * shape-stable.
 *
 * `updated_at` is load-bearing for the window re-key (issue #8306):
 * the fetch widens `created=` back past the real window because the
 * class's `failure` conclusion only arrives at merge time, so the
 * caller restores the real window client-side on this column (see
 * filterUnvalidatedCandidatesToWindow). The column rides the same TSV
 * row the mode already parses.
 */
export const UNVALIDATED_CANDIDATES_JQ = `(if .total_count then "# window_total " + (.total_count | tostring) else empty end),
  (.workflow_runs
  | (. | length | "# page_runs " + tostring),
    (map([(.id | tostring), .head_sha // "", .head_branch // "", .head_repository.full_name // "", .html_url // "", .updated_at // ""] | @tsv)
    | .[]))`

/**
 * Builds the fork-fallback pulls query for a zero-job candidate whose
 * `commits/<head_sha>/pulls` answer was empty (issue #7953 review):
 * the commits endpoint returns `[]` for fork-PR head commits, so the
 * PR is recovered by head — `repos/<repo>/pulls?head=<owner>:<branch>&state=all`
 * — where `<owner>` is the owner half of the run's projected
 * `head_repository` full name and `<branch>` its `head_branch`. The
 * same single-PR classification then applies to the answer.
 *
 * The owner is URI-encoded (owner logins are `[A-Za-z0-9-]`, so this is
 * normally the identity) and the branch is URI-encoded with its `/`
 * separators kept literal, yielding the canonical
 * `head=<owner>:<branch>` shape for ordinary branch names while a
 * query-breaking character in a branch name cannot corrupt the query.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} headRepository - the run's `head_repository.full_name`
 *   (e.g. "tunnabri-ops/docs" for a fork head), possibly empty
 * @param {string} headBranch - the run's `head_branch`, possibly empty
 * @returns {string|null} the `gh api` path+query, or null when either
 *   input is missing (no fallback is possible; the caller counts the run)
 */
export function buildPullsByHeadUrl(repository, headRepository, headBranch) {
  const owner = typeof headRepository === 'string' ? headRepository.split('/')[0] : ''
  if (!owner || typeof headBranch !== 'string' || headBranch === '') return null
  const head = `${encodeURIComponent(owner)}:${encodeURIComponent(headBranch).replace(/%2F/gi, '/')}`
  return `repos/${repository}/pulls?head=${head}&state=all`
}

/**
 * Builds the Actions API endpoint whose `.total_count` is one run's
 * job count (the `merged-fork-unvalidated-count` mode's second-stage
 * query). The zero-job signature — `total_count: 0` from this
 * endpoint on a run that concluded `failure` — is the class's
 * defining evidence: a run that never started (never approved on a
 * fork PR, flipped to `failure` when the PR merged) creates no job
 * rows, while an ordinary failing PR's runs carry jobs.
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string|number} runId - the candidate run's id
 * @returns {string} the `gh api` path+query
 */
export function buildRunJobsCountUrl(repository, runId) {
  return `repos/${repository}/actions/runs/${runId}/jobs?per_page=1`
}

/**
 * The unvalidated-merge verdict from a measured in-class run count
 * (the `merged-fork-unvalidated-count` mode's classification, issue
 * #7929).
 *
 * `detected` is the detected state — one or more zero-job
 * `pull_request` `failure` runs in the window, the record a caller
 * exists to file — not a mode failure, so a well-formed non-zero
 * count is a valid output the mode prints (`run_count=N`,
 * `status=detected`, exit 0); the alarm branch (filing the issue,
 * exiting 1) belongs to the caller, the same polarity rule
 * `stuckQueuedStatus` applies to the stuck window. `clean` is the
 * healthy window. `query_error` is a failure of the mode's own query
 * and must never read as either: an empty or non-numeric count is a
 * broken query result, not a zero.
 *
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'clean'|'detected'|'query_error'} the status vocabulary
 */
export function unvalidatedStatus(runCount) {
  if (runCount === 'unknown') return 'query_error'
  const n = Number(runCount)
  if (runCount === '' || runCount === undefined || runCount === null) return 'query_error'
  if (!Number.isFinite(n) || n < 0) return 'query_error'
  return n > 0 ? 'detected' : 'clean'
}

/**
 * The event-caller verdict from a measured watched-runs count (the
 * `event-caller-failure-count` mode's classification, issue #8062's
 * script half, #8067's record half): the vocabulary the
 * `patrol-summary` mode's `EVENT_CALLER_STATUS` binding is validated
 * against, so a typo in the workflow's env wiring fails the step
 * instead of emitting a record nothing can interpret. `clean` pairs
 * with 0, `detected` with a positive integer, `query_error` with the
 * literal `unknown` — the same pairing rule the stuck and
 * unvalidated legs carry.
 *
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'clean'|'detected'|'query_error'} the status vocabulary
 */
export function eventCallerRecordStatus(runCount) {
  return unvalidatedStatus(runCount)
}

/**
 * The check-run-stuck verdict from a measured stuck check-run count
 * (the `check-run-stuck-count` mode's classification, issue #8329,
 * the check-run-stuck-in_progress-on-a-completed-suite class): the
 * vocabulary the canary's step and any record leg validates against.
 *
 * `detected` is the detected state - one or more open-PR-head
 * check-runs whose `status` never flipped to `completed` while their
 * suite did, the alarm a caller exists to file - not a mode failure,
 * so a well-formed non-zero count is a valid output the mode prints
 * (`run_count=N`, `status=detected`, exit 0); the alarm branch
 * (filing the tracker, exiting 1 to red the caller) belongs to the
 * caller, the same polarity rule `unvalidatedStatus` applies to the
 * unvalidated window. `clean` is the healthy window. `query_error`
 * is a failure of the mode's own query and must never read as
 * either: an empty or non-numeric count is a broken query result,
 * not a zero - a dead query must never report a false all-clear, and
 * never a false alarm either.
 *
 * The classification rule is `unvalidatedStatus`'s verbatim (the
 * `clean`/`detected`/`query_error` vocabulary, detected-stays-exit-0,
 * only-a-well-formed-zero-reads-clean): the classes share the rule,
 * so this is a delegate, not a restated copy - the jscpd ratchet
 * counts a restated copy as a new clone, and a drifted copy as a
 * stale one (the same discipline eventCallerStatus keeps).
 *
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'clean'|'detected'|'query_error'} the status vocabulary
 */
export function checkRunStuckStatus(runCount) {
  return unvalidatedStatus(runCount)
}

/**
 * The liveness verdict from a measured patrol run count (the
 * `patrol-liveness-count` mode's classification, issue #7883).
 *
 * `stale` is the detected state — zero patrol runs in the window, the
 * alarm the canary step exists to file — not a mode failure, so a
 * well-formed zero is a valid output the mode prints (`run_count=0`,
 * exit 0); the alarm branch (filing the issue, exiting 1) belongs to
 * the caller. `query_error` is a failure of the mode's own query and
 * must never read as a healthy or a stale window: an empty or
 * non-numeric count is a broken query result, not a zero — only a
 * well-formed 0 may read as `stale`, the same polarity rule
 * `patrolStatus` applies to the burst window (a dead query must
 * never report a false all-clear, and it must never report a false
 * alarm either: both directions cost an operator trust in the one
 * detector the burst class has).
 *
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'pass'|'stale'|'query_error'} the status vocabulary
 */
export function patrolLivenessStatus(runCount) {
  if (runCount === 'unknown') return 'query_error'
  const n = Number(runCount)
  if (runCount === '' || runCount === undefined || runCount === null) return 'query_error'
  if (!Number.isFinite(n) || n < 0) return 'query_error'
  return n > 0 ? 'pass' : 'stale'
}

/**
 * Filters TSV run lines to the lookback window.
 *
 * Defense in depth: the server-side `created=` window already bounds
 * the pages this sees, but the client-side window re-filter keeps
 * LOOKBACK_HOURS overridable by tests and tolerates clock skew between
 * the runner and the API's created timestamps. Malformed created_at
 * values are skipped, not fatal (a run with no parseable timestamp
 * cannot be shown to be in or out of the window).
 *
 * Takes and returns TSV lines (the RUNS_JQ projection's run lines, or
 * renderRunTsv output): the burst-class event filter moved server-side
 * into RUNS_JQ, so the client-side half of the old filter is the window
 * check alone. The pagination marker lines a page carries
 * (`# page_runs <n>`) are passed through untouched so the CLI can strip
 * them from the stream while this filters the run lines around them.
 * @param {string} tsv - run lines (and optionally marker lines)
 * @param {number} lookbackHours
 * @param {Date} [now] - overridable for unit tests
 * @returns {string} the surviving lines, newline-terminated when
 *   non-empty; the empty string when no run is in the window
 */
export function filterRunsToWindow(tsv, lookbackHours, now = new Date()) {
  if (typeof tsv !== 'string' || tsv === '') return ''
  const cutoffMs = now.getTime() - lookbackHours * 3600 * 1000
  const kept = []
  for (const line of tsv.split('\n')) {
    if (line === '') continue
    if (line.startsWith(PAGE_RUNS_PREFIX)) {
      kept.push(line)
      continue
    }
    const created_at = line.split('\t')[2] ?? ''
    const createdMs = Date.parse(created_at)
    // A run with no parseable timestamp cannot be shown to be in or out
    // of the window; skipping it is the conservative non-fatal read.
    if (Number.isFinite(createdMs) && createdMs >= cutoffMs) kept.push(line)
  }
  return kept.length === 0 ? '' : kept.join('\n') + '\n'
}

/**
 * Drops every run created before the burst cutoff, keeping the
 * pagination marker lines (they are bookkeeping between the walk and
 * the strip step, not run rows; the cap-exhaustion check reads them
 * before this filter runs, but a future caller composing the two
 * filters must not lose them). A run created before the repository's
 * `pull_request_target` policy existed is settled history, not current
 * evidence, even when it falls inside the 26-hour lookback - the exact
 * shape the 2026-12-10 re-filing of five settled bursts took (issue
 * #7894, the console #25668 canonical fix ported).
 *
 * An unparseable `created_at` cannot be shown to be post-policy, so it
 * is dropped: a corrupt row must not survive the cutoff by accident.
 * A non-finite `cutoffMs` passes the input through unchanged (the
 * disabled-cutoff shape the tests exercise with epoch 0 parses finite;
 * this guard covers the "no cutoff" caller, which has nothing to drop).
 * @param {string} tsv
 * @param {number} cutoffMs - epoch milliseconds
 * @returns {string}
 */
export function filterRunsAfterCutoff(tsv, cutoffMs) {
  if (typeof tsv !== 'string' || tsv === '') return ''
  if (!Number.isFinite(cutoffMs)) return tsv
  const kept = []
  for (const line of tsv.split('\n')) {
    if (line === '') continue
    if (line.startsWith(PAGE_RUNS_PREFIX) || line.startsWith(WINDOW_TOTAL_PREFIX)) {
      kept.push(line)
      continue
    }
    const createdMs = Date.parse(line.split('\t')[2] ?? '')
    if (Number.isFinite(createdMs) && createdMs >= cutoffMs) kept.push(line)
  }
  return kept.length === 0 ? '' : kept.join('\n') + '\n'
}

/**
 * Renders one TSV line per run: `id\tworkflow-name\tcreated_at\thead_branch`.
 *
 * `head_branch` for a `pull_request_target` run is the source branch of
 * the PR that triggered it; empty is rendered as an empty field (the API
 * omits the key for deleted branches) and the tab-separated shape keeps
 * the patrol-body renderer and any consumer line-oriented.
 * @param {Array<object>} runs
 * @returns {string} lines joined by \n, with a trailing newline when
 * non-empty; the empty string for an empty window (a clean window).
 */
export function renderRunTsv(runs) {
  if (!Array.isArray(runs) || runs.length === 0) return ''
  return runs
    .map((run) =>
      [
        String(run.id),
        typeof run.name === 'string' ? run.name : '',
        typeof run.created_at === 'string' ? run.created_at : '',
        typeof run.head_branch === 'string' ? run.head_branch : '',
      ].join('\t'),
    )
    .join('\n') + '\n'
}

/**
 * Parses the TSV `renderRunTsv` produces (round-trip helper for the
 * body renderer; the CLI pipes list-runs output into patrol-body).
 * @param {string} tsv
 * @returns {Array<{id: string, name: string, created_at: string, head_branch: string}>}
 */
export function parseRunTsv(tsv) {
  if (typeof tsv !== 'string' || tsv === '') return []
  const runs = []
  for (const line of tsv.split('\n')) {
    if (line === '') continue
    const [id, name, created_at, head_branch] = line.split('\t')
    if (id === undefined) continue
    runs.push({
      id,
      name: name ?? '',
      created_at: created_at ?? '',
      head_branch: head_branch ?? '',
    })
  }
  return runs
}

/**
 * Escapes a value for interpolation into a markdown table cell
 * (the lib_md_escape.sh rule, Node-shaped; sibling-repo #836's
 * hardening, mirrored here).
 *
 * `head_branch` for a `pull_request_target` run is the attacker-chosen
 * source branch of any outside PR — Git ref-name rules still allow
 * backticks, pipes, brackets, `<`, `>` and `&` — and the workflow name
 * is repo-maintained but untrusted input all the same. Unescaped, a
 * branch name like `` ev`il|[b](https://evil.example/x) `` breaks out
 * of the inline-code span, splits the table row and plants a live link
 * in an auto-filed issue an on-call maintainer reads mid-incident.
 *
 * Escapes `& < > ` [ ]` as HTML entities (they render as literal
 * characters on GitHub, so the reader still sees the original branch
 * name) and `|` as `\|` so a cell cannot break the table layout.
 * @param {string} value
 * @returns {string}
 */
export function mdEscapeField(value) {
  if (typeof value !== 'string') return ''
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('`', '&#96;')
    .replaceAll('[', '&#91;')
    .replaceAll(']', '&#93;')
    .replaceAll('|', '\\|')
}

/** The runbook section the patrol body links an operator to. */
export const RUNBOOK_INCIDENT_URL =
  'https://github.com/kubestellar/docs/blob/main/runbooks/pr-target-startup-failure.md'

/**
 * Renders the markdown body for the burst issue/comment from the TSV
 * list-runs produced (the sibling patrol-body mode, Node-shaped).
 *
 * Used for both the new-issue and the comment-on-existing paths, like
 * workflow-failure-issue.yml's comment/issue body pair.
 * @param {object} options
 * @param {string} options.repository - e.g. "kubestellar/docs"
 * @param {string} options.tsv - the list-runs output
 * @param {number} [options.lookbackHours]
 * @param {string} [options.now] - timestamp line, overridable by tests
 * @param {string} [options.patrolRunUrl] - link to the patrol run,
 *   appended when set (the workflow passes $GITHUB_SERVER_URL/...)
 * @returns {string}
 */
export function renderPatrolBody({
  repository,
  tsv,
  lookbackHours = DEFAULT_LOOKBACK_HOURS,
  now = new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC'),
  patrolRunUrl = '',
} = {}) {
  const runs = parseRunTsv(tsv)
  const lines = [
    '## pull_request_target startup_failure burst',
    '',
    `The scheduled Actions-API patrol found \`pull_request_target\` workflow runs that concluded \`startup_failure\` in the last ${lookbackHours} hours.`,
    '',
    '| Detail | Value |',
    '|--------|-------|',
    `| **Repository** | \`${mdEscapeField(repository)}\` |`,
    `| **Detected** | ${now} |`,
  ]
  if (patrolRunUrl) {
    lines.push(`| **Patrol run** | ${patrolRunUrl} |`)
  }
  lines.push('')
  if (runs.length > 0) {
    lines.push('| Run | Workflow | Created | Branch |')
    lines.push('|-----|----------|---------|--------|')
    for (const run of runs) {
      // Workflow name and branch are escaped: both can carry markdown
      // metacharacters, and branch is attacker-chosen via a PR source
      // branch. run_id and created_at come from the API and are inert.
      lines.push(
        `| [${run.id}](https://github.com/${repository}/actions/runs/${run.id}) | ${mdEscapeField(run.name)} | ${run.created_at} | \`${mdEscapeField(run.head_branch)}\` |`,
      )
    }
    const branches = new Set(runs.map((run) => run.head_branch))
    lines.push('', `**${runs.length} run(s) across ${branches.size} branch(es).**`, '')
  }
  lines.push(
    `Follow the [pull_request_target startup failure runbook](${RUNBOOK_INCIDENT_URL}): verify the burst signature, corroborate against sibling repositories before assuming a repo-local cause, and do not change any \`.github/workflows/\` file in response to a sibling-correlated burst.`,
    '',
    '---',
    '*This issue was automatically created by the startup-failure patrol workflow.*',
  )
  return `${lines.join('\n')}\n`
}

/**
 * The patrol run's outcome vocabulary for the `patrol-summary` record.
 *
 *   - `pass` - the query succeeded and the window is clean (zero
 *     in-class runs): the patrol's healthy quiet state;
 *   - `burst` - the query succeeded and the window holds one or more
 *     in-class runs: the patrol detected its class. The record marks
 *     the incident, not a patrol failure;
 *   - `query_error` - the list step's query failed; `runCount` is
 *     `unknown`, never zero. A dead query must never read as a clean
 *     window.
 *
 * `PATROL_STATUS` (the env the workflow's summary step reads) must be
 * derived from the list step's *outcome*, not from its count: the count
 * output and the query state are different facts, and keying the
 * status on the count alone is exactly how a failed query reads as a
 * clean window.
 *
 * An empty or non-numeric count is a broken query result, not a zero —
 * only a well-formed 0 may read as `pass` (the clean window).
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'pass'|'burst'|'query_error'} the status vocabulary
 */
export function patrolStatus(runCount) {
  if (runCount === 0 || runCount === '0') return 'pass'
  if (
    (typeof runCount === 'number' && Number.isFinite(runCount) && runCount > 0) ||
    (/^[1-9][0-9]*$/.test(String(runCount)))
  ) {
    return 'burst'
  }
  return 'query_error'
}

/**
 * The `patrol-summary` mode's structured outcome record: the bounded
 * field set the CLI emits as one `PATROL_SUMMARY: {json}` line plus a
 * $GITHUB_STEP_SUMMARY table when that variable is set. `run_count`
 * stays a string so the literal `unknown` (a failed query) can never be
 * parsed as a clean `0` by anything reading the record numerically.
 *
 * The record carries FIVE windows, because one patrol-summary caller
 * can measure five: the startup_failure burst window (`status` /
 * `run_count`), the run-that-never-starts window
 * (`stuck-queued-count`, the canary's "Check for stuck queued runs"
 * step, issue #7910's wiring), the merged-without-validation
 * window (`merged-fork-unvalidated-count`, the canary's "Check for
 * merged-without-validation runs" step, issue #7929's wiring), the
 * event-caller window (`event-caller-failure-count`, the canary's
 * "Check for event-caller startup failures" step whose wiring issue
 * #8067 tracks, the mode issue #8062 landed), and the push/dispatch
 * window (`push-dispatch-failure-count`, the canary's "Check for
 * push/dispatch startup failures" step, issue #8319's record half).
 * The stuck, unvalidated, event-caller and push/dispatch legs are
 * additive: a record
 * from a caller that passes no stuck, unvalidated, event-caller or
 * push/dispatch inputs (a sibling port, a by-hand
 * run) keeps its exact previous field set except the added legs, which
 * default to the literal `unknown` — never `clean`/`0` — so an absent
 * measurement can never read as a measured clean window, the same
 * polarity rule `run_count`'s `unknown` carries (the console #25737
 * shape).
 *
 * The record's action legs are six for the same reason one window per
 * arm needs its own: `action` names what the patrol workflow's burst
 * arm did (only its steps write `PATROL_ACTION`), and the canary's
 * alarm arms each need their own (`stuck_action`, `unvalidated_action`,
 * `event_caller_action`, `push_dispatch_action` — the first two issue
 * #7932, the event-caller one issue #8067, the push/dispatch one
 * issue #8319, the class the mcp sibling's #1573 review caught on
 * its alert canary and console's #25766 caught on its patrol: a run
 * whose alarm arm filed or commented on a tracker must not record
 * "unknown" for what the run did). All carry the absent-measurement
 * polarity: unset defaults to `unknown`, never `none`, so a caller
 * that binds no action can never read as a measured did-nothing.
 * @param {object} options
 * @param {'pass'|'burst'|'query_error'} options.status - from
 *        {@link patrolStatus}
 * @param {string} options.runCount - the list step's count output, or
 *        the literal "unknown" after a failed query
 * @param {number} [options.lookbackHours]
 * @param {string} [options.action] - what the workflow did about the
 *        burst window ("none", "issue", "comment", "clean_window",
 *        "skipped"); defaults to "unknown"
 * @param {'clean'|'stuck'|'query_error'} [options.stuckStatus] - the
 *        stuck window's verdict; defaults to "unknown" (no stuck
 *        measurement in this record)
 * @param {string} [options.stuckRunCount] - the stuck window's
 *        `run_count` output, or the literal "unknown"; defaults to
 *        "unknown"
 * @param {string} [options.stuckAction] - what the canary's stuck arm
 *        did about the stuck window ("none" for a measured clean
 *        window, "issue" when its alarm branch filed the tracker,
 *        "comment" when it appended to one, "cancel_clean" when the
 *        post-sweep re-measure read the window resolved — accepted
 *        cancels confirmed gone, or terminal residue classified
 *        resolved); defaults to "unknown" (no stuck action bound in
 *        this record)
 * @param {'clean'|'detected'|'query_error'} [options.unvalidatedStatus] -
 *        the merged-without-validation window's verdict; defaults to
 *        "unknown" (no unvalidated measurement in this record)
 * @param {string} [options.unvalidatedRunCount] - the unvalidated
 *        window's `run_count` output, or the literal "unknown";
 *        defaults to "unknown"
 * @param {string} [options.unvalidatedAction] - what the canary's
 *        unvalidated arm did about the unvalidated window ("none" for
 *        a measured clean window, "issue" when its alarm branch filed
 *        the tracker, "comment" when it appended to one); defaults to
 *        "unknown" (no unvalidated action bound in this record)
 * @param {'clean'|'detected'|'query_error'} [options.eventCallerStatus] -
 *        the event-caller window's verdict (issue #8067, the
 *        `event-caller-failure-count` mode's window); defaults to
 *        "unknown" (no event-caller measurement in this record)
 * @param {string} [options.eventCallerRunCount] - the event-caller
 *        window's `run_count` output, or the literal "unknown";
 *        defaults to "unknown"
 * @param {string} [options.eventCallerAction] - what the canary's
 *        event-caller arm did about the event-caller window ("none"
 *        for a measured clean window, "issue" when its alarm branch
 *        filed the tracker, "comment" when it appended to one);
 *        defaults to "unknown" (no event-caller action bound in this
 *        record)
 * @param {'clean'|'detected'|'query_error'} [options.pushDispatchStatus] -
 *        the push/dispatch window's verdict (issue #8319, the
 *        `push-dispatch-failure-count` mode's window); defaults to
 *        "unknown" (no push/dispatch measurement in this record)
 * @param {string} [options.pushDispatchRunCount] - the push/dispatch
 *        window's `run_count` output, or the literal "unknown";
 *        defaults to "unknown"
 * @param {string} [options.pushDispatchAction] - what the canary's
 *        push/dispatch arm did about the push/dispatch window ("none"
 *        for a measured clean window, "issue" when its alarm branch
 *        filed the tracker, "comment" when it appended to one);
 *        defaults to "unknown" (no push/dispatch action bound in
 *        this record)
 * @param {'clean'|'detected'|'query_error'} [options.checkRunStuckStatus] -
 *        the check-run-stuck window's verdict (issue #8329, the
 *        `check-run-stuck-count` mode's window); defaults to
 *        "unknown" (no check-run-stuck measurement in this record)
 * @param {string} [options.checkRunStuckRunCount] - the
 *        check-run-stuck window's `run_count` output, or the literal
 *        "unknown"; defaults to "unknown"
 * @param {string} [options.checkRunStuckAction] - what the canary's
 *        check-run-stuck arm did about the check-run-stuck window
 *        ("none" for a measured clean window, "issue" when its alarm
 *        branch filed the tracker, "comment" when it appended to
 *        one); defaults to "unknown" (no check-run-stuck action
 *        bound in this record)
 * @returns {Record<string, string|number>} the bounded record
 */
export function buildPatrolSummaryRecord({
  status,
  runCount,
  lookbackHours = DEFAULT_LOOKBACK_HOURS,
  action = 'unknown',
  stuckStatus = 'unknown',
  stuckRunCount = 'unknown',
  stuckAction = 'unknown',
  unvalidatedStatus = 'unknown',
  unvalidatedRunCount = 'unknown',
  unvalidatedAction = 'unknown',
  eventCallerStatus = 'unknown',
  eventCallerRunCount = 'unknown',
  eventCallerAction = 'unknown',
  pushDispatchStatus = 'unknown',
  pushDispatchRunCount = 'unknown',
  pushDispatchAction = 'unknown',
  checkRunStuckStatus = 'unknown',
  checkRunStuckRunCount = 'unknown',
  checkRunStuckAction = 'unknown',
} = {}) {
  return {
    level:
      status === 'query_error' ||
      stuckStatus === 'query_error' ||
      unvalidatedStatus === 'query_error' ||
      eventCallerStatus === 'query_error' ||
      pushDispatchStatus === 'query_error' ||
      checkRunStuckStatus === 'query_error'
        ? 'error'
        : 'info',
    status,
    run_count: String(runCount),
    stuck_status: String(stuckStatus),
    stuck_run_count: String(stuckRunCount),
    stuck_action: String(stuckAction),
    unvalidated_status: String(unvalidatedStatus),
    unvalidated_run_count: String(unvalidatedRunCount),
    unvalidated_action: String(unvalidatedAction),
    event_caller_status: String(eventCallerStatus),
    event_caller_run_count: String(eventCallerRunCount),
    event_caller_action: String(eventCallerAction),
    push_dispatch_status: String(pushDispatchStatus),
    push_dispatch_run_count: String(pushDispatchRunCount),
    push_dispatch_action: String(pushDispatchAction),
    check_run_stuck_status: String(checkRunStuckStatus),
    check_run_stuck_run_count: String(checkRunStuckRunCount),
    check_run_stuck_action: String(checkRunStuckAction),
    lookback_hours: lookbackHours,
    action,
  }
}

/**
 * The (label, record key) pairs the patrol's step-summary table
 * renders, in table order. Lives beside the record builder so the
 * in-process table the CLI appends cannot drift from the record.
 * The stuck legs follow the burst legs they shadow, so the table reads
 * burst window first, stuck window second — the same order the
 * canary's steps measure them in; the unvalidated legs follow the
 * stuck ones, the event-caller legs follow those, and the
 * push/dispatch legs follow those, each matching its step's position
 * in the canary. The
 * action rows sit beside the measurements they name (issue #7932):
 * a record field without a row is invisible in the one surface a
 * green run leaves behind.
 */
export const PATROL_SUMMARY_ROWS = [
  ['status', 'Status'],
  ['run_count', 'Runs in window'],
  ['stuck_status', 'Stuck-queued status'],
  ['stuck_run_count', 'Runs stuck queued'],
  ['stuck_action', 'Stuck arm action'],
  ['unvalidated_status', 'Unvalidated-merge status'],
  ['unvalidated_run_count', 'Runs merged unvalidated'],
  ['unvalidated_action', 'Unvalidated arm action'],
  ['event_caller_status', 'Event-caller status'],
  ['event_caller_run_count', 'Event-caller startup failures'],
  ['event_caller_action', 'Event-caller arm action'],
  ['push_dispatch_status', 'Push/dispatch status'],
  ['push_dispatch_run_count', 'Push/dispatch startup failures'],
  ['push_dispatch_action', 'Push/dispatch arm action'],
  ['check_run_stuck_status', 'Check-run-stuck status'],
  ['check_run_stuck_run_count', 'Check-runs stuck in_progress'],
  ['check_run_stuck_action', 'Check-run-stuck arm action'],
  ['lookback_hours', 'Lookback (h)'],
  ['action', 'Action'],
]

/**
 * Renders the resolution-comment body a clean window posts on the
 * still-open burst-tracking issue (the `clean-window-body` mode).
 *
 * The tracker's close condition — "the burst clears **and** a patrol
 * window reports a clean pass" — has no detector for its second half
 * while every post-list step of the patrol workflow is gated on
 * `run_count != '0'`: on a clean window the patrol would go green and
 * silent exactly when the tracker needs its all-clear. This renderer
 * is that all-clear. It does NOT close the issue: ending an incident
 * stays a human act, so a maintainer closes the tracker with this
 * comment as the evidence.
 * @param {object} options
 * @param {string} options.repository - e.g. "kubestellar/docs"
 * @param {number} [options.lookbackHours]
 * @param {string} [options.now] - timestamp line, overridable by tests
 * @param {string} [options.patrolRunUrl] - link to the patrol run,
 *   appended when set
 * @returns {string}
 */
export function renderCleanWindowBody({
  repository,
  lookbackHours = DEFAULT_LOOKBACK_HOURS,
  now = new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC'),
  patrolRunUrl = '',
} = {}) {
  const lines = [
    '## Clean window: pull_request_target startup_failure burst',
    '',
    `The scheduled Actions-API patrol found **zero** \`pull_request_target\` workflow runs that concluded \`startup_failure\` in the last ${lookbackHours} hours.`,
    '',
    '| Detail | Value |',
    '|--------|-------|',
    `| **Repository** | \`${mdEscapeField(repository)}\` |`,
    `| **Clean window reported** | ${now} |`,
  ]
  if (patrolRunUrl) {
    lines.push(`| **Patrol run** | ${patrolRunUrl} |`)
  }
  lines.push(
    '',
    `This is the close condition this issue was waiting on: the tracker stays open until the burst clears **and** a patrol window reports a clean pass, and this run's ${lookbackHours}-hour lookback found no in-class run. Both halves now hold.`,
    '',
    `A maintainer can close this issue with this comment as the evidence (the patrol deliberately does not close it itself, so ending an incident stays a human act). If the burst recurs, the patrol files or comments on this issue again within its next ${lookbackHours}-hour window.`,
    '',
    `Follow the [pull_request_target startup failure runbook](${RUNBOOK_INCIDENT_URL}) for the full close discipline.`,
    '',
    '---',
    '*This comment was automatically created by the startup-failure patrol workflow.*',
  )
  return `${lines.join('\n')}\n`
}

/**
 * Renders the liveness alarm body a canary step posts when the patrol
 * has not run in the window (the `patrol-liveness-count` mode's
 * companion renderer, issue #7883 — the `patrol-canary-body` shape
 * console-kb's landed #4136 and kubestellar-mcp's #1538 carry, Node
 * layout).
 *
 * Single markdown paragraph, matching a plain `gh issue comment
 * --body-file` / `gh issue create --body-file` usage, with the
 * failure-mode wording a schedule-triggered workflow dies of: telling
 * an operator to check a `workflow_run.workflows` list the patrol does
 * not have (the alert-canary class) would send them hunting for a
 * trigger that cannot be the cause. The dedup title the canary step
 * files under is the patrol's own burst-tracker title, so a dead
 * patrol and a detected burst share one open tracker instead of two —
 * but that dedup is the step's, not this renderer's; this renders
 * text only.
 *
 * @param {object} options
 * @param {string} options.repository - e.g. "kubestellar/docs"
 * @param {number} [options.windowHours] - rendered into the body
 * @param {string} [options.canaryRunUrl] - link to the canary run
 *   that detected the stale window, appended when set
 * @param {string} [options.patrolWorkflowFile] - defaults to
 *        PATROL_WORKFLOW_FILE (the test seam for the pin that the
 *        default never silently changes)
 * @returns {string} the paragraph body, newline-terminated
 */
export function renderPatrolLivenessBody({
  repository,
  windowHours = DEFAULT_LIVENESS_WINDOW_HOURS,
  canaryRunUrl = '',
  patrolWorkflowFile = PATROL_WORKFLOW_FILE,
} = {}) {
  const lines = [
    `No run of \`${patrolWorkflowFile}\` in the last ${windowHours}h, so the \`pull_request_target\` \`startup_failure\` burst class is unwatched — the patrol is the only detector for it (a \`workflow_run\`-triggered arm can never observe a \`startup_failure\` source run). It may be disabled (GitHub's 60-day scheduled-workflow inactivity auto-disable, or manually in the Actions UI), have a dropped or renamed \`schedule:\` trigger, or the file itself may have been renamed so the pinned workflow path no longer resolves. A patrol run that merely fails reds its own job; a patrol that never runs produces zero signal, which is exactly what this canary leg exists to catch. Check https://github.com/${repository}/actions/workflows/${patrolWorkflowFile} and see \`runbooks/pr-target-startup-failure.md\` (the liveness section).`,
  ]
  if (canaryRunUrl) {
    lines.push('', `Canary run: ${canaryRunUrl}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * Renders the canary-liveness alarm body the patrol's mirror-observer
 * step posts when the alert canary has not run in the window (the
 * `canary-liveness-count` mode's companion renderer, issue #8300 —
 * the tap #1136 `canary-liveness-body` shape, Node layout).
 *
 * Same single-paragraph `gh issue create --body-file` shape as
 * renderPatrolLivenessBody, naming the four detector windows that go
 * dark together with the canary (the whole point of watching the
 * watcher) and the failure modes a schedule-triggered workflow dies
 * of. The dedup title the patrol step files under is the canary's own
 * tracker title, so a dead canary and a detected window share one
 * tracker — but that dedup is the step's, not this renderer's; this
 * renders text only.
 *
 * @param {object} options
 * @param {string} options.repository - e.g. "kubestellar/docs"
 * @param {number} [options.windowHours] - rendered into the body
 * @param {string} [options.observerRunUrl] - link to the patrol run
 *   that detected the dark canary, appended when set
 * @param {string} [options.canaryWorkflowFile] - defaults to
 *        ALERT_CANARY_WORKFLOW_FILE (the test seam for the pin that
 *        the default never silently changes)
 * @returns {string} the paragraph body, newline-terminated
 */
export function renderCanaryLivenessBody({
  repository,
  windowHours = DEFAULT_LIVENESS_WINDOW_HOURS,
  observerRunUrl = '',
  canaryWorkflowFile = ALERT_CANARY_WORKFLOW_FILE,
} = {}) {
  const lines = [
    `No run of \`${canaryWorkflowFile}\` in the last ${windowHours}h, so every window the alert canary is the sole detector for is unwatched: the startup-failure patrol's own liveness, runs stuck \`queued\` that never start, fork PRs merged without validation, and event-triggered reusable-caller startup failures — four windows that go dark together because a canary that stops triggering completes nothing (no \`workflow_run\` event, no red X, no issue; the last run's green record sits in the Actions log forever). It may be disabled (GitHub's 60-day scheduled-workflow inactivity auto-disable, or manually in the Actions UI), have a dropped or renamed \`schedule:\` trigger, or the file itself may have been renamed so the pinned workflow path no longer resolves. A canary run that merely fails reds its own job; a canary that never runs produces zero signal, which is exactly what this patrol leg exists to catch (the mirror observer — the canary cannot watch itself, a dead canary runs no step). Check https://github.com/${repository}/actions/workflows/${canaryWorkflowFile} and see \`runbooks/pr-target-startup-failure.md\` (the canary's own liveness section).`,
  ]
  if (observerRunUrl) {
    lines.push('', `Patrol run: ${observerRunUrl}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * Renders the maintenance-liveness alarm body the patrol's observer
 * step posts when the agentic maintenance workflow has not run in the
 * window (the `maintenance-liveness-count` mode's companion renderer,
 * issue #8318).
 *
 * Same single-paragraph `gh issue create --body-file` shape as the
 * patrol- and canary-liveness renderers, naming what goes dark with
 * the maintenance workflow: it is the ONLY expiry mechanism for the
 * standing gh-aw failure trackers, so a dead run leaves expired
 * trackers accumulating with nothing red anywhere. The dedup title
 * the patrol step files under is the maintenance workflow's own
 * tracker title, but that dedup is the step's, not this renderer's;
 * this renders text only.
 *
 * @param {object} options
 * @param {string} options.repository - e.g. "kubestellar/docs"
 * @param {number} [options.windowHours] - rendered into the body
 * @param {string} [options.observerRunUrl] - link to the patrol run
 *   that detected the dark maintenance workflow, appended when set
 * @param {string} [options.maintenanceWorkflowFile] - defaults to
 *        AGENTICS_MAINTENANCE_WORKFLOW_FILE (the test seam for the
 *        pin that the default never silently changes)
 * @returns {string} the paragraph body, newline-terminated
 */
export function renderMaintenanceLivenessBody({
  repository,
  windowHours = DEFAULT_LIVENESS_WINDOW_HOURS,
  observerRunUrl = '',
  maintenanceWorkflowFile = AGENTICS_MAINTENANCE_WORKFLOW_FILE,
} = {}) {
  const lines = [
    `No run of \`${maintenanceWorkflowFile}\` in the last ${windowHours}h, so the standing gh-aw failure trackers have lost their only expiry mechanism: this workflow closes expired safe-output trackers on schedule, and while it is dark every tracker whose \`gh-aw-expires\` stamp has passed stays open forever, with each new gh-aw classification adding another - nothing turns red anywhere a responder looks (the workflow carries no \`if: failure()\` step, it is not a \`*.lock.yml\` so the gh-aw monitoring runbooks' audit loops skip it, and no other liveness leg watches it). It may be disabled (GitHub's 60-day scheduled-workflow inactivity auto-disable, or manually in the Actions UI), have a dropped or renamed \`schedule:\` trigger in a regeneration, or the file itself may have been renamed so the pinned workflow path no longer resolves. A maintenance run that merely fails reds its own job; a maintenance workflow that never runs produces zero signal, which is exactly what this patrol leg exists to catch. Check https://github.com/${repository}/actions/workflows/${maintenanceWorkflowFile} and see \`runbooks/pr-target-startup-failure.md\` (the maintenance workflow's own liveness section).`,
  ]
  if (observerRunUrl) {
    lines.push('', `Patrol run: ${observerRunUrl}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * Renders the check-run-stuck alarm body the canary's step posts when
 * the walk finds a check-run stuck `in_progress` on a completed suite
 * (the `check-run-stuck-count` mode's companion renderer, issue
 * #8329): the class statement (a check-run whose `status` never
 * flipped to `completed` while its suite did), the by-hand backstop
 * a responder runs from any checkout, and the maintainer remedy (a
 * re-run of the affected workflow on that head, or any push/rebase
 * to the branch - both mint a fresh check-run).
 *
 * The detected lines are the walk's own TSV rows (one per stuck
 * check-run: `<pr-number>\t<check-run-name>\t<check-run-id>`,
 * rendered as one markdown bullet each), passed by the caller so
 * this renderer stays pure - the same body-from-stdin shape
 * renderPatrolBody uses for the burst tracker.
 *
 * @param {object} options
 * @param {string} options.repository - e.g. "kubestellar/docs"
 * @param {string[]} options.detectedLines - the walk's detected TSV
 *        rows, one bullet per line
 * @param {string} [options.patrolRunUrl] - link to the canary run
 *   that detected the window, appended when set
 * @returns {string} the bullet-list body, newline-terminated
 */
export function renderCheckRunStuckBody({
  repository,
  detectedLines,
  patrolRunUrl = '',
} = {}) {
  const bullets = detectedLines.map((line) => {
    const [prNumber, name, checkRunId] = line.split('\t')
    return `- PR #${prNumber || '?'}: \`${name || '?'}\` (check-run ${checkRunId || '?'}) still reads \`in_progress\` while its check suite is \`completed\` - every check-reading consumer sees this PR as eternally pending on an otherwise green head.`
  })
  const lines = [
    'A check-run is stuck `in_progress` on a run that completed: the platform closed the check suite (and the run, and the job) but never flipped the check-run\'s `status` to `completed`, so the run\'s own green conclusion is invisible to every check-reading consumer - the merge gate, `gh pr checks`, the PR page - while nothing red exists anywhere to alert on. No run-level detector can see this class: every patrol window reads a run\'s `status` or `conclusion` (queued, startup_failure, failure, or the run count), and this run is `completed`/`success` on every one of those fields. Verify by hand from any checkout:',
    '',
    '```bash',
    `gh api "repos/${repository}/commits/HEAD_SHA/check-runs?per_page=100" \\`,
    '  --jq \'.check_runs[] | select(.status != "completed") | "\\(.name) \\(.status) \\(.conclusion // \\"-\\")"\'',
    '```',
    '',
    'A completed run\'s head answering anything here is the class. The remedy is a maintainer re-run of the affected workflow on that head (Actions tab, "Re-run jobs" on the run the check-run names) or any push/rebase to the branch - both mint a fresh check-run; agent tokens cannot re-run CI (the re-run endpoint is refused server-side). The detected check-runs this window:',
    '',
    ...bullets,
  ]
  if (patrolRunUrl) {
    lines.push('', `Canary run: ${patrolRunUrl}`)
  }
  return `${lines.join('\n')}\n`
}

/**
 * Decides whether pagination should continue after a page.
 *
 * The page's raw run count (all `startup_failure` runs the API
 * returned, BEFORE the event filter) is compared against PER_PAGE so a
 * mixed-event full page (startup_failure runs triggered by
 * schedule/push alongside the pull_request_target ones — the expected
 * case during a burst) still pages on; filtering first and comparing
 * against PER_PAGE would read any such full page as partial and stop
 * pagination early, silently re-truncating the window oldest-runs-first
 * (the sibling-repo #846 lesson).
 * @param {number} pageRawCount - total runs in the page
 * @returns {boolean} true when another page should be fetched
 */
export function hasMorePages(pageRawCount) {
  return pageRawCount >= PER_PAGE
}

/**
 * Parses and validates one projected page's id lines for the
 * page-walking count modes (event-caller and push-dispatch): the ids
 * are every non-marker, non-empty line of the projected page, and an
 * id that is not a number is an unparsable page (stub drift or a
 * corrupt response), never a silent undercount - the caller fails
 * loudly with the mode, repo and page named.
 * @param {string} pageOutput - the projected page (markers + id lines)
 * @returns {string[]} the page's id lines
 */
export function parseProjectedIdLines(pageOutput) {
  return pageOutput
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
}

/**
 * Extracts the raw run count from one page's projected output, from
 * RUNS_JQ's `# page_runs <n>` marker (the page is no longer a JSON
 * body the CLI parses, so the count travels as the marker line). The
 * marker may sit on any line: RUNS_JQ also emits the `# window_total`
 * marker ahead of it on pages whose response carries total_count, so a
 * first-line-only read would misparse every such page as markerless.
 * @param {string} pageTsv - the projected page (markers + run lines)
 * @returns {number} 0 when no marker line is present (a malformed page
 *   reads as partial, so pagination stops rather than loops)
 */
export function pageRunCount(pageTsv) {
  if (typeof pageTsv !== 'string') return 0
  for (const line of pageTsv.split('\n')) {
    if (line.startsWith(PAGE_RUNS_PREFIX)) {
      const n = Number(line.slice(PAGE_RUNS_PREFIX.length))
      return Number.isFinite(n) ? n : 0
    }
  }
  return 0
}

/**
 * Extracts the window total from one page's projected output, when the
 * page carries the `# window_total <n>` marker (the API's
 * server-computed total_count for the same window query). Unlike
 * pageRunCount, the marker is NOT required to be the first line: the
 * projection emits it before the page_runs marker, but the contract
 * only needs the line to be present somewhere in the page (the walk
 * overwrites the captured value per page, so a repeated total on later
 * pages is idempotent and a missing total on later pages - once
 * captured, never unset - does not lose the first page's value).
 *
 * A non-numeric marker reads as absent (returns null) rather than
 * crashing the comparison: a corrupt response or stub drift falls into
 * the unverified-capped branch of the CLI's cap check, never a
 * silent pass and never a thrown error mid-diagnostic.
 * @param {string} pageTsv - the projected page (markers + run lines)
 * @returns {number|null} the window total, or null when the page
 *   carries no numeric window-total marker
 */
export function pageWindowTotal(pageTsv) {
  if (typeof pageTsv !== 'string') return null
  for (const line of pageTsv.split('\n')) {
    if (line.startsWith(WINDOW_TOTAL_PREFIX)) {
      const n = Number(line.slice(WINDOW_TOTAL_PREFIX.length))
      return Number.isFinite(n) ? n : null
    }
  }
  return null
}

/**
 * Strips the pagination marker lines from projected page output,
 * leaving only the run TSV lines (markers are pagination bookkeeping
 * between fetchPage and the window filter, never part of the
 * list-runs contract or the patrol-body pipe). Strips BOTH markers -
 * page_runs and window_total - for the same reason: the window total
 * is cap-check bookkeeping the stdout contract cannot carry.
 *
 * Line-oriented like renderRunTsv: non-empty output keeps its trailing
 * newline, so the list-runs contract (one newline-terminated TSV line
 * per run) holds when every marker is stripped from a page whose only
 * runs are gone.
 * @param {string} pageTsv
 * @returns {string}
 */
export function stripPageMarkers(pageTsv) {
  if (typeof pageTsv !== 'string' || pageTsv === '') return ''
  const kept = pageTsv
    .split('\n')
    .filter(
      (line) =>
        line !== '' &&
        !line.startsWith(PAGE_RUNS_PREFIX) &&
        !line.startsWith(WINDOW_TOTAL_PREFIX),
    )
  return kept.length === 0 ? '' : kept.join('\n') + '\n'
}

/**
 * The `select-tracker` mode (issue #7860, the accepted
 * console-marketplace#1245 class, this repository's instance): the
 * search-then-reduce dedup selection the startup-failure-patrol
 * workflow pastes inline at two sites (the `Check for existing open
 * burst issue` step and the `Comment clean window on open burst issue`
 * step, both landed 2026-12-09 with the workflow half #7857) —
 * extracted once so the copies cannot drift again. The class has fired
 * in three sibling repositories (homebrew-tap's #577/#912 lineage,
 * console-marketplace #1244: four copies drifted between the two
 * commits of one PR, which prompted the #1245 ruling this port
 * applies; console #25598: five copies across four workflows, the
 * mode + gate landed there as #25601).
 *
 * The extraction also closes a gap the inline copies leave open: they
 * reduce to the oldest match but emit no multi-match warning, and a
 * failed jq/gh read can surface as empty `EXISTING` — read as
 * no-open-issue — rather than a failure. The mode keeps the title out
 * of every shell string via `env.TITLE` (the form console's landed
 * #25601 uses for the same query: gh's embedded jq reads it from the
 * gh process environment, and a title carrying quotes or backticks
 * cannot break out) and adds the missing arms.
 */

/**
 * The `--jq` projection for the dedup-selection query: reduces the
 * exact-title matches to ONE number — the lowest, i.e. the oldest open
 * tracker — because a same-titled pair reaching a comment/close step
 * breaks that step's single-issue assumption (the sibling-repo flap
 * lesson, console-marketplace #1192/#1238). A multi-match is an
 * observable state, not a dedup error, so the jq emits a
 * `[number, warning]` pair whose warning names every match; a single
 * match emits `[number]`; no match emits `[]`.
 *
 * The title rides the environment (`env.TITLE`, not inline
 * interpolation and not a jq `--arg` flag): gh's `--jq` runs the
 * program inside gh itself, which (unlike the standalone jq binary
 * the inline block piped to) rejects `--arg` outright, so the ONLY
 * variable-binding forms its embedded jq accepts are `env.VAR` reads
 * from the gh process environment - the shape console's landed #25601
 * proved live. The CLI exports TITLE to the child for exactly this
 * read, so a title carrying quotes or backticks never reaches a shell
 * string.
 */
export const SELECT_JQ = `[.[] | select(.title == env.TITLE) | .number]
  | if length > 1 then [
      (sort | .[0]),
      ("::warning::title dedup matched " + (length | tostring)
        + " open issues (" + (sort | map(tostring) | join(", "))
        + "); acting on the oldest only")
    ]
  elif length == 1 then [ .[0] ]
  else []
  end`

/**
 * Parses the SELECT_JQ result into the selected number and the
 * multi-match warning.
 *
 * The gh CLI applies the --jq filter before stdout reaches the mode,
 * so what arrives here is the jq's OUTPUT: a JSON array —
 * `[number]`, `[number, "warning text"]`, or `[]` — printed by gh as
 * compact JSON. Only numbers are accepted as the selected element
 * (SELECT_JQ maps `.number`, which the API always returns as a JSON
 * number); any other shape reads as unparseable so the CLI can fail
 * the mode loudly — a corrupt dedup must never read as
 * no-open-issue, the same contract a failed query carries.
 * @param {string} output - gh's stdout after applying SELECT_JQ
 * @returns {{number: string|null, warning: string|null}}
 */
export function parseSelectResult(output) {
  let parsed
  try {
    parsed = JSON.parse(output)
  } catch {
    return { number: null, warning: null }
  }
  if (!Array.isArray(parsed)) {
    return { number: null, warning: null }
  }
  if (parsed.length === 0) {
    // `[]` is the SELECT_JQ no-match shape: a KNOWN result (no open
    // tracker), not an error - empty stdout, exit 0.
    return { number: '', warning: null }
  }
  if (parsed.length === 1 && typeof parsed[0] === 'number') {
    return { number: String(parsed[0]), warning: null }
  }
  if (
    parsed.length === 2 &&
    typeof parsed[0] === 'number' &&
    typeof parsed[1] === 'string'
  ) {
    return { number: String(parsed[0]), warning: parsed[1] }
  }
  return { number: null, warning: null }
}

/**
 * Builds the `gh issue list` argv for the dedup-selection query (the
 * exact shape the two workflow sites pasted inline, minus the jq
 * `--arg` pair the inline block's external jq accepted but gh's
 * embedded `--jq` filter does not - the title reaches the program
 * through `env.TITLE` instead, which the caller must export to the
 * child). The argv is returned unexecuted because the CLI owns
 * process spawning (and its GH override for tests).
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {string} title - the exact issue title to dedup against
 * @returns {string[]} the gh argv, excluding argv[0]
 */
export function buildSelectArgv(repository, title) {
  return [
    'issue', 'list',
    '--repo', repository,
    '--state', 'open',
    '--search', `in:title "${title}"`,
    '--json', 'number,title',
    '--jq', SELECT_JQ,
  ]
}
