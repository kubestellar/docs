/**
 * Pure CI-observability record builders for
 * scripts/generate-acmm-history.mjs, extracted so the record shape is
 * unit-testable independently of the scan-API network calls the runner
 * makes (same pattern as scripts/jscpd-ratchet-helpers.mjs and
 * scripts/check-leaderboard-regression-helpers.mjs).
 *
 * Why this exists: the generator's scan loop carries a failed scan
 * forward as the repo's last-known score and still exits 0, commits, and
 * pushes — by design (a transient scan-API outage must not wipe the
 * leaderboard's trend history). But a *permanent* outage is
 * indistinguishable from a healthy run everywhere except one free-text
 * line ("Done: 289 scanned, 287 failed (carried forward)") in the raw
 * step log. Between the 2026-06-03 data point and 2026-12-06, every
 * scheduled run looked exactly like that: the console scan API rejected
 * every non-kubestellar repo (403 "Repository not allowed") and 287 of
 * 289 tracked repos' trend data froze, while the workflow stayed green,
 * the `if: failure()` issue step never fired, and the leaderboard page
 * kept saying "Last scanned: <today>". The record below makes the
 * disarm greppable at a glance instead of requiring the raw log.
 *
 * Field discipline (same cardinality rules as the sibling summaries):
 * every field is a number, boolean, or a value from the closed
 * status vocabulary below — no repo names, error strings, or paths.
 */

/**
 * Closed status vocabulary, one value per runner outcome:
 *   - "scanned":   today's data point was appended (or backfilled) with
 *                  fresh scan results.
 *   - "degraded":  today's data point was appended, but more than
 *                  MAX_CARRY_FORWARD_FRAC of tracked repos carried
 *                  forward a failed scan — the run completed its
 *                  mechanical job (hence exit 0) but the trend data is
 *                  largely stale. This is the green-but-disarmed world.
 *   - "noop":      today was already recorded with detectedIds; the run
 *                  compared nothing and wrote nothing.
 */
export const ACMM_HISTORY_STATUSES = ["scanned", "degraded", "noop"];

/**
 * Fraction of tracked repos allowed to carry forward a failed scan
 * before the run is recorded as "degraded". A scan-API hiccup affecting
 * a few repos is normal noise; one that fails the majority is the
 * sustained-disarm shape this record exists to expose.
 */
export const MAX_CARRY_FORWARD_FRAC = 0.5;

/**
 * Build the fixed-shape CI-observability summary record for one
 * generator run.
 *
 * @param {object} counts
 * @param {number} counts.tracked - size of the tracked-repo list.
 * @param {number} counts.scanned - repos the loop actually iterated over
 *   this run (equals `tracked` on every path that reaches a scan).
 * @param {number} counts.failed - repos whose scan failed and whose
 *   score was carried forward from the previous data point.
 * @param {boolean} counts.isNoOp - true when the run exited early
 *   because today was already recorded with detectedIds.
 * @returns {{
 *   event: string,
 *   success: boolean,
 *   status: string,
 *   tracked: number,
 *   scanned: number,
 *   failed: number,
 *   carried_pct: number
 * }} summary — `success` stays true for a degraded run (the exit code
 * and the carry-forward behavior are unchanged; the record reports the
 * decision, it does not change it), and `carried_pct` rounds to one
 * decimal so the record stays stable across log scrapers.
 */
export function buildSummaryRecord({ tracked, scanned, failed, isNoOp }) {
  const carriedPct =
    tracked > 0 ? Math.round((failed / tracked) * 1000) / 10 : 0;
  const degraded = tracked > 0 && failed / tracked > MAX_CARRY_FORWARD_FRAC;
  return {
    event: "acmm_history_summary",
    // A no-op run mechanically succeeded; its status makes the
    // "checked nothing" world explicit rather than inferrable.
    success: true,
    status: isNoOp ? "noop" : degraded ? "degraded" : "scanned",
    tracked,
    scanned,
    failed,
    carried_pct: carriedPct,
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the summary record; the runner only
 * decides whether to call it based on env presence.
 *
 * @param {ReturnType<typeof buildSummaryRecord>} summary
 * @returns {string} markdown
 */
export function renderSummaryMarkdown(summary) {
  const status = summary.status === "degraded" ? "⚠️ degraded" : summary.status === "noop" ? "∅ noop" : "✅ scanned";
  const note =
    summary.status === "degraded"
      ? "\nMost tracked repos carried forward a failed scan; trend data is stale. See the runbook's green-but-disarmed section.\n"
      : "";
  return [
    "### ACMM History Generation",
    "",
    `**Status:** ${status}`,
    "",
    "| Tracked | Scanned | Carried forward | Carried % |",
    "|---|---|---|---|",
    `| ${summary.tracked} | ${summary.scanned} | ${summary.failed} | ${summary.carried_pct}% |`,
    "",
    note,
  ].join("\n");
}
