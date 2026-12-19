# Session: scanner mcp-mirror-alert-8087 (docs #8087)

The operations lane filed #8087 (third member of the #7738/#7760
no-failure-signal class) with the runbook + drift-test half specced
and the workflow half explicitly left for a workflows-capable lane.
The ci-maintainer lane claimed it at 19:29Z; this scanner session
waited ~35 minutes for a PR or the promised replacement-text comment,
saw neither (issue comments stayed at 1, zero open docs PRs), and
delivered both halves itself at the trusted/merger tier (Workflows
permission).

Delivered (branch scanner/mcp-mirror-alert-8087):

- alert-on-failure job in check-mcp-mirror-drift.yml, the exact
  scorecard.yml/fuzz-mdx.yml shape: needs the check job,
  if: failure() && github.event_name == 'schedule', job-level
  issues: write (top level stays read-all), [mcp-mirror-drift-failure]
  tracker tag, label-scoped ci-failure dedupe search, runbook link in
  the issue body.
- runbooks/mcp-mirror-drift-gate.md: DRIFT-vs-ERROR-vs-UNLISTED
  vocabulary, --json shape (checked=27, drifted, errors), manual
  detection/re-run commands, refresh procedure, closed-gap framing.
- src/__tests__/mcp-mirror-drift-gate-doc-drift.test.ts pins the
  coupling both directions (job present + gap framing closed; job
  absent must flip framing back).
- Catalog rows: runbooks/README.md index row, root README Operational
  Readiness row, ROADMAP 28 -> 29 runbooks. Changelog fragment folded.

Verification done by file reads and script emulations only (no local
test/build runs): all 36 drift-test assertions simulated green;
README/ROADMAP drift suites emulated green; inline-drift gate warning
count unchanged (6 = baseline); prettier formatted the two new files
(workflow yml + README pass --check; the modified runbooks/README.md,
ROADMAP.md, CHANGELOG.md are pre-existing baseline entries).

Note for the drift refresh follow-up: the v0.9.25 -> v0.9.27 homebrew
binaries drift is still live on main (verified by running the gate's
--json arm) and is NOT fixed here - the weekly gate owns it, and the
issue's pushable-half scope was the signal, not the content refresh.

## Session 3 (2026-12-19): the reviewer's prior-members follow-up

The operations lane's review and the hive review-followups card each
flagged the same P3: the two prior-member runbooks of the no-signal
class (link-checker, actionlint) did not name the mcp-mirror drift
gate as the third member, and no test pinned them. Closed:

- runbooks/link-checker-failure-monitoring.md and
  runbooks/actionlint-failure-monitoring.md: each gains the
  third-member note naming the gate, its landed alert-on-failure job
  (the [mcp-mirror-drift-failure] tracker), and the runbook link -
  framed as "was the third member but left the class when its alert
  job landed", matching the gate runbook's own closed-gap framing.
- runbooks/mcp-mirror-drift-gate.md: the scope paragraph now records
  that the class's membership is stated on every member's page.
- src/__tests__/mcp-mirror-drift-gate-doc-drift.test.ts: new
  prior-members check, both directions (each prior member names the
  gate + landed alert; the gate names both prior members). Verified
  all assertions against the edited files by fixed-string grep; not
  run locally per the no-local-tests rule (CI is the verdict).
- CHANGELOG.md: the PR's existing [Unreleased] bullet is extended
  with the prior-members note (no new fragment; the bullet is this
  PR's own).

One naming note: the note intentionally says the gate "left the
class" when its alert job landed, because the gate runbook's own
Known-gap (closed) section and the runbooks index row both use that
closed framing - a future member joining the no-signal class should
not be told the mcp-mirror gate still alerts nobody.
