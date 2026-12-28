# Runbook: The kubestellar-mcp Mirror Drift Gate (Red Run, Blind Run, or Refresh)

## Scope

Applies to `.github/workflows/check-mcp-mirror-drift.yml`, the weekly
gate (Monday 04:30 UTC, `cron: '30 4 * * 1'`, plus
`workflow_dispatch`) that compares the 27 `docs/content/kubestellar-mcp`
mirror pages against their upstream sources in
`kubestellar/kubestellar-mcp` at that repository's default-branch HEAD.
It landed in
[#8072](https://github.com/kubestellar/docs/pull/8072) (2026-12-18,
closing [#8066](https://github.com/kubestellar/docs/issues/8066)) as
the #7998 class's deliverable 3: the whole section was once frozen at
its 2026-06 import for six months before a human re-noticed, and this
gate is what makes that freeze visible.

This runbook covers the gate's own failure modes and its expected-red
state. It is the third member of the scheduled-workflow-without-a-
signal class (after the nightly Link Checker,
[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md),
and the weekly actionlint catch-all,
[`actionlint-failure-monitoring.md`](actionlint-failure-monitoring.md)):
tracked in
[#8087](https://github.com/kubestellar/docs/issues/8087). The class's
membership is stated on every member's page: both prior-member
runbooks name this gate as the third member and record that its
`alert-on-failure` job (below) is what took it out of the class, so a
responder landing on any of the three runbooks sees the whole class
and which of its members still alerts nobody.

## Automated alert (landed with the gate's signal half)

`check-mcp-mirror-drift.yml` carries an `alert-on-failure` job
(`needs: [check-mcp-mirror-drift]`,
`if: failure() && github.event_name == 'schedule'`) that opens or
comments on a `ci-failure`-labeled issue titled
`[mcp-mirror-drift-failure] kubestellar-mcp mirror drift gate failing`
whenever the comparison job fails on a scheduled run - the exact
`scorecard.yml` / `fuzz-mdx.yml` precedent shape. The
`workflow_dispatch` re-run is deliberately outside the alert's `if`:
a manual re-run that goes green is the close evidence for the tracker
without suppressing the signal, and a manual re-run that goes red
still shows in the Actions tab for whoever is driving it.

Two properties of the alert are worth knowing before editing it:

- The one-tracker behavior comes from the dedupe comment (the
  label-scoped `ci-failure` search and the `Still failing as of
<date>` comment on the existing issue), not from the `if` flag. A
  second failing week comments on the same issue; it does not open a
  new one.
- The top-level `permissions: read-all` is unchanged; the
  `issues: write` grant sits at the job level, on the alert job
  alone (the check job runs `contents: read` only - its script
  makes no GitHub API calls, so it never needs an issue-writing
  token, and job-level permissions do not flow between jobs), so a
  PR-path or dispatch run never carries an issue-writing token it
  does not need.

## The expected state is red (read the failure vocabulary first)

The gate was red on `main` the day it landed - its first caught
`DRIFT` finding, refreshed by #8097 before the first scheduled run
ever fired: upstream shipped
v0.9.27 while the site's `setup/homebrew.md` still documented the
v0.9.25 binaries line (30-32 MB -> 29-31 MB uncompressed), a routine
refresh need, not an emergency. A responder who does not know the
gate's vocabulary cannot tell a two-line content refresh from a
broken normalization, so start every triage by classifying the output
line:

- `DRIFT docs/content/kubestellar-mcp/<page>: ...` - the mirrors went
  stale. The site page and its upstream source genuinely differ after
  normalization. Response: refresh the site page from its upstream
  source (the `> Source:` banner on each page names the upstream
  path; the architecture pages mirror named `##` sections of the
  single upstream `docs/ARCHITECTURE.md`).
- `ERROR <page>: cannot fetch ...: HTTP <code>` - the gate went
  blind. The comparison fetches every upstream page from
  `raw.githubusercontent.com` at the source repository's
  default-branch HEAD, so an upstream repo move/rename, a raw CDN
  incident, or a source branch renamed away from `main` produces
  `ERROR` lines and exit 1 with zero drift findings - the same red X
  as real drift, meaning "the watching stopped", not "the mirrors
  went stale". Response: fix the fetch dependency
  (`UPSTREAM_RAW_BASE` in `scripts/check-mcp-mirror-drift.mjs`);
  do not edit mirror content.
- `UNLISTED docs/content/kubestellar-mcp/<page>: carries a Source
banner but is not in MIRROR_TABLE` - a new mirror page the gate
  does not cover yet. Response: add the row to `MIRROR_TABLE` in the
  same change.

The `--json` arm distinguishes the classes mechanically:
`node scripts/check-mcp-mirror-drift.mjs --json` prints
`{"drifted": [...], "unlisted": [...], "errors": [...], "checked": 27}`.
A healthy gate is `checked=27` with empty `drifted` and `errors`
arrays. A run with `errors` non-empty and `drifted` empty is the
blind-gate class; a run with `drifted` non-empty is the stale-mirror
class regardless of what the Actions tab shows.

## Detecting a failed run manually

1. Check the run history, scheduled rows included:

   ```bash
   gh run list --repo kubestellar/docs --workflow check-mcp-mirror-drift.yml \
     --limit 5 --json event,conclusion,createdAt --jq '.[] | [.event, .conclusion, .createdAt] | @tsv'
   ```

   The schedule fires Mondays 04:30 UTC only, so the newest
   `schedule` row is normally up to seven days old. A red `schedule`
   row also carries the `[mcp-mirror-drift-failure]` comment on the
   tracker; the manual check is the independent path.

2. Read the failing step's log, then classify each line with the
   vocabulary above. A run that is red on `DRIFT` lines is working as
   designed: it found the stale mirrors it exists to find.

3. Re-run by hand once triaged, rather than waiting for the next
   Monday 04:30 UTC cron:

   ```bash
   gh workflow run check-mcp-mirror-drift.yml --repo kubestellar/docs
   ```

   A green re-run is the tracker's close evidence (the alert job's
   `if` excludes `workflow_dispatch`, so the re-run itself files
   nothing).

## The run record

Since the record landed (the telemetry-lane finding this repository
carries for the gate's no-structured-record gap; before it the gate's
newest scheduled run, 50729203200 on 2026-12-21, printed exactly one
stdout line - the free-text `OK: all 27 ... match`), every run leaves
one bounded, grep-able line on stdout - emitted on every exit path
(both the green and every red branch, ahead of the exit itself, and on
`--json` runs too), built from the tested builders in
`scripts/lib/mirror-drift-summary.mjs`:

```text
MIRROR_DRIFT_SUMMARY {"event":"mirror_drift_summary","success":true,"status":"in_sync","checked":27,"drifted":0,"errors":0,"unlisted":0}
```

Plus, when `$GITHUB_STEP_SUMMARY` is set (CI), a short Markdown table
appended to the run page's Summary tab. Every field is a number,
boolean, or a value from the closed status vocabulary below - no page
names, drift diffs, or error strings, which are unbounded and stay on
the stderr vocabulary lines - the same cardinality discipline
`DASHBOARD_LINT_SUMMARY` (#8009), `JSCPD_RATCHET_SUMMARY` (#7724) and
the Internal Links job's `CI_OBSERVABILITY` lines (#8044/#8082) carry.

### How to read the legs

| Leg                               | Meaning                                                                                                                                                                                                                                                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `success`                         | Mirrors the exit code: false iff any of `drifted`/`errors`/`unlisted` is non-zero. The record reports the outcome; it never changes it.                                                                                                                                                                 |
| `status`                          | `in_sync` (exit 0), `drift` (the stale-mirror class), `blind` (ERROR with no DRIFT - the fetch layer failed), or `unlisted` (banner pages missing from `MIRROR_TABLE`). When several classes coincide, `drift` outranks `blind` which outranks `unlisted`, the response order the triage above teaches. |
| `checked`                         | The size of `MIRROR_TABLE` the run attempted to compare. `checked=27` is the healthy table; a count that drops means the table lost rows, and `checked=0` with `status=in_sync` is the checked-nothing signal (an empty table must not read as a green 27-page verdict).                                |
| `drifted` / `errors` / `unlisted` | The counts behind the `DRIFT` / `ERROR` / `UNLISTED` stderr lines.                                                                                                                                                                                                                                      |

The record makes the failure vocabulary grep-able: instead of opening
the raw step log and reading prose, one line answers "stale or blind?"
(`status`) and "how big?" (`drifted` vs `errors` vs `unlisted`), the
exact question the `alert-on-failure` tracker issue asks a responder
to answer first. To read a specific run's record by hand:

```bash
gh run view <run-id> --repo kubestellar/docs --log | grep MIRROR_DRIFT_SUMMARY
```

The record's builders and the runner's emission are pinned in both
directions: `scripts/lib/mirror-drift-summary.test.mjs` unit-tests the
record shape (the closed vocabulary, the status ranking, the
checked-nothing shape, the failed-append-never-fails-the-gate
contract), and the drift suite
`src/__tests__/mcp-mirror-drift-gate-doc-drift.test.ts` pins the
coupling between this section and the script - if the emission is
ever removed, that suite forces this section to flip back to a
no-record framing in the same change.

## Refresh procedure (the DRIFT response)

1. Open the drifted site page and its upstream source side by side
   (the `> Source:` banner link).
2. Copy the upstream change into the site page, keeping the site-side
   presentation forms the gate normalizes away: the frontmatter, the
   banner block, the blank lines markdownlint adds around fences, the
   two documented link rewrites in `setup/homebrew.md`'s closing
   section (`HOMEBREW_LINK_REWRITES`), the code-span wrap around
   `tool-schemas.md`'s `repo_url` example row
   (`TOOL_SCHEMA_SPAN_REWRITES`, the #7763 MDX class PR #8085 fixed),
   the link rewrite in `architecture/testing.md`'s
   build-test.yml paragraph, where the site repoints upstream's
   repo-relative `CONTRIBUTING.md` link at the absolute upstream URL
   (`ARCHITECTURE_LINK_REWRITES`), and the link rewrite in
   `commands/k8s-ownership.md`'s tool-list closing paragraph, where
   the site repoints upstream's repo-relative `README.md` RBAC link
   at the absolute upstream URL (`K8S_OWNERSHIP_LINK_REWRITES`) -
   the mirror section carries no README.md of its own, so the raw
   relative path would break the internal link checker.
   An upstream form that MDX cannot compile (a bare `<placeholder>`
   in prose is an unclosed JSX tag) takes the code-span treatment;
   that is the PR #8085 precedent.
3. Add a `changelog.d/changed-<slug>.md` fragment in the same PR and
   run the fold (`node scripts/assemble-changelog.mjs`).
4. The Vitest suite (`scripts/check-mcp-mirror-drift.test.mjs`) pins
   the banner-and-table integrity of the real tree; it does not fetch
   the network, so a refresh PR does not re-run the live comparison
   locally. The weekly gate (or a `workflow_dispatch` re-run) is the
   verdict.

## Recovery

1. **Blind gate (ERROR lines):** fix the fetch dependency in
   `scripts/check-mcp-mirror-drift.mjs` (`UPSTREAM_RAW_BASE` or the
   per-row `upstreamPath`). No content change belongs in the fix.
2. **A normalization bug (DRIFT lines that are not real drift):** the
   comparison's normalization (fence-adjacent blanks, 3+ blank-line
   collapse, section joins, documented rewrites) is pure and
   unit-tested in `scripts/check-mcp-mirror-drift.test.mjs`; extend
   that suite in the same change as any fix, and expect to justify
   why the pair is a presentation difference rather than content.
3. **No rollback risk.** The gate reads files and a network source;
   it never touches the production site. The cost of a red run is
   purely the missed refresh signal.

## Known gap (closed)

The gate shipped in #8072 with no failure signal of its own: no
`if: failure()` step, no `issues: write` permission
(`permissions: read-all` at both levels), no issue-creation step, and
no runbook. It joined the Link Checker (#7738) and the actionlint
catch-all (#7760) as the third scheduled workflow in this repository
whose scheduled failures alerted nobody - while its first scheduled
run had not even fired (the cron's first Monday was 2026-12-21) and
the gate was already red on `main` for the v0.9.25 -> v0.9.27
homebrew binaries drift (that finding was refreshed by #8097 before
this runbook landed, so the gate's first scheduled run starts from a
clean, green baseline).

The `alert-on-failure` job above is the landed half of
[#8087](https://github.com/kubestellar/docs/issues/8087)'s spec; the
runbook and the drift test
(`src/__tests__/mcp-mirror-drift-gate-doc-drift.test.ts`) landed with
it, so the workflow and this file cannot drift silently apart: if
the alert job is ever removed, the test forces this section to flip
back to a gap framing in the same change. The same test's
prior-members check holds the two runbooks that still name this gate
as their class's third member: if the alert job is ever removed,
their "left the class" notes must flip back too.
