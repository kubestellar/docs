/**
 * Unit tests for scripts/check-leaderboard-regression-helpers.mjs — the
 * pure CI-observability record layer extracted from
 * scripts/check-leaderboard-regression.mjs so the
 * LEADERBOARD_REGRESSION_SUMMARY line's shape is pinned independently of
 * the git/filesystem subprocess harness (same pattern as
 * jscpd-ratchet-helpers.test.mjs).
 */
import { describe, it, expect } from "vitest";
import {
  SUMMARY_STATUSES,
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./check-leaderboard-regression-helpers.mjs";

describe("SUMMARY_STATUSES", () => {
  it("keeps one status per exit path the runner takes", () => {
    expect(SUMMARY_STATUSES).toEqual([
      "pass",
      "regression",
      "forced",
      "no_previous",
      "year_rollover",
      "error",
    ]);
  });
});

describe("buildSummaryRecord", () => {
  it("marks a checked-and-clean pass as the only success status", () => {
    const summary = buildSummaryRecord("pass", { checked: 3, regressions: 0 });
    expect(summary).toEqual({
      event: "leaderboard_regression_summary",
      success: true,
      status: "pass",
      checked: 3,
      regressions: 0,
    });
  });

  it("marks a detected regression as failure with the sentinel counts", () => {
    const summary = buildSummaryRecord("regression", { checked: 3, regressions: 1 });
    expect(summary.success).toBe(false);
    expect(summary.status).toBe("regression");
    expect(summary.checked).toBe(3);
    expect(summary.regressions).toBe(1);
  });

  it("marks every skip path as success=false so a disarmed guard never reads green", () => {
    // The three check-nothing worlds: a guard that compared nothing must
    // not be distinguishable-from-pass only by opening the step log.
    for (const status of ["forced", "no_previous", "year_rollover"]) {
      const summary = buildSummaryRecord(status);
      expect(summary.success, status).toBe(false);
      expect(summary.checked, status).toBe(0);
      expect(summary.regressions, status).toBe(0);
    }
  });

  it("marks the unreadable-new-file error path as failure", () => {
    const summary = buildSummaryRecord("error");
    expect(summary.success).toBe(false);
    expect(summary.checked).toBe(0);
  });

  it("keeps the record shape fixed: only event/success/status/checked/regressions keys", () => {
    const summary = buildSummaryRecord("pass", { checked: 1, regressions: 0 });
    expect(Object.keys(summary).sort()).toEqual([
      "checked",
      "event",
      "regressions",
      "status",
      "success",
    ]);
    // Bounded values only: no strings that could carry logins or paths.
    expect(typeof summary.checked).toBe("number");
    expect(typeof summary.regressions).toBe("number");
    expect(typeof summary.success).toBe("boolean");
  });

  it("defaults missing counts to 0 rather than undefined (bounded JSON)", () => {
    const summary = buildSummaryRecord("no_previous");
    expect(JSON.stringify(summary)).not.toContain("undefined");
    expect(summary.checked).toBe(0);
    expect(summary.regressions).toBe(0);
  });
});

describe("renderSummaryMarkdown", () => {
  it("renders the pass table with sentinel counts", () => {
    const md = renderSummaryMarkdown(buildSummaryRecord("pass", { checked: 3 }));
    expect(md).toContain("### Leaderboard Regression Guard");
    expect(md).toContain("✅ pass");
    expect(md).toMatch(/\| pass \| 3 \| 0 \|/);
  });

  it("renders a regression row with the failure icon and count", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord("regression", { checked: 3, regressions: 2 })
    );
    expect(md).toContain("❌ regression");
    expect(md).toMatch(/\| regression \| 3 \| 2 \|/);
  });

  it("renders a skip row with the failure icon (checked 0)", () => {
    const md = renderSummaryMarkdown(buildSummaryRecord("no_previous"));
    expect(md).toContain("❌ no_previous");
    expect(md).toMatch(/\| no_previous \| 0 \| 0 \|/);
    // The failure icon must appear for skips: the point of the record is
    // that a disarmed guard does not render green in the Summary tab.
    expect(md).not.toContain("✅");
  });

  it("contains no contributor login or path fields", () => {
    for (const status of SUMMARY_STATUSES) {
      const md = renderSummaryMarkdown(buildSummaryRecord(status, { checked: 1 }));
      expect(md).not.toMatch(/login|total_points|leaderboard\.json/);
    }
  });
});
