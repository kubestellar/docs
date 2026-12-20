/**
 * Coverage-drift invariants binding every alert rule's expr to the
 * runbook its own `runbook_url` annotation names.
 *
 * The repo's alert-side gates each cover a different half of this
 * coupling:
 * - scripts/lint-dashboard.mjs (validateAlerts) checks every
 *   cluster-objects/alerts.yaml expr references a metric declared in
 *   src/lib/metrics.ts, and that every rule carries an
 *   annotations.summary;
 * - src/__tests__/cluster-objects-metrics-consistency.test.ts does the
 *   same for cluster-objects/prometheusrule.yaml (plus label matchers);
 * - src/__tests__/alerts-page-render-coverage.test.ts pins that a rule
 *   exists per degraded docs_page_renders_total outcome and that the two
 *   page-render rules link runbooks/page-render-404s.md.
 * Nothing checks that the runbook a rule links to can actually show a
 * responder the series the rule fires on, and nothing checks that the
 * `runbook_url` itself resolves to a file in this repository at all -
 * the mcp sibling shipped that exact gap (kubestellar-mcp#1750:
 * MCPServerDiscoveryFailures deep-linked a section naming neither
 * series it fired on; the #1750 PR landed the coverage gate
 * alert-expr-runbook-coverage-drift.test.sh there).
 *
 * The live instance here, at filing: `DocsApiMetricsTargetDown`
 * (cluster-objects/prometheusrule.yaml) fires on
 * `up{job="kubestellar-docs"} == 0` while its linked runbook
 * (runbooks/api-error-rate-latency.md) names the `up` series nowhere -
 * the `DocsApiMetricsTargetDown` bullet and its diagnosis section say
 * "unable to scrape", "the target is down", "metrics blackout", but a
 * responder following the alert's link with a Prometheus console open
 * has no in-runbook tie between those words and the one series their
 * firing alert evaluates. Every other rule's runbook happens to name
 * its series today; nothing held that true.
 *
 * Invariants (all pure filesystem reads; no network, no API calls):
 *
 *   1. Every rule in BOTH PrometheusRule files that carries an `alert`
 *      name resolves its `runbook_url` to an existing runbooks/<file>.md
 *      in this repository (a moved/renamed runbook leaves every rule
 *      that links it pointing at a 404 - the alert still fires, the
 *      link still promises triage steps, nobody lands anywhere).
 *   2. Every base metric series in each rule's expr (histogram
 *      _bucket/_sum/_count suffixes normalized to the base name, the
 *      same reduction the mcp sibling's gate applies) appears in the
 *      runbook that rule links. A responder following the alert's own
 *      link must be able to grep the series they were paged on.
 *   3. The extraction is structurally alive: both rule files parse,
 *      carry rules, and the walk found the alert set (a YAML
 *      restructure that silently turns this suite into a permanent
 *      pass is the failure mode the mcp gate's case 2 guards against).
 *
 * Mirror direction (a runbook naming series no alert fires on) is
 * deliberately out of scope: the page-render and i18n runbooks
 * legitimately describe dashboard panels and recording neighbours
 * beyond the alerts that link them.
 *
 * The doc half: runbooks/api-error-rate-latency.md gains the `up`
 * series in its DocsApiMetricsTargetDown bullet and diagnosis section
 * (the naming fix this suite forces), and that runbook edit rides the
 * same PR as this suite so the red-first verification is visible.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import * as yaml from "js-yaml";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const ALERTS_YAML = join(REPO_ROOT, "cluster-objects", "alerts.yaml");
const PROMETHEUSRULE_YAML = join(
  REPO_ROOT,
  "cluster-objects",
  "prometheusrule.yaml"
);
/** Histogram suffixes Prometheus appends to a histogram's base name; an
 * expr referencing "<name>_bucket" references the histogram declared as
 * "<name>" (the same reduction cluster-objects-metrics-consistency.test.ts
 * documents for the p95 rules). */
const HISTOGRAM_SUFFIXES = ["_bucket", "_sum", "_count"] as const;

/** Pulls every docs_/kube_/up-style series token out of an expr. The
 * token set is deliberately the union of what the two rule files
 * reference: docs_* (src/lib/metrics.ts), `up` (Prometheus built-in),
 * and kube_cronjob_* (kube-state-metrics). */
const SERIES_TOKEN_RE = /\b(?:docs_[a-zA-Z0-9_]+|kube_[a-zA-Z0-9_]+|up)\b/g;

type Rule = {
  alert?: string;
  expr?: string | number;
  annotations?: { runbook_url?: string };
};

function loadRules(path: string): Rule[] {
  const doc = yaml.load(readFileSync(path, "utf-8")) as {
    spec?: { groups?: { rules?: Rule[] }[] };
  };
  const groups = doc?.spec?.groups ?? [];
  return groups.flatMap(g => g.rules ?? []);
}

/** Every rule that carries an alert name across both rule files. */
function alertRules(): { file: string; rule: Rule }[] {
  const out: { file: string; rule: Rule }[] = [];
  for (const file of [ALERTS_YAML, PROMETHEUSRULE_YAML]) {
    for (const rule of loadRules(file)) {
      if (typeof rule.alert === "string" && rule.alert.length > 0) {
        out.push({ file, rule });
      }
    }
  }
  return out;
}

/** The base series names an expr fires on: tokens with histogram
 * suffixes stripped, `up` kept (it IS the series the scrape-down rule
 * evaluates), empty/prefix-only tokens dropped. */
function exprSeries(expr: string): string[] {
  const bases = new Set<string>();
  for (const token of expr.match(SERIES_TOKEN_RE) ?? []) {
    let base = token;
    for (const suffix of HISTOGRAM_SUFFIXES) {
      if (base.endsWith(suffix)) {
        base = base.slice(0, -suffix.length);
      }
    }
    if (base.length > 0) bases.add(base);
  }
  return [...bases].sort();
}

/** Resolves a rule's runbook_url annotation to the runbooks/<file>.md
 * path in this repository, or null when the annotation is missing or
 * does not follow the blob/main/runbooks/... form the rule files use. */
function runbookPathFor(rule: Rule): string | null {
  const url = rule.annotations?.runbook_url ?? "";
  const match = url.match(/blob\/main\/(runbooks\/[A-Za-z0-9._-]+\.md)$/);
  if (!match) return null;
  return join(REPO_ROOT, match[1]);
}

describe("alert expr series are greppable in the runbook each rule links (the kubestellar-mcp #1750 class, docs instance)", () => {
  const rules = alertRules();

  it("both rule files parse and carry an alert set (the extraction is alive)", () => {
    // Case 3: a YAML restructure that empties the walk must redden here,
    // not turn the coverage loop below into a vacuous pass.
    expect(rules.length).toBeGreaterThanOrEqual(8);
    const names = rules.map(r => r.rule.alert);
    expect(new Set(names).size).toBe(names.length);
  });

  it("every alert rule resolves its runbook_url to an existing runbook file", () => {
    // Case 1: a moved or renamed runbook leaves the rule linking a 404.
    // The alert still fires; the link still promises triage steps.
    const missing: string[] = [];
    for (const { rule } of rules) {
      const path = runbookPathFor(rule);
      const name = rule.alert as string;
      if (path === null) {
        missing.push(
          `${name}: runbook_url missing or not a blob/main/runbooks/... link`
        );
        continue;
      }
      if (!existsSync(path)) {
        missing.push(
          `${name}: runbook_url points at ${path} which does not exist`
        );
      }
    }
    expect(missing, missing.join("; ")).toEqual([]);
  });

  it("every expr series is named in the runbook its rule links", () => {
    // Case 2: the coverage pin. A responder following the alert's own
    // link must be able to find the series they were paged on in the
    // document they land on.
    const failures: string[] = [];
    for (const { rule } of rules) {
      const name = rule.alert as string;
      const expr = String(rule.expr ?? "");
      const path = runbookPathFor(rule);
      if (path === null || !existsSync(path)) continue; // case 1 owns it
      const runbook = readFileSync(path, "utf-8");
      for (const series of exprSeries(expr)) {
        if (!runbook.includes(series)) {
          failures.push(
            `${name} fires on ${series} but ${dirname(path).split("/").pop()}/${path.split("/").pop()} never mentions it`
          );
        }
      }
    }
    expect(
      failures,
      `each alert's linked runbook must name every series its expr fires on: ${failures.join("; ")}`
    ).toEqual([]);
  });

  it("the scrape-down rule's runbook names the up series (the founding instance)", () => {
    // The named founding instance, pinned separately so a future edit
    // that satisfies the generic loop by deleting the DocsApiMetricsTargetDown
    // rule rather than naming `up` still fails: this repository's only
    // blackout detector is that rule, and its runbook is the only place
    // a responder learns what series to read.
    const rule = rules.find(r => r.rule.alert === "DocsApiMetricsTargetDown");
    expect(rule, "DocsApiMetricsTargetDown must stay a rule").toBeDefined();
    const path = runbookPathFor(rule!.rule);
    expect(path).not.toBeNull();
    const runbook = readFileSync(path!, "utf-8");
    expect(runbook).toContain("`up`");
    expect(runbook).toContain('up{job="kubestellar-docs"}');
  });
});
