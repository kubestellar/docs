/**
 * Drift guard for the ACMM history generator's CI-observability record
 * (scripts/generate-acmm-history.mjs emitting the bounded
 * ACMM_HISTORY_SUMMARY line built by scripts/lib/acmm-history-summary.mjs).
 *
 * The motivating incident this wiring closes: between the 2026-06-03 and
 * 2026-12-06 data points, every scheduled run of generate-acmm-history.yml
 * carried forward 287 of 289 tracked repos' failed scans — the console
 * scan API returned 403 "Repository not allowed" for every non-kubestellar
 * repo — while the workflow stayed green, the `if: failure()` issue step
 * never fired, and the leaderboard page kept rendering "Last scanned:
 * <today>". The only trace was one free-text step-log line
 * ("Done: 289 scanned, 287 failed (carried forward)"). The record makes
 * the disarm greppable at a glance; this test pins the wiring so a future
 * refactor cannot drop it silently.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls (the doc-drift/source-pinning pattern already
 * used by netlify-freshness-doc-drift.test.ts and
 * vitest-coverage-gate-scripts-membership.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const RUNNER = join(REPO_ROOT, "scripts", "generate-acmm-history.mjs");
const HELPERS = join(REPO_ROOT, "scripts", "lib", "acmm-history-summary.mjs");
const WORKFLOW = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "generate-acmm-history.yml"
);
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "acmm-history-failure-monitoring.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

describe("acmm-history CI-observability record wiring", () => {
  const runner = read(RUNNER);
  const helpers = read(HELPERS);

  it("imports the summary builders from the extracted helpers module", () => {
    expect(runner).toContain(
      "from './lib/acmm-history-summary.mjs'"
    );
    expect(runner).toContain("buildSummaryRecord");
    expect(runner).toContain("renderSummaryMarkdown");
  });

  it("emits the bounded ACMM_HISTORY_SUMMARY stdout line", () => {
    // The log-scrapable record: one JSON line with a fixed name, the
    // same convention as JSCPD_RATCHET_SUMMARY / VITEST_CI_SUMMARY.
    expect(runner).toContain("ACMM_HISTORY_SUMMARY ${JSON.stringify(summary)}");
  });

  it("appends the Markdown table to $GITHUB_STEP_SUMMARY when the runner sets it", () => {
    expect(runner).toContain("process.env.GITHUB_STEP_SUMMARY");
    expect(runner).toContain("renderSummaryMarkdown(summary)");
  });

  it("records the noop early-exit path too, not only the scan path", () => {
    // A run that compares nothing must not be indistinguishable from one
    // that scanned the corpus: the noop exit emits its own record.
    expect(runner).toMatch(
      /isNoOp: true/
    );
  });

  it("records the post-scan path with the loop's live counts", () => {
    expect(runner).toMatch(
      /buildSummaryRecord\(\{ tracked: REPOS\.length, scanned, failed, isNoOp: false \}\)/
    );
  });

  it("helpers module declares the closed status vocabulary and the threshold", () => {
    expect(helpers).toContain('"scanned"');
    expect(helpers).toContain('"degraded"');
    expect(helpers).toContain('"noop"');
    expect(helpers).toContain("MAX_CARRY_FORWARD_FRAC");
  });

  it("keeps the record out of the exit decision: no process.exit in the helpers", () => {
    // The record reports the carry-forward decision, it does not change
    // it — a degraded run still exits 0 by design. If the helpers ever
    // grow an exit side effect, this contract changed and the runbook's
    // "green-but-disarmed" framing must be revisited with it.
    expect(helpers).not.toContain("process.exit");
  });

  it("the invoking workflow step still runs the generator unredirected", () => {
    const workflow = read(WORKFLOW);
    expect(workflow).toContain("node scripts/generate-acmm-history.mjs");
  });
});

describe("acmm-history runbook documents the green-but-disarmed class", () => {
  const runbook = read(RUNBOOK);

  it("records the 2026-06-03 to 2026-12-06 carry-forward incident", () => {
    expect(runbook).toContain("2026-06-03");
    expect(runbook).toContain("287");
  });

  it("documents the ACMM_HISTORY_SUMMARY record as the detection step", () => {
    expect(runbook).toContain("ACMM_HISTORY_SUMMARY");
    expect(runbook).toContain('"degraded"');
  });

  it("names the scan API 403 signature of the observed failure class", () => {
    expect(runbook).toContain("Repository not allowed");
  });

  it("the runbooks README index row names the green-but-disarmed trigger and the record", () => {
    const index = read(RUNBOOKS_INDEX);
    expect(index).toContain("green-but-disarmed");
    expect(index).toContain("ACMM_HISTORY_SUMMARY");
  });
});
