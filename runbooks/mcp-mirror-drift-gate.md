# Runbook: Reading a Red MCP Mirror Drift Check

## Scope

Applies to `.github/workflows/check-mcp-mirror-drift.yml`, which runs
`scripts/check-mcp-mirror-drift.mjs` weekly (Monday 04:30 UTC, `cron:
'30 4 * * 1'`) and via `workflow_dispatch`. The gate compares all 27
mirrored `docs/content/kubestellar-mcp/**` pages (20 command
references, 5 architecture sections of `docs/ARCHITECTURE.md`,
`setup/homebrew.md`, `tool-schemas.md`) against the upstream sources
in [`kubestellar/kubestellar-mcp`](https://github.com/kubestellar/kubestellar-mcp),
fetched from `raw.githubusercontent.com` at that repository's
default-branch HEAD (issue #8066, the #7998 class's deliverable 3,
landed by #8072).

## Known gap (tracked in [#8087](https://github.com/kubestellar/docs/issues/8087))

The workflow has **no failure signal of its own**: no `if: failure()`
step, no `issues: write` permission, and no issue-creation step. A red
run is visible only as a red X in the Actions tab. It joins the Link
Checker ([#7738](https://github.com/kubestellar/docs/issues/7738)) and
the weekly actionlint/shellcheck catch-all
([#7760](https://github.com/kubestellar/docs/issues/7760)) as the third
scheduled workflow in this repository whose scheduled failures alert
nobody - and this one is the most exposed of the three, because its
**expected state today is red**: the gate landed 2026-12-18 already
finding `setup/homebrew.md` drifted (upstream shipped v0.9.27 binary
sizes while the site still documents v0.9.25, upstream PR
kubestellar/kubestellar-mcp#1731), so every Monday run will fail until
that page is refreshed - and nobody is told. The gate's first scheduled
run has not fired yet at the time of writing (the cron is Monday 04:30
UTC; every verification so far ran the script by hand).

The scheduled leg is also the repository's only automated drift signal
for the mirror section: the Vitest suite covers the pure normalization
logic and the real-tree banner/table integrity, but the live
comparison (which needs the network fetch) runs only in this workflow.
A weekly red that alerts nobody for N weeks is the #7998 six-month
freeze recurring with a green-looking detection surface.

## Reading the failure vocabulary (DRIFT vs UNLISTED vs ERROR)

The script exits 1 and prints one line per finding to stderr, then a
one-line remedy. The three line classes need different responses:

- **`DRIFT docs/content/kubestellar-mcp/<page>: ...`** - the expected,
  routine failure. The site copy is stale against its upstream source.
  Response: refresh the page (see Recovery). The line names the first
  differing line number and both sides' text, so the fix is usually a
  two-line content edit.
- **`UNLISTED docs/content/kubestellar-mcp/<page>: carries a Source
banner but is not in MIRROR_TABLE`** - a new mirror page landed
  without a table row. Response: add the row to `MIRROR_TABLE` in
  `scripts/check-mcp-mirror-drift.mjs` in the same change that adds
  the page.
- **`ERROR <page>: cannot fetch <url>: HTTP <status>`** - the gate went
  blind, not the mirrors went stale. The upstream fetch failed
  (repository moved/renamed, the raw CDN hiccuped, the source branch
  stopped being `main`). Response: fix the fetch, not the content.
  These two classes are the same red X in the Actions tab but mean
  opposite things.

The `--json` arm separates them mechanically:
`node scripts/check-mcp-mirror-drift.mjs --json` prints
`{"drifted": [...], "unlisted": [...], "errors": [...], "checked": 27}`.
A healthy tree is `checked: 27` with all three arrays empty. A run with
`drifted` non-empty and `errors` empty is ordinary drift; `errors`
non-empty means the comparison did not complete and the `drifted` list
is not evidence of anything.

## Detecting a failure manually

1. Check the run history, scheduled rows included:

   ```bash
   gh run list --repo kubestellar/docs --workflow check-mcp-mirror-drift.yml \
     --limit 5 --json event,conclusion,createdAt --jq '.[] | [.event, .conclusion, .createdAt] | @tsv'
   ```

   A red `schedule` row means this week's comparison found drift (or
   went blind - read the line classes above before reacting). Note the
   schedule only fires Mondays at 04:30 UTC, so the newest `schedule`
   row is normally up to seven days old.

2. Run the comparison by hand to see the current state without waiting
   for the cron:

   ```bash
   node scripts/check-mcp-mirror-drift.mjs           # human-readable
   node scripts/check-mcp-mirror-drift.mjs --json    # machine-readable
   ```

3. Distinguish drift from blindness with the `--json` arm's `errors`
   array (empty = real drift; non-empty = fetch failure, and the
   `checked` count is the number of pages that did complete).

## Recovery

**For a DRIFT finding** - refresh the site page from its upstream
source. Each page's `> Source:` provenance banner names the upstream
path. The copy contract is prose-only ("refresh this copy when the tool
count or a tool's parameters change"), and the gate's normalization
already tolerates the presentation differences (frontmatter, the
banner, markdownlint's fence-adjacent blank lines, the section pages'
own H1 and `## Overview` heading), so a plain copy of the upstream body
under the site's own frontmatter and banner is in sync.

Two site-side presentation rewrites are documented in the script and
must be re-applied (not re-derived) when refreshing those pages:

- `setup/homebrew.md`: the two closing-section link rewrites in
  `HOMEBREW_LINK_REWRITES` (the site repoints repo-relative links at
  the site's own routes).
- `tool-schemas.md`: the `gitops_check_drift` `repo_url` row's code
  span in `TOOL_SCHEMA_SPAN_REWRITES` (the site wraps the example URL
  in backticks so MDX treats its angle-bracket placeholder as text; a
  bare `<org>` in prose is an unclosed JSX tag, the #7763 class the
  nightly MDX compile sweep gates - PR #8085 is the precedent: copy the
  upstream row, then re-add the code span).

A rewrite that no longer matches either side fails the gate loudly
(`setup/homebrew.md's documented rewrite no longer matches the site
text`), which is the intended behavior: update the rewrite pair in the
same change that edits the page, never delete it to make the gate
green.

**For an UNLISTED finding** - add the page as a new `MIRROR_TABLE` row
(`page`, `upstreamPath`, `sections`) in
`scripts/check-mcp-mirror-drift.mjs`, and its vitest suite's real-tree
arm (banner-and-table integrity) enforces both directions in the same
PR.

**For an ERROR finding** - the network dependency is the failure. Check
the URL the line names: `raw.githubusercontent.com` reachable, the
`kubestellar/kubestellar-mcp` repository still at that name, its
default branch still `main`. A renamed repository or a changed default
branch is a `MIRROR_TABLE`/`UPSTREAM_RAW_BASE` update in the script,
not a content refresh.

**No rollback risk.** The workflow reads and compares files; it never
touches the production site. The cost of a failed run is purely the
missed drift signal.

## Closing the gap (spec for a maintainer with workflows write access)

Add an `alert-on-failure` job following the exact shape
`scorecard.yml`'s `alert-on-failure` job already uses in this
repository: a `needs`-gated `if: failure() && github.event_name ==
'schedule'` job with `issues: write` at the job level (the workflow's
top level stays `permissions: read-all`), a label-scoped `ci-failure`
search (never `in:title`), a `Still failing as of <date>` comment on
the existing open labeled `[mcp-mirror-drift-failure]` issue rather
than creating a new one (that dedupe step, not any `if` flag, is what
provides the one-tracker behavior), and a pointer to this runbook in
the issue body. The exact replacement text is tracked in
[#8087](https://github.com/kubestellar/docs/issues/8087). This is a
`.github/workflows/**` change, which an agent token at
the `contributor` tier cannot push - it needs a maintainer or an
`ISSUES_PRS_MERGE`-mode agent to land (the same constraint the Link
Checker and actionlint runbooks record for their workflow halves).

Two facts for whoever lands it: the `schedule`-only gate on the `if`
means a `workflow_dispatch` re-run that goes green is the close
evidence for the tracker without suppressing the signal, and because
the gate's expected state today is red (the pre-existing
`setup/homebrew.md` drift above), the first scheduled run after the
alert job lands will open the tracker on day one - close it by
refreshing the drifted page, not by disarming the alert.

Until the alert job lands, this runbook's manual steps are the only
detection path. A drift test
(`src/__tests__/mcp-mirror-drift-gate-doc-drift.test.ts`) pins the
facts this file asserts, so the runbook and the workflow cannot drift
silently: when the alert job lands, the test forces this file's "Known
gap" framing to flip in the same change.
