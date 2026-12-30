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
recompiled locks use - without changing what either workflow calls, and
the 2026-12-22 v1.5.0 wave (see "The second firing" below) moved every
pin again to `6d77ef24e7a61c131f257a3ce1b03d7cca24e34b`, then the
2026-12-28 v1.5.6 bump ([#8268](https://github.com/kubestellar/docs/pull/8268)
and the superseding PR that landed it) moved every pin to
`29b01478ccbdb65ea27177feaa565e847ff2c698`, so this
unaffected-pair record tracks the pin, not the version. Exposure was about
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
with no issue filed for the agent-ran classes the Typo Checker's
`report-failure-as-issue: false` then suppressed; the flag is `true`
since the #7738 edit 1 landed, so agent-ran failures now file the
gh-aw failure issue (activation-class failures still do not - see the
Link Checker runbook's still-open edit 2).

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

Still open under Option A (proper fix): nothing, as of the recompile that
landed. The five locks were recompiled with gh-aw compiler `v1.4.8`
(`--action-mode action --action-tag 77d9990c6365a3aec005be071518ac236abafce5`,
the same pin the console repository's v1.4.8 locks use), which emits the
new detection contract: `prepare_detection_inputs.sh` with an isolated
activation artifact directory, and no `install_threat_detect_binary.sh`
call at all. The pin revert is superseded; the recompile closes #7829
outright. A dependabot PR that bumps `gh-aw-actions/setup` inside a
`*.lock.yml` would now move the pin off the compiler-emitted SHA, which
the PR-time lock-drift check still cannot catch (it verifies hashes, not
pins), so the prevention pairing below stays the review rule.

The typo-checker maintenance note about the threat-detect binary pin
(`.github/workflows/typo-checker.md`, from #7162/#7178) is also retired by
this recompile: the new contract stages the threat-detection runtime via
`stage_threat_detection_runtime.cjs` and no longer installs a separate
`threat-detect` binary, so the `install_threat_detect_binary.sh` pin the
note guarded no longer exists to drift.

The Typo Checker now carries `report-failure-as-issue: true` (the
[#7738](https://github.com/kubestellar/docs/issues/7738) edit 1), so its
agent-ran red runs file the gh-aw failure issue; the activation-class
half of the gap
([`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md),
edit 2) is what this runbook's manual steps still cover for both nightly
checkers. A drift test
(`src/__tests__/gh-aw-setup-contract-drift-doc-drift.test.ts`) pins the
facts this file asserts, so the runbook and the lock files cannot drift
silently: its first case asserts whichever state the locks are in matches
what this file records, in both directions.

## The second firing: the Dec-22 v1.5.0 dependabot wave

The class fired a second time, and this time the registry arm caught it
after the wave had already landed. On 2026-12-22 08:37-08:38Z a
dependabot wave merged two sibling bumps minutes apart:
[#8158](https://github.com/kubestellar/docs/pull/8158) ("bump
github/gh-aw-actions/setup from 1.4.8 to 1.5.0") moved all setup pins in
`agentics-maintenance.yml` and the six `*.lock.yml` files to the v1.5.0
SHA `6d77ef24e7a61c131f257a3ce1b03d7cca24e34b` (verified by dereferencing
the annotated `v1.5.0` tag on `github/gh-aw-actions`: tag object
`860c085d324f6ee164d2f4e972c28514cc8248db` resolving to that commit),
and [#8157](https://github.com/kubestellar/docs/pull/8157) ("bump
github/gh-aw-actions/setup-cli from 1.4.15 to 1.5.0") moved the five
`setup-cli` pins in `agentics-maintenance.yml` to the same SHA. Neither
PR can write `.github/aw/actions-lock.json` (that file is written by
`gh aw update`/`gh aw compile`, which dependabot does not run), so the
registry kept only its `v1.4.8` and `v1.4.15` entries with no `v1.5.0`
entry, and the five locks kept `"compiler_version":"v1.4.8"` in their
metadata while pinning the v1.5.0 setup action - the same
pin-without-recompile pairing the first firing produced.

Because the wave landed on `main`, the break was inherited by every PR
after 08:37Z, not just the scheduled runs: the Vitest job
(`Run unit tests`) failed on `main` itself (run
[51012958099](https://github.com/kubestellar/docs/actions/runs/51012958099))
and on PRs touching no workflow file at all (external
[#8172](https://github.com/kubestellar/docs/pull/8172) is the measured
instance), in exactly the three arms #8151 landed for this class:

1. `scripts/actions-lock-registry-drift.test.mjs` - 43 pins at the v1.5.0
   SHA with no registry entry for it.
2. `src/__tests__/gh-aw-setup-contract-drift-doc-drift.test.ts` - the
   five affected locks pin neither the v1.4.8 compiler-emitted SHA nor
   the v1.4.6 bump SHA.
3. The same suite's unaffected-pair case - `link-checker.lock.yml` and
   `agentics-maintenance.yml` likewise moved off both recorded SHAs.

The registry half of the fix landed in the same shape as #8151's
v1.4.15 entry, as [#8176](https://github.com/kubestellar/docs/pull/8176):
the `v1.5.0` entry above joined
`.github/aw/actions-lock.json`, the drift suites re-truthed to accept
the registered v1.5.0 SHA alongside the compiler-emitted one (still
both-direction: a future bump onto an unregistered SHA reddens again),
and this runbook's unaffected-pair record now names the wave. Tracked in
[#8173](https://github.com/kubestellar/docs/issues/8173).

The recompile half - regenerating the five
threat-detection-enabled `*.lock.yml` files with a gh-aw compiler whose
emitted contract pairs with the v1.5.0 setup action - is a
`.github/workflows/**` change this runbook's Recovery section already
routes to a maintainer or a workflows-capable lane. The urgency
question this section originally left open ("no scheduled run of any
bumped workflow has executed under the v1.5.0 pin yet; the next 06:04Z
nightly is the first live test") is now **answered green**: the Dec-23
06:04Z nightly Typo Checker run
([51262108103](https://github.com/kubestellar/docs/actions/runs/51262108103))
was that first live test, and its own logs resolve every job's
`github/gh-aw-actions/setup@` at the wave SHA
`6d77ef24e7a61c131f257a3ce1b03d7cca24e34b` (the `activation` job's
action-download line at 06:04:26Z records it directly), while its
`detection` job concluded **success** - every step green including
`Prepare threat detection files`, `Install AWF binary` and `Execute
threat detection with AWF`, with zero occurrences of the first firing's
signature lines (`Expected an isolated activation artifact directory`,
`install_threat_detect_binary.sh: No such file or directory`). So the
static contract evidence held: the v1.5.0 action tree still ships the
v1.4.8 detection contract's scripts, and the un-recompiled locks run
green against it. The run's overall red is the standing engine-side
provider class, not the pin: its `agent` job died with
`InfrastructureReadinessError: Model routing failed
(provider_unavailable)` (exit 78), the identical failure on the Dec 19
through Dec 22 nightlies
([50452217715](https://github.com/kubestellar/docs/actions/runs/50452217715),
[50589105223](https://github.com/kubestellar/docs/actions/runs/50589105223),
[50740235537](https://github.com/kubestellar/docs/actions/runs/50740235537),
[50986729359](https://github.com/kubestellar/docs/actions/runs/50986729359)),
all pre-wave and all on the v1.4.8 pin - the same engine-side outage
shape the maintainer-audit runbook's Dec-21 batch recorded (all 7
dispatched children exit 78), not a Copilot HTTP 429 and not the
detection-contract signature this runbook records. (Two nuances of that
Dec-23 run, both engine-side too: the detection engine's own inference
call was rejected with `429 quota exceeded` - the same Copilot monthly
quota class the link-checker runbook records - which the lock handles
as `continue-on-error` on the `Execute threat detection with AWF` step,
so `detection` stays green with `reason=engine_error` and no security
verdict, a state the conclusion job warns about; and the Dec-22 nightly
[50986729359](https://github.com/kubestellar/docs/actions/runs/50986729359)
started two and a half hours before the wave merged and resolved the
pre-wave v1.4.8 SHA in every job, so it was never evidence about v1.5.0
in either direction.) The `agentics-maintenance` workflow also ran
green under the wave SHA on Dec 23
([51212151698](https://github.com/kubestellar/docs/actions/runs/51212151698),
its action-download lines at 00:49:45Z), so both unaffected-class
workflows that have executed post-wave are green too. The locks still
record `"compiler_version":"v1.4.8"` while pinning the v1.5.0 action
(the v1.5.6 wave below has since moved the pins again), and that
pairing is no longer urgent (the live run proves the pin and
the compiled calls are compatible), but the pairing rule below
("recompile in the same PR or hold the bump") remains the standing
review rule until a recompile lands: the next dependabot bump has no
live-run proof behind it, exactly as this one did not.

## The third wave: the Dec-28 v1.5.6 bump, caught pre-merge

The class fired a third time, and this time the gating worked as
[#8193](https://github.com/kubestellar/docs/pull/8193) designed it: the
bump failed its own PR-time check instead of reddening `main` after
merge. On 2026-12-28 dependabot opened
[#8268](https://github.com/kubestellar/docs/pull/8268) ("bump
github/gh-aw-actions/setup from 1.5.0 to 1.5.6"), moving all 43 setup
pins to the v1.5.6 SHA `29b01478ccbdb65ea27177feaa565e847ff2c698`
(verified by dereferencing the `v1.5.6` tag on `github/gh-aw-actions`)
without a registry entry, so the PR-time Vitest run failed the same two
drift suites this section records: the registry arm (43 pins at an
unregistered SHA) and the runbook-drift arm (the locks and the
unaffected pair pin none of the recorded SHAs). Because the dependabot
branch cannot carry the registry half (dependabot never runs
`gh aw update`), the fix landed as a superseding PR that applies the
same pin bump, adds the `v1.5.6` entry to
`.github/aw/actions-lock.json`, re-truths the drift suites to accept
the registered v1.5.6 SHA alongside the earlier ones (still
both-direction: a future bump onto an unregistered SHA reddens again),
and updates this runbook's pin records in the same change - the #8176
shape, applied before merge instead of after. The locks still record
`"compiler_version":"v1.4.8"` while pinning the v1.5.6 action. The
first scheduled runs under the v1.5.6 pin have now answered: the Dec-29
nightly pair (Typo Checker run
[52461364273](https://github.com/kubestellar/docs/actions/runs/52461364273),
Link Checker run
[52462490437](https://github.com/kubestellar/docs/actions/runs/52462490437))
executed under the v1.5.6 SHA, so the pin is live-run-proven to bring
the workflows up - but both runs were red on the standing engine-side
outage, so they are proof of execution, not of a green scan. Night 11
also carried the first observed behavior change from the bump: the
v1.5.6 collector classifies the Typo Checker's exit-78
`provider_unavailable` failure as `agent_startup_failure` (with a
`modelRoutingFailureCode` field) where the v1.5.0 pin classified the
identical failure `driver_crash`, and because the failure-issue dedupe
keys on the classification the title carries, the rename split the
typo checker's standing outage issue in two (#8253 + #8279, recorded
in
[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md)'s
measured-record section and
[`typo-checker-network-coverage.md`](typo-checker-network-coverage.md)'s
outage section). The Dec-30 nightly pair (night 12) confirmed the
rename is stable, not a transition artifact: the Typo Checker's
conclusion job recurred on the renamed classification's own issue
(#8279, `Occurrences: 2`), exactly the per-classification recurrence
shape night 10 observed on the pre-rename one. The lesson for the
next wave: a setup-action bump can
change collector behavior the drift suites cannot see, so the first
scheduled run after a bump is the observation point for the failure
metadata too, not only for the green/red answer.

**The setup-cli twin of the same wave landed un-registered, and the
registry arm now covers it (docs#8276).** Sibling dependabot PR
[#8266](https://github.com/kubestellar/docs/pull/8266) ("bump
github/gh-aw-actions/setup-cli from 1.5.0 to 1.5.6", merged
2026-12-28T21:30Z, an hour before the #8275 superseding PR) moved the
five `setup-cli` pins in `agentics-maintenance.yml` to the same
v1.5.6 SHA `29b01478ccbdb65ea27177feaa565e847ff2c698` (both actions
build from the github/gh-aw-actions monorepo, so the tag dereferences
to one commit) without a registry entry - and the registry arm as
landed checked only the `setup` action, so the class the #8276 review
finding names (a pin that moves without the lock registry entry) was
invisible for the twin. The fix extends
`scripts/actions-lock-registry-drift.test.mjs` to walk both gh-aw
actions (`setup` and `setup-cli`), adds the missing
`github/gh-aw-actions/setup-cli@v1.5.6` entry to
`.github/aw/actions-lock.json` (same SHA, same sorted-key shape gh-aw
writes), and keeps both directions: a future bump of either action
onto an unregistered SHA reddens its own PR. The `setup-cli` pins
were never exposed to the detection-contract break itself (only
`agentics-maintenance.yml` uses them, a hand-written workflow that
calls neither detection script), so the entry is registry hygiene,
not a contract repair.

The reachability gap that let the wave merge un-checked was the other
open half, and it has **closed**: PR #8158 touched only
`.github/workflows/**` files, and the Vitest workflow's `paths:`
filter (`vitest.yml`) carried no `.github/workflows/**` or
`.github/aw/**` entry, so the PR that tripped the three drift arms
never ran them - they fired only after merge, on the first push-side
Vitest run. The exact fix - adding `".github/workflows/**"` and
`".github/aw/**"` to both the `pull_request` and `push` `paths:`
blocks of `vitest.yml` - landed as
[#8193](https://github.com/kubestellar/docs/pull/8193) (tracked from
[#8186](https://github.com/kubestellar/docs/issues/8186), merged
2026-12-23 01:19Z), which landed the gate half with it:
`check_workflow_paths.py` now models the `npx vitest run` runner (the
`VITEST_RUNNER_RE`/`VITEST_READS` arms, its `.github/workflows` tree
and `.github/aw/actions-lock.json` data roots), and the four live
`vitest.yml` violations it found on landing are held in that gate's
`KNOWN_VIOLATIONS` ratchet emptied by the same PR, so a future
uncovered root fails the gate again. The class that produced the
Dec-22 11-hour red main is therefore gated twice over: the filter
runs the drift suites on a workflow-file-only PR, and the gate models
the runner's data roots directly.
