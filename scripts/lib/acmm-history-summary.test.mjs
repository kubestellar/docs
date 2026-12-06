/**
 * Unit tests for scripts/lib/acmm-history-summary.mjs — the
 * CI-observability record builders extracted from
 * scripts/generate-acmm-history.mjs so the record shape is pinned
 * independently of the runner's scan-API network calls.
 *
 * The motivating incident: between the 2026-06-03 and 2026-12-06 data
 * points, every scheduled run carried forward 287 of 289 tracked repos'
 * failed scans (the console scan API returned 403 "Repository not
 * allowed" for every non-kubestellar repo) while staying green. The
 * record must make that world unmistakable from the summary line alone.
 */
import { describe, it, expect } from "vitest";
import {
  ACMM_HISTORY_STATUSES,
  MAX_CARRY_FORWARD_FRAC,
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./acmm-history-summary.mjs";

describe("buildSummaryRecord", () => {
  it("marks a healthy scan run as status=scanned with the corpus counts", () => {
    const record = buildSummaryRecord({ tracked: 289, scanned: 289, failed: 3, isNoOp: false });
    expect(record).toEqual({
      event: "acmm_history_summary",
      success: true,
      status: "scanned",
      tracked: 289,
      scanned: 289,
      failed: 3,
      carried_pct: 1,
    });
  });

  it("marks the 2026-12-06 disarm shape (287/289 carried forward) as status=degraded", () => {
    const record = buildSummaryRecord({ tracked: 289, scanned: 289, failed: 287, isNoOp: false });
    expect(record.status).toBe("degraded");
    expect(record.carried_pct).toBe(99.3);
  });

  it("keeps success=true for a degraded run: the record reports the carry-forward, it does not change the exit code", () => {
    const record = buildSummaryRecord({ tracked: 289, scanned: 289, failed: 287, isNoOp: false });
    expect(record.success).toBe(true);
  });

  it("marks an idempotent re-run as status=noop with zero scanned/failed", () => {
    const record = buildSummaryRecord({ tracked: 289, scanned: 0, failed: 0, isNoOp: true });
    expect(record.status).toBe("noop");
    expect(record.scanned).toBe(0);
    expect(record.failed).toBe(0);
  });

  it("treats a failure fraction exactly at the threshold as scanned, not degraded (strictly greater-than)", () => {
    // 50% exactly: 1 of 2 — the threshold is exclusive so a run failing
    // exactly half the corpus still reads as scanned.
    const at = buildSummaryRecord({ tracked: 2, scanned: 2, failed: 1, isNoOp: false });
    expect(at.status).toBe("scanned");
    const above = buildSummaryRecord({ tracked: 3, scanned: 3, failed: 2, isNoOp: false });
    expect(above.status).toBe("degraded");
  });

  it("rounds carried_pct to one decimal without floating-point noise", () => {
    const record = buildSummaryRecord({ tracked: 3, scanned: 3, failed: 1, isNoOp: false });
    expect(record.carried_pct).toBe(33.3);
  });

  it("returns carried_pct 0 for an empty tracked list instead of NaN", () => {
    const record = buildSummaryRecord({ tracked: 0, scanned: 0, failed: 0, isNoOp: false });
    expect(record.carried_pct).toBe(0);
    expect(record.status).toBe("scanned");
  });

  it("emits only bounded fields: no repo names, paths, or error strings", () => {
    const record = buildSummaryRecord({ tracked: 289, scanned: 289, failed: 287, isNoOp: false });
    const keys = Object.keys(record).sort();
    expect(keys).toEqual([
      "carried_pct",
      "event",
      "failed",
      "scanned",
      "status",
      "success",
      "tracked",
    ]);
    for (const value of Object.values(record)) {
      expect(typeof value === "number" || typeof value === "boolean" || typeof value === "string").toBe(true);
    }
  });

  it("derives status from the closed vocabulary only", () => {
    for (const isNoOp of [true, false]) {
      for (const failed of [0, 1, 287]) {
        const record = buildSummaryRecord({ tracked: 289, scanned: 289, failed, isNoOp });
        expect(ACMM_HISTORY_STATUSES).toContain(record.status);
      }
    }
  });
});

describe("renderSummaryMarkdown", () => {
  it("renders the summary table for a healthy scan run", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord({ tracked: 289, scanned: 289, failed: 3, isNoOp: false })
    );
    expect(md).toContain("### ACMM History Generation");
    expect(md).toContain("| 289 | 289 | 3 | 1% |");
    expect(md).toContain("✅ scanned");
    expect(md).not.toContain("degraded");
  });

  it("renders the degraded marker and stale-data note for the disarm shape", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord({ tracked: 289, scanned: 289, failed: 287, isNoOp: false })
    );
    expect(md).toContain("⚠️ degraded");
    expect(md).toContain("| 289 | 289 | 287 | 99.3% |");
    expect(md).toContain("trend data is stale");
  });

  it("renders the noop marker without a stale-data note", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord({ tracked: 289, scanned: 0, failed: 0, isNoOp: true })
    );
    expect(md).toContain("∅ noop");
    expect(md).toContain("| 289 | 0 | 0 | 0% |");
    expect(md).not.toContain("stale");
  });

  it("is a deterministic pure function of the record", () => {
    const record = buildSummaryRecord({ tracked: 10, scanned: 10, failed: 9, isNoOp: false });
    expect(renderSummaryMarkdown(record)).toBe(renderSummaryMarkdown(record));
  });
});

describe("threshold constant", () => {
  it("is the documented majority fraction", () => {
    expect(MAX_CARRY_FORWARD_FRAC).toBe(0.5);
  });
});
