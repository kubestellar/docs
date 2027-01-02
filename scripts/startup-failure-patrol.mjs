#!/usr/bin/env node
/**
 * CLI entry point for the Actions-API `startup_failure` patrol (issue
 * #7846, the script half; the workflow half is the folded spec on that
 * issue, waiting for a workflows-capable lane). The pure half lives in
 * scripts/lib/startup-failure-patrol.mjs; this file holds the process
 * plumbing, mirroring the lib-plus-thin-CLI convention
 * scripts/generate-acmm-history.mjs established for the ACMM generator.
 *
 * Modes:
 *   node scripts/startup-failure-patrol.mjs list-runs
 *     Queries the Actions API for runs concluded `startup_failure`,
 *     filters to the burst class (event `pull_request_target`, applied
 *     server-side by the --jq projection), the last LOOKBACK_HOURS
 *     hours (default 26), and runs created after the repository
 *     Actions policy allowing `pull_request_target` was created (the
 *     burst cutoff: the earliest active enabling policy's created_at
 *     from repos/<owner>/<repo>/actions/policies, falling back to the
 *     POLICY_CUTOFF override and then a recorded activation instant,
 *     so a resolved burst's pre-fix history can never count as
 *     current evidence and re-file a settled issue - the 2026-12-10
 *     re-filing of five repositories, the console #25668 canonical
 *     fix ported), and prints one TSV line per run:
 *     <run-id>\t<workflow-name>\t<created-at>\t<branch>.
 *     Prints nothing (exit 0) when the window is clean. Exits 1 on a
 *     failed query so a dead patrol never reports a false all-clear.
 *   node scripts/startup-failure-patrol.mjs patrol-body
 *     Renders the markdown body for the burst issue/comment from the
 *     TSV on stdin (the output of list-runs).
 *   node scripts/startup-failure-patrol.mjs clean-window-body
 *     Renders the resolution-comment body a clean window (run_count 0)
 *     posts on the still-open burst-tracking issue: the tracker's
 *     close condition ("the burst clears and a patrol window reports
 *     a clean pass") has no detector for its second half while every
 *     post-list workflow step is gated on run_count != '0'. Does NOT
 *     close the issue - ending an incident stays a human act.
 *   node scripts/startup-failure-patrol.mjs patrol-summary
 *     Emits the single-line structured outcome record
 *     `PATROL_SUMMARY: {status,run_count,stuck_status,
 *     stuck_run_count,stuck_action,unvalidated_status,
 *     unvalidated_run_count,unvalidated_action,event_caller_status,
 *     event_caller_run_count,event_caller_action,push_dispatch_status,
 *     push_dispatch_run_count,push_dispatch_action,
 *     check_run_stuck_status,check_run_stuck_run_count,
 *     check_run_stuck_action,
 *     lookback_hours,action}`, plus the
 *     $GITHUB_STEP_SUMMARY table when that variable is set.
 *     Meant for the workflow's final `if: always()` step so the record
 *     appears on every exit path: the patrol is the only detector for
 *     its class, so its own outcome record is the one place a
 *     silently skipped or failing patrol would otherwise leave nothing
 *     grep-able behind. The record's stuck legs (issue #7918, the
 *     console #25737 shape) carry the run-that-never-starts window a
 *     canary run measures in sequence with the burst window, and its
 *     unvalidated legs (issue #7929) carry the merged-without-
 *     validation window: both pairs
 *     default to the literal "unknown" when their env vars are
 *     unbound, never "clean"/"0", so an absent
 *     measurement cannot read as a measured clean window.
 *   node scripts/startup-failure-patrol.mjs select-tracker
 *     The dedup-selection leg (issue #7860, the accepted
 *     console-marketplace#1245 class, this repository's instance):
 *     the search-then-reduce block the patrol workflow pasted inline
 *     at two sites (its burst-check step and its clean-window step),
 *     extracted once so the copies cannot drift again - the class
 *     already fired in three sibling repositories. Reads TITLE
 *     (required) and REPOSITORY, runs the gh issue list query with
 *     the reduce-to-one jq (a multi-match reduces to the OLDEST open
 *     tracker and warns on stderr naming every match), and prints
 *     ONLY the selected issue number on stdout - empty stdout with
 *     exit 0 when no open issue carries the title, so every caller
 *     collapses to one invocation plus its own exists/issue_number
 *     handling. A failed or unparseable query is fatal (exit 1): a
 *     dead dedup must never read as no-open-issue.
 *   node scripts/startup-failure-patrol.mjs patrol-liveness-count
 *     The liveness observer for the patrol itself (issue #7883, the
 *     docs port of the landed sibling modes kubestellar-mcp's
 *     patrol-liveness-count #1536 and console-kb's
 *     patrol-canary-run-count #4136 carry): counts the PATROL
 *     WORKFLOW'S OWN runs over a server-side window. Every other mode
 *     in this file runs only when the patrol runs, so none of them
 *     can observe the patrol's absence - and a patrol that never
 *     runs (GitHub's 60-day scheduled-workflow inactivity
 *     auto-disable, a dropped or renamed `schedule:` block, a manual
 *     disable in the Actions UI, a renamed file leaving the pinned
 *     workflow path dead) re-opens the exact blindness the patrol
 *     was created to close, silently. Prints one `run_count=<N>`
 *     line where N is the Actions API's server-computed total_count
 *     for the window (per_page=1: a fetched-page count is capped by
 *     whatever limit fetched it, so the exact total must come from
 *     the API, not a page). Zero runs is the DETECTED state and still
 *     exits 0: the alarm branch (filing the liveness issue) belongs
 *     to the canary caller, not this mode. A failed or unparsable
 *     query exits 1 with no count line, so a dead query can never
 *     read as a clean or a stale window.
 *   node scripts/startup-failure-patrol.mjs patrol-liveness-body
 *     Renders the alarm body the canary step posts when the patrol
 *     has not run in the window (the sibling patrol-canary-body
 *     shape): the unwatched-class statement, the failure modes a
 *     schedule-triggered workflow dies of, the workflow's Actions
 *     URL, and the runbook's liveness section.
 *   node scripts/startup-failure-patrol.mjs canary-liveness-count
 *     The mirror-observer liveness count for the alert canary itself
 *     (issue #8300, the tap #1136 class; the workflow half's tracker
 *     of record, re-filed after #8154 closed via PR #8155's closing
 *     keyword while the step stayed unlanded): counts the CANARY
 *     WORKFLOW'S OWN runs over a server-side window, the same query
 *     patrol-liveness-count applies to the patrol but pointed at
 *     alert-canary.yml. The canary is the sole detector for the
 *     patrol-liveness, stuck-queued, unvalidated-merge and
 *     event-caller windows, and a canary that never runs completes
 *     nothing (no workflow_run event, no red X, no issue), so only a
 *     mirror observer in another workflow can see its absence — the
 *     canary cannot watch itself. Prints one `run_count=<N>` line
 *     (the Actions API's server-computed total_count, per_page=1).
 *     Zero runs is the DETECTED state and still exits 0: the alarm
 *     branch (filing the liveness issue) belongs to the patrol
 *     caller, not this mode. A failed or unparsable query exits 1
 *     with no count line, so a dead query can never read as a clean
 *     or a stale window.
 *   node scripts/startup-failure-patrol.mjs canary-liveness-body
 *     Renders the alarm body the patrol's mirror-observer step posts
 *     when the canary has not run in the window (the tap #1136
 *     canary-liveness-body shape): the four-windows-dark statement
 *     naming every window the canary is the sole detector for, the
 *     failure modes a schedule-triggered workflow dies of, the
 *     canary's Actions URL, and the runbook's canary-liveness
 *     section.
 *   node scripts/startup-failure-patrol.mjs maintenance-liveness-count
 *     The liveness observer for the gh-aw generated agentic
 *     maintenance workflow (issue #8318, the operations finding):
 *     counts the MAINTENANCE WORKFLOW'S OWN runs over a server-side
 *     window, the same query patrol-liveness-count applies to the
 *     patrol but pointed at agentics-maintenance.yml. That workflow
 *     is the only expiry mechanism for the standing gh-aw failure
 *     trackers, and it is the one scheduled workflow in the
 *     repository whose own failure or silence produces no signal
 *     anywhere (no `if: failure()` step, not a `*.lock.yml` so the
 *     gh-aw monitoring runbooks' audit loops skip it, no liveness
 *     leg) - a dead run leaves expired trackers accumulating with
 *     nothing red anywhere a responder looks. Prints one
 *     `run_count=<N>` line (the Actions API's server-computed
 *     total_count, per_page=1). Zero runs is the DETECTED state and
 *     still exits 0: the alarm branch (filing the liveness issue)
 *     belongs to the patrol caller, not this mode. A failed or
 *     unparsable query exits 1 with no count line, so a dead query
 *     can never read as a clean or a stale window.
 *   node scripts/startup-failure-patrol.mjs maintenance-liveness-body
 *     Renders the alarm body the patrol's observer step posts when
 *     the agentic maintenance workflow has not run in the window
 *     (issue #8318): the trackers-never-expire statement, the
 *     failure modes a schedule-triggered workflow dies of, the
 *     maintenance workflow's Actions URL, and the runbook's
 *     maintenance-liveness section.
 *   node scripts/startup-failure-patrol.mjs stuck-queued-count
 *     The stuck-run observer (issue #7904, the run-that-never-starts
 *     class, the port of kubestellar-mcp's stuck-queued-count #1552):
 *     counts the repository's workflow runs that are STILL `queued`
 *     older than a threshold. No existing detector can see this class
 *     - the canary reads the patrol's own run count, list-runs
 *     queries runs that CONCLUDED `startup_failure`, and every other
 *     mode runs only when the patrol runs - a run that never starts
 *     has no conclusion, no jobs and no events, so it sits invisible
 *     in the Actions tab forever while a PR-gating workflow stuck
 *     this way would block its merge with a pending check no gate
 *     can red. The live instances: 27 runs in this repository,
 *     oldest created 2026-05-12, all with zero jobs ever created.
 *     Queries `repos/<repo>/actions/runs?status=queued&created=*..<before>`
 *     (the server-side window excludes legitimately-queued young
 *     runs: this repository's queue latency is ~0s, so
 *     STUCK_THRESHOLD_HOURS defaults to 6, far above any legitimate
 *     delay) and prints one `run_count=<N>` line where N is the API's
 *     server-computed total_count (per_page=1, the same exact-total
 *     mechanism patrol-liveness-count uses). A non-zero count is the
 *     DETECTED state and still exits 0: the alarm branch (filing the
 *     stuck-run issue) belongs to the caller. A failed or unparsable
 *     query exits 1 with no count line, so a dead query can never
 *     read as a clean window.
 *   node scripts/startup-failure-patrol.mjs stuck-queued-residue-count
 *     The post-sweep re-measure (issue #7947, the console #25807
 *     port): the sweep's cancel POST is asynchronous, and for runs
 *     that never started (zero jobs) the queued->cancelled transition
 *     can take arbitrarily long or never complete - #7948's terminal
 *     residue still reads status=queued forever, so a re-measure
 *     that trusts the list endpoint's status field re-reads the
 *     pre-transition state by construction and files a daily tracker
 *     with no end state. This mode reads the SAME server-side window
 *     as stuck-queued-count and stuck-queued-cancel but classifies
 *     each run by the sweep's own convergent semantics: a run with
 *     zero jobs whose cancel endpoint answers 409 (a refusal the
 *     server still lists queued) or 404 (gone) is resolved residue;
 *     a run with jobs (a runner-capacity wait), a live cancel path,
 *     or any query failure counts as remaining. Prints
 *     `run_count=<N>` plus `status=clean|stuck|query_error`, exits 0
 *     whether N is zero or non-zero (the alarm branch belongs to the
 *     caller), and exits 1 on a dead list query so a dead re-measure
 *     can never read as a resolved window.
 *   node scripts/startup-failure-patrol.mjs merged-fork-unvalidated-count
 *     The merged-without-validation observer (issue #7929): counts
 *     the repository's `pull_request` runs that concluded `failure`
 *     with ZERO jobs - the record a fork PR leaves when prow's tide
 *     merges it while its GitHub Actions workflows were never
 *     approved (the runs never start; GitHub flips them to `failure`
 *     at merge time with total_count: 0 from the jobs endpoint and
 *     404 logs). No existing detector can see this class: list-runs
 *     queries `startup_failure` (these are `failure`),
 *     stuck-queued-count queries runs still `queued` (these
 *     concluded), and a `workflow_run`-triggered arm can never
 *     observe a run that never started. The live instances (docs
 *     #7909: 5 runs, #7917: 7 runs, both merged 2026-12-11/12 while
 *     carrying `needs-ok-to-test`; sibling repos carry four more).
 *     Queries `repos/<repo>/actions/runs?status=failure&event=pull_request&created=<since>..*`
 *     page-wise, then one `repos/<repo>/actions/runs/<id>/jobs`
 *     total_count per candidate, then - for each zero-job candidate
 *     only - `repos/<repo>/commits/<head_sha>/pulls` to check the run
 *     sits at its PR's final head (issue #7953): a zero-job failure at
 *     a superseded pre-approval head, or on a PR that closed unmerged,
 *     does not count, while a failed, unparsable, or ambiguous pulls
 *     lookup counts the run (a dead lookup never reads as excluded).
 *     An empty commits-pulls answer - the fork-PR head shape, where
 *     that endpoint returns `[]` - falls back to
 *     `repos/<repo>/pulls?head=<owner>:<branch>&state=all` built from
 *     the candidate's projected `head_repository`/`head_branch`, and
 *     the same single-PR classification applies to its answer.
 *     Prints `run_count=<N>` plus
 *     `status=clean|detected|query_error`. A non-zero count is the
 *     DETECTED state and still exits 0: the alarm branch (filing the
 *     unvalidated-merge issue) belongs to the caller. A failed or
 *     unparsable candidates or jobs query exits 1 with no count line,
 *     so a dead query can never read as a clean window.
 *   node scripts/startup-failure-patrol.mjs event-caller-failure-count
 *     The event-triggered reusable-caller observer (issue #8062, the
 *     docs port of the org-wide class console-kb #4311, console
 *     #26039, kubestellar-mcp #1712 and homebrew-tap #1108 carry):
 *     counts the eight event-triggered workflows that delegate their
 *     entire job body to a kubestellar/infra reusable at a pinned
 *     SHA (add-help-wanted, ai-fix, assignment-helper,
 *     copilot-automation, copilot-dco, feedback, greetings,
 *     label-helper - the watch table
 *     EVENT_CALLER_WATCH_TABLE, verified against /actions/workflows;
 *     the two dual-trigger members, ai-fix and greetings, are in
 *     the table for their `issues`-event runs, which the burst
 *     projection's event-scoped select drops - the #8092 widening;
 *     copilot-automation is in it for its dispatched runs, whose
 *     `workflow_dispatch` event the same select drops - the #8319
 *     dispatch-member widening)
 *     whose runs concluded `startup_failure` in the
 *     EVENT_CALLER_WINDOW_HOURS window (default 26). No existing
 *     detector can see this class: the patrol's list-runs filters to
 *     the `pull_request_target` burst event server-side by design,
 *     the canary's liveness window counts the patrol's own runs, the
 *     stuck-queued window holds runs that never concluded, the
 *     unvalidated window reads plain-`failure` `pull_request` runs,
 *     and a `workflow_run`-triggered arm can never observe a
 *     `startup_failure` source at all (console-kb#3980). The class
 *     has three confirmed real-world instances here (54 runs, no
 *     tracker ever filed for any of them): the
 *     2026-06-26T07:30:11Z..2026-06-28T01:16:10Z stale-pin window
 *     (28 label-helper + 3 feedback runs, 41.8 hours, the #6171
 *     class on files #6171 never named), the 21 Greetings
 *     `issues`-event `startup_failure` runs spanning 151.9 hours in
 *     the same June-July #6171 window (the #8092 widening's own
 *     instance, zero of which the five-member table the mode
 *     shipped with counted), and the
 *     2026-12-07T19:31:39Z/19:32:13Z assignment-helper tail. Queries
 *     the repository-wide runs endpoint with status=startup_failure
 *     and a server-side `created=<since>..<until>` window (BOTH
 *     bounds server-side: an open-ended page serves the repository's
 *     newest matching runs, so a historical by-hand run would page
 *     through every newer run first and count zero watched names),
 *     with the watch-table name filter riding the --jq projection
 *     (the RUNS_JQ split, one filter over), pages on each page's RAW
 *     count (a full mixed page is the incident shape), stops on the
 *     first partial page, and fails LOUDLY on a page-cap-exhausted
 *     walk (a truncated window must never read as a clean one - the
 *     tap #905 contract). Prints `run_count=<N>` plus
 *     `status=<clean|detected|query_error>`; a non-zero count is the
 *     DETECTED state and still exits 0 (the alarm branch belongs to
 *     the caller); a failed or unparsable query or a malformed
 *     EVENT_CALLER_WINDOW_HOURS exits 1 with no count line, so a
 *     dead query can never read as a clean window. The workflow half
 *     (the canary's "Check for event-caller startup failures" step
 *     plus the `EVENT_CALLER_*` legs in the `patrol-summary` record,
 *     issue #8067) is landed in `.github/workflows/alert-canary.yml`;
 *     the runbook's section is its spec home.
 *   node scripts/startup-failure-patrol.mjs push-dispatch-failure-count
 *     The push/dispatch observer (issue #8319, the docs port of the
 *     homebrew-tap #1294 class's landed mode, PR #1295): counts the
 *     repository's runs that concluded `startup_failure` from a
 *     `push` event on main (or a `workflow_dispatch`) in the
 *     PUSH_DISPATCH_WINDOW_HOURS window (default 26). No existing
 *     detector can see this class: the burst projection selects
 *     `pull_request_target` only (RUNS_JQ's event-scoped select
 *     drops a push run before any alarm branch sees it), the
 *     event-caller walk filters to the watch table's eight names (a
 *     push-triggered workflow like OpenSSF Scorecard is not a
 *     member), and a `workflow_run`-triggered arm can never observe
 *     a `startup_failure` source at all (console-kb#3980). The
 *     recorded instance: 37 OpenSSF Scorecard push-event
 *     `startup_failure` runs on main between 2026-06-24T19:28:10Z
 *     and 2026-06-27T22:27:24Z (every one zero-job, the #6076
 *     permissions reshape re-firing on every push to main for 3
 *     days, closed only by the unrelated #6120 workflow sync), plus
 *     the narrower dispatch member - copilot-automation.yml's
 *     `workflow_dispatch` trigger sat in the same blind spot by
 *     construction until the #8319 dispatch-member widening put
 *     the file in EVENT_CALLER_WATCH_TABLE (zero dispatched runs
 *     exist on record today, so that member is preventive). This arm and the burst projection
 *     own nearly disjoint slices of the `startup_failure` space
 *     (push/dispatch here, pull_request_target there; a dispatched
 *     `copilot-automation` or `ai-fix` run is counted by BOTH this
 *     arm and the event-caller walk - the two overlapping classes),
 *     so the two counts can nearly never double-count one run. Queries the repository-wide runs
 *     endpoint with status=startup_failure and a server-side
 *     `created=<since>..<until>` window (BOTH bounds server-side),
 *     with the event filter riding the --jq projection, pages on
 *     each page's RAW count, stops on the first partial page, and
 *     fails LOUDLY on a page-cap-exhausted walk (the tap #905
 *     contract). Prints `run_count=<N>` plus
 *     `status=<clean|detected|query_error>`; a non-zero count is
 *     the DETECTED state and still exits 0 (the alarm branch
 *     belongs to the caller); a failed or unparsable query or a
 *     malformed PUSH_DISPATCH_WINDOW_HOURS exits 1 with no count
 *     line, so a dead query can never read as a clean window. The
 *     workflow half (the canary's "Check for push/dispatch startup
 *     failures" step plus the `PUSH_DISPATCH_*` legs in the
 *     `patrol-summary` record, issue #8319's record half) is landed
 *     in `.github/workflows/alert-canary.yml`
 *     beside the event-caller step; the runbook's section is its
 *     spec home.
 *   node scripts/startup-failure-patrol.mjs check-run-stuck-count
 *     The check-run-stuck observer (issue #8329, the
 *     check-run-stuck-in_progress-on-a-completed-suite class):
 *     counts the open PR heads' check-runs whose `status` is not
 *     `completed` while their check suite IS `completed`. The live
 *     instance (PR #8322's head b9f62af): the actionlint run
 *     53226282478 completed `success` at 2027-01-02T00:58:33Z, its
 *     job 164828576086 `success` with every step completed, its
 *     check suite 143981555848 `completed`/`success` - while the
 *     check-run itself still read `in_progress` with `conclusion:
 *     success` and `completed_at` set, a platform-side transition
 *     failure that left the PR reading eternally pending to every
 *     check-reading consumer (the hive automerge sweep, `gh pr
 *     checks`, the PR page) for 11+ hours with nothing red anywhere.
 *     No existing detector can see this class: every patrol window
 *     reads a RUN's status or conclusion (queued, startup_failure,
 *     failure, or the run count), and this run is `completed`/
 *     `success` on all of them; a `workflow_run` arm fires on the
 *     run's completion events, which completed normally. The window
 *     is the open PR heads (the impact surface a merge gate reads):
 *     a three-stage query (the `repos/<repo>/pulls?state=open` head
 *     walk, then one `commits/<sha>/check-runs` page per head
 *     projected to its NON-completed check-runs, then one
 *     `check-suites/<id>` status read per non-completed check-run -
 *     a check-run counts only when its suite reads `completed`),
 *     bounded at CHECK_RUN_STUCK_MAX_PAGES head pages. Prints
 *     `run_count=<N>` plus `status=<clean|detected|query_error>` and
 *     one `detected=<pr>\t<name>\t<check-run-id>` TSV line per
 *     counted check-run; a non-zero count is the DETECTED state and
 *     still exits 0 (the alarm branch belongs to the caller); a
 *     failed or unparsable heads or check-runs query, or a
 *     cap-exhausted head walk, exits 1 with no count line, so a dead
 *     query can never read as a clean window (a dead suite lookup
 *     instead counts the check-run, the dead-lookup-never-excludes
 *     polarity the unvalidated mode's pulls stage carries).
 *   node scripts/startup-failure-patrol.mjs check-run-stuck-body
 *     Renders the alarm body the canary's step posts when the walk
 *     finds a stuck check-run (issue #8329): reads the count mode's
 *     stdout (the `detected=` TSV lines) on stdin and renders the
 *     class statement, the by-hand backstop query, and the
 *     maintainer remedy (a re-run of the affected workflow on that
 *     head, or any push/rebase - both mint a fresh check-run; agent
 *     tokens cannot re-run CI).
 *   node scripts/startup-failure-patrol.mjs file-alarm
 *     The alarm-filing leg (the tap #1084 class, this repository's
 *     instance): the `if [ -n "$EXISTING" ]; then gh issue comment
 *     ... else gh label create ... gh issue create ... fi` decision
 *     pasted inline at eleven sites across three alarm workflows
 *     (netlify-error-reporter.yml x3, healthz-monitor.yml x1,
 *     alert-canary.yml x4, plus startup-failure-patrol.yml's split
 *     label/issue steps and its canary-liveness and
 *     maintenance-liveness alarm blocks - the five drifted
 *     inline-copy pairs the check_workflow_inline_drift gate
 *     reports warning-only), where
 *     every OTHER half of the same detector contract (dedup
 *     selection, body render, outcome record) is already a tested
 *     mode of this script. This mode is the tap's
 *     scripts/notify-modes/file-alarm.sh contract ported into this
 *     repository's CLI: runs the select-tracker dedup (failed query
 *     is fatal - a dead dedup must never read as no-open-issue),
 *     then either comments on the selected tracker or ensures the
 *     alarm label exists and files a new issue. Prints
 *     `action=comment` or `action=issue` on stdout AHEAD of the gh
 *     call it names (the #7932 write-ahead rule, so a caller's
 *     $GITHUB_OUTPUT write survives the gh failure), plus
 *     `issue_number=<N>` on the comment branch. Exits 0 after a
 *     successful filing either way - the alarm polarity (exit 1
 *     after filing) belongs to the calling step, exactly as it does
 *     for the inline blocks it replaces.
 *
 * Required env vars (mirroring the alert workflow's context):
 *   REPOSITORY      - e.g. "kubestellar/docs"
 *   PATROL_STATUS   - patrol-summary only: "pass" (query succeeded,
 *                     zero runs - a clean window), "burst" (query
 *                     succeeded, one or more runs - the patrol
 *                     detected its class; the record marks the
 *                     incident, not a patrol failure), or
 *                     "query_error" (the list step's query failed)
 *   RUN_COUNT       - patrol-summary only: the list step's run_count
 *                     output, or the literal "unknown" after a failed
 *                     query so the record can never be read as a
 *                     clean zero
 * Optional:
 *   LOOKBACK_HOURS  - lookback window (default 26)
 *   NOW             - override the clock for the window and the
 *                     timestamp line (used by tests)
 *   PATROL_RUN_URL  - link to the patrol run, appended to the body
 *   PATROL_ACTION   - patrol-summary only: what the workflow did
 *                     about the window ("none", "issue", "comment",
 *                     "clean_window", "skipped"); defaults to
 *                     "unknown". Guarded by PATROL_ACTION_VOCABULARY
 *                     and by status/action coherence (issue #7973):
 *                     a bound value outside the vocabulary exits 1
 *                     before any emission; a "pass" status requires
 *                     none/clean_window/unknown, a "burst" status
 *                     requires a filing word (never none - the
 *                     invisible-filing shape), a "query_error"
 *                     status requires the literal unknown, and an
 *                     unknown action keeps every status (the one-
 *                     sided rule, so a caller that binds no leg is
 *                     never refused - the canary binds this leg since
 *                     issue #8022, its PATROL_ACTION falling back to
 *                     "unknown" only on a dead query)
 *   STUCK_STATUS    - patrol-summary only: the stuck-queued window's
 *                     verdict from the canary's "Check for stuck
 *                     queued runs" step (#7910's wiring, issue #7918's
 *                     legs): "clean" / "stuck" / "query_error".
 *                     Optional - an unbound or empty value reads as
 *                     the literal "unknown", never "clean", so an
 *                     absent measurement cannot read as a measured
 *                     clean window. A bound value outside the
 *                     vocabulary exits 1 before any emission.
 *   STUCK_RUN_COUNT - patrol-summary only: the stuck window's
 *                     run_count output, cross-checked against
 *                     STUCK_STATUS (clean pairs with 0, stuck with a
 *                     positive integer, query_error with the literal
 *                     "unknown"); defaults to "unknown"
 *   STUCK_ACTION    - patrol-summary only: what the canary's stuck
 *                     step did about the stuck window ("none" for a
 *                     measured clean window, "issue" when its alarm
 *                     branch filed the tracker, "comment" when it
 *                     appended to one, "cancel_clean" when the
 *                     post-sweep re-measure read the window
 *                     resolved - accepted cancels confirmed gone, or
 *                     terminal residue classified resolved - issue
 *                     #7932, the mcp #1573 / console #25766 class:
 *                     a run whose stuck arm filed a tracker must not
 *                     record "unknown" for what it did). Optional:
 *                     unset means no stuck action was bound in this
 *                     run's wiring, and the record carries "unknown"
 *                     - never "none", the same absent-measurement
 *                     polarity the other stuck legs carry. A bound
 *                     value outside the vocabulary exits 1 before
 *                     any emission.
 *   UNVALIDATED_STATUS - patrol-summary only: the merged-without-
 *                     validation window's verdict from the canary's
 *                     "Check for merged-without-validation runs" step
 *                     (#7929's wiring): "clean" / "detected" /
 *                     "query_error". Optional - an unbound or empty
 *                     value reads as the literal "unknown", never
 *                     "clean", so an absent measurement cannot read
 *                     as a measured clean window. A bound value
 *                     outside the vocabulary exits 1 before any
 *                     emission.
 *   UNVALIDATED_RUN_COUNT - patrol-summary only: the unvalidated
 *                     window's run_count output, cross-checked against
 *                     UNVALIDATED_STATUS (clean pairs with 0,
 *                     detected with a positive integer, query_error
 *                     with the literal "unknown"); defaults to
 *                     "unknown"
 *   UNVALIDATED_ACTION - patrol-summary only: what the canary's
 *                     unvalidated step did about the unvalidated
 *                     window ("none" for a measured clean window,
 *                     "issue" when its alarm branch filed the
 *                     tracker, "comment" when it appended to one -
 *                     issue #7932). Optional: unset means no
 *                     unvalidated action was bound, and the record
 *                     carries "unknown" - never "none". A bound value
 *                     outside the vocabulary exits 1 before any
 *                     emission.
 *   EVENT_CALLER_STATUS - patrol-summary only: the event-caller
 *                     window's verdict (issue #8067, the record half
 *                     of the #8062 mode): "clean" / "detected" /
 *                     "query_error". Optional - an unbound or empty
 *                     value reads as the literal "unknown", never
 *                     "clean", so an absent measurement cannot read
 *                     as a measured clean window. A bound value
 *                     outside the vocabulary exits 1 before any
 *                     emission.
 *   EVENT_CALLER_RUN_COUNT - patrol-summary only: the event-caller
 *                     window's run_count output, cross-checked
 *                     against EVENT_CALLER_STATUS (clean pairs with
 *                     0, detected with a positive integer,
 *                     query_error with the literal "unknown");
 *                     defaults to "unknown"
 *   EVENT_CALLER_ACTION - patrol-summary only: what the canary's
 *                     event-caller step did about the event-caller
 *                     window ("none" for a measured clean window,
 *                     "issue" when its alarm branch filed the
 *                     tracker, "comment" when it appended to one -
 *                     issue #8067, the #7932 class's event-caller
 *                     instance). Optional: unset means no
 *                     event-caller action was bound, and the record
 *                     carries "unknown" - never "none". A bound value
 *                     outside the vocabulary exits 1 before any
 *                     emission.
 *   PUSH_DISPATCH_STATUS - patrol-summary only: the push/dispatch
 *                     window's verdict (issue #8319, the record half
 *                     of the push-dispatch-failure-count mode):
 *                     "clean" / "detected" / "query_error".
 *                     Optional - an unbound or empty value reads as
 *                     the literal "unknown", never "clean", so an
 *                     absent measurement cannot read as a measured
 *                     clean window. A bound value outside the
 *                     vocabulary exits 1 before any emission.
 *   PUSH_DISPATCH_RUN_COUNT - patrol-summary only: the push/dispatch
 *                     window's run_count output, cross-checked
 *                     against PUSH_DISPATCH_STATUS (clean pairs with
 *                     0, detected with a positive integer,
 *                     query_error with the literal "unknown");
 *                     defaults to "unknown"
 *   PUSH_DISPATCH_ACTION - patrol-summary only: what the canary's
 *                     push/dispatch step did about the push/dispatch
 *                     window ("none" for a measured clean window,
 *                     "issue" when its alarm branch filed the
 *                     tracker, "comment" when it appended to one -
 *                     issue #8319, the #7932 class's push/dispatch
 *                     instance). Optional: unset means no
 *                     push/dispatch action was bound, and the record
 *                     carries "unknown" - never "none". A bound value
 *                     outside the vocabulary exits 1 before any
 *                     emission.
 *   CHECK_RUN_STUCK_STATUS - patrol-summary only: the check-run-stuck
 *                     window's verdict (issue #8329, the record half
 *                     of the check-run-stuck-count mode): "clean" /
 *                     "detected" / "query_error". Optional - an
 *                     unbound or empty value reads as the literal
 *                     "unknown", never "clean", so an absent
 *                     measurement cannot read as a measured clean
 *                     window. A bound value outside the vocabulary
 *                     exits 1 before any emission.
 *   CHECK_RUN_STUCK_RUN_COUNT - patrol-summary only: the
 *                     check-run-stuck window's run_count output,
 *                     cross-checked against CHECK_RUN_STUCK_STATUS
 *                     (clean pairs with 0, detected with a positive
 *                     integer, query_error with the literal
 *                     "unknown"); defaults to "unknown"
 *   CHECK_RUN_STUCK_ACTION - patrol-summary only: what the canary's
 *                     check-run-stuck step did about the
 *                     check-run-stuck window ("none" for a measured
 *                     clean window, "issue" when its alarm branch
 *                     filed the tracker, "comment" when it appended
 *                     to one - issue #8329, the #7932 class's
 *                     check-run-stuck instance). Optional: unset
 *                     means no check-run-stuck action was bound, and
 *                     the record carries "unknown" - never "none". A
 *                     bound value outside the vocabulary exits 1
 *                     before any emission.
 *   TITLE           - select-tracker only: the exact issue title to
 *                     dedup against (required; exported to the gh
 *                     child so the embedded --jq filter reads it via
 *                     env.TITLE - never through a shell string or a
 *                     jq --arg flag, which gh's --jq does not accept;
 *                     the same injection hardening console's landed
 *                     #25601 uses for this query)
 *   BODY            - file-alarm only (required): the alarm body to
 *                     comment or file. Rendered by the caller's own
 *                     body mode or inline heredoc; file-alarm does
 *                     not render bodies (the same split the tap's
 *                     notify-modes/file-alarm.sh carries)
 *   LABELS          - file-alarm only (optional): the comma-separated
 *                     label list for the created issue (default
 *                     "workflow-failure,kind/bug,lifecycle/frozen",
 *                     the patrol family's frozen-tracker set the
 *                     canary's inline copies carry)
 *   LABEL_COLOR     - file-alarm only (optional): the alarm label's
 *                     color (default "d93f0b", the workflow-failure
 *                     orange the canary's inline copies carry)
 *   LABEL_DESCRIPTION - file-alarm only (optional): the alarm label's
 *                     description (default "Automated: a
 *                     workflow-failure class the alert gates cannot
 *                     see", the canary's inline copy). The sites
 *                     whose inline copies differ (netlify's
 *                     per-class labels, healthz's two-label outage
 *                     pair) pass their own values; the mode adds no
 *                     vocabulary of its own
 *   LABEL_NAME       - file-alarm only (optional): the alarm label's
 *                     name (default "workflow-failure", the patrol
 *                     family's shared label; the sites whose inline
 *                     copies create a class-specific label - the
 *                     netlify and healthz arms - pass their own)
 *   COMMENT_BODY    - file-alarm only (optional): per-branch body
 *                     override for the comment arm (the tap #1092
 *                     slice-C shape: a caller whose two branches
 *                     render DIFFERENT bodies passes BODY as the
 *                     shared default plus these overrides instead of
 *                     pre-branching the call itself)
 *   ISSUE_BODY      - file-alarm only (optional): per-branch body
 *                     override for the create arm (same shape as
 *                     COMMENT_BODY)
 *   LIVENESS_WINDOW_HOURS - patrol-liveness-count/patrol-liveness-body/
 *                     canary-liveness-count/canary-liveness-body: the
 *                     liveness window (default 24); a malformed value
 *                     exits 1 rather than silently widening or
 *                     narrowing the window (the same contract
 *                     LOOKBACK_HOURS carries)
 *   POLICY_CUTOFF     - list-runs only: ISO-8601 instant used as the
 *                     burst cutoff when the repository Actions policy
 *                     lookup gives none (the "configurable date"
 *                     fallback; unset means the recorded activation
 *                     instant 2026-12-09T15:27:20Z). A malformed value
 *                     fails the patrol (never silently widens it).
 *                     Epoch 0 (1970-01-01T00:00:00Z) legitimately
 *                     disables the cutoff for the window-filter tests.
 *   STUCK_THRESHOLD_HOURS - stuck-queued-count, stuck-queued-cancel
 *                     and stuck-queued-residue-count only: how old a run
 *                     still in `queued` must be before it counts as
 *                     stuck (default 6; this repository's queue
 *                     latency is ~0s, so 6h is far above any
 *                     legitimate delay while still catching a
 *                     same-day zombie). A malformed value exits 1
 *                     rather than silently widening or narrowing the
 *                     window (the same contract LOOKBACK_HOURS and
 *                     LIVENESS_WINDOW_HOURS carry)
 *   UNVALIDATED_WINDOW_HOURS - merged-fork-unvalidated-count only:
 *                     the lookback window over the PR-run history
 *                     (default 26, one daily canary slot plus
 *                     schedule-jitter slack, the same value the
 *                     burst window uses). A malformed value exits 1
 *                     rather than silently widening or narrowing the
 *                     window (the same contract every window env
 *                     carries)
 *   EVENT_CALLER_WINDOW_HOURS - event-caller-failure-count only:
 *                     the lookback window for the event-triggered
 *                     reusable-caller class (default 26, a separate
 *                     constant from LOOKBACK_HOURS and the other
 *                     windows; see DEFAULT_EVENT_CALLER_WINDOW_HOURS).
 *                     A malformed value exits 1 rather than silently
 *                     widening or narrowing the window (the same
 *                     contract every window env carries)
 *   PUSH_DISPATCH_WINDOW_HOURS - push-dispatch-failure-count only:
 *                     the lookback window for the push/dispatch
 *                     startup_failure class (default 26, a separate
 *                     constant from LOOKBACK_HOURS and the other
 *                     windows; see DEFAULT_PUSH_DISPATCH_WINDOW_HOURS).
 *                     A malformed value exits 1 rather than silently
 *                     widening or narrowing the window (the same
 *                     contract every window env carries)
 *   STUCK_CANCEL_MAX_PAGES - stuck-queued-cancel and stuck-queued-
 *                     residue-count only: how many pages of stuck
 *                     run ids one sweep may cancel (and one
 *                     re-measure may classify), at 100 ids per page
 *                     (default 10). A count beyond the walk is
 *                     handled by later canary runs over the same
 *                     window, so a partial sweep converges. A
 *                     malformed value exits 1 rather than silently
 *                     unbounding the walk.
 *   CANARY_RUN_URL  - patrol-liveness-body only: link to the canary
 *                     run that detected the stale window, appended
 *                     to the body
 *   OBSERVER_RUN_URL - canary-liveness-body only: link to the patrol
 *                     run that detected the dark canary, appended to
 *                     the body
 *   GH              - override the gh binary (used by tests)
 *
 * Exit status: list-runs 0 on a successful query (an empty window is a
 * clean window, not a failure) and 1 on a failed query; patrol-body
 * and clean-window-body 0 on success, 1 on a missing env var;
 * patrol-summary 0 when PATROL_STATUS is "pass" or "burst" and 1 on
 * "query_error" or any other value, so a step wired with
 * `if: always()` still surfaces the query failure through the job
 * conclusion (and 1 on a stuck leg's, the unvalidated leg's, the
 * event-caller leg's or the push/dispatch leg's
 * "query_error" after emitting, the same rule - the summary step is
 * the `if: always()` step that can wash a red out, so it re-surfaces
 * a dead stuck, unvalidated, event-caller or push/dispatch query
 * itself);
 * a detected stuck window ("stuck"), a detected unvalidated
 * window ("detected"), a detected event-caller window ("detected")
 * and a detected push/dispatch window ("detected") stay info-level
 * incident
 * markers that exit 0, the alarm exit belonging to the canary's stuck,
 * unvalidated, event-caller and push/dispatch steps; select-tracker 0 on a successful query whether or not
 * an open tracker matched (no-open-issue is an output, printed as
 * empty stdout, not a failure) and 1 on a failed or unparseable
 * query, so a dead dedup never reads as no-open-issue;
 * patrol-liveness-count 0 on a successful query (a well-formed zero
 * included - the alarm branch is the caller's) and 1 on a failed or
 * unparsable query, so a dead query can never read as a clean or a
 * stale window; patrol-liveness-body 0 on success and 1 on a missing
 * env var; canary-liveness-count 0 on a successful query (a
 * well-formed zero included - the alarm branch is the patrol
 * caller's) and 1 on a failed or unparsable query, so a dead query
 * can never read as a clean or a stale window;
 * canary-liveness-body 0 on success and 1 on a missing env var;
 * stuck-queued-count 0 on a successful query whether the
 * count is zero or non-zero (a non-zero count is the detected state,
 * the alarm branch is the caller's) and 1 on a failed or unparsable
 * query or a malformed STUCK_THRESHOLD_HOURS, so a dead query can
 * never read as a clean window; stuck-queued-residue-count 0 on a
 * successful walk whether the remaining count is zero or non-zero
 * (the alarm branch is the caller's) and 1 on a dead list query or a
 * malformed STUCK_THRESHOLD_HOURS or STUCK_CANCEL_MAX_PAGES, so a
 * dead re-measure can never read as a resolved window;
 * merged-fork-unvalidated-count 0 on a
 * successful query whether the count is zero or non-zero (a non-zero
 * count is the detected state, the alarm branch is the caller's) and
 * 1 on a failed or unparsable candidates or jobs query, a capped
 * candidate walk, or a malformed UNVALIDATED_WINDOW_HOURS, so a dead
 * query can never read as a clean window (a dead pulls lookup in the
 * third, head-comparison stage instead counts that run);
 * event-caller-failure-count 0 on a successful walk whether the count
 * is zero or non-zero (a non-zero count is the detected state, the
 * alarm branch is the caller's) and 1 on a failed or unparsable
 * query, a page-cap-exhausted walk, or a malformed
 * EVENT_CALLER_WINDOW_HOURS, so a dead or truncated query can never
 * read as a clean window;
 * check-run-stuck-count 0 on a successful walk whether the count is
 * zero or non-zero (a non-zero count is the detected state, the
 * alarm branch is the caller's) and 1 on a failed or unparsable
 * heads or check-runs query or a cap-exhausted head walk, so a dead
 * or truncated query can never read as a clean window (a dead suite
 * lookup in the third, discrimination stage instead counts the
 * check-run); check-run-stuck-body 0 on success and 1 on a missing
 * env var;
 * file-alarm 0 after a successful filing (comment or issue either
 * way - the alarm exit belongs to the calling step, exactly as it
 * does for the inline blocks it replaces) and 1 on a failed dedup
 * query, an unparsable dedup result, or a failed gh write, with the
 * action line already on stdout so a caller's record still names
 * what was attempted (the #7932 write-ahead rule); a dead dedup
 * must never read as no-open-issue.
 *
 * Stdout-only structured output: no exporter, metrics backend, or
 * off-box data flow is added. The query uses `gh api` with the
 * patrol workflow's own token, projected server-side by a --jq expression so
 * the child's stdout stays in kilobytes (the raw 2026-12-04/05 burst
 * page exceeded execFileSync's 1 MiB default maxBuffer on page 1,
 * before pagination ran).
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import {
  buildRunsUrl,
  lookbackCutoff,
  windowUntilIso,
  filterRunsToWindow,
  filterRunsAfterCutoff,
  stripPageMarkers,
  renderPatrolBody,
  renderCleanWindowBody,
  buildPatrolSummaryRecord,
  patrolStatus,
  hasMorePages,
  pageRunCount,
  parseProjectedIdLines,
  pageWindowTotal,
  renderRunTsv,
  parseRunTsv,
  parseSelectResult,
  buildSelectArgv,
  buildPatrolLivenessUrl,
  renderPatrolLivenessBody,
  patrolLivenessStatus,
  buildCanaryLivenessUrl,
  renderCanaryLivenessBody,
  buildMaintenanceLivenessUrl,
  renderMaintenanceLivenessBody,
  buildPoliciesUrl,
  buildPolicyUrl,
  parsePolicyList,
  resolvePolicyCutoffMs,
  DEFAULT_POLICY_CUTOFF_ISO,
  POLICY_CUTOFF_ENV,
  buildStuckQueuedUrl,
  buildEventCallerFailureUrl,
  buildEventCallerJq,
  buildPushDispatchFailureUrl,
  buildPushDispatchJq,
  buildUnvalidatedCandidatesUrl,
  buildRunJobsCountUrl,
  buildPullsByHeadUrl,
  unvalidatedFetchCutoff,
  filterUnvalidatedCandidatesToWindow,
  UNVALIDATED_CANDIDATES_JQ,
  unvalidatedStatus,
  eventCallerStatus,
  eventCallerRecordStatus,
  pushDispatchStatus,
  checkRunStuckStatus,
  CHECK_RUN_STUCK_ACTION_VOCABULARY,
  buildOpenPrHeadsUrl,
  PULLS_HEAD_SHA_JQ,
  buildCheckRunsUrl,
  CHECK_RUN_STUCK_JQ,
  buildCheckSuiteStatusUrl,
  CHECK_SUITE_STATUS_JQ,
  CHECK_RUN_STUCK_MAX_PAGES,
  renderCheckRunStuckBody,
  EVENT_CALLER_WATCH_NAMES,
  EVENT_CALLER_MAX_PAGES,
  RUNS_JQ,
  MAX_BUFFER_BYTES,
  DEFAULT_LOOKBACK_HOURS,
  DEFAULT_LIVENESS_WINDOW_HOURS,
  DEFAULT_STUCK_THRESHOLD_HOURS,
  DEFAULT_UNVALIDATED_WINDOW_HOURS,
  DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS,
  DEFAULT_EVENT_CALLER_WINDOW_HOURS,
  DEFAULT_PUSH_DISPATCH_WINDOW_HOURS,
  PUSH_DISPATCH_MAX_PAGES,
  DEFAULT_STUCK_CANCEL_MAX_PAGES,
  STUCK_ACTION_VOCABULARY,
  UNVALIDATED_ACTION_VOCABULARY,
  EVENT_CALLER_ACTION_VOCABULARY,
  PUSH_DISPATCH_ACTION_VOCABULARY,
  PATROL_ACTION_VOCABULARY,
  MAX_PAGES,
  PER_PAGE,
  PATROL_SUMMARY_ROWS,
} from './lib/startup-failure-patrol.mjs'

/**
 * Validates a projected page's id lines for the page-walking count
 * modes: an id that is not a number is an unparsable page (stub drift
 * or a corrupt response), never a silent undercount - fail loudly
 * with the mode, repo and page named (the tap #905 contract).
 */
function validateProjectedIds(ids, modeName, repository, page) {
  for (const id of ids) {
    if (!/^\d+$/.test(id)) {
      process.stderr.write(
        `startup-failure-patrol.mjs: ${modeName}: unparsable run id '${id}' for repo=${repository} page=${page}\n`,
      )
      process.exit(1)
    }
  }
}

function requireEnv(name, env) {
  const value = env[name]
  if (!value) {
    process.stderr.write(`startup-failure-patrol.mjs: missing required env var ${name}\n`)
    process.exit(1)
  }
  return value
}

/**
 * The select-tracker query behind both dedup consumers
 * (select-tracker itself and file-alarm): runs the gh issue list
 * query with the reduce-to-one jq and returns the parsed
 * {number, warning} pair. Extracted once so the two modes cannot
 * drift apart in their query mechanics - the jscpd ratchet counts a
 * restated copy as a new clone (the same discipline queryRunCount
 * established for the count queries).
 *
 * The caller's mode name rides `modeLabel` so each failure
 * diagnostic names its own mode. A dead query and an unparseable
 * result both exit 1 here - a dead dedup must never read as
 * no-open-issue (the founding contract of the #7860 extraction the
 * file-alarm mode re-uses).
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.repository - the repo to query
 * @param {string} args.title - the exact tracker title
 * @param {object} args.env - the mode's environment (TITLE rides a
 *   copy of it into the gh child, never process.env mutation)
 * @param {string} args.modeLabel - the calling mode's name, for the
 *   diagnostics
 * @returns {{number: string, warning: string|null}} the selected
 *   issue number (empty string when no open tracker carries the
 *   title) and the multi-match warning when one fired
 */
function runSelectTrackerQuery({ ghBin, repository, title, env, modeLabel }) {
  const argv = buildSelectArgv(repository, title)
  // SELECT_JQ binds the title through env.TITLE (gh's embedded jq
  // rejects the external jq's --arg flag), so the title must ride
  // the gh child's environment - the shape console's landed #25601
  // proved live. A copy of env, not process.env mutation: the mode
  // may run under a test's env override.
  const envWithTitle = { ...env, TITLE: title }
  let result
  try {
    result = execFileSync(ghBin, argv, {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
      env: envWithTitle,
    })
  } catch (err) {
    process.stderr.write(
      `startup-failure-patrol.mjs: ${modeLabel}: gh issue list failed for repo=${repository} title="${title}": ${err.message}\n`,
    )
    process.exit(1)
  }
  const { number, warning } = parseSelectResult(result)
  if (number === null) {
    process.stderr.write(
      `startup-failure-patrol.mjs: ${modeLabel}: unparseable gh issue list result for repo=${repository} title="${title}": ${JSON.stringify(result)}\n`,
    )
    process.exit(1)
  }
  if (warning !== null) {
    // The ::warning:: prefix is stripped before the stderr write,
    // the deliberate landed shape console's #25601 chose (the
    // message renders as plain step-log text rather than a
    // workflow annotation); keep the sibling form byte-for-byte
    // so the two ports cannot drift.
    process.stderr.write(`${warning.replace(/^::warning::/, '')}\n`)
  }
  return { number, warning }
}

/**
 * The shared count query behind every `run_count=<N>` mode
 * (patrol-liveness-count and stuck-queued-count): runs
 * `gh api <url> --jq .total_count` and returns the server-computed
 * integer. Extracted once so the two modes cannot drift apart in their
 * query mechanics - the jscpd ratchet counts a restated copy as a new
 * clone, and a drifted copy as a stale one.
 *
 * The count is the Actions API's own server-computed `total_count` for
 * the window (`per_page=1` keeps one run body on the wire while the
 * total stays exact no matter how many runs the window holds - a
 * fetched-page count is capped by whatever limit fetched it). The
 * `--jq` projection keeps stdout to the single integer.
 *
 * A dead query must fail the mode, never read as a clean window: this
 * helper exits 1 with a mode-scoped diagnostic and no count line is
 * printed by the caller (a false all-clear AND a false alarm are both
 * failures of the one detector each class has). An unparsable response
 * takes the same path - `total_count` is a JSON number, so anything
 * non-numeric is a corrupt or stub-drifted result, not a zero.
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.url - the gh api path+query
 * @param {string} args.mode - the mode name, for the diagnostic
 * @param {string} args.context - the query's identifying context, for
 *   the diagnostic
 * @returns {string} the count as a string of digits
 */
function queryRunCount({ ghBin, url, mode, context }) {
  let count
  try {
    count = execFileSync(ghBin, ['api', url, '--jq', '.total_count'], {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    if (!/^\d+$/.test(count)) {
      throw new Error(`unexpected gh output (expected a count, got ${JSON.stringify(count)})`)
    }
  } catch (err) {
    process.stderr.write(
      `startup-failure-patrol.mjs: ${mode}: gh api failed for ${context}: ${err.message}\n`,
    )
    process.exit(1)
  }
  return count
}

/**
 * Fetches the window's candidate runs for the
 * `merged-fork-unvalidated-count` mode: `pull_request` runs concluded
 * `failure`, projected server-side to
 * `id\thead_sha\thead_branch\thead_repository\thtml_url\tupdated_at`
 * TSV lines (plus the page/window marker lines, stripped here).
 *
 * The fetch bound (issue #8306, the console-kb #4536 fix shape) is
 * WIDER than the mode's real window - `fetchSinceIso`, now minus
 * DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS - because the class's
 * `failure` conclusion only arrives at merge time while `created=`
 * keys on push time and the endpoint has no server-side `updated=`
 * filter. The real window is restored client-side on each row's
 * `updated_at` (the flip instant, merge time to the second for the
 * zero-job class) by filterUnvalidatedCandidatesToWindow, so the
 * mode's semantics stay "merged within the window". A row with a
 * missing or unparsable `updated_at` is kept by that filter (an
 * unknown never excludes), so the fetch widening cannot silently
 * drop a candidate the wider fetch surfaced.
 *
 * Paginates under MAX_PAGES; a capped walk is fatal, never silently
 * truncated (the same rule list-runs carries). A dead query exits 1:
 * the mode must never read as a clean window.
 * @param {object} args
 * @param {string} args.ghBin
 * @param {string} args.repository
 * @param {string} args.fetchSinceIso - the FETCH window's lower bound
 *   (the real window pushed back by the fetch slack)
 * @param {number} args.windowHours - the mode's real window hours
 * @param {Date} args.now - the mode's clock
 * @param {object} args.env - the caller's env (unused now; kept for
 *   symmetry with the CLI's other query helpers' future overrides)
 * @returns {Array<{id: string, head_sha: string, head_branch: string, head_repository: string, html_url: string, updated_at: string}>}
 */
function queryUnvalidatedCandidates({ ghBin, repository, fetchSinceIso, windowHours, now, env }) {
  const rows = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = buildUnvalidatedCandidatesUrl(repository, fetchSinceIso, page)
    let text
    try {
      text = execFileSync(
        ghBin,
        ['api', url, '--jq', UNVALIDATED_CANDIDATES_JQ],
        {
          encoding: 'utf8',
          maxBuffer: MAX_BUFFER_BYTES,
          stdio: ['ignore', 'pipe', 'ignore'],
        },
      )
    } catch (err) {
      process.stderr.write(
        `startup-failure-patrol.mjs: merged-fork-unvalidated-count: gh api failed for repo=${repository} status=failure event=pull_request fetch_window=${fetchSinceIso}..* (page ${page}): ${err.message}\n`,
      )
      process.exit(1)
    }
    let pageRows = 0
    for (const line of text.split('\n')) {
      if (line === '' || line.startsWith('#')) continue
      const [id, head_sha, head_branch, head_repository, html_url, updated_at] = line.split('\t')
      if (id === undefined) continue
      rows.push({ id, head_sha: head_sha ?? '', head_branch: head_branch ?? '', head_repository: head_repository ?? '', html_url: html_url ?? '', updated_at: updated_at ?? '' })
      pageRows++
    }
    if (pageRows < PER_PAGE) return filterUnvalidatedCandidatesToWindow(rows, windowHours, now)
  }
  // Capped walk: the window holds more candidate rows than MAX_PAGES
  // pages. Never silently truncate (a partial count could read as a
  // smaller detection or, worse, as clean): fail the mode loudly.
  process.stderr.write(
    `startup-failure-patrol.mjs: merged-fork-unvalidated-count: page cap (${MAX_PAGES}) exhausted for repo=${repository} fetch_window=${fetchSinceIso}..* — refusing to report a partial count\n`,
  )
  process.exit(1)
}

/**
 * Fetches one pulls-endpoint answer as parsed JSON, or `undefined` on
 * any failure (a dead `gh api` call or an unparsable body) - the
 * caller reads `undefined` as "no evidence", never as an exclusion.
 * @param {string} ghBin
 * @param {string} url
 * @returns {unknown} the parsed body, or undefined when unavailable
 */
function fetchPullsJson(ghBin, url) {
  let body
  try {
    body = execFileSync(ghBin, ['api', url], {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch {
    return undefined
  }
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

/**
 * The single-PR classification shared by both pulls stages: whether a
 * run at `runHeadSha` counts when its PR is `pull`. Exclusion needs
 * positive evidence - a PR that closed unmerged (its content never
 * landed), or a PR whose current `head.sha` differs from the run's (a
 * superseded pre-approval head; the approved-mid-flight shape whose
 * final head ran green); anything else counts.
 *
 * Unmerged evidence comes in both API shapes: the list-shaped pulls
 * endpoints carry no `merged` boolean (verified live: `merged` is
 * null there) and report `merged_at` instead - a timestamp for a
 * merged PR, null for a closed-unmerged one - while a `merged`
 * boolean, when present, is honoured as before. A closed PR with
 * neither signal is not excluded on unmerged grounds and falls
 * through to the head comparison, as before.
 * @param {object} pull - one element of a pulls answer
 * @param {string} runHeadSha - the candidate run's projected head_sha
 * @returns {boolean} true when the zero-job run counts
 */
function singlePullCounts(pull, runHeadSha) {
  const mergedAt = pull?.merged_at
  const isMerged = pull?.merged === true || (typeof mergedAt === 'string' && mergedAt !== '')
  const hasUnmergedEvidence = pull?.merged === false || mergedAt === null
  if (pull?.state === 'closed' && !isMerged && hasUnmergedEvidence) return false
  const pullHeadSha = pull?.head?.sha
  if (typeof pullHeadSha !== 'string' || pullHeadSha === '') return true
  return pullHeadSha === runHeadSha
}

/**
 * Whether a zero-job candidate counts toward the merged-without-
 * validation class, by the run's position on its PR (issue #7953):
 * the class signature is a zero-job failure at the PR's FINAL head,
 * so the run counts only when its `head_sha` is still its PR's head.
 *
 * Polarity (the issue's contract, kept unchanged from the mode's
 * dead-query family): exclusion needs positive evidence - a single
 * PR that closed unmerged, or a single PR whose current `head.sha`
 * differs from the run's (see singlePullCounts). Every other outcome
 * counts the run: a failed or unparsable pulls lookup, a non-array
 * answer, an ambiguous multi-PR answer, or a missing head sha - a
 * dead PR lookup counts the run, it never reads as excluded, exactly
 * as a dead measurement never reads as a measured-clean window
 * elsewhere in this mode family.
 *
 * Fork heads are the exception that needs the fallback: verified
 * live, `commits/<sha>/pulls` returns an empty array for a fork-PR
 * head commit (HTTP 200, `[]`) while it answers for same-repo heads,
 * so without a fallback no fork run could ever be excluded - and
 * fork PRs are the entire class this mode targets. An empty commits
 * answer therefore falls back to `pulls?head=<owner>:<branch>` from
 * the candidate's projected `head_repository`/`head_branch` (see
 * buildPullsByHeadUrl), and the same single-PR classification applies
 * to that answer; a missing head identity, or a non-single fallback
 * answer, counts the run as any other unresolved lookup does.
 * @param {string} ghBin
 * @param {string} repository
 * @param {{head_sha?: string, head_branch?: string, head_repository?: string}} run
 *   - the candidate run's projected fields
 * @returns {boolean} true when the zero-job run counts
 */
function zeroJobRunCounts(ghBin, repository, run) {
  const runHeadSha = run?.head_sha ?? ''
  // A missing head sha (the projection writes '' when the API reports
  // none) has no lookup to make: there is no commits/<sha>/pulls to
  // query - building one would 404 on commits//pulls - and the fork
  // fallback cannot classify either, since only a head branch
  // is known, with no sha to compare against the PR's head. This is
  // the dead-lookup polarity above: the run counts, never excluded.
  if (runHeadSha === '') return true
  const url = `repos/${repository}/commits/${runHeadSha}/pulls`
  const prs = fetchPullsJson(ghBin, url)
  if (prs === undefined || !Array.isArray(prs)) return true
  if (prs.length === 0) {
    const fallbackUrl = buildPullsByHeadUrl(repository, run?.head_repository, run?.head_branch)
    if (fallbackUrl === null) return true
    const fallbackPrs = fetchPullsJson(ghBin, fallbackUrl)
    if (!Array.isArray(fallbackPrs) || fallbackPrs.length !== 1) return true
    return singlePullCounts(fallbackPrs[0], runHeadSha)
  }
  if (prs.length !== 1) return true
  return singlePullCounts(prs[0], runHeadSha)
}

/**
 * Classifies each candidate run by its jobs count and returns the
 * number of zero-job `failure` runs at their PR's final head — the
 * merged-without-validation signature (issue #7953's head filter).
 * One jobs query per candidate (per_page=1, total_count
 * projection): the candidate page is bounded by the window's failure
 * count, and a healthy window's candidates are few. A dead or
 * unparsable jobs query on ANY candidate exits 1: one corrupt row
 * must never silently undercount the class (a partial count reads as
 * a smaller detection; a zero read as clean). The pulls lookup for a
 * zero-job candidate is the exception by contract: see
 * zeroJobRunCounts (a dead lookup there counts the run).
 * @param {object} args
 * @param {string} args.ghBin
 * @param {string} args.repository
 * @param {Array<{id: string, head_sha?: string, head_branch?: string, head_repository?: string}>} args.candidates
 * @param {object} args.env
 * @returns {string} the in-class count as a string of digits
 */
function countZeroJobRuns({ ghBin, repository, candidates, env }) {
  let count = 0
  for (const run of candidates) {
    const url = buildRunJobsCountUrl(repository, run.id)
    let jobs
    try {
      jobs = execFileSync(ghBin, ['api', url, '--jq', '.total_count'], {
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER_BYTES,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
      if (!/^\d+$/.test(jobs)) {
        throw new Error(`unexpected gh output (expected a count, got ${JSON.stringify(jobs)})`)
      }
    } catch (err) {
      process.stderr.write(
        `startup-failure-patrol.mjs: merged-fork-unvalidated-count: gh api failed for repo=${repository} run=${run.id} jobs count: ${err.message}\n`,
      )
      process.exit(1)
    }
    if (jobs === '0' && zeroJobRunCounts(ghBin, repository, run)) count++
  }
  return String(count)
}

/**
 * The open-PR-heads walk for `check-run-stuck-count` (issue #8329):
 * lists every open PR's head sha over `repos/<repo>/pulls?state=open`
 * pages (PULLS_HEAD_SHA_JQ's `number\thead-sha` TSV), bounded at
 * CHECK_RUN_STUCK_MAX_PAGES pages. The head walk is the mode's impact
 * surface - the set of heads a merge decision can be made on - so a
 * stuck check-run on a merged or closed head never counts while one
 * blocking an open PR always does. A dead or unparsable heads query
 * exits 1 (a dead query must never read as a clean window), and a
 * cap-exhausted walk is fatal (a partial window must never read as a
 * measured one - the same rule every capped walk carries).
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.repository - the repo to query
 * @param {object} args.env - the mode's environment (test overrides)
 * @returns {Array<{prNumber: string, headSha: string}>} the open PR
 *          heads (possibly empty)
 */
function queryOpenPrHeads({ ghBin, repository, env }) {
  const heads = []
  for (let page = 1; page <= CHECK_RUN_STUCK_MAX_PAGES; page++) {
    const url = buildOpenPrHeadsUrl(repository, page)
    let text
    try {
      text = execFileSync(ghBin, ['api', url, '--jq', PULLS_HEAD_SHA_JQ], {
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER_BYTES,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
    } catch (err) {
      process.stderr.write(
        `startup-failure-patrol.mjs: check-run-stuck-count: gh api failed for repo=${repository} state=open heads (page ${page}): ${err.message}\n`,
      )
      process.exit(1)
    }
    let pageRows = 0
    for (const line of text.split('\n')) {
      if (line === '' || line.startsWith('#')) continue
      const [prNumber, headSha] = line.split('\t')
      if (prNumber === undefined) continue
      heads.push({ prNumber, headSha: headSha ?? '' })
      pageRows++
    }
    if (pageRows < PER_PAGE) return heads
  }
  process.stderr.write(
    `startup-failure-patrol.mjs: check-run-stuck-count: page cap (${CHECK_RUN_STUCK_MAX_PAGES}) exhausted for repo=${repository} state=open heads — refusing to report a partial count\n`,
  )
  process.exit(1)
}

/**
 * One head's NON-completed check-runs (the
 * `check-run-stuck-count` mode's second-stage query, issue #8329):
 * reads `repos/<repo>/commits/<sha>/check-runs` with the
 * CHECK_RUN_STUCK_JQ projection (`name\tcheck-run-id\tsuite-id` TSV
 * lines, only check-runs whose `status` is not `completed`). A dead
 * or unparsable check-runs query on ANY head exits 1: one corrupt
 * head must never silently undercount the class (the same rule
 * countZeroJobRuns carries for a dead jobs query). An empty answer is
 * a measured clean head, not a failure.
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.repository - the repo to query
 * @param {string} args.headSha - the head whose check-runs are read
 * @param {object} args.env - the mode's environment (test overrides)
 * @returns {Array<{name: string, id: string, suiteId: string}>} the
 *          head's non-completed check-runs (possibly empty)
 */
function queryHeadNonCompletedCheckRuns({ ghBin, repository, headSha, env }) {
  const url = buildCheckRunsUrl(repository, headSha)
  let text
  try {
    text = execFileSync(ghBin, ['api', url, '--jq', CHECK_RUN_STUCK_JQ], {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch (err) {
    process.stderr.write(
      `startup-failure-patrol.mjs: check-run-stuck-count: gh api failed for repo=${repository} head=${headSha} check-runs: ${err.message}\n`,
    )
    process.exit(1)
  }
  const rows = []
  for (const line of text.split('\n')) {
    if (line === '' || line.startsWith('#')) continue
    const [name, id, suiteId] = line.split('\t')
    if (id === undefined) continue
    rows.push({ name: name ?? '', id, suiteId: suiteId ?? '' })
  }
  return rows
}

/**
 * One check suite's own `status` (the `check-run-stuck-count` mode's
 * third-stage query, issue #8329): reads
 * `repos/<repo>/check-suites/<id>` with the CHECK_SUITE_STATUS_JQ
 * projection. The suite read is the class discrimination - a
 * non-completed check-run whose suite is ALSO non-completed is an
 * ordinary in-flight check, while one whose suite is `completed` is
 * the stuck class. A failed or unparsable suite query returns
 * `'stuck-suite'` (a sentinel the caller counts): a dead suite
 * lookup must never read as an in-flight suite, which would silently
 * exclude a stuck check-run from the count - the dead-query polarity
 * every count mode carries (a dead lookup never reads as an
 * exclusion).
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.repository - the repo to query
 * @param {string} args.suiteId - the check suite's id
 * @param {object} args.env - the mode's environment (test overrides)
 * @returns {string} the suite's `status`, or `'stuck-suite'` when the
 *          query failed or answered an unparsable value
 */
function queryCheckSuiteStatus({ ghBin, repository, suiteId, env }) {
  const url = buildCheckSuiteStatusUrl(repository, suiteId)
  let status
  try {
    status = execFileSync(ghBin, ['api', url, '--jq', CHECK_SUITE_STATUS_JQ], {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return 'stuck-suite'
  }
  if (status === '' || status === 'null' || status === 'none') return 'stuck-suite'
  return status
}

/**
 * The shared per-window record-leg validator for the patrol-summary
 * mode's clean/detected/query_error windows (issue #7973's
 * both-legs-or-neither, status-vocabulary, count-cross-check and
 * action-coherence rules, extracted once for the three windows that
 * share the shape - the unvalidated, event-caller and check-run-stuck
 * arms - so the jscpd ratchet counts the next window landing as one
 * call, not a new clone: the hand-copied blocks the event-caller and
 * check-run-stuck arms landed with are this function's body, verbatim).
 *
 * Every error message names the calling window's own leg names (the
 * message contract the tests pin byte-for-byte), so the leg names ride
 * the arguments, never a restated copy. The stuck-queued window keeps
 * its own inline block: its vocabulary ('stuck' not 'detected') and its
 * cancel_clean action word differ, and restating those arms here would
 * lose the per-window words the messages carry.
 *
 * @param {object} args
 * @param {object} args.env - the mode's environment (the legs' source)
 * @param {string} args.prefix - the leg prefix, e.g. 'CHECK_RUN_STUCK'
 *        (the status leg is <prefix>_STATUS, the count <prefix>_RUN_COUNT,
 *        the action <prefix>_ACTION)
 * @param {Function} args.statusFn - the window's status classification
 *        (unvalidatedStatus, eventCallerRecordStatus, checkRunStuckStatus)
 * @param {string[]} args.actionVocabulary - the window's action vocabulary
 * @param {string} args.windowLabel - the window's own name for the
 *        detected-window coherence message, e.g. 'a check-run-stuck
 *        window'
 * @param {string} args.shortLabel - the window's short name for the
 *        dead-query message, e.g. 'check-run-stuck'
 * @returns {{status: string, runCount: string, action: string}} the
 *          validated legs, each defaulting to the literal 'unknown'
 */
function readWindowLegs({ env, prefix, statusFn, actionVocabulary, windowLabel, shortLabel }) {
  const status = env[prefix + '_STATUS'] === undefined || env[prefix + '_STATUS'] === '' ? 'unknown' : env[prefix + '_STATUS']
  const runCount = env[prefix + '_RUN_COUNT'] === undefined || env[prefix + '_RUN_COUNT'] === '' ? 'unknown' : env[prefix + '_RUN_COUNT']
  // The both-legs-or-neither rule: the binding arms deliver unknown on
  // both legs or neither, so an unknown status riding a numeric count
  // is a half-captured measurement a log pipeline could misread.
  if (status === 'unknown' && runCount !== 'unknown') {
    process.stderr.write(
      `startup-failure-patrol.mjs: ${prefix}_STATUS 'unknown' pairs only with ${prefix}_RUN_COUNT 'unknown' (got '${runCount}'; the fallback arms deliver both legs or neither)\n`,
    )
    process.exit(1)
  }
  if (status !== 'unknown') {
    const normalized = statusFn(status === 'clean' ? 0 : status === 'detected' ? 1 : 'unknown')
    if (normalized !== status) {
      process.stderr.write(
        `startup-failure-patrol.mjs: invalid ${prefix}_STATUS '${status}' (expected clean|detected|query_error)\n`,
      )
      process.exit(1)
    }
    // clean pairs with 0, detected with a positive integer, and
    // query_error with the literal unknown - anything else is a
    // broken binding, not a measurement.
    const normalizedCount = statusFn(runCount)
    if (normalizedCount !== status) {
      process.stderr.write(
        `startup-failure-patrol.mjs: ${prefix}_RUN_COUNT '${runCount}' does not match ${prefix}_STATUS '${status}' (expected ${status === 'clean' ? '0' : status === 'detected' ? 'a positive integer' : 'unknown'})\n`,
      )
      process.exit(1)
    }
  }
  const action = env[prefix + '_ACTION'] === undefined || env[prefix + '_ACTION'] === '' ? 'unknown' : env[prefix + '_ACTION']
  if (!actionVocabulary.includes(action)) {
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid ${prefix}_ACTION '${action}' (expected ${actionVocabulary.join('|')})\n`,
    )
    process.exit(1)
  }
  // The pair coherence (issue #7973, the #1595/#4197 class, this
  // window's vocabulary - no cancel_clean because a clean/detected
  // window has no sweep): a clean window only reaches the arm that
  // filed nothing, a detected window always reaches a filing arm, and
  // a dead query keeps the literal unknown. An unknown status keeps
  // any in-vocabulary action.
  if (status === 'clean' && action !== 'none' && action !== 'unknown') {
    process.stderr.write(
      `startup-failure-patrol.mjs: a clean ${prefix}_STATUS requires ${prefix}_ACTION none or unknown (got '${action}'; a clean window only reaches the arm that filed nothing)\n`,
    )
    process.exit(1)
  }
  if (status === 'detected' && action === 'none') {
    process.stderr.write(
      `startup-failure-patrol.mjs: a detected ${prefix}_STATUS requires a filing ${prefix}_ACTION, not none (got '${action}'; the arm that measured ${windowLabel} and did nothing is the shape this record exists to prevent)\n`,
    )
    process.exit(1)
  }
  if (status === 'query_error' && action !== 'unknown') {
    process.stderr.write(
      `startup-failure-patrol.mjs: a query_error ${prefix}_STATUS requires the ${prefix}_ACTION literal unknown (got '${action}'; a dead ${shortLabel} query exits before any action write)\n`,
    )
    process.exit(1)
  }
  return { status, runCount, action }
}

function lookbackHours(env) {
  const raw = env.LOOKBACK_HOURS
  if (raw === undefined || raw === '') return DEFAULT_LOOKBACK_HOURS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    // A malformed window must fail the patrol, not widen it: a NaN or
    // negative cutoff read as "everything" or "nothing" would either
    // page to MAX_PAGES pointlessly or report a false all-clear.
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid LOOKBACK_HOURS '${raw}' (expected a positive number)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * The liveness window for the patrol-liveness modes, from
 * LIVENESS_WINDOW_HOURS. Malformed input fails loudly rather than
 * silently widening or narrowing the window — the same contract
 * lookbackHours carries: a NaN window read as "everything" would let a
 * dead patrol coast on months-old runs and always read pass; read as
 * "nothing", it would false-alarm on every canary run.
 * @param {object} env
 * @returns {number}
 */
function livenessWindowHours(env) {
  const raw = env.LIVENESS_WINDOW_HOURS
  if (raw === undefined || raw === '') return DEFAULT_LIVENESS_WINDOW_HOURS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid LIVENESS_WINDOW_HOURS '${raw}' (expected a positive number)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * The stuck-run threshold for stuck-queued-count, from
 * STUCK_THRESHOLD_HOURS. Malformed input fails loudly rather than
 * silently widening or narrowing the window — the same contract
 * lookbackHours and livenessWindowHours carry: a NaN threshold read as
 * "everything" would count legitimately-queued young runs as stuck; read
 * as "nothing", it would never fire on any zombie.
 * @param {object} env
 * @returns {number}
 */
function stuckThresholdHours(env) {
  const raw = env.STUCK_THRESHOLD_HOURS
  if (raw === undefined || raw === '') return DEFAULT_STUCK_THRESHOLD_HOURS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid STUCK_THRESHOLD_HOURS '${raw}' (expected a positive number)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * The unvalidated-merge window for merged-fork-unvalidated-count, from
 * UNVALIDATED_WINDOW_HOURS. Malformed input fails loudly rather than
 * silently widening or narrowing the window — the same contract
 * lookbackHours and stuckThresholdHours carry: a NaN window read as
 * "everything" would page the whole run history; read as "nothing", it
 * would false-alarm on nothing at all.
 * @param {object} env
 * @returns {number}
 */
function unvalidatedWindowHours(env) {
  const raw = env.UNVALIDATED_WINDOW_HOURS
  if (raw === undefined || raw === '') return DEFAULT_UNVALIDATED_WINDOW_HOURS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid UNVALIDATED_WINDOW_HOURS '${raw}' (expected a positive number)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * The window for `event-caller-failure-count`, from
 * EVENT_CALLER_WINDOW_HOURS (default 26, a separate constant from
 * LOOKBACK_HOURS and the other windows - see
 * DEFAULT_EVENT_CALLER_WINDOW_HOURS). Malformed input fails loudly
 * rather than silently widening or narrowing the window, the same
 * contract lookbackHours, stuckThresholdHours and
 * unvalidatedWindowHours carry: a NaN window read as "everything"
 * would page the whole run history, and read as "nothing" would
 * blind the mode to any real window.
 * @param {object} env
 * @returns {number}
 */
function eventCallerWindowHours(env) {
  const raw = env.EVENT_CALLER_WINDOW_HOURS
  if (raw === undefined || raw === '') return DEFAULT_EVENT_CALLER_WINDOW_HOURS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid EVENT_CALLER_WINDOW_HOURS '${raw}' (expected a positive number)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * The window for `push-dispatch-failure-count`, from
 * PUSH_DISPATCH_WINDOW_HOURS (default 26, a separate constant from
 * the other windows - see DEFAULT_PUSH_DISPATCH_WINDOW_HOURS).
 * Malformed input fails loudly rather than silently widening or
 * narrowing the window, the same contract every window env carries.
 * @param {object} env
 * @returns {number}
 */
function pushDispatchWindowHours(env) {
  const raw = env.PUSH_DISPATCH_WINDOW_HOURS
  if (raw === undefined || raw === '') return DEFAULT_PUSH_DISPATCH_WINDOW_HOURS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid PUSH_DISPATCH_WINDOW_HOURS '${raw}' (expected a positive number)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * The page-walk bound for `stuck-queued-cancel` (the self-heal sweep,
 * issue #7925) and `stuck-queued-residue-count` (the post-sweep
 * re-measure, issue #7947): how many pages of stuck run ids one
 * sweep may list and cancel, and one re-measure may list and
 * classify. A count beyond the walk is cancelled by later canary
 * runs over the same window, so a partial sweep converges instead of
 * growing without bound.
 * @param {object} env
 * @returns {number}
 */
function stuckCancelMaxPages(env) {
  const raw = env.STUCK_CANCEL_MAX_PAGES
  if (raw === undefined || raw === '') return DEFAULT_STUCK_CANCEL_MAX_PAGES
  const parsed = Number(raw)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid STUCK_CANCEL_MAX_PAGES '${raw}' (expected a positive integer)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * The shared id-list page walk behind `stuck-queued-cancel` (the
 * self-heal sweep, issue #7925) and `stuck-queued-residue-count` (the
 * post-sweep re-measure, issue #7947): lists every run still
 * `queued` older than the threshold over the SAME server-side
 * `created=*..<before>` window the count mode reads, per_page=100
 * with the bounded page walk `stuckCancelMaxPages` governs. Both
 * modes need the run IDS (the sweep cancels each, the re-measure
 * classifies each), so the walk returns ids, not the exact total.
 * Extracted once so the two modes cannot drift apart in which runs
 * they read - the detector, the remedy and the re-measure can never
 * disagree about the window's membership (the jscpd ratchet counts a
 * restated copy as a new clone).
 *
 * A dead list query is fatal before any per-run work (a dead query
 * must never read as a clean queue or a resolved window), and an
 * unparsable page (an id that is not a number) must not silently
 * truncate the walk: both exit 1 through this helper, with the
 * mode's own name in the diagnostic.
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.repository - the REPOSITORY env value
 * @param {string} args.beforeIso - the window's upper bound (ISO-8601)
 * @param {number} args.maxPages - the page-walk bound
 * @param {string} args.mode - the calling mode's name (diagnostics)
 * @returns {string[]} the run ids in the window (possibly empty)
 */
function listStuckRunIds({ ghBin, repository, beforeIso, maxPages, mode }) {
  const runIds = []
  for (let page = 1; page <= maxPages; page++) {
    const url = `repos/${repository}/actions/runs?status=queued&created=*..${beforeIso}&per_page=${PER_PAGE}&page=${page}`
    let pageIds
    try {
      pageIds = execFileSync(ghBin, ['api', url, '--jq', '.workflow_runs[].id'], {
        encoding: 'utf8',
        maxBuffer: MAX_BUFFER_BYTES,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
        .trim()
        .split('\n')
        .filter((line) => line !== '')
    } catch (err) {
      process.stderr.write(
        `startup-failure-patrol.mjs: ${mode}: gh api failed for repo=${repository} status=queued window=*..${beforeIso}: ${err.message}\n`,
      )
      process.exit(1)
    }
    if (pageIds.length === 0) break
    // An unparsable page (an id that is not a number) must not
    // silently truncate the walk: fail loudly instead.
    for (const id of pageIds) {
      if (!/^\d+$/.test(id)) {
        process.stderr.write(
          `startup-failure-patrol.mjs: ${mode}: unparsable run id '${id}' for repo=${repository} status=queued\n`,
        )
        process.exit(1)
      }
    }
    runIds.push(...pageIds)
    if (pageIds.length < PER_PAGE) break
  }
  return runIds
}

/**
 * The shared env binding behind `stuck-queued-cancel` (the self-heal
 * sweep, issue #7925) and `stuck-queued-residue-count` (the
 * post-sweep re-measure, issue #7947): both modes read the same five
 * bindings (the repository, the threshold and its window cutoff, the
 * gh binary override, and the page-walk bound) because the detector,
 * the remedy and the re-measure must read the SAME window and the
 * SAME walk bound - a drift here would let the sweep cancel a run the
 * re-measure never classifies, or vice versa. Extracted once so the
 * binding block cannot drift between the two modes (the jscpd ratchet
 * counts a restated copy as a new clone). Each binding's own guard
 * (missing-env, malformed threshold, malformed page bound) fails
 * loudly through its helper.
 *
 * @param {object} env - the process env (with test overrides)
 * @returns {{repository: string, beforeIso: string, ghBin: string, maxPages: number}}
 */
function bindStuckModeEnv(env) {
  const repository = requireEnv('REPOSITORY', env)
  const thresholdHours = stuckThresholdHours(env)
  const now = envNow(env)
  const beforeIso = lookbackCutoff(thresholdHours, now)
  const ghBin = env.GH || 'gh'
  const maxPages = stuckCancelMaxPages(env)
  return { repository, beforeIso, ghBin, maxPages }
}

/**
 * The shared cancel-endpoint probe behind `stuck-queued-cancel` (the
 * self-heal sweep, issue #7925) and `stuck-queued-residue-count` (the
 * post-sweep re-measure, issue #7947): fires the same
 * `POST repos/<repo>/actions/runs/<id>/cancel` both modes fire and
 * returns whether the endpoint accepted it plus the error text it
 * answered when it did not, so the two modes share one request shape
 * and one stderr capture (the jscpd ratchet counts a restated copy as
 * a new clone). The CALLER owns the interpretation: the sweep counts
 * an accepted probe as a cancelled run, the re-measure counts it as
 * resolved residue, and both classify the anchored HTTP statuses
 * (409 a refusal the server still lists queued, 404 gone) themselves.
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.repository - the REPOSITORY env value
 * @param {string} args.runId - the run being cancelled or probed
 * @returns {{accepted: boolean, err: string}} the probe's outcome
 */
function probeRunCancel({ ghBin, repository, runId }) {
  try {
    execFileSync(ghBin, ['api', '-X', 'POST', `repos/${repository}/actions/runs/${runId}/cancel`], {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    return { accepted: true, err: '' }
  } catch (err) {
    return { accepted: false, err: err.stderr?.toString() || err.message || '' }
  }
}

/**
 * The per-run jobs total the class guard reads (issue #7947, the
 * console #25788/#25790 and mcp #1598 port): the zero-jobs predicate
 * IS the run-that-never-starts class signature, so both the sweep
 * (before each destructive cancel POST) and the residue re-measure
 * (before each cancel-probe classification) must verify it through
 * `actions/runs/<id>/jobs` with the same exact-total mechanism
 * (`per_page=1`, the `.total_count` projection) the unvalidated
 * count mode uses. Extracted once so the guard cannot drift between
 * its two callers (the jscpd ratchet counts a restated copy as a new
 * clone).
 *
 * Returns the non-negative integer job count, or throws on a failed
 * or unparsable query - the CALLER owns the polarity (the sweep
 * counts a failure and never cancels; the re-measure counts the run
 * as remaining and never resolves), so a dead measurement can never
 * read as a measured zero in either mode.
 *
 * @param {object} args
 * @param {string} args.ghBin - the gh binary (env.GH override or 'gh')
 * @param {string} args.repository - the REPOSITORY env value
 * @param {string} args.runId - the run whose jobs are counted
 * @returns {number} the run's job count
 */
function queryRunJobCount({ ghBin, repository, runId }) {
  const jobCount = execFileSync(
    ghBin,
    ['api', `repos/${repository}/actions/runs/${runId}/jobs?per_page=1`, '--jq', '.total_count'],
    {
      encoding: 'utf8',
      maxBuffer: MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  ).trim()
  if (!/^\d+$/.test(jobCount)) {
    throw new Error(`unexpected jobs output ${JSON.stringify(jobCount)}`)
  }
  return Number(jobCount)
}

/**
 * The stuck-queued verdict from a measured stuck-run count (the
 * `stuck-queued-count` mode's classification, issue #7904, the port of
 * kubestellar-mcp's stuck-queued-count #1552).
 *
 * `stuck` is the detected state — one or more runs still `queued` older
 * than the threshold, the alarm a caller exists to file — not a mode
 * failure, so a well-formed non-zero count is a valid output the mode
 * prints (`run_count=N`, `status=stuck`, exit 0); the alarm branch
 * (filing the issue, exiting 1) belongs to the caller. `clean` is the
 * healthy window. `query_error` is a failure of the mode's own query
 * and must never read as either: an empty or non-numeric count is a
 * broken query result, not a zero — the same polarity rule
 * patrolLivenessStatus applies to the liveness window.
 *
 * @param {number|string} runCount - the measured count, or the literal
 *        string "unknown" when the query failed
 * @returns {'clean'|'stuck'|'query_error'} the status vocabulary
 */
export function stuckQueuedStatus(runCount) {
  if (runCount === 'unknown') return 'query_error'
  const n = Number(runCount)
  if (runCount === '' || runCount === undefined || runCount === null) return 'query_error'
  if (!Number.isFinite(n) || n < 0) return 'query_error'
  return n > 0 ? 'stuck' : 'clean'
}

/**
 * The clock `list-runs` computes its window from. `NOW` is a test
 * override only (the workflow never sets it); absent it, the real
 * clock. Reading it here — not just in patrol-body — keeps the two
 * modes on one clock in tests and stops the CLI tests aging out as
 * the fixture timestamps drift behind the wall clock: with the real
 * clock, filterRunsToWindow drops every fixture line once `now`
 * passes the newest `created_at` + LOOKBACK_HOURS.
 * @param {object} env
 * @returns {Date}
 */
function envNow(env) {
  const raw = env.NOW
  if (raw === undefined || raw === '') return new Date()
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) {
    // Same contract as LOOKBACK_HOURS: a malformed override fails the
    // patrol loudly rather than silently falling back to the real
    // clock (which would widen or narrow the window unnoticed).
    process.stderr.write(
      `startup-failure-patrol.mjs: invalid NOW '${raw}' (expected an ISO-8601 instant)\n`,
    )
    process.exit(1)
  }
  return parsed
}

/**
 * `maxBuffer` for the policy-list/detail calls. The responses are a few
 * kilobytes; 1 MiB is generous headroom without the runs query's own
 * large bound.
 */
const POLICY_MAX_BUFFER_BYTES = 1024 * 1024

/**
 * Best-effort read of the repository's Actions policy details (issue
 * #7894, the console #25668 canonical fix ported). Returns null (never
 * throws) on any failure so the caller falls back to POLICY_CUTOFF /
 * DEFAULT_POLICY_CUTOFF_ISO; the failure is logged to stderr because a
 * silent fallback would hide a token-permission change that quietly
 * pins the cutoff to the built-in default. The policies endpoint needs
 * an admin-scoped read the repository token the patrol runs with lacks,
 * so a 403 is the expected live shape on the runner - the lookup is
 * best-effort BY DESIGN, and the fallbacks below carry the window,
 * loudly.
 * @param {string} ghBin
 * @param {string} repository
 * @returns {Array<object>|null} policy detail objects, or null
 */
function fetchPolicyDetails(ghBin, repository) {
  try {
    const listJson = execFileSync(ghBin, ['api', buildPoliciesUrl(repository)], {
      encoding: 'utf8',
      maxBuffer: POLICY_MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const policies = parsePolicyList(listJson)
    const details = []
    for (const policy of policies) {
      const detailJson = execFileSync(ghBin, ['api', buildPolicyUrl(repository, policy.id)], {
        encoding: 'utf8',
        maxBuffer: POLICY_MAX_BUFFER_BYTES,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      details.push(JSON.parse(detailJson))
    }
    return details
  } catch (err) {
    process.stderr.write(
      `startup-failure-patrol.mjs: list-runs: policy lookup failed for repo=${repository}: ${err.message}; falling back to ${POLICY_CUTOFF_ENV} / ${DEFAULT_POLICY_CUTOFF_ISO}\n`,
    )
    return null
  }
}

/**
 * The burst cutoff, in epoch milliseconds, that list-runs filters the
 * window against: a run created before the repository Actions policy
 * allowing `pull_request_target` existed cannot evidence a current
 * failure and must not count toward a burst (the 2026-12-10 re-filing
 * of five settled bursts).
 *
 * Resolution order: the policy API's earliest active enabling
 * `created_at`; then the POLICY_CUTOFF override; then
 * DEFAULT_POLICY_CUTOFF_ISO. A malformed POLICY_CUTOFF fails the patrol
 * loudly (same contract as LOOKBACK_HOURS): reading it as "no cutoff"
 * would re-open the re-filing bug, and reading it as "far future" would
 * blind the patrol. Epoch 0 (1970-01-01T00:00:00Z) legitimately
 * disables the cutoff for the window-filter tests, so emptiness (not
 * smallness) is the refusal condition.
 * @param {string} ghBin
 * @param {string} repository
 * @param {object} env
 * @returns {number} epoch ms
 */
function policyCutoffMs(ghBin, repository, env) {
  const details = fetchPolicyDetails(ghBin, repository)
  if (details !== null) {
    const fromPolicy = resolvePolicyCutoffMs(details)
    if (fromPolicy !== null) return fromPolicy
    process.stderr.write(
      `startup-failure-patrol.mjs: list-runs: no active policy allows pull_request_target in repo=${repository}; falling back to ${POLICY_CUTOFF_ENV} / ${DEFAULT_POLICY_CUTOFF_ISO}\n`,
    )
  }
  const raw = env[POLICY_CUTOFF_ENV]
  if (raw !== undefined && raw !== '') {
    const parsed = Date.parse(raw)
    if (!Number.isFinite(parsed)) {
      process.stderr.write(
        `startup-failure-patrol.mjs: invalid ${POLICY_CUTOFF_ENV} '${raw}' (expected an ISO-8601 instant)\n`,
      )
      process.exit(1)
    }
    return parsed
  }
  process.stderr.write(
    `startup-failure-patrol.mjs: list-runs: using the recorded activation instant ${DEFAULT_POLICY_CUTOFF_ISO} as the burst cutoff\n`,
  )
  return Date.parse(DEFAULT_POLICY_CUTOFF_ISO)
}

function fetchPage(ghBin, repository, sinceIso, page) {
  const url = buildRunsUrl(repository, sinceIso, page)
  // Server-side --jq projection: the raw runs page for the
  // 2026-12-04/05 burst exceeded 1 MiB, past execFileSync's 1 MiB
  // default maxBuffer, which killed list-runs with ENOBUFS on page 1
  // on exactly the burst day the patrol exists for. RUNS_JQ projects
  // to the four TSV fields plus the page_runs marker so the child's
  // stdout stays in kilobytes regardless of window size; the
  // maxBuffer bound covers the degenerate projected case.
  return execFileSync(ghBin, ['api', url, '--jq', RUNS_JQ], {
    encoding: 'utf8',
    maxBuffer: MAX_BUFFER_BYTES,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

export function main(mode, env = process.env, stdout = process.stdout) {
  switch (mode) {
    case 'list-runs': {
      const repository = requireEnv('REPOSITORY', env)
      const ghBin = env.GH || 'gh'
      const hours = lookbackHours(env)
      const now = envNow(env)
      const sinceIso = lookbackCutoff(hours, now)
      // The burst cutoff (issue #7894, the console #25668 canonical fix
      // ported): a run created before the repository Actions policy
      // allowing `pull_request_target` existed cannot evidence a current
      // failure and must not count toward a burst. The 2026-12-10
      // re-filing was exactly this shape: each sibling's patrol re-filed
      // a settled burst because its 26-hour lookback still held runs
      // created 15:01-15:14Z Dec 9, before the policies (ids 28092-28097)
      // existed at 15:27Z. Pre-fix history was being counted as current
      // failure. Resolution order (see policyCutoffMs above): the policy
      // API's earliest active enabling created_at; then POLICY_CUTOFF;
      // then the recorded activation instant. Resolved BEFORE the walk so
      // the policy reads do not interleave with the run pages. Every
      // burst step downstream is gated on run_count != '0', so filtering
      // the runs before the write makes "at least one post-policy
      // startup_failure before filing" hold by construction - a window
      // of only pre-policy runs reads as a clean window.
      const cutoffMs = policyCutoffMs(ghBin, repository, env)
      const runLines = []
      let windowTotal = null
      let fetchedTotal = 0
      // Pages are fetched until one returns fewer than PER_PAGE raw
      // runs (that partial page is the last), with the MAX_PAGES cap
      // so a pathological result set cannot loop a scheduled job
      // forever. The 2026-12-04/05 burst put 1000+ runs in this
      // repository alone: a single per_page=100 page silently
      // truncated the window by exactly the runs that mattered (the
      // oldest ones, which establish burst duration). The cap-exhaust
      // branch below fails the mode rather than reporting a truncated
      // burst as the whole window — a capped walk must not report a
      // ceiling as if it were the window.
      for (let page = 1; page <= MAX_PAGES; page++) {
        let pageTsv
        try {
          pageTsv = fetchPage(ghBin, repository, sinceIso, page)
        } catch (err) {
          process.stderr.write(
            `startup-failure-patrol.mjs: list-runs: gh api failed for repo=${repository} page=${page}: ${err.message}\n`,
          )
          process.exit(1)
        }
        runLines.push(pageTsv)
        // Raw runs collected so far, summed per page (pageRunCount is
        // the current page's raw count, BEFORE the event filter): this
        // is the number the cap check compares against the API's
        // total_count, so it must count every fetched page exactly
        // once. The window total rides the same projected page as a
        // marker line (no extra API call); once captured it is never
        // unset by a later page that omits it.
        fetchedTotal += pageRunCount(pageTsv)
        const pageTotal = pageWindowTotal(pageTsv)
        if (pageTotal !== null) windowTotal = pageTotal
        if (!hasMorePages(pageRunCount(pageTsv))) break
        if (page === MAX_PAGES) {
          // The cap-exhaustion contract (homebrew-tap #905's shape, the
          // contract the accepted #25472 class names): when the walk
          // consumed MAX_PAGES full pages without a partial one, the
          // fetched total is compared against the API's own
          // window_total for the same query, so the three real cases
          // are distinguished instead of all collapsing into one
          // blanket failure:
          //   - the window is larger than the cap fetched -> exit 1
          //     with a diagnostic naming BOTH numbers (a truncated
          //     burst must never be reported as the whole window; the
          //     runs a cap drops are the oldest ones, which establish
          //     burst duration);
          //   - the cap exactly covered the window (fetched >= total)
          //     -> exit 0 and report in full (the guard does not
          //     false-alarm on the exact 1000-run boundary);
          //   - no numeric total_count to verify against -> exit 1 as
          //     unverified-capped, never assumed complete (a stub or
          //     API variant that omits total_count leaves no silent
          //     path either way).
          if (windowTotal !== null && windowTotal > fetchedTotal) {
            process.stderr.write(
              `startup-failure-patrol.mjs: list-runs: page cap truncated the window for repo=${repository}: the API reports ${windowTotal} startup_failure runs since ${sinceIso} but the ${MAX_PAGES}-page walk fetched only ${fetchedTotal}; raise MAX_PAGES (currently ${MAX_PAGES} pages x ${PER_PAGE} runs) so the patrol reports the whole window - the burst class's oldest runs, which establish burst duration, are the ones a cap drops first (#846's page-ceiling class, one tier up; tap #905's contract)\n`,
            )
            process.exit(1)
          }
          if (windowTotal === null) {
            process.stderr.write(
              `startup-failure-patrol.mjs: list-runs: page cap reached for repo=${repository} and the API response carried no window total to verify against: fetched ${fetchedTotal} runs in ${MAX_PAGES} full pages; raise MAX_PAGES (currently ${MAX_PAGES} pages x ${PER_PAGE} runs) or verify the window total by hand - a capped walk must not report a truncated window as complete (#846's page-ceiling class, one tier up; tap #905's contract)\n`,
            )
            process.exit(1)
          }
        }
      }
      // The pagination markers are bookkeeping between fetchPage and
      // this point; the list-runs contract is TSV-only (the workflow
      // counts lines and pipes the output into patrol-body, neither of
      // which can consume a marker line).
      //
      // filterRunsAfterCutoff after the window filter: a run created
      // before the repository's pull_request_target policy existed is
      // settled history, not current evidence, even when it falls inside
      // the 26-hour lookback. Filtering it out here makes the workflow's
      // run_count-based gate carry the "at least one post-policy
      // startup_failure before filing" rule with no extra wiring: a
      // window holding only pre-policy runs reads as a clean window
      // (run_count 0), so it resolves a tracker instead of re-filing a
      // settled burst (the 2026-12-10 re-filing).
      stdout.write(
        filterRunsAfterCutoff(
          filterRunsToWindow(stripPageMarkers(runLines.join('')), hours, now),
          cutoffMs,
        ),
      )
      return 0
    }
    case 'patrol-body': {
      const repository = requireEnv('REPOSITORY', env)
      const hours = lookbackHours(env)
      const now = env.NOW
        ? envNow(env).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
        : new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
      const tsv = readFileSyncUtf8()
      stdout.write(
        renderPatrolBody({
          repository,
          tsv,
          lookbackHours: hours,
          now,
          patrolRunUrl: env.PATROL_RUN_URL || '',
        }),
      )
      return 0
    }
    case 'clean-window-body': {
      const repository = requireEnv('REPOSITORY', env)
      const hours = lookbackHours(env)
      const now = env.NOW
        ? envNow(env).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
        : new Date().toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
      stdout.write(
        renderCleanWindowBody({
          repository,
          lookbackHours: hours,
          now,
          patrolRunUrl: env.PATROL_RUN_URL || '',
        }),
      )
      return 0
    }
    case 'patrol-summary': {
      const repository = requireEnv('REPOSITORY', env)
      const status = requireEnv('PATROL_STATUS', env)
      const runCount = requireEnv('RUN_COUNT', env)
      const hours = lookbackHours(env)
      // Validate the caller's status against the vocabulary the record
      // documents, so a typo in the workflow's env wiring fails the
      // step instead of emitting a record nothing can interpret.
      const normalized = patrolStatus(status === 'pass' ? 0 : status === 'burst' ? 1 : 'unknown')
      if (normalized !== status) {
        process.stderr.write(
          `startup-failure-patrol.mjs: invalid PATROL_STATUS '${status}' (expected pass|burst|query_error)\n`,
        )
        process.exit(1)
      }
      // The stuck-queued legs (issue #7918, the console #25737 shape):
      // STUCK_STATUS and STUCK_RUN_COUNT come from the canary's
      // "Check for stuck queued runs" step (#7910's wiring). Both are
      // optional so a caller that measures no stuck window (a sibling
      // port, a by-hand run) still gets a record - with unknown legs,
      // never clean ones. A bound STUCK_STATUS is validated against
      // stuckQueuedStatus's vocabulary for the same reason PATROL_STATUS
      // is: a typo in the env wiring fails the step instead of emitting
      // a record nothing can interpret.
      const stuckStatus = env.STUCK_STATUS === undefined || env.STUCK_STATUS === '' ? 'unknown' : env.STUCK_STATUS
      const stuckRunCount = env.STUCK_RUN_COUNT === undefined || env.STUCK_RUN_COUNT === '' ? 'unknown' : env.STUCK_RUN_COUNT
      // The bound fallback pair reads as the absent measurement (issue
      // #7973, the both-legs-or-neither rule): the workflow half's own
      // binding arms deliver the literal unknown on BOTH legs when the
      // stuck step is skipped or dies before publishing
      // (`steps.stuck.outputs.status || 'unknown'` and its count
      // twin), so that exact pair must not fail the run (the
      // fail-safe direction the kb sibling's #4189 finding and #4193
      // fix established). unknown riding any other value - a numeric
      // count above all - is a half-captured measurement, the same
      // broken hand-off the count cross-check below rejects.
      if (stuckStatus === 'unknown' && stuckRunCount !== 'unknown') {
        process.stderr.write(
          `startup-failure-patrol.mjs: STUCK_STATUS 'unknown' pairs only with STUCK_RUN_COUNT 'unknown' (got '${stuckRunCount}'; the fallback arms deliver both legs or neither)\n`,
        )
        process.exit(1)
      }
      if (stuckStatus !== 'unknown') {
        const normalizedStuck = stuckQueuedStatus(stuckStatus === 'clean' ? 0 : stuckStatus === 'stuck' ? 1 : 'unknown')
        if (normalizedStuck !== stuckStatus) {
          process.stderr.write(
            `startup-failure-patrol.mjs: invalid STUCK_STATUS '${stuckStatus}' (expected clean|stuck|query_error)\n`,
          )
          process.exit(1)
        }
        // A bound status carries a count bound to the same vocabulary:
        // clean pairs with 0, stuck with a positive integer, and
        // query_error with the literal unknown - anything else is a
        // broken binding, not a measurement.
        const normalizedCount = stuckQueuedStatus(stuckRunCount)
        if (normalizedCount !== stuckStatus) {
          process.stderr.write(
            `startup-failure-patrol.mjs: STUCK_RUN_COUNT '${stuckRunCount}' does not match STUCK_STATUS '${stuckStatus}' (expected ${stuckStatus === 'clean' ? '0' : stuckStatus === 'stuck' ? 'a positive integer' : 'unknown'})\n`,
          )
          process.exit(1)
        }
      }
      // The stuck arm's action leg (issue #7932, the mcp #1573 /
      // console #25766 class): what the canary's stuck step did about
      // the window the stuck legs measured - its alarm branch (file or
      // comment on the tracker) or its self-heal sweep, neither of
      // which writes PATROL_ACTION, so without this leg a run that
      // files the stuck tracker records "unknown" for what it did
      // (live: canary run 48956795731 commented on #7925 at
      // 09:17:04Z and emitted action "unknown" one second later).
      // Optional like the stuck legs are - unset means no stuck
      // action was bound, and the record carries "unknown", never
      // "none" (an absent binding must not read as a measured
      // did-nothing). A bound value is validated against the
      // STUCK_ACTION_VOCABULARY for the same reason STUCK_STATUS is:
      // a typo in the workflow's env wiring fails the step instead
      // of emitting a record nothing can interpret.
      const stuckAction = env.STUCK_ACTION === undefined || env.STUCK_ACTION === '' ? 'unknown' : env.STUCK_ACTION
      if (!STUCK_ACTION_VOCABULARY.includes(stuckAction)) {
        process.stderr.write(
          `startup-failure-patrol.mjs: invalid STUCK_ACTION '${stuckAction}' (expected ${STUCK_ACTION_VOCABULARY.join('|')})\n`,
        )
        process.exit(1)
      }
      // The status/action pair coherence (issue #7973, the mcp
      // sibling's #1595 and kb sibling's #4197 residual class, the
      // orphan ops/dec13-pair-coherence-7938 branch re-landed): the
      // workflow writes stuck_action on the exit path its own
      // measurement selected, so a measured stuck_status pins what
      // the arm's action leg may say - a clean window only reaches
      // the arm that filed nothing (none), the sweep that cleared it
      // (cancel_clean) or no binding at all (unknown), a stuck
      // window always reaches a filing or sweeping arm (never none:
      // the arm that measured a stuck window and recorded doing
      // nothing is the invisible-action shape the stuck_action leg
      // exists to prevent), and a dead query exits before any write
      // so its action stays the literal unknown. An unknown status
      // keeps any in-vocabulary action, the same one-sided rule the
      // count checks carry.
      if (stuckStatus === 'clean' && stuckAction !== 'none' && stuckAction !== 'cancel_clean' && stuckAction !== 'unknown') {
        process.stderr.write(
          `startup-failure-patrol.mjs: a clean STUCK_STATUS requires STUCK_ACTION none, cancel_clean or unknown (got '${stuckAction}'; a clean window only reaches the arm that filed nothing)\n`,
        )
        process.exit(1)
      }
      if (stuckStatus === 'stuck' && stuckAction === 'none') {
        process.stderr.write(
          `startup-failure-patrol.mjs: a stuck STUCK_STATUS requires a filing or sweeping STUCK_ACTION, not none (got '${stuckAction}'; the arm that measured a stuck window and did nothing is the shape this record exists to prevent)\n`,
        )
        process.exit(1)
      }
      if (stuckStatus === 'query_error' && stuckAction !== 'unknown') {
        process.stderr.write(
          `startup-failure-patrol.mjs: a query_error STUCK_STATUS requires the STUCK_ACTION literal unknown (got '${stuckAction}'; a dead stuck query exits before any action write)\n`,
        )
        process.exit(1)
      }
      // The unvalidated legs (issue #7929, the same shape the stuck
      // legs carry): UNVALIDATED_STATUS and UNVALIDATED_RUN_COUNT come
      // from the canary's "Check for merged-without-validation runs"
      // step (#7929's wiring). Both are optional so a caller that
      // measures no unvalidated window still gets a record - with
      // unknown legs, never clean ones. A bound status is validated
      // against unvalidatedStatus's vocabulary and cross-checked
      // against its count for the same reasons the stuck legs are,
      // through the shared per-window validator (readWindowLegs) so
      // the jscpd ratchet counts the next window as one call, not a
      // new clone.
      const { status: unvalidatedStatusLeg, runCount: unvalidatedRunCount, action: unvalidatedAction } = readWindowLegs({
        env,
        prefix: 'UNVALIDATED',
        statusFn: unvalidatedStatus,
        actionVocabulary: UNVALIDATED_ACTION_VOCABULARY,
        windowLabel: 'an unvalidated window',
        shortLabel: 'unvalidated',
      })

      // The event-caller legs (issue #8067, the #8062 mode's record
      // half): EVENT_CALLER_STATUS and EVENT_CALLER_RUN_COUNT come
      // from the canary's "Check for event-caller startup failures"
      // step (the workflow half #8067 tracks). Both are optional so a
      // caller that measures no event-caller window still gets a
      // record - with unknown legs, never clean ones. A bound status
      // is validated against eventCallerRecordStatus's vocabulary and
      // cross-checked against its count for the same reasons the
      // stuck and unvalidated legs are, through the shared
      // per-window validator (readWindowLegs).
      const { status: eventCallerStatusLeg, runCount: eventCallerRunCount, action: eventCallerAction } = readWindowLegs({
        env,
        prefix: 'EVENT_CALLER',
        statusFn: eventCallerRecordStatus,
        actionVocabulary: EVENT_CALLER_ACTION_VOCABULARY,
        windowLabel: 'an event-caller window',
        shortLabel: 'event-caller',
      })

      // The push/dispatch legs (issue #8319, the record half of the
      // push-dispatch-failure-count mode): PUSH_DISPATCH_STATUS and
      // PUSH_DISPATCH_RUN_COUNT come from the canary's "Check for
      // push/dispatch startup failures" step. Both are optional so a
      // caller that measures no push/dispatch window still gets a
      // record - with unknown legs, never clean ones. A bound status
      // is validated against pushDispatchStatus's vocabulary and
      // cross-checked against its count for the same reasons the
      // stuck, unvalidated and event-caller legs are, through the
      // shared per-window validator (readWindowLegs).
      const { status: pushDispatchStatusLeg, runCount: pushDispatchRunCount, action: pushDispatchAction } = readWindowLegs({
        env,
        prefix: 'PUSH_DISPATCH',
        statusFn: pushDispatchStatus,
        actionVocabulary: PUSH_DISPATCH_ACTION_VOCABULARY,
        windowLabel: 'a push/dispatch window',
        shortLabel: 'push/dispatch',
      })

      // The check-run-stuck legs (issue #8329, the
      // check-run-stuck-count mode's record half): CHECK_RUN_STUCK_STATUS
      // and CHECK_RUN_STUCK_RUN_COUNT come from the canary's "Check
      // for check-runs stuck in_progress on completed suites" step.
      // Both are optional so a caller that measures no
      // check-run-stuck window still gets a record - with unknown
      // legs, never clean ones. A bound status is validated against
      // checkRunStuckStatus's vocabulary and cross-checked against
      // its count for the same reasons the event-caller legs are,
      // through the shared per-window validator (readWindowLegs).
      const { status: checkRunStuckStatusLeg, runCount: checkRunStuckRunCount, action: checkRunStuckAction } = readWindowLegs({
        env,
        prefix: 'CHECK_RUN_STUCK',
        statusFn: checkRunStuckStatus,
        actionVocabulary: CHECK_RUN_STUCK_ACTION_VOCABULARY,
        windowLabel: 'a check-run-stuck window',
        shortLabel: 'check-run-stuck',
      })
      // The run-wide action leg (issue #7973, the tap sibling's #1028
      // class - its run-wide CANARY_ACTION guard closed the same gap
      // on that record today, and the kb sibling filed its PATROL_ACTION
      // twin as #4238): what the burst arm's steps did about the
      // window, read through the shared PATROL_ACTION_VOCABULARY so a
      // typo'd binding fails the step instead of emitting a record
      // nothing can interpret - the same fail-fast contract every
      // other leg carries. The run-wide status/action coherence keys
      // on the burst arm's own step gating: a pass window only
      // reaches the arm that filed nothing (none), the clean-window
      // resolution comment (clean_window) or no binding (unknown); a
      // burst window always reaches a filing arm (never none - the
      // invisible-filing shape); a query_error status never reached
      // any filing step. An unknown action keeps every status (the
      // one-sided rule), so a caller that binds no PATROL_ACTION is
      // never refused (the canary's summary step binds the liveness
      // arm's own filing word since issue #8022, and its fallback
      // reads unknown only on a dead query, where the step never
      // wrote one).
      const patrolAction = env.PATROL_ACTION === undefined || env.PATROL_ACTION === '' ? 'unknown' : env.PATROL_ACTION
      if (!PATROL_ACTION_VOCABULARY.includes(patrolAction)) {
        process.stderr.write(
          `startup-failure-patrol.mjs: invalid PATROL_ACTION '${patrolAction}' (expected ${PATROL_ACTION_VOCABULARY.join('|')})\n`,
        )
        process.exit(1)
      }
      if (status === 'pass' && patrolAction !== 'none' && patrolAction !== 'clean_window' && patrolAction !== 'unknown') {
        process.stderr.write(
          `startup-failure-patrol.mjs: a pass PATROL_STATUS requires PATROL_ACTION none, clean_window or unknown (got '${patrolAction}'; the burst filing steps are gated on a non-zero count and never ran)\n`,
        )
        process.exit(1)
      }
      if (status === 'burst' && patrolAction !== 'issue' && patrolAction !== 'comment' && patrolAction !== 'unknown') {
        process.stderr.write(
          `startup-failure-patrol.mjs: a burst PATROL_STATUS requires a filing PATROL_ACTION (issue or comment), not '${patrolAction}'; a burst window always reaches a filing arm, and none is the invisible-filing shape the action leg exists to prevent)\n`,
        )
        process.exit(1)
      }
      if (status === 'query_error' && patrolAction !== 'unknown' && patrolAction !== 'none' && patrolAction !== 'skipped') {
        process.stderr.write(
          `startup-failure-patrol.mjs: a query_error PATROL_STATUS requires PATROL_ACTION none, skipped or unknown (got '${patrolAction}'; a dead list query never reaches a filing step, and the live binding's fallback arm names it skipped)\n`,
        )
        process.exit(1)
      }
      const record = buildPatrolSummaryRecord({
        status,
        runCount,
        lookbackHours: hours,
        action: patrolAction,
        stuckStatus,
        stuckRunCount,
        stuckAction,
        unvalidatedStatus: unvalidatedStatusLeg,
        unvalidatedRunCount,
        unvalidatedAction,
        eventCallerStatus: eventCallerStatusLeg,
        eventCallerRunCount,
        eventCallerAction,
        pushDispatchStatus: pushDispatchStatusLeg,
        pushDispatchRunCount,
        pushDispatchAction,
        checkRunStuckStatus: checkRunStuckStatusLeg,
        checkRunStuckRunCount,
        checkRunStuckAction,
      })
      stdout.write(`PATROL_SUMMARY: ${JSON.stringify(record)}\n`)
      if (env.GITHUB_STEP_SUMMARY) {
        const rows = PATROL_SUMMARY_ROWS.map(
          ([key, label]) => `| ${label} | ${record[key]} |`,
        ).join('\n')
        appendFileSync(env.GITHUB_STEP_SUMMARY, `### Startup Failure Patrol\n\n| Field | Value |\n|-------|-------|\n${rows}\n\n`)
      }
      // A query_error (or an unexpected status value) must not read as
      // a passing patrol: the record is emitted first (so the failure
      // is still grep-able), then the exit status carries it to the
      // job conclusion for an if: always() step. The stuck legs carry
      // the same rule: a stuck query_error reds this step even though
      // the stuck step that measured it already red it (this step runs
      // if: always(), so it is the step that can wash the red out),
      // while a stuck detection (the canary's stuck step detecting its
      // class) is an incident marker, not a record failure - the alarm
      // exit belongs to the step that filed the tracker. The
      // unvalidated legs carry the identical rule.
      if (status !== 'pass' && status !== 'burst') return 1
      if (stuckStatus === 'query_error') return 1
      if (unvalidatedStatusLeg === 'query_error') return 1
      if (eventCallerStatusLeg === 'query_error') return 1
      if (pushDispatchStatusLeg === 'query_error') return 1
      if (checkRunStuckStatusLeg === 'query_error') return 1
      return 0
    }
    case 'select-tracker': {
      // The extracted dedup selection (issue #7860, the accepted
      // console-marketplace#1245 class, this repository's instance):
      // the two patrol-workflow sites each pasted the same
      // search-then-reduce block inline; this mode is that block,
      // once. Number on stdout, the multi-match warning on stderr,
      // exit 1 on a dead or unparseable query so a broken dedup never
      // reads as no-open-issue. The two sites collapse to one
      // invocation each plus their own exists/issue_number handling.
      const repository = requireEnv('REPOSITORY', env)
      const title = requireEnv('TITLE', env)
      const ghBin = env.GH || 'gh'
      const { number } = runSelectTrackerQuery({
        ghBin,
        repository,
        title,
        env,
        modeLabel: 'select-tracker',
      })
      if (number !== '') {
        stdout.write(`${number}\n`)
      }
      return 0
    }
    case 'patrol-liveness-count': {
      // The liveness observer for the patrol itself (issue #7883, the
      // docs port of the landed sibling modes): counts the PATROL
      // WORKFLOW'S OWN runs over a server-side window. Every other
      // mode in this file runs only when the patrol runs, so none of
      // them can observe the patrol's absence.
      const repository = requireEnv('REPOSITORY', env)
      const windowHours = livenessWindowHours(env)
      const now = envNow(env)
      const sinceIso = lookbackCutoff(windowHours, now)
      const url = buildPatrolLivenessUrl(repository, sinceIso)
      // A renamed patrol file fails the query loudly rather than
      // silently counting some other workflow's runs: the pinned
      // workflow path 404s, which reads as a failed query rather than
      // a healthy window.
      const count = queryRunCount({
        ghBin: env.GH || 'gh',
        url,
        mode: 'patrol-liveness-count',
        context: `repo=${repository} workflow=startup-failure-patrol.yml window=${sinceIso}..*`,
      })
      // Zero runs is the DETECTED state and still exits 0: the alarm
      // branch (filing the liveness issue, exiting 1 to red the canary
      // job) belongs to the canary caller, not this mode. The
      // classification is exported for tests and callers that want the
      // verdict vocabulary instead of parsing the count.
      stdout.write(`run_count=${count}\n`)
      stdout.write(`status=${patrolLivenessStatus(count)}\n`)
      return 0
    }
    case 'stuck-queued-count': {
      // The stuck-run observer (issue #7904, the run-that-never-starts
      // class, the port of kubestellar-mcp's stuck-queued-count #1552):
      // counts this repository's workflow runs that are STILL `queued`
      // older than STUCK_THRESHOLD_HOURS. A run that never starts has
      // no conclusion, no jobs and no events, so no other mode or
      // workflow in this repository can observe it (the canary counts
      // the patrol's own runs; list-runs queries concluded
      // startup_failure runs). The window is stated once, server-side,
      // in the created=*..<before> parameter, so legitimately-queued
      // young runs are excluded by the API, not by a client-side
      // filter that could disagree with it.
      const repository = requireEnv('REPOSITORY', env)
      const thresholdHours = stuckThresholdHours(env)
      const now = envNow(env)
      const beforeIso = lookbackCutoff(thresholdHours, now)
      const url = buildStuckQueuedUrl(repository, beforeIso)
      const count = queryRunCount({
        ghBin: env.GH || 'gh',
        url,
        mode: 'stuck-queued-count',
        context: `repo=${repository} status=queued window=*..${beforeIso}`,
      })
      // A non-zero count is the DETECTED state and still exits 0: the
      // alarm branch (filing the stuck-run issue, exiting 1 to red the
      // caller) belongs to the caller, not this mode - the same
      // polarity patrol-liveness-count carries for its stale window.
      stdout.write(`run_count=${count}\n`)
      stdout.write(`status=${stuckQueuedStatus(count)}\n`)
      return 0
    }

    case 'merged-fork-unvalidated-count': {
      // The merged-without-validation observer (issue #7929; the
      // final-head filter is issue #7953): counts this repository's
      // `pull_request` runs concluded `failure` whose jobs endpoint
      // reports zero jobs at the PR's final head — the record a fork PR
      // leaves when prow's tide merges it while its GitHub Actions
      // workflows were never approved (never started, flipped to
      // `failure` at merge time). No other mode or workflow in this
      // repository can observe the class (list-runs queries
      // `startup_failure`, stuck-queued-count queries runs still
      // `queued`, patrol-liveness-count counts the patrol itself), and
      // a `workflow_run`-triggered arm can never see a run that never
      // started — the same argument that forced the patrol shape.
      const repository = requireEnv('REPOSITORY', env)
      const windowHours = unvalidatedWindowHours(env)
      const now = envNow(env)
      // The real window's lower bound (kept for the record's
      // semantics) and the FETCH bound (issue #8306, the console-kb
      // #4536 fix shape): the class's runs conclude `failure` at
      // merge time while the server-side `created=` filter keys on
      // push time, and the endpoint has no `updated=` filter, so the
      // fetch widens to DEFAULT_UNVALIDATED_FETCH_WINDOW_HOURS (or
      // the window itself, whichever is larger) and the real window
      // is restored client-side on each row's `updated_at`.
      const sinceIso = lookbackCutoff(windowHours, now)
      const fetchSinceIso = unvalidatedFetchCutoff(windowHours, now)
      const ghBin = env.GH || 'gh'
      const candidates = queryUnvalidatedCandidates({
        ghBin,
        repository,
        fetchSinceIso,
        windowHours,
        now,
        env,
      })
      const count = countZeroJobRuns({
        ghBin,
        repository,
        candidates,
        env,
      })
      // A non-zero count is the DETECTED state and still exits 0: the
      // alarm branch (filing the unvalidated-merge issue, exiting 1 to
      // red the caller) belongs to the caller, not this mode - the
      // same polarity stuck-queued-count carries for its window.
      stdout.write(`run_count=${count}\n`)
      stdout.write(`status=${unvalidatedStatus(count)}\n`)
      return 0
    }
    case 'event-caller-failure-count': {
      // The event-triggered reusable-caller observer (issue #8062,
      // the docs port of the org-wide class console-kb #4311,
      // console #26039, kubestellar-mcp #1712 and homebrew-tap #1108
      // carry): counts the watch table's eight event-triggered
      // workflows (add-help-wanted, ai-fix, assignment-helper,
      // copilot-automation, copilot-dco, feedback, greetings,
      // label-helper - the
      // entire-job-body infra reusable callers; the two dual-trigger
      // members, ai-fix and greetings, are in the table for their
      // `issues`-event runs, which the burst projection drops - the
      // #8092 widening; copilot-automation for its dispatched runs,
      // whose workflow_dispatch event the same projection drops -
      // the #8319 dispatch-member widening) whose runs concluded
      // `startup_failure` in the
      // EVENT_CALLER_WINDOW_HOURS window. No existing detector can
      // see this class: list-runs filters to the
      // `pull_request_target` burst event server-side by design, the
      // canary's liveness window counts the patrol's own runs, the
      // stuck-queued window holds runs that never concluded, the
      // unvalidated window reads plain-`failure` `pull_request`
      // runs, and a `workflow_run`-triggered arm can never observe a
      // `startup_failure` source at all (console-kb#3980). The
      // recorded instances: 28 label-helper + 3 feedback runs over
      // 41.8 hours in June 2026 (the stale `1a04a3fd` infra pin, the
      // #6171 class on files #6171 never named; no tracker was ever
      // filed for any of them), the 21 Greetings `issues`-event
      // `startup_failure` runs spanning 151.9 hours in the same
      // June-July #6171 window (the #8092 widening's own instance),
      // plus the two Dec-7 assignment-helper runs in the org-wide
      // burst tail.
      const repository = requireEnv('REPOSITORY', env)
      const ghBin = env.GH || 'gh'
      const windowHours = eventCallerWindowHours(env)
      const now = envNow(env)
      const sinceIso = lookbackCutoff(windowHours, now)
      // The upper bound is the walk's own clock, floored to the
      // second (windowUntilIso's contract: an open-ended `..*` page
      // serves the repository's NEWEST matching runs, so a historical
      // by-hand run would page through every newer run first).
      const untilIso = windowUntilIso(now)
      let runCount = 0
      for (let page = 1; page <= EVENT_CALLER_MAX_PAGES; page++) {
        let pageOutput
        try {
          pageOutput = execFileSync(
            ghBin,
            [
              'api',
              buildEventCallerFailureUrl(repository, sinceIso, page, untilIso),
              '--jq',
              buildEventCallerJq(EVENT_CALLER_WATCH_NAMES),
            ],
            {
              encoding: 'utf8',
              maxBuffer: MAX_BUFFER_BYTES,
              stdio: ['ignore', 'pipe', 'ignore'],
            },
          )
        } catch (err) {
          process.stderr.write(
            `startup-failure-patrol.mjs: event-caller-failure-count: gh api failed for repo=${repository} page=${page} window=${sinceIso}..${untilIso}: ${err.message}\n`,
          )
          process.exit(1)
        }
        // The id lines are every non-marker, non-empty line of the
        // projected page (parseProjectedIdLines); an id that is not
        // a number is an unparsable page (stub drift or a corrupt
        // response), never a silent undercount: fail loudly with the
        // page named.
        const ids = parseProjectedIdLines(pageOutput)
        validateProjectedIds(ids, 'event-caller-failure-count', repository, page)
        runCount += ids.length
        // Pagination keys on the page's RAW count (before the name
        // filter): a full mixed page is the incident shape - the
        // June window interleaved Label Helper with Greetings runs -
        // so keying on the filtered count would read any full mixed
        // page as partial and stop the walk early, truncating the
        // window. Stops on the first partial page.
        const rawCount = pageRunCount(pageOutput)
        if (!hasMorePages(rawCount)) break
        if (page === EVENT_CALLER_MAX_PAGES) {
          // Cap-exhausted walk: fatal, with the numbers the contract
          // names. The watched-name count so far is deliberately NOT
          // printed as run_count (the alarm contract reads run_count
          // as a measured window; a capped one is a truncated
          // measurement) - the tap #905 contract the capped-walk
          // modes here already carry.
          process.stderr.write(
            `startup-failure-patrol.mjs: event-caller-failure-count: page cap exhausted for repo=${repository} window=${sinceIso}..${untilIso}: fetched ${page} full pages (${page * PER_PAGE} raw runs) without a partial page; raise EVENT_CALLER_MAX_PAGES (currently ${EVENT_CALLER_MAX_PAGES} pages x ${PER_PAGE} runs) so the mode reports the whole window - a truncated window must never read as a clean one\n`,
          )
          process.exit(1)
        }
      }
      // A non-zero count is the DETECTED state and still exits 0: the
      // alarm branch (filing the event-caller tracker, exiting 1 to
      // red the caller) belongs to the caller, not this mode - the
      // same polarity stuck-queued-count and merged-fork-unvalidated-count
      // carry for their windows.
      stdout.write(`run_count=${runCount}\n`)
      stdout.write(`status=${eventCallerStatus(runCount)}\n`)
      return 0
    }
    case 'push-dispatch-failure-count': {
      // The push/dispatch observer (issue #8319, the docs port of
      // the homebrew-tap #1294 class's push-dispatch-failure-count,
      // PR #1295): counts the repository's runs that concluded
      // `startup_failure` from a `push` event (or a
      // `workflow_dispatch`) in the PUSH_DISPATCH_WINDOW_HOURS
      // window. No existing detector can see this class: list-runs
      // filters to the `pull_request_target` burst event server-side
      // by design, the event-caller walk filters to the watch
      // table's eight NAMES (a push-triggered workflow like OpenSSF
      // Scorecard is not a member), the canary's liveness windows
      // count the patrol's and the canary's own runs, the
      // stuck-queued window holds runs that never concluded, the
      // unvalidated window reads plain-`failure` `pull_request`
      // runs, and a `workflow_run`-triggered arm can never observe a
      // `startup_failure` source at all (console-kb#3980). The
      // recorded instance: 37 OpenSSF Scorecard push-event
      // `startup_failure` runs on main between 2026-06-24 and
      // 2026-06-27 (the #6076 permissions reshape; every one
      // zero-job), filed by nothing and recorded in no runbook - the
      // window closed only through an unrelated workflow sync. This
      // arm and the burst projection own nearly disjoint slices of
      // the `startup_failure` space (push/dispatch here,
      // pull_request_target there; a dispatched `copilot-automation`
      // or `ai-fix` run is counted by BOTH this arm and the
      // event-caller walk - the two overlapping classes - while
      // `schedule` events belong to no arm at all), so the two
      // counts can nearly never double-count one run.
      const repository = requireEnv('REPOSITORY', env)
      const ghBin = env.GH || 'gh'
      const windowHours = pushDispatchWindowHours(env)
      const now = envNow(env)
      const sinceIso = lookbackCutoff(windowHours, now)
      // Both bounds server-side, the walk's own clock floored to the
      // second (windowUntilIso's contract, the event-caller walk's
      // reasoning verbatim).
      const untilIso = windowUntilIso(now)
      let runCount = 0
      for (let page = 1; page <= PUSH_DISPATCH_MAX_PAGES; page++) {
        let pageOutput
        try {
          pageOutput = execFileSync(
            ghBin,
            [
              'api',
              buildPushDispatchFailureUrl(repository, sinceIso, page, untilIso),
              '--jq',
              buildPushDispatchJq(['push', 'workflow_dispatch']),
            ],
            {
              encoding: 'utf8',
              maxBuffer: MAX_BUFFER_BYTES,
              stdio: ['ignore', 'pipe', 'ignore'],
            },
          )
        } catch (err) {
          process.stderr.write(
            `startup-failure-patrol.mjs: push-dispatch-failure-count: gh api failed for repo=${repository} page=${page} window=${sinceIso}..${untilIso}: ${err.message}\n`,
          )
          process.exit(1)
        }
        // The id lines are every non-marker, non-empty line of the
        // projected page (parseProjectedIdLines); an id that is not
        // a number is an unparsable page, never a silent
        // undercount.
        const ids = parseProjectedIdLines(pageOutput)
        validateProjectedIds(ids, 'push-dispatch-failure-count', repository, page)
        runCount += ids.length
        // Pagination keys on the page's RAW count (before the event
        // filter), the event-caller walk's reasoning: a full mixed
        // page is the incident shape. Stops on the first partial
        // page.
        const rawCount = pageRunCount(pageOutput)
        if (!hasMorePages(rawCount)) break
        if (page === PUSH_DISPATCH_MAX_PAGES) {
          // Cap-exhausted walk: fatal, with the numbers the contract
          // names (the tap #905 contract; a truncated window must
          // never read as a clean one).
          process.stderr.write(
            `startup-failure-patrol.mjs: push-dispatch-failure-count: page cap exhausted for repo=${repository} window=${sinceIso}..${untilIso}: fetched ${page} full pages (${page * PER_PAGE} raw runs) without a partial page; raise PUSH_DISPATCH_MAX_PAGES (currently ${PUSH_DISPATCH_MAX_PAGES} pages x ${PER_PAGE} runs) so the mode reports the whole window - a truncated window must never read as a clean one\n`,
          )
          process.exit(1)
        }
      }
      // A non-zero count is the DETECTED state and still exits 0
      // (the alarm branch belongs to the caller), the same polarity
      // the event-caller, stuck-queued and unvalidated counts carry.
      stdout.write(`run_count=${runCount}\n`)
      stdout.write(`status=${pushDispatchStatus(runCount)}\n`)
      return 0
    }
    case 'check-run-stuck-count': {
      // The check-run-stuck observer (issue #8329, the
      // check-run-stuck-in_progress-on-a-completed-suite class):
      // counts the open PR heads' check-runs whose `status` is not
      // `completed` while their check suite IS `completed` - the
      // platform-side transition failure where the run, the job and
      // the suite all closed (the live instance: run 53226282478
      // `success`, job 164828576086 `success` with every step
      // completed, suite 143981555848 `completed`/`success`) but the
      // check-run's `status` never flipped, so every check-reading
      // consumer (the hive automerge sweep, `gh pr checks`, the PR
      // page) reads the PR as eternally pending on an otherwise
      // green head. No existing detector can see this class: every
      // patrol window reads a RUN's status or conclusion (queued,
      // startup_failure, failure, or the run count), and this run is
      // `completed`/`success` on all of them; a `workflow_run` arm
      // fires on the run's completion events, which completed
      // normally. The window is the open PR heads (the impact
      // surface a merge gate actually reads), kept bounded: at most
      // CHECK_RUN_STUCK_MAX_PAGES pages of heads, one check-runs
      // page per head, one suite-status query per non-completed
      // check-run.
      const repository = requireEnv('REPOSITORY', env)
      const ghBin = env.GH || 'gh'
      const heads = queryOpenPrHeads({ ghBin, repository, env })
      let stuckCount = 0
      const detectedLines = []
      for (const head of heads) {
        const nonCompleted = queryHeadNonCompletedCheckRuns({
          ghBin,
          repository,
          headSha: head.headSha,
          env,
        })
        for (const checkRun of nonCompleted) {
          // The suite read carries the class discrimination: a
          // non-completed check-run whose suite is ALSO
          // non-completed is an ordinary in-flight check the walk
          // must not count, while one whose suite is `completed` is
          // the stuck class. A dead suite lookup returns the
          // 'stuck-suite' sentinel and counts (the dead-query
          // polarity every count mode carries: a dead lookup never
          // reads as an exclusion), so only a MEASURED non-completed
          // suite excludes the check-run.
          const suiteStatus = queryCheckSuiteStatus({
            ghBin,
            repository,
            suiteId: checkRun.suiteId,
            env,
          })
          if (suiteStatus !== 'completed' && suiteStatus !== 'stuck-suite') continue
          stuckCount++
          detectedLines.push(
            [head.prNumber, checkRun.name, checkRun.id].join('\t'),
          )
        }
      }
      // A non-zero count is the DETECTED state and still exits 0: the
      // alarm branch (filing the check-run-stuck tracker, exiting 1
      // to red the caller) belongs to the caller, not this mode -
      // the same polarity every count mode carries. The detected
      // lines ride stdout after the count pair so the caller's alarm
      // body can name what the window found without a second walk.
      stdout.write(`run_count=${stuckCount}\n`)
      stdout.write(`status=${checkRunStuckStatus(stuckCount)}\n`)
      for (const line of detectedLines) {
        stdout.write(`detected=${line}\n`)
      }
      return 0
    }
    case 'check-run-stuck-body': {
      // The alarm-body renderer for the check-run-stuck class (issue
      // #8329): reads the count mode's stdout (the `detected=` TSV
      // lines) on stdin and renders the markdown body the canary's
      // step files or comments on the deduplicated tracker - the same
      // body-from-stdin split renderPatrolBody carries for the burst
      // tracker.
      const repository = requireEnv('REPOSITORY', env)
      const stdinText = readFileSyncUtf8()
      const detectedLines = stdinText
        .split('\n')
        .filter((line) => line.startsWith('detected='))
        .map((line) => line.slice('detected='.length))
      stdout.write(
        renderCheckRunStuckBody({
          repository,
          detectedLines,
          patrolRunUrl: env.PATROL_RUN_URL || '',
        }),
      )
      return 0
    }
    case 'stuck-queued-cancel': {
      // The remediation half of the run-that-never-starts class
      // (issue #7925, the owner-approved self-heal): lists this
      // repository's runs still `queued` older than
      // STUCK_THRESHOLD_HOURS over the SAME server-side window the
      // count mode reads (so the detector and the remedy can never
      // disagree about which runs are stuck) and cancels each through
      // the Actions cancel endpoint, printing one
      // `cancelled=<run-id>` line per accepted cancel, one
      // `refused=<run-id>` line per 409 refusal, plus a final
      // `cancelled_count=<N>` and `refused_count=<M>` pair. Only a
      // run with zero jobs is cancelled (issue #7947, the console
      // #25788/#25790 and mcp #1598 port): the zero-jobs predicate
      // is the class signature the runbook documents, verified
      // through `actions/runs/<id>/jobs` before each cancel POST,
      // and a run queued with jobs (a runner-capacity problem, not
      // the run-that-never-starts class) is skipped with a
      // `skipped=<run-id> jobs=<n>` line instead; #7904's census
      // measured 0 jobs on every zombie it saw, but that is an
      // observation about the dispatch-rejected cohort, not a
      // property of the API window. The mode exists because the
      // cancel endpoint is denied to agent tokens (HTTP 403
      // mode_denied, re-verified on #7925) while the repository's
      // own GITHUB_TOKEN in the scheduled canary job carries
      // actions:write - the automation that detects the zombie is
      // the one identity that can also clear it, which is what the
      // owner's approved direction on #7925 asked for: the queue
      // heals itself instead of waiting for a maintainer's manual
      // sweep of 27 zombie runs.
      const { repository, beforeIso, ghBin, maxPages } = bindStuckModeEnv(env)
      // The run list: the shared id-walk (same window as
      // stuck-queued-count, ids not the total, per_page=100, bounded
      // page walk; a dead list query is fatal before any cancel - a
      // dead query must never read as a clean queue).
      const runIds = listStuckRunIds({ ghBin, repository, beforeIso, maxPages, mode: 'stuck-queued-cancel' })
      // Cancel each stuck run. A 404 answer is already-done (the
      // idempotence rail: a re-run after a partial sweep converges);
      // a 409 answer is a refusal the server still lists queued
      // (#7948's terminal-residue class, counted on its own
      // refused_count= leg so it can never read as cancelled); any
      // other failure counts to failedCount and reds the canary
      // run after the sweep (every zombie still got its cancel).
      let cancelledCount = 0
      let refusedCount = 0
      let failedCount = 0
      for (const runId of runIds) {
        // The class guard (issue #7947, the console #25788/#25790 and
        // mcp #1598 port): age alone does not define this class. The
        // runbook's signature is zero jobs, so the sweep must verify
        // it through `actions/runs/<id>/jobs` before each destructive
        // POST. A run still queued WITH jobs is a runner-capacity
        // problem (a GitHub-side incident queueing hosted-runner jobs
        // for hours), not the run-that-never-starts class: a
        // false-positive cancel there destroys legitimate work in
        // flight silently (a cancelled run files no failure alert and
        // the re-measure reads the window clean), so it is skipped
        // with a `skipped=<run-id> jobs=<n>` line instead - never
        // cancelled, never counted as cancelled. A jobs query that
        // fails or answers a non-numeric value is NOT a skip (a dead
        // measurement is never a measured-clean window): it counts to
        // failedCount, the run is left un-cancelled, and the sweep
        // reds after it finishes - the same polarity a failed cancel
        // carries. The canary job's actions:write subsumes the jobs
        // read, so no new permission.
        let jobCount
        try {
          jobCount = queryRunJobCount({ ghBin, repository, runId })
        } catch (err) {
          failedCount++
          process.stderr.write(
            `startup-failure-patrol.mjs: stuck-queued-cancel: jobs query failed for run ${runId}, not cancelled: ${err.message}\n`,
          )
          continue
        }
        if (jobCount > 0) {
          stdout.write(`skipped=${runId} jobs=${jobCount}\n`)
          continue
        }
        const probe = probeRunCancel({ ghBin, repository, runId })
        if (probe.accepted) {
          cancelledCount++
          stdout.write(`cancelled=${runId}\n`)
        } else {
          const cancelErr = probe.err
          // The status rails are anchored to the HTTP status line gh
          // prints ("gh: Conflict (HTTP 409)"), not bare substrings
          // (the console #25788 optional step 4): an unanchored shape
          // counts ANY error text mentioning "Conflict" or "Not
          // Found" - including a live 500 whose hint carries the
          // words - as a refusal or a gone, silently dropping a
          // failed cancel from the sweep's failure count. Only 409
          // carries the refusal leg, only 404 counts as gone, and
          // every other failure still reds the canary run.
          if (/HTTP 409/.test(cancelErr)) {
            // A 409 on a run the server still lists in this window's
            // status=queued answer is terminal residue, not a
            // convergent re-run (#7948): the endpoint refuses to
            // move a zombie whose queued record the platform cannot
            // transition (this repository's first sweep with the
            // mode armed, 2026-12-13 canary run 49091716557, got
            // 409 on all 27 zombies, and all 27 still read queued
            // with unchanged updated_at afterwards - no other
            // identity could have cancelled them first: agent tokens
            // are 403 on the endpoint, and no earlier canary run
            // carried the sweep). The line is its own refused= word
            // and its own refused_count= leg so a caller can never
            // read this cohort as cancelled: counted separately,
            // still exits 0 (the alarm branch is the caller's
            // re-measure).
            refusedCount++
            stdout.write(`refused=${runId}\n`)
            process.stderr.write(
              `startup-failure-patrol.mjs: stuck-queued-cancel: run ${runId} cancel refused (409), server still lists it queued\n`,
            )
          } else if (/HTTP 404/.test(cancelErr)) {
            cancelledCount++
            stdout.write(`cancelled=${runId}\n`)
            process.stderr.write(
              `startup-failure-patrol.mjs: stuck-queued-cancel: run ${runId} gone (404), counted as done\n`,
            )
          } else {
            failedCount++
            process.stderr.write(
              `startup-failure-patrol.mjs: stuck-queued-cancel: cancel failed for run ${runId}: ${cancelErr}\n`,
            )
          }
        }
      }
      stdout.write(`cancelled_count=${cancelledCount}\n`)
      stdout.write(`refused_count=${refusedCount}\n`)
      if (failedCount > 0) {
        process.stderr.write(
          `startup-failure-patrol.mjs: stuck-queued-cancel: ${failedCount} cancel(s) failed for repo=${repository} window=*..${beforeIso}\n`,
        )
        return 1
      }
      return 0
    }
    case 'stuck-queued-residue-count': {
      // The post-sweep re-measure (issue #7947, the console #25807
      // port; the re-measure defect this repository's 2026-12-13
      // canary run 49091716557 exposed): the sweep's cancel POST is
      // asynchronous on GitHub's side - a run keeps status=queued
      // until the cancel LANDS, and for runs that never started
      // (zero jobs) the transition can take arbitrarily long or
      // never complete, because the run sits in a terminal-but-
      // immutable state the list endpoint keeps reporting as queued.
      // Measured live: the 2026-12-13 sweep answered 409 on all 27
      // zombies and all 27 still read status=queued hours later.
      //
      // A re-measure with stuck-queued-count therefore re-reads the
      // pre-transition state by construction and cannot distinguish
      // "still queued" from "cancel accepted but not landed" or
      // "endpoint refused forever" (#7948's terminal residue): the
      // sweep refuses all 27, the re-measure reads 27 again, and the
      // tracker body it files says "cancelled 0 ... refused 27 ... 27
      // remain queued" - re-filed daily with no end state the canary
      // can ever reach.
      //
      // This mode reads the SAME server-side window (so the detector
      // and the re-measure can never disagree about which runs are in
      // the window) but classifies each run by the sweep's own
      // convergent semantics instead of by the list endpoint's stale
      // status field: a run counts as RESOLVED RESIDUE when it has
      // zero jobs AND its cancel endpoint answers 409 (a refusal the
      // server still lists queued, #7948's class) or 404 (gone) - the
      // exact statuses stuck-queued-cancel counts as done or refused
      // forever. A run still queued with a live cancel path (any
      // other status, or any query failure) counts as remaining: the
      // alarm contract is unchanged for anything the sweep could not
      // clear. A run with jobs is counted as remaining too - a
      // runner-capacity wait is not this class (issue #7947's second
      // defect), and the tracker body teaches the manual fallback for
      // it.
      //
      // Exit and output contract mirror stuck-queued-count: prints
      // run_count=<N> where N is the count of runs still needing
      // action, plus status=<clean|stuck|query_error>, exits 0 on a
      // successful walk whether N is zero or non-zero (the alarm
      // branch belongs to the caller), exits 1 on a dead list query
      // so a dead re-measure can never read as a resolved window.
      const { repository, beforeIso, ghBin, maxPages } = bindStuckModeEnv(env)
      // The run list: the shared id-walk (same window and same
      // bounded page walk the cancel mode reads - the ids are needed
      // for the per-run classification; a dead list query is fatal
      // before any classification, so a dead query can never read as
      // a resolved window).
      const runIds = listStuckRunIds({ ghBin, repository, beforeIso, maxPages, mode: 'stuck-queued-residue-count' })
      // Classify each run: resolved residue (zero jobs plus a 409/404
      // answer on the cancel endpoint) no longer needs action;
      // everything else (jobs present, a live cancel path, or any
      // query failure) counts as remaining. A per-run jobs query
      // failure counts the run as remaining, never resolved (the same
      // polarity the cancel mode's class guard carries: an
      // unmeasured run must never read as resolved).
      let remainingCount = 0
      for (const runId of runIds) {
        let jobCount
        try {
          jobCount = queryRunJobCount({ ghBin, repository, runId })
        } catch (err) {
          process.stderr.write(
            `startup-failure-patrol.mjs: stuck-queued-residue-count: jobs query failed for run ${runId}, counted as remaining: ${err.message}\n`,
          )
          remainingCount++
          continue
        }
        if (jobCount > 0) {
          // A runner-capacity wait, not this class: it stays counted
          // so the tracker body's manual fallback (find it a free
          // runner) still fires.
          remainingCount++
          stdout.write(`jobs_waiting=${runId} jobs=${jobCount}\n`)
          continue
        }
        // Zero jobs: probe the cancel endpoint the same way the sweep
        // does, on the same anchored status rails. 409 (a refusal the
        // server still lists queued) and 404 (gone) are the convergent
        // statuses - the run is resolved residue, not remaining. A
        // 2xx answer means the cancel just landed (the run
        // transitioned between the list read and this probe): it is
        // resolved, not remaining. Any other answer (a live cancel
        // path the sweep could not clear) keeps the run counted: the
        // alarm contract is unchanged.
        const probe = probeRunCancel({ ghBin, repository, runId })
        if (probe.accepted) {
          stdout.write(`resolved=${runId} cancel_accepted\n`)
        } else {
          const cancelErr = probe.err
          if (/HTTP 409/.test(cancelErr)) {
            stdout.write(`resolved=${runId} already_refused\n`)
          } else if (/HTTP 404/.test(cancelErr)) {
            stdout.write(`resolved=${runId} gone\n`)
          } else {
            remainingCount++
            process.stderr.write(
              `startup-failure-patrol.mjs: stuck-queued-residue-count: run ${runId} still actionable (cancel probe answered: ${cancelErr})\n`,
            )
          }
        }
      }
      stdout.write(`run_count=${remainingCount}\n`)
      stdout.write(`status=${stuckQueuedStatus(remainingCount)}\n`)
      return 0
    }
    case 'patrol-liveness-body': {
      const repository = requireEnv('REPOSITORY', env)
      stdout.write(
        renderPatrolLivenessBody({
          repository,
          windowHours: livenessWindowHours(env),
          canaryRunUrl: env.CANARY_RUN_URL || '',
        }),
      )
      return 0
    }
    case 'canary-liveness-count': {
      // The mirror-observer liveness count for the alert canary itself
      // (issue #8300, the tap #1136 class; the workflow half's tracker
      // of record, re-filed after #8154 closed via PR #8155's closing
      // keyword while the step stayed unlanded): counts the CANARY
      // WORKFLOW'S OWN runs over a server-side window. The canary is
      // the sole detector for the patrol-liveness, stuck-queued,
      // unvalidated-merge and event-caller windows, and a canary that
      // never runs completes nothing — no workflow_run event, no red
      // X, no issue — so nothing but a mirror observer in another
      // workflow (the patrol, the one workflow that already runs daily
      // with the right permissions) can see its absence. The canary
      // cannot watch itself: a dead canary runs no step.
      const repository = requireEnv('REPOSITORY', env)
      const windowHours = livenessWindowHours(env)
      const now = envNow(env)
      const sinceIso = lookbackCutoff(windowHours, now)
      const url = buildCanaryLivenessUrl(repository, sinceIso)
      // A renamed canary file fails the query loudly rather than
      // silently counting some other workflow's runs: the pinned
      // workflow path 404s, which reads as a failed query rather than
      // a healthy window.
      const count = queryRunCount({
        ghBin: env.GH || 'gh',
        url,
        mode: 'canary-liveness-count',
        context: `repo=${repository} workflow=alert-canary.yml window=${sinceIso}..*`,
      })
      // Zero runs is the DETECTED state and still exits 0: the alarm
      // branch (filing the liveness issue, exiting 1 to red the
      // patrol job) belongs to the patrol caller, not this mode. The
      // classification is the same vocabulary the patrol-liveness
      // mode carries (pass/stale/query_error, re-used deliberately:
      // the question is identical, only the watched file differs).
      stdout.write(`run_count=${count}\n`)
      stdout.write(`status=${patrolLivenessStatus(count)}\n`)
      return 0
    }
    case 'canary-liveness-body': {
      const repository = requireEnv('REPOSITORY', env)
      stdout.write(
        renderCanaryLivenessBody({
          repository,
          windowHours: livenessWindowHours(env),
          observerRunUrl: env.OBSERVER_RUN_URL || '',
        }),
      )
      return 0
    }
    case 'maintenance-liveness-count': {
      // The liveness observer for the gh-aw generated agentic
      // maintenance workflow (issue #8318, the operations finding):
      // counts the MAINTENANCE WORKFLOW'S OWN runs over a
      // server-side window. That workflow is the only expiry
      // mechanism for the standing gh-aw failure trackers and the one
      // scheduled workflow in the repository whose own failure or
      // silence produces no signal anywhere (no `if: failure()`
      // step, not a `*.lock.yml` so the gh-aw monitoring runbooks'
      // audit loops skip it, no liveness leg), so a dead run leaves
      // expired trackers accumulating with nothing red anywhere a
      // responder looks. The maintenance workflow cannot watch
      // itself (a dead one runs no step); this patrol is the
      // observer, the one workflow that already runs daily with the
      // right permissions. Unlike the canary leg this is a one-way
      // watch, not a mutual pair: the maintenance workflow is
      // gh-aw-generated ("DO NOT EDIT") and cannot be given a mirror
      // step back.
      const repository = requireEnv('REPOSITORY', env)
      const windowHours = livenessWindowHours(env)
      const now = envNow(env)
      const sinceIso = lookbackCutoff(windowHours, now)
      const url = buildMaintenanceLivenessUrl(repository, sinceIso)
      // A renamed maintenance file fails the query loudly rather
      // than silently counting some other workflow's runs: the
      // pinned workflow path 404s, which reads as a failed query
      // rather than a healthy window.
      const count = queryRunCount({
        ghBin: env.GH || 'gh',
        url,
        mode: 'maintenance-liveness-count',
        context: `repo=${repository} workflow=agentics-maintenance.yml window=${sinceIso}..*`,
      })
      // Zero runs is the DETECTED state and still exits 0: the alarm
      // branch (filing the liveness issue, exiting 1 to red the
      // patrol job) belongs to the patrol caller, not this mode. The
      // classification is the same vocabulary the patrol-liveness and
      // canary-liveness modes carry (pass/stale/query_error, re-used
      // deliberately: the question is identical, only the watched
      // file differs).
      stdout.write(`run_count=${count}\n`)
      stdout.write(`status=${patrolLivenessStatus(count)}\n`)
      return 0
    }
    case 'maintenance-liveness-body': {
      const repository = requireEnv('REPOSITORY', env)
      stdout.write(
        renderMaintenanceLivenessBody({
          repository,
          windowHours: livenessWindowHours(env),
          observerRunUrl: env.OBSERVER_RUN_URL || '',
        }),
      )
      return 0
    }
    case 'file-alarm': {
      // The alarm-filing leg (the tap #1084 class, this repository's
      // instance): eleven inline `if [ -n "$EXISTING" ]; then gh issue
      // comment ... else gh label create ... gh issue create ... fi`
      // sites across three alarm workflows plus the patrol's split
      // steps and its two liveness alarms, while every other half of
      // the same detector contract (dedup, body render, outcome
      // record) is a tested mode of
      // this script. The five drifted pairs the inline-drift gate
      // reports warning-only are this surface's live drift. The
      // write-ahead discipline the inline blocks hand-copy (the
      // action line must precede the gh call it describes, the #7932
      // rule) is exactly where the drift already fired; this mode
      // puts the shared decision in one place a suite can pin - the
      // tap's scripts/notify-modes/file-alarm.sh contract ported
      // into this repository's CLI shape.
      const repository = requireEnv('REPOSITORY', env)
      const title = requireEnv('TITLE', env)
      const body = requireEnv('BODY', env)
      const ghBin = env.GH || 'gh'
      const labels = env.LABELS || 'workflow-failure,kind/bug,lifecycle/frozen'
      const labelColor = env.LABEL_COLOR || 'd93f0b'
      const labelDescription =
        env.LABEL_DESCRIPTION ||
        'Automated: a workflow-failure class the alert gates cannot see'
      // Per-branch body overrides (the tap #1092 slice-C shape): the
      // plain defaults keep BODY the required shared default - a
      // caller that sets neither override keeps the single-body
      // behaviour - while a caller whose branches render different
      // bodies delegates the branch choice instead of pre-branching
      // the alarm call.
      const commentBody = env.COMMENT_BODY || body
      const issueBody = env.ISSUE_BODY || body
      // The dedup half is this script's own select-tracker query: one
      // query block, one multi-match warning, one
      // failed-query-is-fatal policy. A dead dedup query exits 1
      // with no action line - never falls into the create branch the
      // way an inline capture-then-test shape allows.
      const { number } = runSelectTrackerQuery({
        ghBin,
        repository,
        title,
        env,
        modeLabel: 'file-alarm',
      })
      if (number !== '') {
        // Write-ahead (#7932): the action line names what this
        // branch is about to do, and the issue number rides with it
        // so a caller's record can cite the tracker it appended to.
        stdout.write(`action=comment\n`)
        stdout.write(`issue_number=${number}\n`)
        try {
          execFileSync(
            ghBin,
            [
              'issue',
              'comment',
              number,
              '--repo',
              repository,
              '--body',
              commentBody,
            ],
            { encoding: 'utf8', maxBuffer: MAX_BUFFER_BYTES, stdio: 'ignore', env },
          )
        } catch (err) {
          process.stderr.write(
            `startup-failure-patrol.mjs: file-alarm: gh issue comment failed for #${number} in ${repository}: ${err.message}\n`,
          )
          process.exit(1)
        }
        return 0
      }
      stdout.write(`action=issue\n`)
      // The label-ensure half: idempotent (2>/dev/null || true), the
      // same tolerance every inline copy carries for a label that
      // already exists. The LABEL_* overrides exist so the sites
      // whose inline copies differ (netlify's per-class labels,
      // healthz's two-label outage pair) re-point without a
      // vocabulary change here.
      try {
        execFileSync(
          ghBin,
          [
            'label',
            'create',
            env.LABEL_NAME || 'workflow-failure',
            '--repo',
            repository,
            '--description',
            labelDescription,
            '--color',
            labelColor,
          ],
          { encoding: 'utf8', maxBuffer: MAX_BUFFER_BYTES, stdio: 'ignore', env },
        )
      } catch (err) {
        process.stderr.write(
          `startup-failure-patrol.mjs: file-alarm: gh label create failed (tolerated if the label exists): ${err.message}\n`,
        )
      }
      try {
        execFileSync(
          ghBin,
          [
            'issue',
            'create',
            '--repo',
            repository,
            '--title',
            title,
            '--label',
            labels,
            '--body',
            issueBody,
          ],
          { encoding: 'utf8', maxBuffer: MAX_BUFFER_BYTES, stdio: 'ignore', env },
        )
      } catch (err) {
        process.stderr.write(
          `startup-failure-patrol.mjs: file-alarm: gh issue create failed for repo=${repository} title="${title}": ${err.message}\n`,
        )
        process.exit(1)
      }
      return 0
    }
    default:
      process.stderr.write(
        `startup-failure-patrol.mjs: unknown mode '${mode}' (expected list-runs|patrol-body|clean-window-body|patrol-summary|select-tracker|patrol-liveness-count|patrol-liveness-body|canary-liveness-count|canary-liveness-body|maintenance-liveness-count|maintenance-liveness-body|stuck-queued-count|stuck-queued-cancel|stuck-queued-residue-count|merged-fork-unvalidated-count|event-caller-failure-count|push-dispatch-failure-count|check-run-stuck-count|check-run-stuck-body|file-alarm)\n`,
      )
      process.exit(1)
  }
}

function readFileSyncUtf8() {
  // fd 0 (stdin): patrol-body pipes list-runs output in. An empty or
  // closed stdin is an empty window table, not an error (a clean
  // window's comment body still renders).
  try {
    return readFileSync(0, 'utf8')
  } catch {
    return ''
  }
}

// Run only when invoked directly (node --test imports the module for
// coverage attribution without running the CLI).
if (import.meta.url === `file://${process.argv[1]}`) {
  process.exit(main(process.argv[2]))
}
