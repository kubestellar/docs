# Runbook: Reading and Responding to a MCP Mirror Drift Check Failure

## Scope

Applies to `.github/workflows/check-mcp-mirror-drift.yml` ("MCP Mirror
Drift Check"), the weekly gate (Monday 04:30 UTC, `cron: '30 4 * * 1'`,
plus `workflow_dispatch`) that compares every page under
`docs/content/kubestellar-mcp/` against its upstream source in
`kubestellar/kubestellar-mcp`, fetched live from
`raw.githubusercontent.com` at that repository's default-branch HEAD.

The gate landed in
[#8072](https://github.com/kubestellar/docs/pull/8072) (2026-12-18,
closing [#8066](https://github.com/kubestellar/docs/issues/8066)), the
delivery of #7998's ask for a drift check over the 27 mirrored pages
(20 command references, 5 architecture sections, `setup/homebrew.md`,
`tool-schemas.md`) whose copy contract each page's `> Source: [...]`
banner states in prose only. Its `MIRROR_TABLE` also holds the section
in both directions: a page carrying a Source banner but missing from
the table fails as `UNLISTED`, and a table entry whose page lost its
banner fails as an `ERROR`.

This runbook covers the gate's own operational surface: reading a red
run, telling content drift from a blind gate, and refreshing a drifted
page. It does not cover the mirror pages' content (see each page's
Source banner) or the PR-time gates (the Vitest suite
`scripts/check-mcp-mirror-drift.test.mjs` runs the pure normalization
logic on every `scripts/` PR).

## Known gap (tracked in [#8087](https://github.com/kubestellar/docs/issues/8087))

The workflow has **no failure signal**: no `if: failure()` step, no
`issues: write` permission (`permissions: read-all` at the top level),
no issue-creation step. A red run - scheduled or dispatched - is
visible only as a red X in the Actions tab. It joins the Link Checker
([`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md),
[#7738](https://github.com/kubestellar/docs/issues/7738)) and the
actionlint/shellcheck catch-all
([`actionlint-failure-monitoring.md`](actionlint-failure-monitoring.md),
[#7760](https://github.com/kubestellar/docs/issues/7760)) as the third
scheduled workflow in this repository whose scheduled failures alert
nobody.

Two facts sharpen the gap for this gate specifically:

1. **The expected state is red, not green.** The gate's job is to
   notice the mirrors going stale, and upstream ships faster than the
   site syncs: at this runbook's landing the tree was already red
   (`setup/homebrew.md` still documenting the v0.9.25 binary sizes
   while upstream had shipped v0.9.27's). A weekly red that alerts
   nobody is the #7998 incident recurring behind a green-looking
   detection surface: the Actions tab shows the gate running every
   Monday, which reads as "the mirror section is watched" while the
   watching produces no signal anyone receives.
2. **The network dependency is the gate's own blindness class.** The
   comparison fetches every upstream page from
   `raw.githubusercontent.com`. A fetch failure (the upstream
   repository renamed, the default branch renamed from `main`, a raw
   CDN incident) exits 1 with an `ERROR` line and **zero drift
   findings** - the same red X as real drift, but meaning "the gate
   went blind", not "the mirrors went stale". The two classes need
   different responses; the next section tells them apart.

Until the alert job lands, this runbook's manual steps are the only
detection path.

## Reading a red run: the three failure vocabularies

The gate's step log (and the `--json` machine arm) speaks three
line vocabularies, each with its own response:

| Line                                                                                               | Meaning                                                                                                                                                                                                                                        | Response                                                                                                                                     |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `DRIFT docs/content/kubestellar-mcp/<page>: ...`                                                   | A mirrored page's content no longer matches upstream (the site copy is stale).                                                                                                                                                                 | Refresh the site page (below). Expected state - the common case.                                                                             |
| `UNLISTED docs/content/kubestellar-mcp/<page>: carries a Source banner but is not in MIRROR_TABLE` | A new mirror page exists that the gate does not cover.                                                                                                                                                                                         | Add the page's row to `MIRROR_TABLE` in `scripts/check-mcp-mirror-drift.mjs` in the same change that adds the page.                          |
| `ERROR <page>: <detail>`                                                                           | The gate could not read or compare a page: a missing site file, a lost Source banner (stale table entry), an upstream fetch failure (HTTP status named), or a broken normalization (a `rewritesForPage` pair that no longer matches its side). | Read the detail: an upstream HTTP failure means the gate is blind (below); anything else is a repository-side fix to the script or the page. |

The healthy shape is the one-line `OK: all 27 kubestellar-mcp mirror
pages match their upstream sources.` - and the `27` is itself a
signal: it is `MIRROR_TABLE`'s row count, so a count that changes
without a mirror change means the table or the walk broke.

## Telling drift from blindness

Run the machine arm by hand on a clean checkout (no CI needed - the
gate uses only node builtins):

```bash
node scripts/check-mcp-mirror-drift.mjs --json
```

- `drifted` non-empty, `errors` empty: **real drift.** Refresh the
  named pages (next section). This is the gate working.
- `errors` non-empty, `drifted` empty or not: **read the errors
  first.** An upstream HTTP failure (`cannot fetch ...: HTTP 404` or
  similar) means the gate could not see upstream at all this run -
  its `drifted` verdict is "unknown", not "in sync". Check that
  `kubestellar/kubestellar-mcp` still exists, its default branch is
  still `main`, and `raw.githubusercontent.com` is reachable from
  the runner (a CDN incident reds every page at once, which is the
  signature: 27 errors, zero drift findings).
- `checked` in the JSON output is the `MIRROR_TABLE` row count
  reached this run; it is 27 today. A smaller number with no
  repository change means the table lost rows.

## Detecting a failed or missing run manually

1. Check the run history, scheduled rows included:

   ```bash
   gh run list --repo kubestellar/docs --workflow check-mcp-mirror-drift.yml \
     --limit 5 --json event,conclusion,createdAt --jq '.[] | [.event, .conclusion, .createdAt] | @tsv'
   ```

   The schedule fires Mondays at 04:30 UTC, so the newest `schedule`
   row is normally up to seven days old. No `schedule` row in that
   window means the cron has not fired (check the workflow's Actions
   tab for a disabled state - the shape
   [`gh-aw-workflow-disabled-monitoring.md`](gh-aw-workflow-disabled-monitoring.md)
   records).

2. A red row: run the by-hand arm above to classify it (drift vs
   blindness vs script error) before touching anything.

3. Re-run manually once triaged, rather than waiting for the next
   Monday 04:30 UTC cron: Actions tab - "MCP Mirror Drift Check" -
   "Run workflow", or

   ```bash
   gh workflow run check-mcp-mirror-drift.yml --repo kubestellar/docs
   ```

## Refreshing a drifted page (the DRIFT response)

1. The `DRIFT` line names the page and the first differing line.
   Open the upstream source the page's `> Source: [...]` banner
   names (the raw file under
   `https://github.com/kubestellar/kubestellar-mcp`), and copy the
   changed content into the site page - keeping the site page's
   frontmatter and Source banner, which the gate's normalization
   strips on both sides.
2. **Watch for MDX-hostile upstream forms.** The site renders the
   copy through the MDX compiler; GitHub does not. The #7759/#8085
   precedent: a bare angle-bracket placeholder in prose (an
   unclosed JSX tag to MDX, the #7763 class the
   `Check MDX compile` gate reddens on) must be wrapped in a code
   span on the site side, and the site<->upstream pair recorded as
   a documented rewrite (`TOOL_SCHEMA_SPAN_REWRITES` in
   `scripts/check-mcp-mirror-drift.mjs`, the
   `HOMEBREW_LINK_REWRITES` shape) so the weekly comparison stays
   coherent instead of failing on the presentation difference. A
   rewrite pair that no longer matches its side fails the gate
   loudly (`ERROR ... no longer matches`), by design.
3. Verify the whole set before pushing:

   ```bash
   node scripts/check-mcp-mirror-drift.mjs        # OK: all 27 ...
   npm run check-mdx-compile                      # the #7763 sweep
   npx vitest run scripts/check-mcp-mirror-drift.test.mjs
   ```

## Recovery

No rollback risk: the gate reads files and fetches upstream; it never
touches the production site. The cost of a failed run is purely the
missed drift signal - and since the expected steady state is
intermittently red, the cost compounds quietly: a gate that has been
red for N weeks is indistinguishable from a gate that went red last
week unless someone reads the run history. That is the gap the alert
job in the next section closes.

## Closing the gap (spec for a lane that can push workflow files)

Add an `alert-on-failure` job following the exact shape
`scorecard.yml`'s `alert-on-failure` job uses in this repository: a
`needs`-gated `if: failure() && github.event_name == 'schedule'` job
with `issues: write` at the job level (the top level stays
`read-all`), a label-scoped `ci-failure` search (never `in:title`), a
`Still failing as of <date>` comment on the existing open
`[mcp-mirror-drift-failure]`-tagged issue instead of creating a new
one (the comment, not the `if` flag, is what provides the
one-tracker dedupe), and a link to this runbook in the issue body.
The exact replacement text is folded on
[#8087](https://github.com/kubestellar/docs/issues/8087). This is a
`.github/workflows/**` change, which this repository's
contributor-tier agent tokens cannot push - it needs a maintainer or
a lane with the Workflows permission to land (the same constraint the
Link Checker and actionlint runbooks record for their alert halves).

Because the gate's `if` gates the alert on `event_name == 'schedule'`,
a `workflow_dispatch` re-run that goes green is the close evidence
for the tracker without suppressing the signal - and because the
expected state is intermittently red, the tracker should be closed on
a dispatch green (the refresh landed), not on the alert's absence.

A drift test (`src/__tests__/mcp-mirror-drift-gate-doc-drift.test.ts`)
pins the facts this file asserts, so the runbook and the workflow
cannot drift silently: when the alert job lands, the test forces this
file's "Known gap" framing to flip in the same change.
