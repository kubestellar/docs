/**
 * Pure decision logic for the coverage thresholds ceiling check
 * (issue #8212, porting the accepted console-kb#4123 ruling - "approve
 * as a ratchet: record the baseline now, fail only on increases,
 * warning-only for one release then enforce" - to this repository's
 * vitest stack), extracted so the check's pass/notice/error branches
 * can be unit-tested independently of the json-summary read and the
 * vitest.config.ts parse in the runner.
 *
 * The gate this guards is vitest's own coverage.thresholds floor check.
 * Three hand-bump cycles in four months (#6720 -> PR #6872, #7720 ->
 * PR #7721, #8209 -> PR #8210) show both drift directions of the same
 * defect: the floors are pinned by hand to a measurement that ages,
 * and nothing compares the measured totals against the configured
 * floors after a run, so the only detector is a human noticing a red
 * gate (or an agent re-measuring and filing an issue).
 *
 *   - slack above the floor (a stale floor): the gate silently
 *     tolerates every regression back down to the old floor;
 *   - margin under the floor (the #8209 at-birth failure mode): the
 *     union floors had eroded to a 4-statement margin, so a new
 *     CI-invoked script main at 0% in-process coverage reds CI at
 *     ~50 statements, inverting #7720's starts-life-guarded design.
 *
 * Both directions are the same check: compare each metric's measured
 * percentage against its configured floor and flag the pair when the
 * gap leaves the healthy band. Same shape as
 * kubestellar-mcp's scripts/check-go-coverage-ratchet.sh
 * (is_stale_floor / ENFORCE_STALE_FLOORS, PR #1653) and console-kb's
 * scripts/lib/ci-test-summary.mjs (staleThresholdMetrics /
 * enforcedExitCode, PR #4133), warning-only per the ruling.
 */

/** The four metrics the vitest config sets thresholds for, in the fixed
 *  order every record and notice renders them. */
export const COVERAGE_METRICS = [
  "lines",
  "statements",
  "functions",
  "branches",
];

/**
 * How many points of slack above a floor are normal ratchet headroom
 * before the floor is called stale (the ceiling half of the ratchet).
 * The vitest.config.ts convention pins floors 2-5pp under the measured
 * baseline, so a tolerance of 2 flags only the pairs that have left
 * that band entirely. The floor side has no tolerance by design - a
 * single point under is vitest's own failure, not this check's - and
 * the at-birth margin arm has its own constant below.
 */
export const STALE_FLOOR_TOLERANCE = 2;

/**
 * How close to the floor (in points, from above) the measured value may
 * sit before the at-birth failure mode is flagged: the #8209 shape,
 * where union floors at 78 held a measured 78.06 (a 4-statement
 * margin), so any new untested main failed the gate on arrival. A
 * margin under this constant means the floor has no headroom left to
 * absorb a new CI-invoked script, which is the drift direction the
 * #7720 starts-life-guarded design explicitly allows for.
 */
export const MIN_FLOOR_MARGIN = 0.5;

/**
 * The ruling's warning-only window: while false, a stale-floor list is
 * reported (::notice::, the observability record, the step-summary
 * marker) but cannot fail the run; when a maintainer flips this to
 * true, the same list exits 1 (enforcedExitCode below). Mirrors
 * ENFORCE_STALE_FLOORS in kubestellar-mcp's
 * scripts/check-go-coverage-ratchet.sh and ENFORCE_STALE_THRESHOLDS in
 * console-kb's scripts/lib/ci-test-summary.mjs.
 */
export const ENFORCE_STALE_FLOORS = false;

/**
 * Pick the aggregate percentage for each thresholded metric out of a
 * json-summary `total` block (the shape the v8 collector's json-summary
 * reporter writes to coverage/coverage-summary.json). Absent or
 * non-finite metrics are omitted; the caller treats an empty object as
 * "no coverage data".
 *
 * @param {object|null} totals - the `total` block of
 *   coverage-summary.json, or null/undefined.
 * @returns {Record<string, number>} e.g. `{lines: 78.06, ...}`
 */
export function pickCoverageTotals(totals) {
  const picked = {};
  for (const metric of COVERAGE_METRICS) {
    const pct = totals?.[metric]?.pct;
    if (typeof pct === "number" && Number.isFinite(pct)) {
      picked[metric] = pct;
    }
  }
  return picked;
}

/**
 * Names the metrics whose measured total exceeds its configured floor
 * by more than STALE_FLOOR_TOLERANCE points: the stale-floor (slack)
 * half of the check. Empty when every metric is within tolerance or
 * when either side is missing (absence is not a finding).
 *
 * @param {Record<string, number>} totals - output of pickCoverageTotals().
 * @param {Record<string, number>} floors - the config's global thresholds,
 *   e.g. `{lines: 75, ...}`.
 * @param {number} [tolerance=STALE_FLOOR_TOLERANCE] - injectable seam for
 *   the tests, so band edges are pinnable without editing the constant.
 * @returns {string[]} metric names, in COVERAGE_METRICS order.
 */
export function staleFloorMetrics(
  totals,
  floors,
  tolerance = STALE_FLOOR_TOLERANCE
) {
  return COVERAGE_METRICS.filter(
    metric =>
      typeof floors?.[metric] === "number" &&
      typeof totals?.[metric] === "number" &&
      totals[metric] - floors[metric] > tolerance
  );
}

/**
 * Names the metrics whose measured total sits less than MIN_FLOOR_MARGIN
 * points above its floor (or at/below it): the at-birth failure mode
 * the #8209 finding documented, where the union floor had eroded to a
 * 4-statement margin and the gate blocked new work instead of catching
 * regressions. A metric exactly at the floor is vitest's own failure;
 * this check flags it too because the fix direction is the same floor
 * bump.
 *
 * @param {Record<string, number>} totals - output of pickCoverageTotals().
 * @param {Record<string, number>} floors - the config's global thresholds.
 * @param {number} [margin=MIN_FLOOR_MARGIN] - injectable seam for the tests.
 * @returns {string[]} metric names, in COVERAGE_METRICS order.
 */
export function atBirthMarginMetrics(
  totals,
  floors,
  margin = MIN_FLOOR_MARGIN
) {
  return COVERAGE_METRICS.filter(
    metric =>
      typeof floors?.[metric] === "number" &&
      typeof totals?.[metric] === "number" &&
      totals[metric] - floors[metric] < margin
  );
}

/**
 * The exact bump line a maintainer applies for a flagged metric: the
 * check's whole point is naming the fix, not just the finding.
 *
 * Direction-aware: the two arms call for opposite remedies. The stale
 * arm (slack above the tolerance) passes the current floor and gets
 * `max(current floor + 1, round(measured - 2))`, always a value
 * strictly above the floor it just called stale - never a no-op and
 * never a lowering. Without the floor in hand a bare
 * `round(measured - 3)` is the measured value minus the loose 3pp edge
 * of the 2-5pp pinning convention, which in the (2, 3.5)pp slack band
 * rounds back to the current floor (a no-op "bump") or one point below
 * it (a lowering) - live CI at head acc05cc2 emitted exactly that for
 * lines/functions. Clamping to the floor also accepts the tighter 2pp
 * edge of the convention when the slack is under 3pp, which stays
 * inside the documented band. The at-birth margin arm (and its
 * failing-now leg) instead calls WITHOUT the floor: its remedy lowers
 * the floor away from the measurement (#8210 resolved #8209 by
 * lowering the S/L floors 78 -> 75 against a measured 78.06), so the
 * floor-free `max(0, round(measured - 2))` is the value it names - a
 * floor-clamped suggestion there would sit above the measurement and
 * deepen the failure mode the notice reports.
 *
 * @param {string} metric - one of COVERAGE_METRICS.
 * @param {number} measured - the metric's measured percentage.
 * @param {number} [currentFloor] - the metric's configured floor;
 *   pass it only for the stale direction (the raise remedy); when
 *   omitted the suggestion is the floor-free `max(0, round(measured - 2))`,
 *   which the at-birth margin and failing-now arms want (the lower
 *   remedy).
 * @returns {string} e.g. "statements: 76 (measured 78.06; pin 2-5pp
 *   under the measured baseline per the vitest.config.ts convention)"
 */
export function suggestedBumpLine(metric, measured, currentFloor) {
  const floorFree = Math.max(0, Math.round(measured - 2));
  const floor =
    typeof currentFloor === "number" && Number.isFinite(currentFloor)
      ? Math.max(currentFloor + 1, floorFree)
      : floorFree;
  return `${metric}: ${floor} (measured ${measured.toFixed(2)}; pin 2-5pp under the measured baseline per the vitest.config.ts convention)`;
}

/**
 * Decide the check's full outcome: which metrics are flagged, on which
 * side, what to log, and the exit code after the ruling's
 * warning-only/enforced window is applied.
 *
 * @param {Record<string, number>} totals - output of pickCoverageTotals().
 * @param {Record<string, number>} floors - the config's global thresholds.
 * @param {object} [options] - injectable seams for the tests.
 * @param {number} [options.tolerance] - overrides STALE_FLOOR_TOLERANCE.
 * @param {number} [options.margin] - overrides MIN_FLOOR_MARGIN.
 * @param {boolean} [options.enforce] - overrides ENFORCE_STALE_FLOORS.
 * @returns {{ ok: boolean, staleFloors: string[], atBirthMargins: string[],
 *   logLines: string[], errorLine: string | null, enforced: boolean,
 *   status: "pass" | "stale_floors" | "at_birth_margin" | "enforced" }}
 */
export function evaluateCeiling(totals, floors, options = {}) {
  const tolerance = options.tolerance ?? STALE_FLOOR_TOLERANCE;
  const margin = options.margin ?? MIN_FLOOR_MARGIN;
  const enforce = options.enforce ?? ENFORCE_STALE_FLOORS;

  const staleFloors = staleFloorMetrics(totals, floors, tolerance);
  const atBirthMargins = atBirthMarginMetrics(totals, floors, margin);

  const logLines = [
    `\ncoverage thresholds ceiling: measured ${COVERAGE_METRICS.filter(
      m => typeof totals?.[m] === "number"
    )
      .map(m => `${m} ${totals[m].toFixed(2)}`)
      .join(", ")}`,
    `floors ${COVERAGE_METRICS.filter(m => typeof floors?.[m] === "number")
      .map(m => `${m} ${floors[m]}`)
      .join(", ")}`,
  ];

  for (const metric of staleFloors) {
    logLines.push(
      `::notice::Coverage floor ${floors[metric]} for ${metric} is stale: measured ${totals[metric].toFixed(2)} exceeds it by more than ${tolerance} points (console-kb#4123 ruling port, docs#8212). Suggested bump - ${suggestedBumpLine(metric, totals[metric], floors[metric])}`
    );
  }
  for (const metric of atBirthMargins) {
    const below =
      typeof totals?.[metric] === "number" && totals[metric] < floors[metric];
    // Floor-free suggestion: unlike the stale arm, whose remedy raises
    // the floor toward the measurement, this arm's remedy lowers the
    // floor away from it (#8210 resolved #8209 by lowering the S/L
    // floors 78 -> 75 against a measured 78.06). Clamping to
    // floor + 1 here would name a value ABOVE the measurement, which
    // applied deepens the very failure mode the notice reports; the
    // floor-free measured-side value is the lower pin the fix calls
    // for. The failing-now leg (measured under the floor) keeps the
    // same rule: once a real full-suite measurement exists, re-pin
    // 2-5pp under it, never above.
    logLines.push(
      below
        ? `::notice::Coverage floor ${floors[metric]} for ${metric} is failing now: measured ${totals[metric].toFixed(2)} is under the floor (vitest's own threshold check reports this run red). Once the real full-suite measurement is restored, re-pin per - ${suggestedBumpLine(metric, totals[metric])}`
        : `::notice::Coverage floor ${floors[metric]} for ${metric} has no headroom left: measured ${totals[metric].toFixed(2)} is within ${margin} points of the floor, so the gate blocks new work at birth (the #8209 failure mode). Suggested bump - ${suggestedBumpLine(metric, totals[metric])}`
    );
  }

  const enforced = enforce && staleFloors.length > 0;
  let status = "pass";
  if (enforced) status = "enforced";
  else if (staleFloors.length > 0) status = "stale_floors";
  else if (atBirthMargins.length > 0) status = "at_birth_margin";

  return {
    ok: !enforced,
    staleFloors,
    atBirthMargins,
    logLines,
    // The at-birth margin arm stays warning-only permanently for now:
    // #8209 just restored 3pp of headroom, so the arm's job is to fire
    // the #8212-class issue before the margin is gone again, not to
    // fail CI on a number the next legitimate PR moves by a point.
    errorLine: enforced
      ? `::error::Coverage floors are stale (enforced per the console-kb#4123 ruling port, docs#8212): ${staleFloors.join(", ")}. Bump them to the suggested values above.`
      : null,
    enforced,
    status,
  };
}

/**
 * Build the fixed-shape CI-observability record for the check run, the
 * same convention as jscpd-ratchet.mjs and prettier-ratchet.mjs: one
 * bounded JSON line on stdout plus a short Markdown block appended to
 * $GITHUB_STEP_SUMMARY by the runner. Every field is a number, boolean
 * or fixed-vocabulary string - never file paths or free-form text.
 *
 * @param {Record<string, number>} totals - output of pickCoverageTotals().
 * @param {Record<string, number>} floors - the config's global thresholds.
 * @param {{ status: string, enforced: boolean }} result - the
 *   evaluateCeiling() outcome.
 * @returns {{ event: string, success: boolean, status: string,
 *   stale_floors: string[], at_birth_margins: string[], enforced: boolean }}
 */
export function buildSummaryRecord(totals, floors, result) {
  return {
    event: "coverage_thresholds_ceiling",
    success: !result.enforced,
    status: result.status,
    stale_floors: result.staleFloors,
    at_birth_margins: result.atBirthMargins,
    enforced: result.enforced,
    floors: { ...floors },
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the record's legs.
 *
 * @param {object} summary - buildSummaryRecord()'s output.
 * @returns {string} markdown
 */
export function renderSummaryMarkdown(summary) {
  const icon =
    summary.status === "pass" ? "✅" : summary.enforced ? "❌" : "⚠️";
  const rows = [];
  for (const metric of COVERAGE_METRICS) {
    if (typeof summary.floors?.[metric] !== "number") continue;
    const stale = summary.stale_floors.includes(metric);
    const atBirth = summary.at_birth_margins.includes(metric);
    const marker = stale ? "stale floor" : atBirth ? "at-birth margin" : "ok";
    rows.push(
      `| ${metric} | ${summary.floors[metric]} | ${stale || atBirth ? "⚠️" : "✅"} ${marker} |`
    );
  }
  return [
    "### Coverage Thresholds Ceiling",
    "",
    `**Status:** ${icon} ${summary.status}`,
    "",
    "| Metric | Floor | Verdict |",
    "|---|---|---|",
    ...rows,
    "",
  ].join("\n");
}
