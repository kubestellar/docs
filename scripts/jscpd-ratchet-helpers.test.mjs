import { describe, it, expect } from "vitest";
import {
  evaluateRatchet,
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./jscpd-ratchet-helpers.mjs";

describe("evaluateRatchet", () => {
  it("fails when clones grew past the baseline", () => {
    const result = evaluateRatchet(16, 14);
    expect(result.ok).toBe(false);
    expect(result.errorLine).toMatch(
      /Duplication increased: 16 clones > baseline 14/
    );
    expect(result.logLines[0]).toMatch(/16 clone\(s\) found, baseline 14/);
  });

  it("passes and emits no notice when clones equal the baseline", () => {
    const result = evaluateRatchet(14, 14);
    expect(result.ok).toBe(true);
    expect(result.errorLine).toBeNull();
    expect(result.logLines).toHaveLength(1);
  });

  it("passes and emits a ratchet-down notice when clones dropped below the baseline", () => {
    const result = evaluateRatchet(10, 14);
    expect(result.ok).toBe(true);
    expect(result.errorLine).toBeNull();
    expect(result.logLines[1]).toMatch(
      /Duplication decreased.*lower "clones" in jscpd-baseline\.json to 10/
    );
  });

  it("treats a zero baseline as a pass when no clones are found", () => {
    const result = evaluateRatchet(0, 0);
    expect(result.ok).toBe(true);
    expect(result.errorLine).toBeNull();
  });

  it("fails on the smallest possible regression (baseline + 1)", () => {
    const result = evaluateRatchet(1, 0);
    expect(result.ok).toBe(false);
    expect(result.errorLine).toMatch(/1 clones > baseline 0/);
  });
});

describe("buildSummaryRecord", () => {
  it("marks an equal-count pass as success with status pass", () => {
    const result = evaluateRatchet(14, 14);
    const summary = buildSummaryRecord(14, 14, result);
    expect(summary).toEqual({
      event: "jscpd_ratchet_summary",
      success: true,
      clones: 14,
      baseline: 14,
      status: "pass",
    });
  });

  it("marks a ratchet-down pass as success with status ratchet_down", () => {
    const result = evaluateRatchet(10, 14);
    const summary = buildSummaryRecord(10, 14, result);
    expect(summary.success).toBe(true);
    expect(summary.status).toBe("ratchet_down");
    expect(summary.clones).toBe(10);
    expect(summary.baseline).toBe(14);
  });

  it("marks a regression as failure with status regression", () => {
    const result = evaluateRatchet(16, 14);
    const summary = buildSummaryRecord(16, 14, result);
    expect(summary.success).toBe(false);
    expect(summary.status).toBe("regression");
  });

  it("keeps the record shape fixed: only event/success/clones/baseline/status keys", () => {
    const summary = buildSummaryRecord(0, 0, evaluateRatchet(0, 0));
    expect(Object.keys(summary).sort()).toEqual([
      "baseline",
      "clones",
      "event",
      "status",
      "success",
    ]);
    // Bounded values only: no strings that could carry paths/clone locations.
    expect(typeof summary.clones).toBe("number");
    expect(typeof summary.baseline).toBe("number");
    expect(typeof summary.success).toBe("boolean");
  });
});

describe("renderSummaryMarkdown", () => {
  it("renders a pass table with the clone/baseline counts", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord(14, 14, evaluateRatchet(14, 14))
    );
    expect(md).toContain("### JSCPD Duplication Ratchet");
    expect(md).toContain("✅ pass");
    expect(md).toMatch(/\| 14 \| 14 \| pass \|/);
  });

  it("renders a regression row with the failing icon", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord(16, 14, evaluateRatchet(16, 14))
    );
    expect(md).toContain("❌ regression");
    expect(md).toMatch(/\| 16 \| 14 \| regression \|/);
  });

  it("renders a ratchet-down row without a failure icon", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord(10, 14, evaluateRatchet(10, 14))
    );
    expect(md).toContain("✅ pass (ratchet_down)");
    expect(md).not.toContain("❌");
  });
});
