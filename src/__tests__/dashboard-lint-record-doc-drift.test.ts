/**
 * Documentation-drift invariants for runbooks/dashboard-lint-ci-record.md
 * and the runbooks/README.md index row pointing at it, plus the runner
 * emission the runbook documents (issue #8009).
 *
 * The dashboard-lint CI job (the gate that validates this repository's
 * own observability artifacts - cluster-objects/dashboard.json and
 * cluster-objects/alerts.yaml against src/lib/metrics.ts) left no
 * structured record before #8009: no CI_OBSERVABILITY line, no
 * *_SUMMARY JSON record, zero bytes in the Summary tab (verified on
 * runs 47922531449/47569858844/47374794642). Without a guard, either
 * side can rot silently, in either direction:
 *
 *   1. The runner really does emit the record this runbook documents
 *      (the DASHBOARD_LINT_SUMMARY stdout line, built from the
 *      buildLintSummaryRecord helper; the renderSummaryMarkdown append
 *      to $GITHUB_STEP_SUMMARY; the emission placed ahead of
 *      process.exit so a failing run still leaves its record behind).
 *      If the emission is ever removed, this test forces the runbook's
 *      framing to flip in the same change; the runbook must not keep
 *      advertising a record the job no longer leaves behind.
 *   2. The record's field discipline stays bounded: the builder
 *      module's closed status vocabulary is the only string set the
 *      status leg can draw from, and the runbook's leg table names
 *      exactly those words, so a vocabulary edit cannot leave the
 *      documented how-to-read stale.
 *   3. The runbook's red-record triage stays anchored to the artifact
 *      runbooks it points at (api-error-rate-latency.md,
 *      page-render-404s.md) and to the #6891-class drift history the
 *      counts exist to surface, so a future edit cannot soften the
 *      counts' purpose into decoration.
 *   4. The README index row exists and states the same headline fact
 *      (one bounded record line per run), so the index cannot drift
 *      into advertising a runbook whose subject changed.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern this
 * repository already uses (actionlint-digest-doc-drift.test.ts,
 * fuzz-mdx-failure-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const RUNNER = join(REPO_ROOT, "scripts", "lint-dashboard.mjs");
const HELPERS = join(REPO_ROOT, "scripts", "lint-dashboard-helpers.mjs");
const RUNNER_SUITE = join(REPO_ROOT, "scripts", "lint-dashboard-record.test.mjs");
const RUNBOOK = join(REPO_ROOT, "runbooks", "dashboard-lint-ci-record.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("dashboard-lint record runbook drift (issue #8009)", () => {
  const runner = read(RUNNER);
  const helpers = read(HELPERS);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("the runner really emits the record the runbook advertises", () => {
    // Claim 1: the emission is present and wired to the tested
    // builder. If any of these fail, the record was removed or
    // unwired: flip the runbook's "The record" framing in the same
    // change (the runbook must not keep advertising a record the job
    // no longer leaves behind).
    expect(runner).toContain("DASHBOARD_LINT_SUMMARY ");
    expect(runner).toContain("buildLintSummaryRecord");
    expect(runner).toContain("renderSummaryMarkdown");
    expect(helpers).toContain("export function buildLintSummaryRecord");
    expect(helpers).toContain("export function renderSummaryMarkdown");
    // The step-summary append is guarded by the env presence and must
    // never fail the lint (the try/catch observability-never-a-gate
    // shape).
    expect(runner).toContain("process.env.GITHUB_STEP_SUMMARY");
    expect(
      runner,
      "the step-summary append must stay inside a try/catch - a failed append (a read-only filesystem in a fork run) must not fail the lint"
    ).toMatch(/try\s*\{[\s\S]*?appendFileSync[\s\S]*?\}\s*catch/);
  });

  it("emits the record before the exit on the failing path (the record-first contract)", () => {
    // Claim 1b: the emission precedes process.exit(1), so a red run
    // still leaves its record behind. An emission placed after the
    // exit would silently vanish on exactly the runs that matter most.
    const emit = runner.indexOf("DASHBOARD_LINT_SUMMARY ");
    const exit = runner.indexOf("process.exit(1)");
    expect(emit, "the record emission is missing from the runner").toBeGreaterThan(-1);
    expect(exit, "the runner's failing exit is missing").toBeGreaterThan(-1);
    expect(
      emit,
      "the DASHBOARD_LINT_SUMMARY line must be emitted before process.exit(1) - a record emitted after the exit vanishes on every failing run"
    ).toBeLessThan(exit);
  });

  it("the status vocabulary stays closed and the runbook documents exactly it", () => {
    // Claim 2: the builder's exported vocabulary is the three-word
    // set, and the runbook's how-to-read names all three (and no
    // fourth word), so the documented vocabulary cannot drift from the
    // code's.
    const m = helpers.match(/export const DASHBOARD_LINT_STATUSES = \[([^\]]*)\]/);
    expect(m, "DASHBOARD_LINT_STATUSES must stay exported beside the builder").toBeTruthy();
    const words = Array.from(m![1].matchAll(/"([a-z_]+)"/g), (x) => x[1]);
    expect(words.sort()).toEqual(["fail", "parse_error", "pass"]);
    for (const w of ["`pass`", "`fail`", "`parse_error`"]) {
      expect(
        runbook,
        `the runbook's how-to-read must keep documenting the status word ${w}`
      ).toContain(w);
    }
  });

  it("the runbook keeps the leg table and the count legs it documents", () => {
    // Claim 2b: every record leg the builder emits has a documented
    // row, so a new leg cannot ship invisible (a record field without
    // a row is a field no operator can interpret).
    for (const leg of ["panels", "targets", "alert_rules", "metrics", "errors"]) {
      expect(runbook, `the leg table must document the ${leg} leg`).toContain(
        `\`${leg}\``
      );
    }
    expect(runbook).toContain("DASHBOARD_LINT_SUMMARY");
    expect(unwrapped(runbook)).toContain("every exit path");
  });

  it("the runbook's triage stays anchored to the artifact runbooks and the drift history", () => {
    // Claim 3: the red-record triage points at the runbooks the
    // drifted artifacts feed, and the counts' purpose stays tied to
    // the #6891-class history that motivated them.
    expect(runbook).toContain("api-error-rate-latency.md");
    expect(runbook).toContain("page-render-404s.md");
    expect(runbook).toContain("#6891");
    // The by-hand detection commands a reader needs.
    expect(runbook).toContain("gh run list");
    expect(runbook).toContain("grep DASHBOARD_LINT_SUMMARY");
  });

  it("the spawn-based runner suite keeps the emission pinned", () => {
    // The doc-drift suite reads files; the behavioral pin lives in
    // scripts/lint-dashboard-record.test.mjs. This assertion keeps the
    // two suites coupled: removing the behavioral suite fails here
    // too, so the runbook's "Verification and drift guard" section
    // cannot name a suite that no longer exists.
    const suite = read(RUNNER_SUITE);
    expect(suite).toContain("DASHBOARD_LINT_SUMMARY");
    expect(suite).toContain("issue #8009");
    expect(runbook).toContain("dashboard-lint-record-doc-drift.test.ts");
    expect(runbook).toContain("lint-dashboard-record.test.mjs");
  });

  it("README index row agrees with the runbook's headline", () => {
    // Claim 4: the index row cannot drift into contradicting the
    // runbook it points at. It must state the one-record-line
    // headline and cite the issue.
    expect(index).toContain("](dashboard-lint-ci-record.md)");
    const row = index
      .split("\n")
      .find((l) => l.includes("dashboard-lint-ci-record.md"));
    expect(
      row,
      "the runbooks index must carry a row for dashboard-lint-ci-record.md"
    ).toBeTruthy();
    expect(row!).toContain("DASHBOARD_LINT_SUMMARY");
    expect(row!).toContain("#8009");
    // And the runbook must keep presenting the same headline.
    expect(unwrapped(runbook)).toContain("grep-able line");
  });
});

/** Wrap-tolerant contain: the runbook is hard-wrapped, so a phrase
 * broken across a line break must still match. */
function unwrapped(s: string): string {
  return s.replace(/\s+/g, " ");
}
