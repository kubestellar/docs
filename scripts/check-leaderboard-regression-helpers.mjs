/**
 * Pure CI-observability record helpers extracted from
 * scripts/check-leaderboard-regression.mjs so the summary shape can be
 * unit-tested independently of the git/filesystem I/O in the runner.
 *
 * The guard exits 0 in four different worlds (pass, forced, no previous
 * snapshot in git HEAD, scoring-year rollover) and only grepping free
 * text told them apart; three of the four mean the guard compared
 * nothing. These helpers give every exit path one bounded
 * LEADERBOARD_REGRESSION_SUMMARY {...} JSON line on stdout plus a short
 * Markdown block for $GITHUB_STEP_SUMMARY — the same convention as
 * scripts/jscpd-ratchet-helpers.mjs (see
 * scripts/check-leaderboard-regression-helpers.test.mjs for the
 * contract). Every field is a number or boolean — no logins, paths, or
 * error text — so the record stays bounded regardless of failure content.
 */

/**
 * The closed status vocabulary: one value per exit path the runner
 * already takes, kept disjoint from `success` so a skip is
 * distinguishable from a pass at a glance.
 *
 *   pass          — sentinels were compared; no regression exceeded the
 *                   threshold (exit 0).
 *   regression    — at least one top-N sentinel dropped more than the
 *                   threshold (exit 1).
 *   forced        — LEADERBOARD_FORCE=1 bypassed the check (exit 0).
 *   no_previous   — `git show HEAD:...leaderboard.json` produced no
 *                   parseable previous snapshot, so nothing was compared
 *                   (exit 0). Correct exactly once on a fresh checkout;
 *                   every other occurrence means the guard is disarmed
 *                   by an environment problem.
 *   year_rollover — the scoring year_start changed (Jan-1 rollover);
 *                   nothing was compared (exit 0).
 *   error         — the newly generated leaderboard.json could not be
 *                   read/parsed (exit 1).
 */
export const SUMMARY_STATUSES = [
  "pass",
  "regression",
  "forced",
  "no_previous",
  "year_rollover",
  "error",
];

/**
 * Build the fixed-shape summary record for one run of the guard.
 *
 * @param {string} status - one of SUMMARY_STATUSES.
 * @param {object} [counts] - { checked, regressions } sentinel counts.
 * @param {number} [counts.checked] - how many top-N sentinels were
 *   actually compared (0 in every skip path).
 * @param {number} [counts.regressions] - how many sentinels exceeded the
 *   drop threshold (non-zero only on status "regression").
 * @returns {{ event: string, success: boolean, status: string, checked: number, regressions: number }}
 */
export function buildSummaryRecord(status, counts = {}) {
  const checked = counts.checked ?? 0;
  const regressions = counts.regressions ?? 0;
  return {
    event: "leaderboard_regression_summary",
    // Only "pass" is a checked-and-clean green: every skip reports
    // success=false so a disarmed guard never reads as a defended one in
    // the log line. The exit code is unchanged (skips stay exit 0) —
    // `success` describes whether the guard actually defended anything,
    // not the process outcome.
    success: status === "pass",
    status,
    checked,
    regressions,
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the summary record; the runner only
 * decides whether to call it based on env presence.
 *
 * @param {{ status: string, success: boolean, checked: number, regressions: number }} summary
 *   Summary produced by buildSummaryRecord().
 * @returns {string} markdown
 */
export function renderSummaryMarkdown(summary) {
  const icon = summary.status === "pass" ? "✅" : "❌";
  return [
    "### Leaderboard Regression Guard",
    "",
    `**Status:** ${icon} ${summary.status}`,
    "",
    "| Status | Sentinels checked | Regressions |",
    "|---|---|---|",
    `| ${summary.status} | ${summary.checked} | ${summary.regressions} |`,
    "",
  ].join("\n");
}
