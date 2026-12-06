import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import * as yaml from "js-yaml";

import { PAGE_RENDER_OUTCOMES } from "@/lib/metrics";

// Guards cluster-objects/alerts.yaml against the "alert silently dropped
// in a refactor" failure class (#7745): every degraded outcome of the
// docs_page_renders_total counter must keep a sustained alert rule.
//
// The counter's degraded arms (today not_found and compile_fallback) are
// the only request-path signal for their failure classes (#7693, #6261's
// regression shape); both are invisible to every docs_api_* alert because
// the affected renders either throw before an /api handler sees traffic
// or return 200 outright. scripts/lint-dashboard.mjs already validates
// that every rule references a known metric, but nothing pins that a rule
// *exists* for a given outcome — deleting DocsPageCompileFallbackSustained
// passed the lint, leaving the unstyled-pages incident class back on
// watch-a-dashboard-panel-only detection.
//
// The degraded outcome set is DERIVED from PAGE_RENDER_OUTCOMES (the enum
// src/lib/metrics.ts actually emits) minus the healthy "hit" arm, never
// restated here (#7766): a third degraded outcome added to the enum keeps
// the metric emitting but fails this suite until its alert rule lands in
// the same PR — the exact PR whose author is least likely to remember the
// rule, because nothing else in CI asks.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

const alertsPath = path.join(process.cwd(), "cluster-objects/alerts.yaml");

/** The degraded outcomes docs_page_renders_total can emit: the enum minus
 * the one healthy arm. Derived so a new enum arm is automatically in
 * scope for the per-outcome rule assertions below. */
const degradedOutcomes = PAGE_RENDER_OUTCOMES.filter((o) => o !== "hit");

/** The alert rules from cluster-objects/alerts.yaml, flattened. */
function loadAlertRules(): AnyRecord[] {
  const doc = yaml.load(fs.readFileSync(alertsPath, "utf-8")) as AnyRecord;
  const groups = doc?.spec?.groups ?? [];
  return groups.flatMap((g: AnyRecord) => g.rules ?? []);
}

/** The rules that evaluate a given arm of docs_page_renders_total. */
function rulesEvaluatingOutcome(
  rules: AnyRecord[],
  outcome: string
): AnyRecord[] {
  return rules.filter(
    (r) =>
      String(r?.expr ?? "").includes("docs_page_renders_total") &&
      String(r?.expr ?? "").includes(`outcome="${outcome}"`)
  );
}

describe("alerts.yaml keeps a sustained alert for every degraded page-render outcome (#7745)", () => {
  const rules = loadAlertRules();

  it("parses and has rules to check", () => {
    expect(rules.length).toBeGreaterThan(0);
  });

  it("derives a non-empty degraded outcome set from PAGE_RENDER_OUTCOMES", () => {
    // Guards the derivation itself: if the enum ever lost every degraded
    // arm (or "hit" were renamed so the subtraction no longer matches),
    // the per-outcome loop below would vacuously pass and the pin would
    // silently stop pinning anything.
    expect(degradedOutcomes.length).toBeGreaterThan(0);
    expect(PAGE_RENDER_OUTCOMES).toContain("hit");
  });

  // The pin itself, driven by the enum-derived set: every degraded arm
  // the counter can emit must be evaluated by some rule in alerts.yaml.
  for (const outcome of degradedOutcomes) {
    it(`has an alert rule evaluating the ${outcome} arm of docs_page_renders_total`, () => {
      expect(rulesEvaluatingOutcome(rules, outcome).length).toBeGreaterThan(0);
    });
  }

  // Per-rule pins for the known degraded outcomes: alert name, runbook
  // link and sustained duration cannot regress independently (the derived
  // loop above only checks that *some* rule evaluates the arm).
  const expectedAlerts = [
    {
      alert: "DocsPageNotFoundSustained",
      outcome: "not_found",
      runbook: "runbooks/page-render-404s.md",
    },
    {
      alert: "DocsPageCompileFallbackSustained",
      outcome: "compile_fallback",
      runbook: "runbooks/page-render-404s.md",
    },
  ] as const;

  for (const expected of expectedAlerts) {
    describe(`alert ${expected.alert}`, () => {
      const rule = rules.find((r) => r.alert === expected.alert);

      it("exists in cluster-objects/alerts.yaml", () => {
        expect(rule).toBeDefined();
      });

      it(`evaluates the ${expected.outcome} arm of docs_page_renders_total`, () => {
        expect(rule?.expr).toContain("docs_page_renders_total");
        expect(rule?.expr).toContain(`outcome="${expected.outcome}"`);
      });

      it("is sustained (a `for:` duration, matching the count-based sibling design)", () => {
        // Both page-render alerts are count-based over a 15m window held
        // for 15m, per #7693's ruling: a ratio over render volume is
        // undefined in the exact situation these alerts exist to catch.
        expect(String(rule?.for ?? "")).toMatch(/^15m$/);
      });

      it("links the page-render runbook", () => {
        expect(rule?.annotations?.runbook_url).toContain(expected.runbook);
      });
    });
  }

  it("no two alerts share a name (the collision the canonical-file header warns about)", () => {
    const names = rules.map((r) => r.alert);
    expect(new Set(names).size).toBe(names.length);
  });
});
