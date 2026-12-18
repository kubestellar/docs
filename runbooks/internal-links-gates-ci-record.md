# Runbook: Reading the Internal Links Gates' CI Records

## Scope

Applies to the `Check internal doc links` job of
`.github/workflows/check-internal-links.yml`, the PR-gated batch that runs
six content gates on every `docs/content/**` change (plus its own scripts):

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
5. **Check news index completeness**
   (`node scripts/check-news-index.mjs`) - every news article is listed
   on the index (#8043's gate; its workflow step is #8065's wiring
   half, landed with #8070).
6. **Check nav reachability** (`node scripts/check-nav-reachability.mjs`)
   - every `docs/content` page is reachable from the nav or the
     allowlist (#7770 Option A's gate; its step here is #8065's wiring
     half, landed with #8070).

The job is the merge gate for content changes, so its per-step outcomes are
the facts a triager reads first when the check goes red on a PR.

## The records

The first step has emitted a bounded `CI_OBSERVABILITY` line since #6801.
Since issue [#8044](https://github.com/kubestellar/docs/issues/8044) the
other three of the first four gates do too, and since issue
[#8082](https://github.com/kubestellar/docs/issues/8082) the two steps
#8070 wired (news index completeness, nav reachability) do as well - one
line per gate on every exit path, emitted ahead of the exit itself so a
failing run still leaves its record behind:

```text
CI_OBSERVABILITY check=internal-links links_checked=679 routes=321 broken=0 status=pass
CI_OBSERVABILITY check=mdx-compile files=234 failures=0 status=pass
CI_OBSERVABILITY check=news-twins pairs=3 drifts=0 status=pass
CI_OBSERVABILITY check=content-twins pairs=6 drifts=0 status=pass
CI_OBSERVABILITY check=news-index articles=17 unlisted=0 status=pass
CI_OBSERVABILITY check=nav-reachability files=235 allowlist=36 unreachable=0 status=pass
```

Between #8070 and #8082 the fifth and sixth gates were gates in this job
but not record emitters: each left only its free-text `OK:`/`FAIL:` lines
on the step log, so their outcomes were read from the step log itself.
Since #8082 both import the shared emitter in
`scripts/lib/check-gates-observability.mjs` and leave the same bounded
record the other four gates leave (their free-text `OK:` lines still
print after the record line, unchanged).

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
| `articles` / `unlisted`               | The news-index gate: news articles compared against the index, and articles the index does not list.                      |
| `files` / `allowlist` / `unreachable` | The nav-reachability gate: content files walked, accepted-orphan allowlist entries, and pages no nav or link reaches.     |
| `status`                              | `pass` or `fail`; `fail` mirrors the step's exit 1, the gate's own alarm.                                                 |

The counts are the coverage signal: `pairs=3` on the news gate is every
pair its `TWIN_PAIRS` list names, `pairs` on the content gate is every pair
the nav-reachability allowlist's twin reasons derive, `articles` is every
news article the gate's non-article set does not exclude, and `files` is
the whole `docs/content` tree. A count that drops without a content change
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

All six lines land in the one job's log, in step order. The fifth and
sixth gates' free-text `OK:`/`FAIL:` lines still print after their record
lines in the same log (the record is the grep target, the free text is the
human-readable detail).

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
4. `check=news-index ... unlisted=N status=fail`: the stderr names each
   unlisted article; add a bullet linking `./<file>` to the right month
   section in `index.md` and copy it over `latest-news.md` (#8043's
   class).
5. `check=nav-reachability ... unreachable=N status=fail`: the stderr
   names each unreachable page; add it to a nav.yaml (or link it from a
   reachable page), or add it to `NAV_REACHABILITY_ALLOWLIST` with a
   reason (#7770's class).

A missing line with the others green is a removed emission:
`check-workflow-inline-drift`-style rot, and the drift guard below fails
before it can settle. Before #8082 the fifth and sixth gates failed as
steps only: the job's red was the signal (their stderr names each
unlisted article or unreachable page), and there was no record line to
read for either - the step log was the record. Since #8082 both carry
their own record line and red as a step, the same shape as the other
four.

## Verification and drift guard

The emitter lives in `scripts/lib/check-gates-observability.mjs` (the
twins gates, and since #8082 the news-index and nav-reachability gates)
and `scripts/check-mdx-compile-helpers.ts`
(`reportMdxCompileObservability`), unit-tested in
`scripts/lib/check-gates-observability.test.mjs` and
`scripts/check-mdx-compile-helpers.test.ts` (spawn-based behavioral cases
included, red-first verified). The doc-drift suite
`src/__tests__/internal-links-gates-record-doc-drift.test.ts` pins the
coupling in both directions: the gates really emit the lines this runbook
documents, and this runbook and the [`README.md`](README.md) index row must
flip in the same change as any edit to those emissions.
