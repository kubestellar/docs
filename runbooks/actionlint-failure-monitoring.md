# Runbook: Detecting a Silently-Failed actionlint / shellcheck / shell-suites Run

## Scope

Applies to `.github/workflows/actionlint.yml`, which lints the repository's
workflow files (actionlint) and shell scripts (shellcheck), runs the
`scripts/test_*.sh` regression suites (`run scripts/test_*.sh suites`, added
by [#8016](https://github.com/kubestellar/docs/pull/8016) on 2026-12-15 for
[#8015](https://github.com/kubestellar/docs/issues/8015)), on
`.github/workflows/**`, `.github/actions/**`, `scripts/**.sh` and
`scripts/lib/**` diffs, and runs a weekly catch-all scheduled leg
(`cron: '0 13 * * 1'`, Monday 13:00 UTC). The workflow was added by
[#7612](https://github.com/kubestellar/docs/pull/7612) on 2026-12-04,
applying the ruling recorded in
[#7611](https://github.com/kubestellar/docs/issues/7611). The
`scripts/lib/**` filter entry and the suites job landed together: before
them, a `scripts/lib/` change that broke a shell suite's fixture (the
[#8010](https://github.com/kubestellar/docs/pull/8010) class) reached no
job in this workflow at all.

## Known gap (folded [operations] finding on [#7760](https://github.com/kubestellar/docs/issues/7760))

The workflow has **no failure signal**: no `if: failure()` step, no
`issues: write` permission, no issue-creation step, and (before this
runbook) no documentation. A red run - scheduled or push - is visible only
as a red X in the Actions tab. It joins the Link Checker
([`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md),
[#7738](https://github.com/kubestellar/docs/issues/7738)) as the second
scheduled workflow in this repository whose scheduled failures alert
nobody. (The weekly MCP Mirror Drift Check, landed 2026-12-18 by #8072,
was the third member of the class, but it left the class when its own
`alert-on-failure` job landed with the runbook
([`mcp-mirror-drift-gate.md`](mcp-mirror-drift-gate.md), tracked in
[#8087](https://github.com/kubestellar/docs/issues/8087)): scheduled
failures there file a `[mcp-mirror-drift-failure]` issue, unlike the
Link Checker and this catch-all.)

The scheduled leg is the only automated lint of the workflow files
themselves against *environmental* drift (a new actionlint release
tightening a rule, an Actions platform change) rather than against a diff:
the `push`/`pull_request` legs only run when those paths change, so a
silent weekly failure means `main`'s workflows go unlinted for an
unbounded number of weeks.

The failure class is not theoretical. The very first run of this gate on
`main` failed: run
[47285318608](https://github.com/kubestellar/docs/actions/runs/47285318608)
(2026-12-04T06:57:06Z, the merge of #7612) failed in the `Run actionlint`
step (SC2129 in `netlify-error-reporter.yml`), and the gate stayed red on
`main` for **2h30m** until
[#7707](https://github.com/kubestellar/docs/pull/7707) merged at
09:27:13Z. Nothing alerted; that fix PR's own commit message opens "The
lint workflows gate (added by #7612) has been red on main since it
landed". That instance was a push-leg failure that a human eventually saw
in the Actions tab; a weekly-leg failure has the same invisibility with a
seven-day recurrence.

## Detecting a failed run manually

1. Check the run history, scheduled rows included:

   ```bash
   gh run list --repo kubestellar/docs --workflow actionlint.yml --limit 5 \
     --json event,conclusion,createdAt --jq '.[] | [.event, .conclusion, .createdAt] | @tsv'
   ```

   A red `schedule` row means this week's environmental lint produced no
   signal. Note that the schedule only fires on Mondays at 13:00 UTC, so
   the newest `schedule` row is normally up to seven days old.

2. The run has three jobs; read the failing one. `lint workflows` is
   actionlint itself - a new actionlint release or an Actions platform
   change can fail it without any repository diff. `lint shell scripts`
   runs the distro shellcheck from `apt-get install`, which can also
   change under the workflow. `run scripts/test_*.sh suites` runs every
   `scripts/test_*.sh` regression suite with no `npm ci` (each suite is
   self-contained: fixtures copy the scripts they drive, and the two
   node-driven runners need only node builtins and repo-local modules),
   so a failure there names the suite in an `::error::` log line - the
   guarded scripts broke, not the runner.

3. Re-run manually once triaged, rather than waiting for the next Monday
   13:00 UTC cron: Actions tab → "actionlint" → "Run workflow", or

   ```bash
   gh workflow run actionlint.yml --repo kubestellar/docs
   ```

## Recovery

1. **A new rule tightening (actionlint):** read the failing annotation,
   fix the flagged expression, and consider pinning vs upgrading the
   `ACTIONLINT_VERSION` in the workflow (the pin is the mechanism the
   download step already uses).
2. **An Actions platform change:** the run log names the schema key it
   rejected; align the flagged workflow file with the new schema.
3. **No rollback risk.** The workflow lints files only; it never touches
   the production site. The cost of a failed run is purely the missed
   lint signal.

## Closing the gap (spec for a maintainer with workflows write access)

Add an `alert-on-failure` job following the exact shape
`scorecard.yml`'s `alert-on-failure` job already uses in this repository:
a `needs`-gated `if: failure() && github.event_name != 'pull_request'`
job with `issues: write`, a label-scoped `ci-failure` search (never
`in:title`), a comment on the existing open labeled issue instead of
creating a new one (that step, not the flag, is what provides the
dedupe), and a pointer to this runbook in the issue body. The exact
replacement text is in the folded [operations] finding on
[#7760](https://github.com/kubestellar/docs/issues/7760). This is a
`.github/workflows/**` change, which an agent token at the `contributor`
tier cannot push - it needs a maintainer or an `ISSUES_PRS_MERGE` agent
to land (the same constraint the Link Checker and stop-time runbooks
record for their workflow-file halves).

Until it lands, this runbook's manual steps are the only detection path.
A drift test (`src/__tests__/actionlint-failure-doc-drift.test.ts`) pins
the facts this file asserts, so the runbook and the workflow cannot
drift silently: when the alert job lands, the test forces this file's
"Known gap" framing to flip in the same change.
