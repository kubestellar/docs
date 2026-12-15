# Runbook: Reading the dashboard-lint CI Record

## Scope

Applies to the `dashboard-lint` CI job (`.github/workflows/dashboard-lint.yml`),
the PR gate that validates this repository's own observability artifacts:
`cluster-objects/dashboard.json` (the Grafana dashboard), `cluster-objects/alerts.yaml`
(the canonical PrometheusRule for every `docs_api_*`/`docs_i18n_*`/`docs_page_*`
app-metric alert), and `src/lib/metrics.ts` (the metric-name allow-list both are
checked against). The workflow itself landed in #7004, wiring the script #6741
added; its failure surface (what a red run means, and the per-artifact
runbooks a red one points at) is documented in
[`api-error-rate-latency.md`](api-error-rate-latency.md) and
[`page-render-404s.md`](page-render-404s.md).

## The record

Since issue [#8009](https://github.com/kubestellar/docs/issues/8009) every run
of the gate leaves one bounded, grep-able line on stdout — emitted on every
exit path, ahead of the exit itself, so a failing run still leaves its record
behind:

```text
DASHBOARD_LINT_SUMMARY {"event":"dashboard_lint_summary","success":true,"status":"pass","panels":7,"targets":7,"alert_rules":8,"metrics":4,"errors":0}
```

Plus, when `$GITHUB_STEP_SUMMARY` is set (CI), a short Markdown table appended
to the run page's Summary tab. Every field is a number or a closed-vocabulary
word — no panel titles, alert names, error strings, or file paths — the same
cardinality discipline `JSCPD_RATCHET_SUMMARY` (#7724) and
`ACMM_HISTORY_SUMMARY` (#7774) carry.

### How to read the legs

| Leg | Meaning |
|---|---|
| `success` | Mirrors the exit code: false iff the run recorded any error. The record reports the outcome; it never changes it. |
| `status` | `pass`, `fail` (a shape/metric check failed), or `parse_error` (an artifact could not be parsed at all — kept disjoint from `fail` so a malformed dashboard.json is distinguishable at a glance from a renamed metric). |
| `panels` / `targets` | The dashboard.json surface actually validated: panels, and the PromQL target expressions inside them. |
| `alert_rules` | Rules across alerts.yaml's groups. |
| `metrics` | The declared-metric allow-list (the `name: "..."` literals in `src/lib/metrics.ts`) everything else was checked against. |
| `errors` | Total ✖ lines recorded this run (classification errors plus parse errors). |

The counts are the drift signal: `panels=7 alert_rules=8 metrics=4` on every
healthy run means a silently-dropped panel, a removed rule, or a renamed
metric shows up as a count change in the record **before** the next
[#6891](https://github.com/kubestellar/docs/issues/6891)-class three-way
dashboard drift can recur unnoticed (the class that produced #6891, #6928 and
#7318 when the record did not exist).

## Detecting a run that checked nothing

The workflow's `paths:` filter means the job only fires on
`cluster-objects/*.yaml`, `cluster-objects/dashboard.json`, `src/lib/metrics.ts`
and the two script files — a PR that touches none of those runs no
dashboard-lint at all, which is correct (nothing to re-validate) but was,
before the record, indistinguishable in the Actions list from a run that
checked and passed. The record line is the fact "this run validated N panels
against M metrics"; its absence for a run is the skip.

To check recent runs by hand:

```bash
gh run list --repo kubestellar/docs --workflow dashboard-lint.yml --limit 5 \
  --json event,conclusion,createdAt --jq '.[] | [.event, .conclusion, .createdAt] | @tsv'
```

and for a specific run's record:

```bash
gh run view <run-id> --repo kubestellar/docs --log | grep DASHBOARD_LINT_SUMMARY
```

## A red record

1. `status=parse_error`: an artifact is malformed (JSON.parse or the YAML load
   threw). The ✖ line above the record names the file; fix the artifact — the
   parse failure is never a metrics.ts problem.
2. `status=fail` with `metrics=0`: `src/lib/metrics.ts` no longer carries any
   `name: "..."` literals. This is the extractDeclaredMetrics contract
   (`src/lib/metrics.ts`'s own comment block names it): the declaration shape
   changed and the allow-list derivation broke with it.
3. `status=fail` with a normal `metrics` count: a real drift — a panel target
   or alert rule references a metric name the live registry does not declare.
   Read the ✖ lines (they name the panel/alert and the declared list), then
   use [`api-error-rate-latency.md`](api-error-rate-latency.md) (the
   `docs_api_*` family) or [`page-render-404s.md`](page-render-404s.md) (the
   `docs_page_*` family) for what the drifted artifact was supposed to be
   monitoring.

## Verification and drift guard

A drift suite
(`src/__tests__/dashboard-lint-record-doc-drift.test.ts`) pins the coupling in
both directions: the runner really emits the record this runbook documents
(the stdout line on the pass and fail paths, the step-summary append, the
record-first-before-exit order), and this runbook and the
[`README.md`](README.md) index row must flip in the same change as any edit to
that emission. If the record is ever removed from the runner, the test forces
this runbook to record the gap again rather than advertising a record the job
no longer leaves behind.

The record builders themselves (`buildLintSummaryRecord` /
`renderSummaryMarkdown` in `scripts/lint-dashboard-helpers.mjs`) are unit-
tested beside the classification helpers, and the runner's emission is pinned
by a spawn-based suite (`scripts/lint-dashboard-record.test.mjs`, the
`jscpd-ratchet.test.mjs` pattern) against a temp tree, so no fixture touches
the real artifacts.
