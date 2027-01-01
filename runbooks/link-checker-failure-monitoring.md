# Runbook: Detecting a Silently-Failed Link Checker Run

## Scope

Applies to `.github/workflows/link-checker.lock.yml` (compiled from
`.github/workflows/link-checker.md`), the nightly gh-aw workflow that
scans every markdown file in the repository for broken internal and
external links and maintains the `broken-links` issue. It is the
repository's only automated external-link quality signal: nothing else
probes the ~440 URLs the docs tree references, so the health of this
one workflow is the health of that entire signal.

This runbook covers the workflow's own failure mode: a run that ends
red (or reports itself incomplete) without filing any issue. It is a
different failure mode from the ones covered by
[`gh-aw-stop-time-monitoring.md`](gh-aw-stop-time-monitoring.md) (a
registered workflow gone inert after its baked-in stop-time expired),
[`gh-aw-uncompiled-source-monitoring.md`](gh-aw-uncompiled-source-monitoring.md)
(a source `.md` with no compiled `.lock.yml`, so the workflow is not
registered at all), and
[`gh-aw-workflow-disabled-monitoring.md`](gh-aw-workflow-disabled-monitoring.md)
(a workflow disabled at the Actions level). Those three make the run
history go quiet; this one keeps producing runs, and the runs are red,
and nothing else happens.

## Known gap (tracked in [#7738](https://github.com/kubestellar/docs/issues/7738))

Both link-checker and typo-checker now set `report-failure-as-issue: true`
in their `safe-outputs` frontmatter (the #7738 edit 1 landed
2026-12-26). It was false before that: PR #6430 (July 25, 2026) set it
deliberately, because the default behavior opened one issue per failing
nightly run (see the July issue record under "Closing the gap", item 1).
Re-enabling it restores the gh-aw failure issue for every class where
the agent ran and reported failure/incomplete (the engine-quota and
driver-crash classes of the November 2026 window); the per-run spam
concern turned out narrower than the July record predicted (the
flag's first recurrence, night 10, commented on the existing issue
instead of opening a new one, so the bounded cost is one standing
issue per failing classification, each carrying a `gh-aw-expires`
stamp that slides forward with each recurrence - the 168-hour
`GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS` the compiler derives from
the flag and that this repo's `agentics-maintenance.yml` closes on
once a classification stops recurring; night 11 then showed the
bound is keyed on the collector's classification string, not the
underlying cause, so a setup-action bump that renames a
classification splits one standing outage into two open issues -
#8253 and #8279 both track the same exit-78 engine class today),
and the deduped
self-alert step (edit 2) landed 2026-12-29 in the compiled
`link-checker.lock.yml` as the conclusion job's `Create issue on
link-checker failure` step, with the conclusion job's own `if`
widened by `needs.activation.result == 'failure'` (the compiled shape
the typo-checker lock already carried) so the step can run on the
activation class at all; the step searches by the dedicated
`label:link-checker-failure` (never `in:title`), comments on the
existing open labeled issue instead of opening a new one, and points
at this runbook. With both edits landed, every failure class of this
workflow - agent-ran (the gh-aw failure issue) and activation (the
label-scoped self-alert) - files or comments on an issue. The
step's first firing (night 12, Dec 30) then measured the overlap
the two edits produce: its `if: failure()` disjunct matches any
failed conclusion-job run, including the agent-ran nights edit 1
already alerts on, and its label search cannot see edit 1's gh-aw
failure issues (they carry the gh-aw labels, not
`link-checker-failure`), so night 12 carries two open trackers for
one failing nightly - #8254 (the gh-aw failure issue,
`Occurrences: 4`) and #8292 (the self-alert's issue) - the
double-tracker class, recorded with its discriminator in the
measured-record section below and tracked in issue
[#8293](https://github.com/kubestellar/docs/issues/8293). Every
scheduled workflow in this
repository that can fail had a `if: failure()` step that opens or
comments on a `ci-failure`-labeled issue when this was written - compare `stale.yml`
(`runbooks/stale-workflow-monitoring.md`),
`generate-leaderboard.yml`, `generate-acmm-history.yml`,
`healthz-monitor.yml`, `netlify-error-reporter.yml`,
`run-all-maintainer-audits.yml`, `scorecard.yml`, and `fuzz-mdx.yml`.
(`actionlint.yml`'s weekly
leg, added 2026-12-04 by #7612, and `agentics-maintenance.yml`, the
gh-aw-generated tracker-expiry workflow (issue
[#8318](https://github.com/kubestellar/docs/issues/8318) - it has
never carried such a step, its generated form has none, and its
liveness is watched instead by the patrol's maintenance-liveness leg),
are the two workflows with no such step; the first is tracked in
[`actionlint-failure-monitoring.md`](actionlint-failure-monitoring.md).
The weekly MCP Mirror Drift Check, landed 2026-12-18 by #8072,
left the class when its own
`alert-on-failure` job landed with the runbook
([`mcp-mirror-drift-gate.md`](mcp-mirror-drift-gate.md), tracked in
[#8087](https://github.com/kubestellar/docs/issues/8087)): scheduled
failures there file a `[mcp-mirror-drift-failure]` issue, as the link
checker now also does.)

The gap is not theoretical. Measured 2026-12-05 over the run history
(236 scheduled runs since 2026-03-10, 86 failures):

- **2026-11: 29 failures out of 30 runs.** The single success (Nov 12,
  run 43166733363) is the only night that month the repo had any
  external-link signal at all. Confirmed causes from the run artifacts:
  Copilot engine `402 quota exceeded` (the `request_rejection` class,
  e.g. runs 43377276621, 43565157177, 43816139949, 44559160219,
  45766843470, 45950604077, 46115588918, 46365662497 - the same
  engine-side quota that produced `session.error` events reading
  "You have exceeded your monthly quota" in run 45338984089's
  artifact), `driver_crash` (runs 41588655374, 41784197278, 42173295274,
  42345919051, 42572271279), and activation-step failures
  (`Check compile-agentic version`, run 41279909119;
  `Generate agentic run info`, run 44029738139).
- **2026-07-30 through 2026-09-14: zero runs at all** (46 days). PR
  #6468 deleted both `*.lock.yml` files on 2026-07-31 to fix a hash
  mismatch and left the repo with no compiled workflow; PR #6956
  recompiled them on 2026-09-14 (the
  [`gh-aw-uncompiled-source-monitoring.md`](gh-aw-uncompiled-source-monitoring.md)
  gap, first instance). The three July 29-31 failures that preceded the
  deletion were the same quota/crash classes.
- **2026-10: 21 failures out of 32 runs**, mixed quota and activation
  classes (`Check workflow lock file`, run 39103610781;
  `Check compile-agentic version`, runs 40642837393, 41175606562).
- **2026-12-05 (run 47487765157): `report_incomplete`.** The agent
  checked all 302 markdown files' internal links, extracted 444
  external URLs, then had its batch probe command denied by the gh-aw
  bash allowlist (`timeout 500 python3 -c ...` - `timeout` is not in
  `tools.bash`, tracked in #7728 with the allowlist fix in PR #7729).
  It reported incomplete; no issue was filed.

Every one of those nights, the repo had **no external-link signal** and
nobody was told. The December 1-4 successes were the only consecutive
green streak since mid-October **at the 2026-12-05 writing**; the
record has since moved repeatedly (each movement in the runbook's own
recorded classes, the last the 2027-01-01 closing movement):

- **2026-12-05 through 2026-12-08: 3 failures in 4 nights.** Dec 5,
  Dec 6, and Dec 8 were `report_incomplete` nights (runs 47487765157,
  47616815045, 48000496706 - the conclusion job's `Handle agent
  failure` step failed while the agent job stayed green); Dec 7 was
  the exception. The Dec 6 and Dec 8 agent artifacts record the same
  sandbox permission-prompt denial as Dec 5 (the agent's batched
  python probe command - `timeout 500 python3 -c ...` inline on Dec 5,
  `timeout 550 python3 /tmp/gh-aw/agent/chk.py` written to a file on
  Dec 6 and Dec 8 - denied with `Permission denied because no
  interactive user response was available`, so no links were probed on
  either surface), not a link problem.
- **2026-12-09 through 2026-12-18: ten consecutive green nights**
  (runs 48242435579 through 50238081377), the longest streak in the
  recorded history - the window PR #7867 (the #7711 probe-method fix,
  landed Dec 9) was merged into.
- **2026-12-19 onward (issue
  [#8227](https://github.com/kubestellar/docs/issues/8227)): an
  engine-side outage on both nightlies, closed at the Jan 1 pair.**
  The `agent`
  job's `Execute GitHub Copilot CLI` step failed with the
  `partial_execution` class and the log line `You have exceeded your
  monthly quota` (4 attempts, engine-side, 0 tokens burned) - the
  November `request_rejection` class returning at the top of a new
  quota month. The typo checker failed the same morning (run
  50452217715) with a different engine-side class (AWF model routing,
  `provider_unavailable`, exit 78 before the copilot harness started).
  Both are engine-side: nothing in this repository fixes either. What
  began as one night each became a standing outage that the
  **2027-01-01 writing** records as closed after fourteen nights:
  every nightly run of both workflows from the Dec 19 pair through the
  Dec 31 pair failed, thirteen consecutive nights completed red (26
  of 26 runs Dec 19 through Dec 31; the runbook's prior writings
  counted twelve nights / 24 of 24 through Dec 30), and the Jan 1
  pair is the recovery boundary the closed shape hangs on (below).
  The red nights, each verified from its own run log (Link Checker
  quota class: runs
  [50452808923](https://github.com/kubestellar/docs/actions/runs/50452808923)
  Dec 19,
  [50589722738](https://github.com/kubestellar/docs/actions/runs/50589722738)
  Dec 20,
  [50741700126](https://github.com/kubestellar/docs/actions/runs/50741700126)
  Dec 21,
  [50988084386](https://github.com/kubestellar/docs/actions/runs/50988084386)
  Dec 22,
  [51263464485](https://github.com/kubestellar/docs/actions/runs/51263464485)
  Dec 23,
  [51524449482](https://github.com/kubestellar/docs/actions/runs/51524449482)
  Dec 24,
  [51737646042](https://github.com/kubestellar/docs/actions/runs/51737646042)
  Dec 25,
  [51907467098](https://github.com/kubestellar/docs/actions/runs/51907467098)
  Dec 26,
  [52067219562](https://github.com/kubestellar/docs/actions/runs/52067219562)
  Dec 27,
  [52238217259](https://github.com/kubestellar/docs/actions/runs/52238217259)
  Dec 28 and
  [52462490437](https://github.com/kubestellar/docs/actions/runs/52462490437)
  Dec 29 and
  [52692735569](https://github.com/kubestellar/docs/actions/runs/52692735569)
  Dec 30 and
  [52914068087](https://github.com/kubestellar/docs/actions/runs/52914068087)
  Dec 31; Typo Checker routing class: runs
  [50452217715](https://github.com/kubestellar/docs/actions/runs/50452217715)
  (Dec 19) through
  [51736555240](https://github.com/kubestellar/docs/actions/runs/51736555240)
  (Dec 25),
  [51906702485](https://github.com/kubestellar/docs/actions/runs/51906702485)
  (Dec 26),
  [52066421467](https://github.com/kubestellar/docs/actions/runs/52066421467)
  (Dec 27),
  [52236642282](https://github.com/kubestellar/docs/actions/runs/52236642282)
  (Dec 28),
  [52461364273](https://github.com/kubestellar/docs/actions/runs/52461364273)
  (Dec 29),
  [52691640118](https://github.com/kubestellar/docs/actions/runs/52691640118)
  (Dec 30) and
  [52913027174](https://github.com/kubestellar/docs/actions/runs/52913027174)
  (Dec 31), same nights) - which passes the November window this runbook was
  written for on outage length. The signal cost split when the #7738
  edit 1 landed (2026-12-26 20:21Z, PR #8239): nights 1 through 8
  filed nothing (the disabled flag swallowed both engine classes the
  whole time), and night 9 was the flag's first firing - the Dec 27
  pair's conclusion jobs filed the gh-aw failure issues themselves
  (this runbook's
  [#8254](https://github.com/kubestellar/docs/issues/8254), the typo
  checker's
  [#8253](https://github.com/kubestellar/docs/issues/8253), both
  carrying the 168-hour `gh-aw-expires` stamp the daily
  `agentics-maintenance.yml` close-expired-issues job drains). Night
  10 (Dec 28) was the flag's first recurrence, and it behaved
  differently from the per-run noise prediction below: both conclusion
  jobs searched for the existing failure issue, found the same two,
  and appended a recurrence comment (`Occurrences: 2`, the
  `gh-aw-failure-recurrence` marker) instead of opening new ones, with
  the `gh-aw-expires` stamps sliding forward to the recurrence time
  (now 2027-01-04) - so every agent-ran night from here on alerts
  instead of dying as a silent red X, and a same-class recurrence
  comments on the standing issue rather than stacking a new one.
  Night 11 (Dec 29) split that shape in half, and the split is
  version-dependent, not cause-dependent: the Link Checker recurrence
  worked as night 10 did (`Occurrences: 3` on #8254, stamps slid to
  2027-01-05; night 12 then recurred again, `Occurrences: 4`, stamps
  slid to 2027-01-06), but the Typo Checker's conclusion job created
  [#8279](https://github.com/kubestellar/docs/issues/8279) ("failed
  before agent execution started") beside the still-open
  [#8253](https://github.com/kubestellar/docs/issues/8253) ("engine
  driver crashed") - two open issues for one engine class. The cause
  is the #8275 setup bump (github/gh-aw-actions/setup v1.5.0 ->
  v1.5.6, merged 2026-12-28 22:39Z, between the two nights): the
  v1.5.6 collector classifies the same exit-78 `provider_unavailable`
  failure (byte-identical first-error-line in both runs' agent jobs)
  as `agent_startup_failure` with a `modelRoutingFailureCode` field,
  where v1.5.0 classified it `driver_crash` with no such field, and
  the handler's dedupe keys on the failure metadata the title
  carries - so a classification rename splits one standing outage
  into two issues. Night 12 (Dec 30, run
  [52692735569](https://github.com/kubestellar/docs/actions/runs/52692735569))
  added a second split, and this one is repo-side, not
  version-dependent: the #7738 edit 2 self-alert (`Create issue on
  link-checker failure`, landed 2026-12-29) fired for the first time
  - on an agent-ran night, the class edit 1 already covers. The step
  was scoped for the activation class, but its
  `if: failure() || needs.activation.result == 'failure'` matches
  any failed conclusion-job run, and night 12's conclusion job
  failed on `Handle agent failure` (the quota class), so both
  alerting paths fired on the same run: edit 1's recurrence
  (`Occurrences: 4` on #8254, 06:14:56Z) and, two minutes later,
  the self-alert's label search finding no open issue labeled
  `link-checker-failure` (edit 1's issues carry the gh-aw labels,
  not that one) and creating
  [#8292](https://github.com/kubestellar/docs/issues/8292)
  (06:15:03Z) beside it - two open trackers for one failing nightly,
  the double-tracker class (issue
  [#8293](https://github.com/kubestellar/docs/issues/8293)). The
  Typo Checker is unaffected by this split: its lock has no
  self-alert step (PR #8282 landed the step only in
  `link-checker.lock.yml`), and its night-12 conclusion recursed on
  #8279 (`Occurrences: 2`, stamps slid to 2027-01-06) as designed.
  A responder reading either link-checker tracker alone now
  under-counts the same way the #8253/#8279 reader does: read #8254
  for the class and the recurrence history, #8292 for the
  self-alert's record.
  **The outage closed at the Jan 1 pair (night 14).** The Typo
  Checker went green outright: run
  [53098215335](https://github.com/kubestellar/docs/actions/runs/53098215335)
  completed a full real scan (391 `.md`/`.mdx`/`.yml`/`.yaml` files
  through codespell plus a doubled-word pass, no actionable typos,
  the noop recorded) - the first completed typo scan since the Dec 18
  green run. The Link Checker's agent completed its own first full
  scan since Dec 18 the same morning (run
  [53099097334](https://github.com/kubestellar/docs/actions/runs/53099097334):
  835 unique external URLs extracted and probed, the agent's own
  verdict "no broken links that need action", the tracker close
  attempted), but the run still ended red on the `safe_outputs` job -
  not on the engine: gh-aw's `close_issue` handler refused the
  agent's close call because a scheduled run has no issue context for
  the default `target: "triggering"` to resolve to (`Skipping
  close_issue: Target is "triggering" but not running in issue
  context`). That is a repo-side transport defect with its own
  tracker and fix PR ([#8321](https://github.com/kubestellar/docs/issues/8321),
  PR [#8322](https://github.com/kubestellar/docs/pull/8322), the
  #7943/#7944 class close side), so the engine outage is closed
  while the Link Checker's own red is a different, tracked class:
  read the run's job conclusions before counting it against the
  outage. The recovery-night close also left the standing
  `broken-links` tracker (#8080) open with no closing comment - the
  close the fix PR restores.
  The last green scan boundary is therefore split at the recovery:
  the Typo Checker's last green run is now
  [53098215335](https://github.com/kubestellar/docs/actions/runs/53098215335)
  (Jan 1; its pre-outage green boundary was
  [50237014395](https://github.com/kubestellar/docs/actions/runs/50237014395),
  Dec 18), while the Link Checker's last fully-green run remains
  [50238081377](https://github.com/kubestellar/docs/actions/runs/50238081377)
  (Dec 18) until the #8321 fix lands and a subsequent nightly closes
  green (or a `workflow_dispatch` re-run does). The unverified window
  that boundary defines is the stale-coverage
  answer this runbook's detection step 7 exists to give: measured at
  the same 2027-01-01 writing, 128 PRs had merged to main since the
  Link Checker's last green run, 81 of them touching markdown, 16 of
  those under `docs/content/` (the published site's own pages) - none
  of it scanned by a green nightly (the prior 2026-12-30 writing,
  after night 12 completed, measured 113/69/14). The Jan 1 recovery
  run itself scanned that tree once, so the number is now the
  accumulated backlog a responder can compare against the recovery
  run's findings rather than a live-growing window. The quota class's "top of a new quota month" framing
  was falsified by the outage itself: the same monthly-quota refusal
  answered every night Dec 19 through Dec 31, thirteen nights past
  the boundary it was named for, and the recovery finally arrived on
  no calendar the runbook predicted - treat the class as
  "engine-side refusal of unknown
  duration", not as a calendar event. The typo checker's engine class
  has its own record now:
  [`typo-checker-network-coverage.md`](typo-checker-network-coverage.md)
  carries the outage's typo half in its own terms (the exit-78
  model-routing signature, distinct from the registry-blackout class
  that runbook was written for).

### Keeping the outage record current (the continuation contract)

The outage is engine-side, so the event that extends this record -
another red nightly pair - produces no repository event at all: no
issue, no PR, no push. Every guard that holds this file honest
(`src/__tests__/link-checker-failure-doc-drift.test.ts`) runs on PRs
and pushes that change repository content, so a standing outage is
exactly the window in which a dated record goes stale behind a green
suite. That is how this section froze at the Dec-19 one-night entry
for six nights (#8227), the 2026-12-25 writing went stale on boundary
counts within a day of landing, the pre-night-8 2026-12-26
writing (85/51, written before that morning's pair fired) was
superseded the same day by the night-8 re-measurement, and the
night-8 writing itself (88/54, predicting the #7738 flag's first
firing) was superseded the next morning when night 9 reddened and
that firing landed (#8253, #8254); the night-9 writing (93/58/13)
lasted one day the same way, as did the night-10 writing (96/61/14,
which also recorded the first recurrence), and the night-11 writing
(109/65/14, which also recorded the classification split). The
contract, enforced by
the suite's record-freshness arm:

- **While the outage is open, this section's writing date moves with
  every night that reddens.** The dated writing (`**2026-12-NN
  writing**`) must be within three days of today whenever the section
  still describes the outage as open; the suite reddens on the fourth
  day, and the red is cleared by re-measuring and moving the record
  (night count and boundary run ids from the [Link Checker run
  history](https://github.com/kubestellar/docs/actions/workflows/link-checker.lock.yml)
  and the Typo Checker's own; merged-PR and markdown counts from the
  last green run's timestamp), not by editing the test's bound.
- **When either nightly goes green, the outage is closing**: the
  section must move to the closed shape in the same change - the
  final night count, the recovery run's id as the new last-green
  boundary, and the accumulated stale-coverage number the outage
  leaves behind (the recovery step below already prescribes the
  `workflow_dispatch` re-run that drains it). **This is the state the
  2027-01-01 writing records**: night 14 (the Jan 1 pair) is the
  recovery - Typo Checker green with a full scan, Link Checker agent
  green with a full scan (its run's red is the #8321 close-side
  transport class, not the engine) - and the closed shape above
  carries the final night count (thirteen red nights, Dec 19 through
  Dec 31), the recovery run ids, and the accumulated 128/81/16
  stale-coverage number. The freshness arm's sibling (the
  closed-shape requirement) now governs: the suite keeps refusing the
  older night-count shapes, and a NEW outage starting from here
  begins a fresh open-shape record with its own dated writing rather
  than reopening this one.
- **The bound is a staleness bound, not a deadline**: nothing here
  claims the engine recovers on any schedule. Three days is the
  longest window in which this record's numbers stay useful to a
  responder reading them for the first time (the boundary counts move
  daily; a week-old count understates the unscanned window by
  exactly the week's merges), chosen so the suite does not demand a
  record edit on every single red night while still refusing the
  fortnight-scale freeze this section already lived through once.

## Why the workflow cannot alert on its own failure

The `conclusion` job's `Handle agent failure` step is what turns a red
run into (potentially) a notification. Before the #7738 edit 1 landed,
its own log line stated the blocker: the step ran, classified the
failure, reached the flag check, and stopped there because
`report-failure-as-issue` was `false` (the Dec 25 conclusion logs are
the citation - link run 51737646042 and typo run 51736555240 both end
their handling at that disabled-reporting line, after `activating
failure handling`). The flag is now `true`, so every run where the
agent started and reported failure/incomplete files (or comments on)
the gh-aw failure issue - verified by its first firing, the night-9
pair's #8253/#8254 (Dec 27), by its first recurrence, the
night-10 pair appending `Occurrences: 2` comments to the same two
issues (Dec 28), and by the night-11 pair (Dec 29), whose two halves
exercised both shapes the handler now produces: the link side's
second recurrence (`Occurrences: 3` on #8254) and the typo side's
classification-split creation of #8279 (the v1.5.6 collector rename
recorded in the measured-record section above). What remains
unreachable is the activation
class: on
runs where the `activation` job failed without tripping one of the
eight activation-failure flags, the agent never started, no
safe-output of any kind can fire, and the compiled `conclusion` job is
itself skipped - covering that class needed the widening edit 2
(a `if: failure()` step plus a widened job condition), which landed
2026-12-29 in the compiled `link-checker.lock.yml` (the conclusion
job's `if` gained `needs.activation.result == 'failure'` and the
`Create issue on link-checker failure` step carries the label-scoped
self-alert; see the "Known gap" section above for the landed shape).
The edit 2 step's own first firing (night 12, Dec 30) is also
verified: it ran on the agent-ran quota night, found no open
`link-checker-failure`-labeled issue, and created #8292 - which is
the overlap observation the measured-record section carries (both
alerting paths fired on the same run), not a defect in either
half's own class.

Two wrinkles worth knowing before proposing any edit, both measured on
the run history rather than assumed:

- `report-failure-as-issue` fires only when the **agent** ran and
  reported failure/incompleteness (the conclusion job executes). The
  November quota month also produced activation-job failures
  (`Check compile-agentic version`, `Generate agentic run info`) where
  the agent never started, so no safe-output of any kind can alert on
  that class from inside the workflow. Worse: on exactly those runs
  (41279909119, 44029738139) the compiled `conclusion` job itself is
  **skipped**, because its `if` requires `needs.agent.result !=
  'skipped'` or one of the eight activation-failure flags, and ordinary
  step failures trip neither. A fix that only adds a step inside the
  `conclusion` job cannot cover this class; the job's own condition has
  to be widened (see "Closing the gap", item 2).
- Enabling the flag alone would restore visibility at the cost of the
  per-run spam that motivated #6430: gh-aw's failure issue is created
  per run, not deduped. The dedupe has to come from a step that
  searches for an existing open labeled issue before creating one - the
  `netlify-error-reporter.yml` pattern - rather than from the
  safe-outputs flag.

## Detecting a failed run manually

1. Open the
   [Link Checker run history](https://github.com/kubestellar/docs/actions/workflows/link-checker.lock.yml)
   and check the most recent scheduled run. A green check means the
   scan completed and the `broken-links` issue state reflects it. A red
   X means this cycle produced no signal - not "links are fine," but
   "links are unknown."
2. If the run is red, open the run and read the failing job before
   reading anything else.
3. If the `activation` job failed (steps `Check compile-agentic
   version`, `Generate agentic run info`, `Check workflow lock file`):
   the agent never started. Check the lock-file `gh-aw-metadata` line
   against `scripts/check-aw-lock-drift.mjs` (`node
   scripts/check-aw-lock-drift.mjs` verifies all six sources offline)
   and the `github/gh-aw-actions/setup` pin in the lock's manifest.
4. If the `agent` job failed (`Execute GitHub Copilot CLI`): the
   engine itself rejected or crashed. Download the run's `agent`
   artifact and read `agent_output.json`: `failureCause:
   "request_rejection"` with `Engine HTTP error codes: 402` is the
   Copilot quota exhaustion class; `driver_crash` with `Driver process
   startup failed` is the harness-startup class. Both are engine-side:
   nothing in this repository fixes them, and the recovery is waiting
   for the quota window or reporting the driver failure.
5. If the `conclusion` job failed (`Handle agent failure`) with the
   agent green: the agent finished but reported `report_incomplete`.
   Read the `report_incomplete` reason in the conclusion job log - the
   Dec 5 instance was a sandbox-allowlist denial (#7728), not a link
   problem.
6. If the `safe_outputs` job failed with the agent green: the scan
   completed and the transport that writes its result died. The
   signature is `Skipping close_issue: Target is "triggering" but not
   running in issue context` (run 53099097334, 2027-01-01, #8321): a
   scheduled run has no issue context for gh-aw's default
   `target: "triggering"` to resolve to, so the agent's `close_issue`
   call on an all-clear scan is refused before the GitHub API is
   reached. **Fixed in #8321's PR**: both sources' `close-issue:`
   (and this workflow's `add-comment:`) now carry `target: "*"`
   narrowed by `required-labels`, the same treatment `add-comment`
   got in #7944. A future red night with this signature means the
   target keys regressed out of the `.md` source - re-add them and
   recompile (see Recovery 3).
7. Confirm how stale the last real scan is: the single open
   `broken-links` tracker (`🔗 Broken Links Detected`, found by its
   `<!-- hive:broken-links-tracker -->` marker) carries the run in its
   body and comments (`## Link Check Results — <run_id>`), and its
   closed predecessors keep the run id in their titles
   (`🔗 Broken Links Detected — Run <id>`). If the newest run recorded
   there predates a streak of red runs, everything merged since that
   run's checkout is unverified.

## Recovery

1. **Quota failures (402):** wait for the monthly quota window to roll
   over, or have a maintainer with Copilot admin visibility check the
   org's premium-request spend. Nothing in this repo changes the
   outcome; the runbook action is to record the window as a known
   signal gap, exactly as this file records November 2026.
2. **Sandbox-allowlist denials:** follow #7728 (the `timeout` allowlist
   gap) and its PR. A new denial reason is a new `tools.bash` entry
   plus a prompt note, not a docs problem.
3. **Lock/activation failures:** run
   `node scripts/check-aw-lock-drift.mjs` locally; if it reports drift,
   the lock needs recompiling from the `.md` source (`gh aw compile`),
   which requires `.github/workflows/` write access an agent token
   does not have. A safe-outputs `target:` regression (Detection step
   6) is this class: the `.md` source lost the `target: "*"` keys, or
   the lock's `GH_AW_SAFE_OUTPUTS_CONFIG` line no longer mirrors them.
4. **No rollback exists.** The link checker writes issues only; it
   never touches the production site. The cost of a failed run is
   purely the missed signal, and the remedy for a long gap is a fresh
   `workflow_dispatch` run once the failure class is resolved
   (Actions tab → "Link Checker" → "Run workflow"), then reading the
   issue it files.

## Closing the gap (spec for a maintainer with workflows write access)

Two changes to `.github/workflows/link-checker.md` plus a recompile
close the detection gap; the second is the one that catches the entire
November 2026 class and is the primary fix, the first is a fallback the
second should make unnecessary:

1. **LANDED 2026-12-26 (the #7738 edit 1).** The `safe-outputs` block now
   carries `report-failure-as-issue: true` in both link-checker.md and
   typo-checker.md, mirrored into both compiled locks. The per-run noise
   measurement below stays as the record of the trade-off the flag
   re-makes, corrected by the flag's own first recurrence; the deduped
   self-alert (item 2) is what must eventually absorb the activation
   class. Measured against this repository's own history, gh-aw's
   failure issue was **not deduped** and opened one issue per failing nightly run
   before #6430 suppressed it: every failing nightly run opened its own
   `[aw] Link Checker failed` issue
   (issues #6374, #6379, #6383, #6401, #6409, #6413, #6421, #6429, one
   per night), and #6435 was created while byte-identical #6433 was
   still open. That per-run shape is not what the current handler
   produces: the flag's first recurrence (night 10, Dec 28, run
   52238217259) searched for an existing issue carrying the precise
   failure metadata, found the still-open night-9 issue #8254, and
   appended a recurrence comment to it (`Occurrences: 2`, the
   `gh-aw-failure-recurrence` marker) with the `gh-aw-expires` stamp
   sliding forward to the recurrence time - no new issue, so a
   same-class standing outage holds one issue per workflow, not one
   per night. The July record is not contradicted (that handler build
   created per-run issues; this one keys the search on the failure
   metadata the issue title carries), but the issue-stacking
   extrapolation the previous writing carried from the July shape -
   a 30-night outage month accumulating an issue a night, several
   overlapping at any time - is superseded by the Dec-28 observation:
   what is unbounded under the current handler is the
   issue-per-distinct-classification count (each new failure
   signature opens its own issue), not the issue-per-night
   count - and the Dec-29 night-11 split sharpened that bound again:
   the classification string itself is version-dependent (the
   v1.5.6 setup bump renamed the typo checker's exit-78 class from
   `driver_crash` to `agent_startup_failure`, splitting #8253 into
   #8253 + #8279), so the bound a reader should carry is one issue
   per distinct classification *as the then-pinned collector emits
   it*, re-counted whenever the setup action moves. The compiled lock already carries the handler
   plumbing (`create_report_incomplete_issue` appears in
   `GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG`), and `GH_AW_GROUP_REPORTS` is
   `"false"` in the lock's conclusion env. Mirror the flag into the
   compiled lock as the pair the gh-aw compiler derives from it, not
   as the one env line alone: `GH_AW_FAILURE_REPORT_AS_ISSUE` flips to
   `"true"` and `GH_AW_ACTION_FAILURE_ISSUE_EXPIRES_HOURS` flips from
   `"0"` to `"168"` (the compiler zeroes that value only when the
   flag is false; with it true it emits the repo-config/default 168
   hours, which is what all four sibling locks compiled with the flag
   true carry). The expires half is what makes the bounded-noise
   claim above true at runtime - the handler writes no
   `gh-aw-expires` stamp when it is 0, so the daily
   `agentics-maintenance.yml` close-expired-issues job would never
   close the filed issues and a repeat quota month would accumulate
   them until manually closed. Recompute the `# gh-aw-metadata`
   `frontmatter_hash` the way `scripts/check-aw-lock-drift.mjs`
   computes it (the env lines are lock body, so the expires flip
   itself needs no hash change). The `gh-aw frontmatter hash matches
   lock file` CI check is the verifier.
2. **LANDED 2026-12-29 (the #7738 edit 2).** A label-scoped self-alert step, following the exact shape of
   `netlify-error-reporter.yml`'s `Create issue on freshness-check
   failure` step: dedicated `label:link-checker-failure` search (never
   `in:title`), `gh label create` for the new label, run link in the
   body, a pointer to this runbook, and a **comment on the existing
   open labeled issue instead of creating a new one** - this step, not
   gh-aw, is what provides the dedupe. Placement matters and is
   measured, not assumed:

   - An `if: failure()` step **inside the `conclusion` job** (as a
     sibling of `Handle agent failure`) fires on engine-quota,
     driver-crash, and `report_incomplete` nights: on those runs the
     conclusion job executes and fails (verified on runs 46365662497,
     42173295274, and 47487765157). It **cannot** fire on
     activation-failure nights: the compiled `conclusion` job's `if`
     runs it only when `needs.agent.result != 'skipped'` or one of the
     eight activation-failure flags is set, and on runs 41279909119 and
     44029738139 the activation job failed on ordinary steps
     (`Check compile-agentic version`, `Generate agentic run info`)
     without tripping any flag, so the conclusion job was **skipped**
     and no step inside it can run.
   - To cover the activation class, the step's job condition must be
     widened instead: either extend the conclusion job's `if` with
     `needs.activation.result == 'failure'`, or add a separate
     `if: always() && (needs.activation.result == 'failure' ||
     needs.conclusion.result == 'failure')` job. **This is the edit
     that landed**: the conclusion job's `if` in the compiled
     `link-checker.lock.yml` now carries
     `needs.activation.result == 'failure'` (matching the shape the
     typo-checker lock already had), and the step's own condition is
     `if: failure() || needs.activation.result == 'failure'` so it
     fires both when an earlier step in the conclusion job failed and
     when only the activation job failed. Without that widening, the
     activation-failure class (the October
     `Check workflow lock file` nights, runs 39103610781, 40642837393,
     41175606562, and the November instances above) would remain
     invisible to both edits.

With both edits landed, the gh-aw failure issue covers every agent-ran
failure class and the label-scoped self-alert step covers the
activation class; the detection gap this runbook was filed on is
closed (tracked in
[#7738](https://github.com/kubestellar/docs/issues/7738)). A regression test
(`src/__tests__/link-checker-failure-doc-drift.test.ts`) pins the facts
this file asserts, so the runbook and the workflow cannot drift
silently: when the `report-failure-as-issue: true` edit lands, the test
forces this file's "Known gap" framing to be updated in the same change.
