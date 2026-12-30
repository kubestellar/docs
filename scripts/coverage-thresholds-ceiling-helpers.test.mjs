/**
 * Unit tests for scripts/coverage-thresholds-ceiling-helpers.mjs — the
 * pure decision logic of the coverage thresholds ceiling check (issue
 * #8212, the accepted console-kb#4123 ruling ported to this
 * repository's vitest stack).
 *
 * Fixture cases pin both drift directions the ruling names:
 *   - slack above the floor beyond the tolerance flags the metric and
 *     names the exact bump (stale floor, silently tolerating
 *     regressions);
 *   - a margin under MIN_FLOOR_MARGIN flags the at-birth failure mode
 *     #8209 documented (union floors at 78 holding a measured 78.06);
 *   - a healthy band is silent;
 *   - the enforcement window (ENFORCE_STALE_FLOORS) flips the same
 *     list from notice to error without touching detection.
 *
 * The measured numbers in the fixtures are the real run's: main
 * 711473ea8, run 51494550458 (the #8209 evidence table), so the band
 * edges are pinned against the values that actually fired the finding.
 */
import { describe, it, expect } from "vitest";
import {
  COVERAGE_METRICS,
  STALE_FLOOR_TOLERANCE,
  MIN_FLOOR_MARGIN,
  ENFORCE_STALE_FLOORS,
  pickCoverageTotals,
  staleFloorMetrics,
  atBirthMarginMetrics,
  suggestedBumpLine,
  evaluateCeiling,
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./coverage-thresholds-ceiling-helpers.mjs";

/** The #8209 evidence numbers: measured union on main 711473ea8. */
const MEASURED = {
  lines: 78.06,
  statements: 78.06,
  functions: 90.36,
  branches: 80.99,
};

/** The floors PR #8298's re-baseline set (the 2026-12-30 union bump). */
const CURRENT_FLOORS = {
  lines: 77,
  statements: 77,
  functions: 89,
  branches: 80,
};

/** The 2026-12-30 measured union (run 52741948241, the #8298 evidence):
 *  every metric sits inside the 2-point tolerance of the re-baselined
 *  floors, so the pure logic reads it healthy. */
const MEASURED_2026_12_30 = {
  lines: 78.33,
  statements: 78.29,
  functions: 90.39,
  branches: 80.71,
};

/** The floors PR #8210 replaced (the eroded #8209 state). */
const ERODED_FLOORS = {
  lines: 78,
  statements: 78,
  functions: 88,
  branches: 80,
};

/** The floors PR #8210 set (the 2026-12-24 state the #8212 ceiling fired
 *  on: three of four metrics past tolerance by 2026-12-30). */
const FLOORS_8210 = {
  lines: 75,
  statements: 75,
  functions: 88,
  branches: 80,
};

describe("constants", () => {
  it("exposes the four thresholded metrics in a fixed order", () => {
    expect(COVERAGE_METRICS).toEqual([
      "lines",
      "statements",
      "functions",
      "branches",
    ]);
  });

  it("holds the ruling's warning-only window at false by default", () => {
    expect(ENFORCE_STALE_FLOORS).toBe(false);
  });

  it("pins the tolerance and margin constants", () => {
    expect(STALE_FLOOR_TOLERANCE).toBe(2);
    expect(MIN_FLOOR_MARGIN).toBe(0.5);
  });
});

describe("pickCoverageTotals", () => {
  it("picks the four pct values out of a json-summary total block", () => {
    expect(
      pickCoverageTotals({
        lines: { total: 5730, covered: 4473, skipped: 0, pct: 78.06 },
        statements: { total: 5730, covered: 4473, skipped: 0, pct: 78.06 },
        functions: { total: 1162, covered: 1050, skipped: 0, pct: 90.36 },
        branches: { total: 4018, covered: 3254, skipped: 0, pct: 80.99 },
      })
    ).toEqual(MEASURED);
  });

  it("omits absent and non-finite metrics", () => {
    expect(
      pickCoverageTotals({
        lines: { pct: 78.06 },
        statements: { pct: Number.NaN },
        functions: { pct: "90.36" },
      })
    ).toEqual({ lines: 78.06 });
  });

  it("returns an empty object for null/undefined input", () => {
    expect(pickCoverageTotals(null)).toEqual({});
    expect(pickCoverageTotals(undefined)).toEqual({});
  });
});

describe("staleFloorMetrics", () => {
  it("names the metrics whose slack exceeds the tolerance", () => {
    // The #8209 evidence against the floors PR #8210 set (kept as the
    // historic pair): 78.06 - 75 = 3.06 > 2 (stale); 90.36 - 88 = 2.36
    // > 2 (stale); 80.99 - 80 = 0.99 (healthy).
    expect(staleFloorMetrics(MEASURED, FLOORS_8210)).toEqual([
      "lines",
      "statements",
      "functions",
    ]);
  });

  it("reads the 2026-12-30 measured baseline healthy against the re-baselined floors", () => {
    // The #8298 re-baseline: 78.33 - 77 = 1.33; 78.29 - 77 = 1.29;
    // 90.39 - 89 = 1.39; 80.71 - 80 = 0.71 - every metric inside the
    // 2-point tolerance, the state the ceiling check must report as
    // pass on the next green run (the issue's confirmation step).
    expect(staleFloorMetrics(MEASURED_2026_12_30, CURRENT_FLOORS)).toEqual([]);
  });

  it("is silent when every metric is within the tolerance band", () => {
    expect(
      staleFloorMetrics(
        { lines: 78.9, statements: 78.9, functions: 90.9, branches: 81.9 },
        CURRENT_FLOORS
      )
    ).toEqual([]);
  });

  it("treats a missing floor or total as absence, not a finding", () => {
    expect(staleFloorMetrics(MEASURED, {})).toEqual([]);
    expect(staleFloorMetrics({}, CURRENT_FLOORS)).toEqual([]);
  });

  it("flags the band edge exactly at the tolerance as healthy (strictly greater flags)", () => {
    expect(staleFloorMetrics({ lines: 77 }, { lines: 75 })).toEqual([]);
    expect(staleFloorMetrics({ lines: 77.01 }, { lines: 75 })).toEqual([
      "lines",
    ]);
  });
});

describe("atBirthMarginMetrics", () => {
  it("names the metrics within the at-birth margin of the floor (the #8209 state)", () => {
    // 78.06 - 78 = 0.06 < 0.5: the 4-statement margin #8209 documented.
    expect(atBirthMarginMetrics(MEASURED, ERODED_FLOORS)).toEqual([
      "lines",
      "statements",
    ]);
  });

  it("is silent when headroom is healthy", () => {
    expect(atBirthMarginMetrics(MEASURED, CURRENT_FLOORS)).toEqual([]);
  });

  it("flags a metric at or under its floor (vitest's own failure has the same fix)", () => {
    expect(atBirthMarginMetrics({ lines: 74.9 }, { lines: 75 })).toEqual([
      "lines",
    ]);
  });

  it("treats absence as absence, not a finding", () => {
    expect(atBirthMarginMetrics({}, ERODED_FLOORS)).toEqual([]);
    expect(atBirthMarginMetrics(MEASURED, {})).toEqual([]);
  });

  it("the notice for a below-floor measurement names the failing-now case, not at-birth", () => {
    // A partial-suite local run (or a real regression) measures under
    // the floor: vitest's own threshold check fails that run, so the
    // ceiling notice must not read as the at-birth headroom shape.
    const result = evaluateCeiling(
      { lines: 1.2, statements: 1.19, functions: 1.18, branches: 1.36 },
      CURRENT_FLOORS
    );
    expect(result.atBirthMargins).toEqual([
      "lines",
      "statements",
      "functions",
      "branches",
    ]);
    const linesNotice = result.logLines.find(
      l => l.includes("::notice::") && l.includes("for lines")
    );
    expect(linesNotice).toContain("is failing now");
    expect(linesNotice).not.toContain("has no headroom left");
  });
});

describe("suggestedBumpLine", () => {
  it("names the metric, the suggested floor, and the convention", () => {
    expect(suggestedBumpLine("statements", 78.06)).toBe(
      "statements: 76 (measured 78.06; pin 2-5pp under the measured baseline per the vitest.config.ts convention)"
    );
  });

  it("never suggests a negative floor", () => {
    expect(suggestedBumpLine("lines", 1.2)).toContain("lines: 0 ");
  });

  it("is floor-aware: never a no-op and never a lowering (PR #8213 review finding)", () => {
    // Live CI at head acc05cc2 flagged lines (measured 78.06, floor 75)
    // and functions (measured 90.36, floor 88) stale; the floor-free
    // suggestion emitted "lines: 75" (the current floor - a no-op) and
    // "functions: 87" (one BELOW the floor - a lowering).
    expect(suggestedBumpLine("lines", 78.06, 75)).toBe(
      "lines: 76 (measured 78.06; pin 2-5pp under the measured baseline per the vitest.config.ts convention)"
    );
    expect(suggestedBumpLine("functions", 90.36, 88)).toContain(
      "functions: 89 "
    );
  });

  it("takes the measured-side value when it exceeds floor + 1", () => {
    // Slack 3.06 -> round(78.06 - 2) = 76 > 75 + 1 = 76 both equal;
    // a wider slack (measured 85, floor 75) takes the measured side.
    expect(suggestedBumpLine("lines", 85, 75)).toContain("lines: 83 ");
  });

  it("clamps the floor-side suggestion to one point above the current floor in the (2, 2.5) band", () => {
    // Slack 2.3 (measured 77.3, floor 75): round(77.3 - 2) = 75 would
    // round one point BELOW the floor; the floor-aware suggestion
    // clamps to 76, accepting the tighter 2pp edge of the convention.
    expect(suggestedBumpLine("lines", 77.3, 75)).toContain("lines: 76 ");
  });

  it("the stale notice in evaluateCeiling carries the floor-aware suggestion", () => {
    const result = evaluateCeiling(MEASURED, FLOORS_8210);
    const linesNotice = result.logLines.find(
      l => l.includes("::notice::") && l.includes("for lines")
    );
    expect(linesNotice).toContain("Suggested bump - lines: 76 ");
    // and never the no-op/lowering values the live CI run emitted
    expect(linesNotice).not.toContain("Suggested bump - lines: 75 ");
    const functionsNotice = result.logLines.find(
      l => l.includes("::notice::") && l.includes("for functions")
    );
    expect(functionsNotice).toContain("Suggested bump - functions: 89 ");
    expect(functionsNotice).not.toContain("Suggested bump - functions: 87 ");
  });

  it("the at-birth and failing-now notices carry the floor-free (lowering) suggestion", () => {
    const result = evaluateCeiling(
      { lines: 78.06, statements: 78.06, functions: 88.5, branches: 80.6 },
      ERODED_FLOORS
    );
    const linesNotice = result.logLines.find(
      l => l.includes("::notice::") && l.includes("for lines")
    );
    // measured 78.06, floor 78: the at-birth remedy lowers the floor
    // away from the measurement (#8210 lowered 78 -> 75 against a
    // measured 78.06), so the notice names the floor-free
    // round(78.06 - 2) = 76 - never floor + 1 = 79, a value above the
    // measurement that applied would fail the gate immediately and
    // deepen the failure mode the notice reports.
    expect(linesNotice).toContain("Suggested bump - lines: 76 ");
    expect(linesNotice).not.toContain("Suggested bump - lines: 79 ");
  });
});

describe("evaluateCeiling", () => {
  it("reports stale floors as notices without failing (the ruling's warning-only window)", () => {
    const result = evaluateCeiling(MEASURED, FLOORS_8210);
    expect(result.ok).toBe(true);
    expect(result.status).toBe("stale_floors");
    expect(result.staleFloors).toEqual(["lines", "statements", "functions"]);
    expect(result.atBirthMargins).toEqual([]);
    expect(result.errorLine).toBeNull();
    expect(result.enforced).toBe(false);
    // every stale metric carries a ::notice:: naming the bump
    for (const metric of result.staleFloors) {
      expect(
        result.logLines.some(
          l =>
            l.includes("::notice::") &&
            l.includes(`floor ${FLOORS_8210[metric]} for ${metric} is stale`)
        )
      ).toBe(true);
    }
  });

  it("reports at-birth margins under the stale status when no floor is stale", () => {
    // Only lines/statements eroded; functions/branches healthy margins.
    const result = evaluateCeiling(
      { lines: 78.06, statements: 78.06, functions: 88.5, branches: 80.6 },
      ERODED_FLOORS
    );
    expect(result.status).toBe("at_birth_margin");
    expect(result.atBirthMargins).toEqual(["lines", "statements"]);
    expect(result.ok).toBe(true);
  });

  it("prefers the stale_floors status when both directions flag", () => {
    const result = evaluateCeiling(MEASURED, ERODED_FLOORS);
    expect(result.staleFloors).toEqual(["functions"]);
    expect(result.atBirthMargins).toEqual(["lines", "statements"]);
    expect(result.status).toBe("stale_floors");
  });

  it("passes silently in the healthy band", () => {
    // slack between the at-birth margin (0.5) and the tolerance (2):
    // lines 78.5-77 = 1.5, functions 90.5-89 = 1.5, branches 81.5-80 = 1.5.
    const result = evaluateCeiling(
      { lines: 78.5, statements: 78.5, functions: 90.5, branches: 81.5 },
      CURRENT_FLOORS
    );
    expect(result.status).toBe("pass");
    expect(result.staleFloors).toEqual([]);
    expect(result.atBirthMargins).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.errorLine).toBeNull();
    // no ::notice:: lines on a clean pass
    expect(result.logLines.some(l => l.includes("::notice::"))).toBe(false);
  });

  it("exits non-zero on the stale list only when enforcement is on (injectable seam)", () => {
    const enforced = evaluateCeiling(MEASURED, FLOORS_8210, {
      enforce: true,
    });
    expect(enforced.ok).toBe(false);
    expect(enforced.enforced).toBe(true);
    expect(enforced.status).toBe("enforced");
    expect(enforced.errorLine).toContain("::error::");
    expect(enforced.errorLine).toContain("lines");
    // detection is unchanged by the flip: same list
    expect(enforced.staleFloors).toEqual(["lines", "statements", "functions"]);
  });

  it("enforcement with no stale floors stays green", () => {
    const result = evaluateCeiling(
      { lines: 78.5, statements: 78.5, functions: 90.5, branches: 81.5 },
      CURRENT_FLOORS,
      { enforce: true }
    );
    expect(result.ok).toBe(true);
    expect(result.status).toBe("pass");
  });

  it("the at-birth arm never exits non-zero even under enforcement", () => {
    // functions has healthy slack here (88.5 - 88 = 0.5, inside the
    // band) so the only flagged metrics are the at-birth pair; the
    // enforcement window reads the stale list, which is empty.
    const result = evaluateCeiling(
      { lines: 78.06, statements: 78.06, functions: 88.5, branches: 80.6 },
      ERODED_FLOORS,
      { enforce: true }
    );
    expect(result.atBirthMargins).toEqual(["lines", "statements"]);
    expect(result.staleFloors).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("absence of coverage data or floors is a pass, not a finding", () => {
    expect(evaluateCeiling({}, CURRENT_FLOORS).status).toBe("pass");
    expect(evaluateCeiling(MEASURED, {}).status).toBe("pass");
  });
});

describe("buildSummaryRecord", () => {
  it("carries the fixed event name, status, and both metric lists", () => {
    const result = evaluateCeiling(MEASURED, FLOORS_8210);
    const record = buildSummaryRecord(MEASURED, FLOORS_8210, result);
    expect(record.event).toBe("coverage_thresholds_ceiling");
    expect(record.success).toBe(true);
    expect(record.status).toBe("stale_floors");
    expect(record.stale_floors).toEqual(["lines", "statements", "functions"]);
    expect(record.at_birth_margins).toEqual([]);
    expect(record.enforced).toBe(false);
    expect(record.floors).toEqual(FLOORS_8210);
  });

  it("marks an enforced run unsuccessful", () => {
    const result = evaluateCeiling(MEASURED, FLOORS_8210, {
      enforce: true,
    });
    const record = buildSummaryRecord(MEASURED, FLOORS_8210, result);
    expect(record.success).toBe(false);
    expect(record.status).toBe("enforced");
  });
});

describe("renderSummaryMarkdown", () => {
  it("renders a row per floored metric with the verdict markers", () => {
    const result = evaluateCeiling(MEASURED, FLOORS_8210);
    const md = renderSummaryMarkdown(
      buildSummaryRecord(MEASURED, FLOORS_8210, result)
    );
    expect(md).toContain("### Coverage Thresholds Ceiling");
    expect(md).toContain("| lines | 75 | ⚠️ stale floor |");
    expect(md).toContain("| branches | 80 | ✅ ok |");
  });

  it("renders the at-birth verdict marker", () => {
    const result = evaluateCeiling(MEASURED, ERODED_FLOORS);
    const md = renderSummaryMarkdown(
      buildSummaryRecord(MEASURED, ERODED_FLOORS, result)
    );
    expect(md).toContain("| lines | 78 | ⚠️ at-birth margin |");
  });

  it("renders a clean pass table", () => {
    const totals = {
      lines: 78.5,
      statements: 78.5,
      functions: 90.5,
      branches: 81.5,
    };
    const result = evaluateCeiling(totals, CURRENT_FLOORS);
    const md = renderSummaryMarkdown(
      buildSummaryRecord(totals, CURRENT_FLOORS, result)
    );
    expect(md).toContain("✅ pass");
  });
});
