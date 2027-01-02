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

  it("records the 2026-06-03 carry-forward incident and its live state", () => {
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

  it("presents the outage as live until a tracker says otherwise (issue #8330)", () => {
    // The 2026-12-06 date is when the record landed (PR #7774), not when
    // the outage ended: every run since reports status:"degraded" and the
    // 403 still answers. The runbook must not read as a closed window
    // while that is true - the "through 2026-12-06" phrasing hid the
    // eighth month of the live outage - and must name the open tracker
    // that carries the state.
    expect(runbook).not.toMatch(/through\s*\*\*2026-12-06\*\*/);
    expect(runbook).toMatch(/not when the outage\s+ended/);
    expect(runbook).toMatch(/#8330/);
  });

  it("splits the frozen population into its two real shapes", () => {
    // 208 external repos carry a single-value trend row; 79 have empty
    // rows and empty detectedIds (never scanned on this data path). The
    // old "froze at their June values" sentence claimed all 287 had June
    // values, which is false for the 79.
    expect(runbook).toContain("208");
    expect(runbook).toMatch(/79\b/);
    expect(runbook).toContain("empty rows and empty `detectedIds`");
  });

  it("states the record has no consumer yet (detection step, not alert)", () => {
    expect(runbook).toContain("not an alert");
  });

  it("the workflow half landed: a degraded-tracker step consumes the record (issue #8330)", () => {
    // The "File or close the degraded tracker" step in
    // generate-acmm-history.yml reads the generate step's
    // acmm_history_status output leg and files/closes the
    // [acmm-history-degraded] tracker. The generator publishes the
    // record's legs to $GITHUB_OUTPUT in the same change; without the
    // output half the workflow half reads only empty strings and the
    // step's if: guard never fires.
    const workflow = read(WORKFLOW);
    const runner = read(RUNNER);
    expect(workflow).toContain("File or close the degraded tracker");
    expect(workflow).toContain(
      "steps.generate.outputs.acmm_history_status == 'degraded'"
    );
    expect(workflow).toContain(
      "steps.generate.outputs.acmm_history_status == 'scanned'"
    );
    expect(workflow).toContain("[acmm-history-degraded]");
    expect(runner).toContain("acmm_history_status=");
    expect(runner).toContain("process.env.GITHUB_OUTPUT");
  });

  it("carries a dated current-status line the responder updates in place", () => {
    // The one line that moves when the state changes, so the history
    // paragraphs above it stay stable. The "untracked" qualifier
    // retired with the workflow half of #8330: the
    // [acmm-history-degraded] tracker the "File or close the degraded
    // tracker" step files IS the standing signal now, so the line
    // reads "degraded" (the state) and names the tracker (the signal).
    expect(runbook).toMatch(/Current status \(checked/);
    expect(runbook).toMatch(/Current status \(checked [0-9-]+\): \*\*degraded\*\*/);
    expect(runbook).toContain("[acmm-history-degraded]");
    expect(runbook).not.toContain("degraded and untracked");
  });

  it("the runbooks README index row names the green-but-disarmed trigger and the record", () => {
    const index = read(RUNBOOKS_INDEX);
    expect(index).toContain("green-but-disarmed");
    expect(index).toContain("ACMM_HISTORY_SUMMARY");
  });

  it("the runbooks README index row does not present the outage window as closed", () => {
    // Same contract as the runbook arm above, on the index row a
    // responder reads first: the window arrow ending at 2026-12-06 read
    // as an end date while the outage continued.
    const index = read(RUNBOOKS_INDEX);
    expect(index).not.toMatch(
      /carries forward frozen \(2026-06-03 \u2192 2026-12-06/
    );
    expect(index).toContain("stays frozen (live since the 2026-06-03 data point");
    expect(index).toContain("#8330");
  });
});
