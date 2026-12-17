# Runbook: Reading the Internal Links Gates' CI Records

## Scope

Applies to the `Check internal doc links` job of
`.github/workflows/check-internal-links.yml`, the PR-gated batch that runs
four content gates on every `docs/content/**` change (plus its own scripts):

1. **Check internal links** (`npm run check-links`) - every internal
   markdown link resolves against the routes the site serves (#6801's
   gate; the #7692 404 class's detector).
2. **Check MDX compile** (`npm run check-mdx-compile`) - every file
   compiles through the renderer's own pipeline (#7763's gate; the
   plain-text `compile_fallback` dump class's detector).
3. **Check news twin drift** (`node scripts/check-news-twins.mjs`) - the
   news section's byte-identical twin pairs stay identical (#7748's
   gate).
4. **Check content twin drift** (`node scripts/check-content-twins.mjs`)
   - the non-news twin pairs derived from the nav-reachability allowlist
     (#7970's gate).

The job is the merge gate for content changes, so its per-step outcomes are
the facts a triager reads first when the check goes red on a PR.

## The records

The first step has emitted a bounded `CI_OBSERVABILITY` line since #6801.
Since issue [#8044](https://github.com/kubestellar/docs/issues/8044) the
other three do too - one line per gate on every exit path, emitted ahead of
the exit itself so a failing run still leaves its record behind:

```text
CI_OBSERVABILITY check=internal-links links_checked=679 routes=321 broken=0 status=pass
CI_OBSERVABILITY check=mdx-compile files=234 failures=0 status=pass
CI_OBSERVABILITY check=news-twins pairs=3 drifts=0 status=pass
CI_OBSERVABILITY check=content-twins pairs=9 drifts=0 status=pass
```

Each gate also appends a short Markdown table to the run page's Summary tab
when `$GITHUB_STEP_SUMMARY` is set. Every leg is a number or the closed
`pass`/`fail` vocabulary - never link targets, file paths, pair names, or
error strings, which are unbounded - the same cardinality discipline
`DASHBOARD_LINT_SUMMARY` (#8009) and `JSCPD_RATCHET_SUMMARY` (#7724) carry.

### How to read the legs

| Leg                                   | Meaning                                                                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `links_checked` / `routes` / `broken` | The links gate's walk: links visited, routes in the valid set, and links that resolved to none.                           |
| `files` / `failures`                  | The MDX sweep: content files compiled, and files whose compile threw (each would serve as a plain-text dump on the site). |
| `pairs` / `drifts`                    | Either twins gate: twin pairs compared, and pairs whose two routes no longer serve byte-identical content.                |
| `status`                              | `pass` or `fail`; `fail` mirrors the step's exit 1, the gate's own alarm.                                                 |

The counts are the coverage signal: `pairs=3` on the news gate is every
pair its `TWIN_PAIRS` list names, `pairs` on the content gate is every pair
the nav-reachability allowlist's twin reasons derive, and `files` is the
whole `docs/content` tree. A count that drops without a content change
means the gate's pair list or walk broke - the checked-nothing shape
(#8044's finding), visible in the record before it can hide behind a green
run.

## Detecting a run that checked nothing

The workflow's `paths:` filter means the job only fires on `docs/content/**`,
the check scripts, and the route-model files they read - a PR touching none
of those runs no Internal Links job at all, which is correct, but a step
that crashes before its walk (a missing fixture, a broken import) exits 1
with no record line, and a green run whose record is missing means the
emission was removed, not that the gate passed silently. The record line is
the fact "this step compared N pairs / compiled N files"; its absence for a
step is the signal.

To read a specific run's records by hand:

```bash
gh run view <run-id> --repo kubestellar/docs --log | grep CI_OBSERVABILITY
```

All four lines land in the one job's log, in step order.

## A red record

1. `check=internal-links ... broken=N status=fail`: the step's stderr
   names each broken link and the route it failed to resolve; fix the
   link or add the route (#7692's class).
2. `check=mdx-compile ... failures=N status=fail`: every named file would
   render as a plain-text `compile_fallback` dump on kubestellar.io; fix
   the markdown so `compileMdx` accepts it (#7763's class).
3. `check=news-twins` or `check=content-twins ... drifts=N status=fail`:
   the stderr names each drifted pair; copy the canonical file over its
   alias (or edit both) so both routes serve identical content (#7748's
   and #7970's class).

A missing fourth line with the other three green is a removed emission:
`check-workflow-inline-drift`-style rot, and the drift guard below fails
before it can settle.

## Verification and drift guard

The emitter lives in `scripts/lib/check-gates-observability.mjs` (twins) and
`scripts/check-mdx-compile-helpers.ts` (`reportMdxCompileObservability`),
unit-tested in `scripts/lib/check-gates-observability.test.mjs` and
`scripts/check-mdx-compile-helpers.test.ts` (spawn-based behavioral cases
included, red-first verified). The doc-drift suite
`src/__tests__/internal-links-gates-record-doc-drift.test.ts` pins the
coupling in both directions: the gates really emit the lines this runbook
documents, and this runbook and the [`README.md`](README.md) index row must
flip in the same change as any edit to those emissions.
