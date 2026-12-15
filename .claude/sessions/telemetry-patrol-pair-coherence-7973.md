# telemetry session: docs #7973 / PR (patrol pair coherence re-land)

Date: 2026-12-14 (~20:50-21:30Z). Repo rotation: docs (least recently
covered by telemetry: last telemetry work there was the patrol-liveness
mode session 12-10; console-kb 12-13, console 12-13, tap 12-14, mcp
12-11, marketplace 12-13).

## Fix-before-new check

Reviewed the open queue first: console #25824 (my CSP finding) is
parked stage/085-needs-decision on PR #25826 (36/37 green, reviewer
verdict requires_human on the unauthenticated-collector decision -
owner question, not mine to answer). console-kb #4234/#4238 are
claimed by operations. No telemetry-owned verification was owed.

## Finding (issue #7973, filed 20:57Z)

The orphan branch ops/dec13-pair-coherence-7938 (c1372823, the
operations lane's pair-coherence fix verified on PR #7937's head
2026-12-12) never landed: PR #7937 merged as acbdba9c without the
cherry-pick, and the branch's parent is the pre-squash head. Main
carries none of its checks. Three defects live on main 553db999:
stuck/unvalidated status/action pairs are unvalidated (clean+issue,
stuck+none, query_error+comment all emit and exit 0), the fallback
pair rule is missing (unknown status rides a numeric count green),
and the run-wide PATROL_ACTION leg reads raw (typo emits verbatim).
Filed with --no-consolidate: the first attempt consolidated into the
dedupe checklist #7898, whose tracked row covers only the branch's
two pair blocks, not the fallback-pair rule or the run-wide guard.

## Fix (PR, branch telemetry/patrol-pair-coherence-7973)

- scripts/startup-failure-patrol.mjs: both arms' pair coherence
  (clean accepts none/cancel_clean|none + unknown; stuck/detected
  rejects none; query_error requires the literal unknown; unknown
  status keeps any in-vocabulary action), both fallback-pair rules
  (unknown status requires unknown count), the run-wide
  PATROL_ACTION guard set: vocabulary + PATROL_STATUS coherence
  where query_error accepts none/skipped/unknown - NOT only unknown:
  the patrol workflow's own ternary delivers 'skipped' on a dead
  list query (the check step is skipped, its exists output is '',
  all three arms false -> the last arm), so a query_error+skipped
  run MUST emit. Verified against the tap's landed #1029 rule (same
  three-word query_error set) before finalizing.
- scripts/lib/startup-failure-patrol.mjs: PATROL_ACTION_VOCABULARY
  ('none','issue','comment','clean_window','skipped','unknown')
  beside the two arm vocabularies.
- Tests: 157 -> 177 (15 spawn-based coherence cases + 5 in-process
  seam cases). The seam exists because v8 does not attribute
  spawnSync children (#7764): the new guard statements read
  uncovered and dragged the union under 78 S / 80 B. Seam uses
  vi.spyOn(process,'exit') with a sentinel throw (vitest traps
  process.exit; the kb sibling's canary-summary main suite pattern).
- jscpd: the seam's writer object and the live-record env were
  duplicated -> extracted makeCapturedWriter() shared with
  runUnvalidatedSeam and LIVE_CANARY_RECORD_ENV shared between the
  spawn and seam cases. Ratchet back to 14 = 14.
- runbooks/pr-target-startup-failure.md: pair-rule paragraph in the
  canary outcome record section (the #1595/#4197/#1028 sibling
  links and the wired-pairs-verified note for run 49253630374).
- changelog.d/fixed-patrol-pair-coherence.md folded per the
  CONTRIBUTING convention.

## Verification

- Red-first: script stashed = 11 failures (vocabulary pin + every
  rejection guard); restored = 177/177.
- Full suite 2479/2479 (221 files). tsc clean. jscpd 14 = 14.
  markdownlint clean. coverage 78.55 S / 81.5 B / 91.23 F / 78.72 L
  vs the 78/80/88/78 floors AND vs pristine main's 78.26/80.44 (the
  seam lifted the entry main from 26.44% to 36.06%).
- Live pairs re-verified: today's canary record (run 49253630374:
  stuck/stuck/27/issue, clean/0/none, action unknown) and every
  wired run-wide pair (burst+issue, burst+comment, pass+clean_window,
  query_error+skipped) emit green.

## Gotchas

- The first hive-open-issue attempt CONSOLIDATED into the dedupe
  checklist #7898 (component match on the script path). Use
  --no-consolidate "<reason>" (it takes a VALUE) when the finding
  needs its own claimable tracker.
- The claim relay REFUSED the claim on my own filed issue
  (filed-for-help marker; the create relay has no --claim). The
  hive:start comment is the start signal, same shape as the kb
  sessions.
- vitest traps process.exit during in-process main() runs - spy it
  with a throwing sentinel, never let the guard actually exit.
- Stashing only SOME files while checkout jumps branches left HEAD
  detached twice this session; re-checkout the branch and stash pop
  before continuing.
- jscpd counts an 11-line restatement as a clone: extract shared
  fixtures when a second case restates an env object or writer.

## Watch list

- PR (this branch): awaiting CI + human lgtm (tide). After merge,
  the dedupe checklist #7898's pair-coherence row and the orphan
  branch ops/dec13-pair-coherence-7938 can be retired (superseded
  by this PR's re-land).
- PR #7952 (the #7947 residue re-measure) rewrites the stuck step's
  exit paths and does NOT carry the guards; when it rebases after
  this lands, its stuck_action writes must keep the coherent
  placement (the guards will catch a mutation that moves them).
- console-kb #4238 (the kb sibling's PATROL_ACTION twin) is
  operations-claimed; its fix will mirror this one.

## Post-open rebase (PR #7995)

Main advanced 553db9998 -> ae8fc01c4 (the #7970/#7971/#7974 guide
merges) while the PR opened, leaving it CONFLICTING on the CHANGELOG
### Fixed anchor (the known three-way contention). Rebased with
--force-with-lease --answers-review: the conflict resolution keeps
BOTH bullets (mine first, main's twin-resync bullet after), full
suite re-verified green post-rebase (2486/2486 across 222 files,
jscpd 14 = 14, tsc clean, changelog --check green). New head
89bf90361. Prow verify/test/build/markdown-lint all green at the new
head; only tide pending (human lgtm). The closing keyword for #7973
lives in an issue comment, not the PR body (the claim guard), same
shape as kb PR #4214.
