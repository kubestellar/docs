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

Both link-checker and typo-checker set `report-failure-as-issue: false`
in their `safe-outputs` frontmatter (it is the gh-aw default for
safe-output strictness, kept deliberately so a failing agent cannot
spam the issue tracker). Every other scheduled workflow in this
repository that can fail has a `if: failure()` step that opens or
comments on a `ci-failure`-labeled issue - compare `stale.yml`
(`runbooks/stale-workflow-monitoring.md`),
`generate-leaderboard.yml`, `generate-acmm-history.yml`,
`healthz-monitor.yml`, `netlify-error-reporter.yml`,
`run-all-maintainer-audits.yml`, `scorecard.yml`, and `fuzz-mdx.yml`.
The link checker has no such step, so its failure surface is a red X in
the Actions tab that nobody is notified about.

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
nobody was told. The December 1-4 successes are the only consecutive
green streak since mid-October.

## Why the workflow cannot alert on its own failure

The `conclusion` job's `Handle agent failure` step is what turns a red
run into (potentially) a notification, and its own log line states the
blocker: `Failure issue reporting is disabled (report-failure-as-issue:
false), skipping failure issue creation`. Enabling it is a
`.github/workflows/link-checker.md` edit plus a lock recompile, which
an agent token at the `contributor` tier cannot push - it needs a
maintainer or an `ISSUES_PRS_MERGE`-mode agent (the same constraint recorded in
[`gh-aw-stop-time-monitoring.md`](gh-aw-stop-time-monitoring.md) and
every other runbook in this directory that proposes a workflow edit).

A wrinkle worth knowing before proposing that edit: `report-failure-as-issue`
fires only when the **agent** reports failure/incompleteness. The
November quota month also produced activation-job failures
(`Check compile-agentic version`, `Generate agentic run info`) where
the agent never started, so no safe-output of any kind can alert on
that class from inside the workflow. A complete fix needs both the
safe-outputs flag and a workflow-level `if: failure()` step on a job
that does not depend on the agent having run, the pattern every other
scheduled workflow in this repo already uses.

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
6. Confirm how stale the last real scan is: the newest
   `broken-links`-labeled issue or its closed predecessors name the run
   that produced them (`🔗 Broken Links Detected - Run <id>`). If the
   newest issue predates a streak of red runs, everything merged since
   that run's checkout is unverified.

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
   does not have.
4. **No rollback exists.** The link checker writes issues only; it
   never touches the production site. The cost of a failed run is
   purely the missed signal, and the remedy for a long gap is a fresh
   `workflow_dispatch` run once the failure class is resolved
   (Actions tab → "Link Checker" → "Run workflow"), then reading the
   issue it files.

## Closing the gap (spec for a maintainer with workflows write access)

Two changes to `.github/workflows/link-checker.md` plus a recompile
close the detection gap; the first is the one that catches the entire
November 2026 class, the second catches the activation-job class the
first cannot:

1. In the `safe-outputs` block, replace `report-failure-as-issue: false`
   with `report-failure-as-issue: true`. The failure issue is deduped by
   gh-aw (the `create_report_incomplete_issue` handler already appears
   in the compiled lock's safe-outputs config), so a month of nightly
   quota failures comments on one issue rather than opening thirty.
   Mirror the change into the compiled lock exactly as #7722 did for
   `maintainer-metrics`: edit the `GH_AW_SAFE_OUTPUTS_CONFIG` /
   `GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG` JSON lines and recompute the
   `# gh-aw-metadata` `frontmatter_hash` the way
   `scripts/check-aw-lock-drift.mjs` computes it. The
   `gh-aw frontmatter hash matches lock file` CI check is the verifier.
2. Add a workflow-level `if: failure()` step in the `conclusion` job
   (a sibling of `Handle agent failure`, before the safe-outputs
   handling so it also fires when `activation` failed and the agent
   jobs were skipped) that opens or comments on a
   `label:link-checker-failure` `ci-failure` issue, following the
   exact shape of `netlify-error-reporter.yml`'s
   `Create issue on freshness-check failure` step (dedicated-label
   search, `gh label create` for the new label, run link in the body,
   and a pointer to this runbook for the manual steps above).

Until both land, this runbook's manual steps are the only detection
path (tracked in
[#7738](https://github.com/kubestellar/docs/issues/7738)). A regression test
(`src/__tests__/link-checker-failure-doc-drift.test.ts`) pins the facts
this file asserts, so the runbook and the workflow cannot drift
silently: when the `report-failure-as-issue: true` edit lands, the test
forces this file's "Known gap" framing to be updated in the same change.
