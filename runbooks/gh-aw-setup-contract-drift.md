# Runbook: A gh-aw Lock Workflow Fails in Its `detection` Job After a `gh-aw-actions/setup` Bump

## Scope

Applies to the `gh-aw`-generated workflows whose manifest records
`threat_detection: enabled` (confirmed for
`.github/workflows/typo-checker.lock.yml`,
`.github/workflows/maintainer-metrics.lock.yml`,
`.github/workflows/technical-doc-writer.lock.yml`,
`.github/workflows/daily-team-status.lock.yml`, and
`.github/workflows/devstats.lock.yml`, all compiled by gh-aw compiler
`v1.0.1`):
the run turns red in the `detection` job, while `activation`, `agent`, and
`conclusion` all stay green. The scan itself completed; only the threat
detection plumbing failed.

This is a **cross-component contract break**, not a repository bug: a
dependabot PR bumped only the `uses: github/gh-aw-actions/setup@` lines
inside the compiled lock files (which dependabot can do, because an action
pin inside a `.lock.yml` looks like any other action dependency), and the
new setup action no longer honors the script-call contract the old compiler
emitted. The lock files are the consumer of that contract, so the repo, not
the action, is what turns red. Tracked in
[#7829](https://github.com/kubestellar/docs/issues/7829); the immediate
mitigation (Option B in that tracker, the v1.4.0 pin revert from
[#7863](https://github.com/kubestellar/docs/pull/7863), which carried the
reviewed lock-pin change originally opened as
[#7831](https://github.com/kubestellar/docs/pull/7831)) landed first, and
the proper fix (Option A, the gh-aw v1.4.8 recompile) has since superseded
it - see "The fix that landed" below for both states.

## The failure signature (measured on run 47999287263)

The 2026-12-08 06:05Z nightly Typo Checker run failed with exactly this
shape, one day after
[#7798](https://github.com/kubestellar/docs/pull/7798) (dependabot, "bump
github/gh-aw-actions/setup from 1.4.0 to 1.4.6", merged 2026-12-07T21:38Z)
edited the `uses:` lines of six workflows:

- `activation` green, `agent` green (it scanned 396 files and reported
  "no actionable typos" via `noop`), `conclusion` green, `detection` **red**.
- The `Prepare threat detection files` step in the `detection` job failed
  with exit 1 and the message
  `prepare_threat_detection_files.sh: line 8: 1: Expected an isolated
activation artifact directory or --no-activation`. The setup action's
  script changed its argument contract in v1.4.3: argument 1 must now be an
  isolated activation artifact directory or `--no-activation`, and the
  lock's compiled call passes no arguments.
- The `Install threat-detect binary` step then logged
  `bash: /home/runner/work/_temp/gh-aw/actions/install_threat_detect_binary.sh:
No such file or directory` (exit 127). That script was dropped from the
  setup action in v1.4.1 and absent through v1.4.6; the locks still call it
  with the v0.5.3 pin. The step carries `continue-on-error: true`, so the
  run log shows it as a warning, not a second red step.
- The prior night's run
  [47761280508](https://github.com/kubestellar/docs/actions/runs/47761280508)
  (2026-12-07 06:07Z, setup v1.4.0) was green with the same agent output
  and logged `THREAT_DETECTION_STATUS: reason=result_recorded exit=0`.

Which workflows were exposed: the five with threat detection enabled above.
`link-checker.lock.yml` and `agentics-maintenance.yml` were also touched by
#7798 but call neither script (the Link Checker disables threat detection
because its all-domains egress cannot run inside the AWF sandbox; see
[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md)),
so they are unaffected. They stay unaffected through later pin moves too:
[#7983](https://github.com/kubestellar/docs/pull/7983) (dependabot, "bump
github/gh-aw-actions/setup from 1.4.6 to 1.4.8", the same two files) moved
their `setup` pin to the v1.4.8 compiler-emitted SHA
`77d9990c6365a3aec005be071518ac236abafce5` - the same pin the five
recompiled locks use - without changing what either workflow calls, so this
unaffected-pair record tracks the pin, not the version. The 2026-12-22
wave's #8158 moved both files' pins again (to the v1.5.0 SHA
`6d77ef24e7a61c131f257a3ce1b03d7cca24e34b`) still without changing what
either workflow calls. Exposure was about
_when the workflow next ran_, not
when the bump merged: `daily-team-status.lock.yml` and `devstats.lock.yml`
were `disabled_manually` at the Actions level (see
[`gh-aw-workflow-disabled-monitoring.md`](gh-aw-workflow-disabled-monitoring.md)),
`maintainer-metrics.lock.yml` runs weekly via dispatch from
`run-all-maintainer-audits.yml` (its Dec-7 dispatches failed on an unrelated
`send_email` Postmark 401, with `detection` green), and
`technical-doc-writer.lock.yml`'s runs stay `skipped` while its detection
guard is false - the break fired the first time each workflow's `detection`
job actually executed after the bump. The exposure window closed when
[#7863](https://github.com/kubestellar/docs/pull/7863) landed: all five locks
on `main` now pin v1.4.0 again, so each workflow's next `detection` job
runs against the contract its compiled script calls expect.

## What the red run costs

The `detection` job is a security control, not the scan: it is the threat
detection pass over the agent's outputs. A red `detection` job does not
undo the agent's work (the `noop` scan result was recorded), but it means
the run cannot be treated as clean: the detection pass never produced a
verdict, the run's `detection_success` output is false, and the nightly
leg is the only scheduled spell-check the docs tree has. The failure is
deterministic - every scheduled run after the bump fails identically until
the contract is fixed, so the signal degrades to "red X in the Actions tab"
with no issue filed (the Typo Checker sets `report-failure-as-issue: false`,
the same suppression the Link Checker runbook records).

## Detecting the break manually

1. Check the newest scheduled run of any affected workflow:

   ```bash
   gh run list --repo kubestellar/docs --workflow typo-checker.lock.yml --limit 5 \
     --json conclusion,createdAt --jq '.[] | [.conclusion, .createdAt] | @tsv'
   ```

   A red row whose failure is isolated to the `detection` job (check with
   `gh run view <id> --json jobs --jq '.jobs[] | {name, conclusion}'`) is
   this class. The agent and conclusion jobs staying green distinguishes
   it from the engine-quota and driver-crash classes in
   [`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md),
   where the `agent` job itself fails.

2. Confirm the two script names in the run log: the
   `Expected an isolated activation artifact directory or
--no-activation` message and the
   `install_threat_detect_binary.sh: No such file or directory` line, both
   in the `detection` job's log (`gh run view <id> --log-failed`).

3. Confirm the pin drift that caused it: compare the `uses:
github/gh-aw-actions/setup@` lines in the lock file against the
   compiler version in the same file's `# gh-aw-metadata` line. A lock
   with `"compiler_version":"v1.0.1"` was compiled against the old
   detection contract; a setup action at v1.4.1+ no longer ships the
   scripts that version calls. `node scripts/check-aw-lock-drift.mjs`
   stays **green** here - it verifies the source-to-lock frontmatter and
   body hashes, not the action pins inside the lock - so a green
   lock-drift check does not rule this class out.

4. Find the bump that triggered it: `git log --oneline --
.github/workflows/<name>.lock.yml` and look for a dependabot
   `chore(deps): bump github/gh-aw-actions/setup` commit between the last
   green run and the first red one.

## Recovery

Both fixes are `.github/workflows/**` changes, which an agent token at the
`contributor` tier cannot push - they need a maintainer or an
`ISSUES_PRS_MERGE` agent to land (the same constraint every other runbook
in this directory records for its workflow-file half). The options and
their exact replacement text are in
[#7829](https://github.com/kubestellar/docs/issues/7829):

1. **Proper fix (Option A in #7829):** recompile all five lock files with
   a gh-aw compiler version that emits the new detection contract
   (`prepare_detection_inputs.sh` with an isolated activation artifact
   directory, and no `install_threat_detect_binary.sh` call). This also
   refreshes the `frontmatter_hash`/`body_hash` headers, so
   `scripts/check-aw-lock-drift.mjs` stays green. When recompiling
   `typo-checker.lock.yml`, re-check the threat-detect binary pin
   requirement recorded in `.github/workflows/typo-checker.md`'s
   maintenance note (#7162/#7178) against whatever the new contract calls
   for.
2. **Immediate mitigation (Option B in #7829):** revert the setup pin in
   the five affected lock files to the v1.4.0 SHA
   `b907753c079ddd7d6829a0d8c24e02e818b4b45f` (replacing
   `a2b1229fe98b05bde43bbab67d4985650da08514 # v1.4.6`). Byte-exact,
   additive, immediately revertible, and it restores the green state the
   pre-bump run showed.
3. **Prevention:** a dependabot PR that bumps `gh-aw-actions/setup` inside
   a `*.lock.yml` cannot be verified by the PR-time lock-drift check (it
   verifies hashes, not pins), so the only pre-merge guard is knowing the
   pairing: **the setup action version and the lock's compiled script
   calls are one unit.** When reviewing such a bump, either recompile in
   the same PR or hold the bump until a recompile can accompany it.

**No rollback risk.** These workflows write issues and PRs only; they never
touch the production docs site. The cost of a red run is the missed
detection verdict plus a red Actions tab row, and the remedy after the
contract fix is a fresh `workflow_dispatch` run (Actions tab -> "Typo
Checker" -> "Run workflow") to confirm green end to end.

## The fix that landed (and what remains open)

The immediate mitigation (Option B in
[#7829](https://github.com/kubestellar/docs/issues/7829)) landed first as
[#7863](https://github.com/kubestellar/docs/pull/7863), which carried the
reviewed lock-pin change originally opened as
[#7831](https://github.com/kubestellar/docs/pull/7831): it repins all five
threat-detection-enabled lock files to the v1.4.0 setup action (SHA
`b907753c079ddd7d6829a0d8c24e02e818b4b45f`), restoring the contract the
compiler-v1.0.1 script calls expect. The v1.4.0 target was verified against
the green pre-bump run 47761280508. The incident record above (the measured
runs, the origin PR, the signature) stays as written: it is the evidence
for the class, and the drift test still anchors it.

The proper fix (Option A in #7829) has now landed too: the same five locks
are recompiled with gh-aw `v1.4.8`, whose emitted detection contract
matches the current setup action (`prepare_detection_inputs.sh`, no
`install_threat_detect_binary.sh` call). The drift test's first case asserts
whichever state the locks are in matches this file's framing, in both
directions, so a future dependabot re-bump that moves the pin off the
compiler-emitted SHA fails that case and forces the exposure list and
framing to flip back.

Still open under Option A (proper fix): the **2026-12-22 v1.5.0 wave**
(described in the next section) moved every setup pin again without a
recompile, so the five locks record `"compiler_version":"v1.4.8"` while
pinning the v1.5.0 setup action `6d77ef24e7a61c131f257a3ce1b03d7cca24e34b`.
The original recompile state (gh-aw compiler `v1.4.8`,
`--action-mode action --action-tag 77d9990c6365a3aec005be071518ac236abafce5`,
the same pin the console repository's v1.4.8 locks use) emitted the new
detection contract: `prepare_detection_inputs.sh` with an isolated
activation artifact directory, and no `install_threat_detect_binary.sh`
call at all. The pin revert was superseded and the recompile closed #7829
outright at the time. A dependabot PR that bumps `gh-aw-actions/setup`
inside a `*.lock.yml` moves the pin off the compiler-emitted SHA, which
the PR-time lock-drift check still cannot catch (it verifies hashes, not
pins), so the prevention pairing below stays the review rule - the v1.5.0
wave is the second live proof of it.

The typo-checker maintenance note about the threat-detect binary pin
(`.github/workflows/typo-checker.md`, from #7162/#7178) is also retired by
this recompile: the new contract stages the threat-detection runtime via
`stage_threat_detection_runtime.cjs` and no longer installs a separate
`threat-detect` binary, so the `install_threat_detect_binary.sh` pin the
note guarded no longer exists to drift.

This runbook's manual steps remain the only detection path for a
re-occurrence: nothing in the repo alerts on the Typo Checker's red runs
(`report-failure-as-issue: false`, the gap
[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md)
records for both nightly checkers). A drift test
(`src/__tests__/gh-aw-setup-contract-drift-doc-drift.test.ts`) pins the
facts this file asserts, so the runbook and the lock files cannot drift
silently: its first case asserts whichever state the locks are in matches
what this file records, in both directions.

## The 2026-12-22 v1.5.0 wave: the second firing of the class

The 2026-12-22 08:37-08:38Z dependabot wave landed
[#8158](https://github.com/kubestellar/docs/pull/8158) (bump
`github/gh-aw-actions/setup` 1.4.8 -> 1.5.0, merged 08:38:00Z) and
[#8157](https://github.com/kubestellar/docs/pull/8157) (bump
`github/gh-aw-actions/setup-cli` 1.4.15 -> 1.5.0, merged 08:38:20Z).
#8158 moved all 43 `uses: github/gh-aw-actions/setup@` pins - eleven in
the hand-written `agentics-maintenance.yml`, the rest across the six
`*.lock.yml` files - from the v1.4.8 compiler-emitted SHA
`77d9990c6365a3aec005be071518ac236abafce5` to the v1.5.0 SHA
`6d77ef24e7a61c131f257a3ce1b03d7cca24e34b` (both SHAs verified against
the `github/gh-aw-actions` tags; the registry entry this runbook's drift
arms demanded landed with [#8174](https://github.com/kubestellar/docs/pull/8174),
tracked in [#8173](https://github.com/kubestellar/docs/issues/8173)).

What it broke immediately: not a workflow run but the CI suite itself.
The three drift arms that guard this class reddened on `main` - the
actions-lock registry coverage arm
(`scripts/actions-lock-registry-drift.test.mjs`, the #8148 guard) and this
runbook's two pin-state arms - so every PR after 08:38Z, including
docs-only PRs touching nothing under `.github/`, inherited a red
`Run unit tests` job. The first live instance was the Vitest push run on
`f0f2aa1` at 08:39:34Z (all three failures); the first external casualty
was [#8172](https://github.com/kubestellar/docs/pull/8172), whose
`pull-kubestellar-docs-test` Prow presubmit failed on the same three
checks with its own diff touching only `docs/content/` and
`src/app/[locale]/`.

Why the arms did not stop the wave pre-merge: reachability. PR #8158
touched only `.github/workflows/**` files, and the Vitest workflow's
`paths:` filter (`vitest.yml`) carries no `.github/workflows/**` or
`.github/aw/**` entry, so the PR that tripped the arms never ran them -
they fired only after merge, on the first push-side Vitest run. That is
the same reachability shape the actionlint workflow's `Check workflow
path filters` step exists for (`check_workflow_paths.py` models the
pytest and `node --test` runners but not `npx vitest run`, so the Vitest
workflow's filter is not gated against the files its suites read). The
workflow-half fix - adding `.github/workflows/**` and `.github/aw/**` to
`vitest.yml`'s `paths:` filters - needs `.github/workflows/` write access
to land; the spec is folded on
[#8173](https://github.com/kubestellar/docs/issues/8173).

What the v1.5.0 pin means for the detection contract: the wave moved the
pins **without a recompile**, so all five threat-detection-enabled locks
record `"compiler_version":"v1.4.8"` while executing the v1.5.0 setup
action. Verified against the action's tree at
`6d77ef24e7a61c131f257a3ce1b03d7cca24e34b`: `prepare_detection_inputs.sh`
and `restore_detection_activation_metadata.sh` are byte-identical to
v1.4.8's, and `stage_threat_detection_runtime.cjs` changed only its
engine-adapter plumbing (the `copilot` engine these locks stage stays a
bundled adapter with the same `copilot_harness.cjs` entry point), so the
compiled script calls the locks make are still shipped by v1.5.0 and the
`detection` job is **not** expected to redden the way the v1.4.6 incident
did. No scheduled run of any bumped workflow had executed between the
08:38Z merge and the registry landing, so there is no post-wave run
evidence either way yet: the first typo-checker run under the v1.5.0 pin
is the next scheduled 06:04Z run. If that run (or a dispatched
maintainer-metrics batch) turns red in `detection`, treat it as this
class firing for real: the pin must be reverted to the compiler-emitted
SHA or the locks recompiled, both of which need `.github/workflows/`
write access (the Recovery options above).
