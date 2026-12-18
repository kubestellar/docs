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
