/**
 * Pure CI-observability record builders for scripts/update-version.js,
 * extracted so the record shape is unit-testable independently of the
 * fixture-tree subprocess tests the runner suite spawns (same pattern as
 * scripts/lib/acmm-history-summary.mjs and
 * scripts/jscpd-ratchet-helpers.mjs, in CommonJS because the runner is
 * CommonJS — update-version.js require()s this module directly, and the
 * vitest suites import it through Node's CJS/ESM interop).
 *
 * Why this exists: update-version.js is the release-automation script
 * both version workflows invoke — the daily sync
 * (.github/workflows/sync-console-release-versions.yml, ~97 of the last
 * 100 runs green, 3 outright failures) and the on-release
 * create-version-branch.yml. Its only output is free text ("✅ Updated
 * ...", "Warning: Could not find ...", "No changes needed for ..."), so
 * the facts a scraper or a maintainer triaging from the Actions list
 * needs — which of the four config surfaces changed, whether the
 * warn-and-continue arms fired, whether the run was a no-op — are
 * written nowhere a grep for a structured line can find them. The
 * runbook's "Detecting a failed sync" and "Detecting a frozen version
 * branch" sections are manual precisely because nothing distinguishes a
 * green no-op run from a green everything-updated run except reading
 * prose in the raw step log. This record closes that gap the same way
 * ACMM_HISTORY_SUMMARY, JSCPD_RATCHET_SUMMARY and DASHBOARD_LINT_SUMMARY
 * did for their gates: one bounded JSON line on every exit path, plus
 * the $GITHUB_STEP_SUMMARY table when that variable is set.
 *
 * Field discipline (same cardinality rules as the sibling summaries):
 * every field is a number, boolean, or a value from the closed status
 * vocabulary below — no project names, version strings, branch names,
 * file paths, or warning texts.
 */

/**
 * Closed status vocabulary, one value per runner outcome:
 *   - "updated": at least one config surface changed (the run did work).
 *   - "noop":    every surface already held the requested state; the run
 *                compared and wrote nothing.
 *   - "partial": some surface changed AND at least one warn-and-continue
 *                arm fired (a regex miss, a missing file). The run still
 *                exits 0 by design — the drift test and the shared-config
 *                drift gate stay the gate — but the pin/pattern the
 *                script wanted to keep in step may now be out of step,
 *                which is exactly the fact a green run must not hide.
 */
const UPDATE_VERSION_STATUSES = ["updated", "noop", "partial"];

/**
 * Build the fixed-shape CI-observability summary record for one
 * update-version.js run.
 *
 * @param {object} surfaces
 * @param {number} surfaces.dataChanged - 1 when the project's
 *   src/config/versions/data/<project>.ts was rewritten, else 0.
 * @param {number} surfaces.lookupChanged - 1 when lookup.ts
 *   (currentVersion) was rewritten, else 0.
 * @param {number} surfaces.sharedChanged - 1 when
 *   public/config/shared.json was rewritten, else 0.
 * @param {number} surfaces.driftPinChanged - 1 when the version-branch
 *   drift test's latest-pair pin was rewritten (docs#7880), else 0.
 * @param {number} surfaces.warnings - count of warn-and-continue arms
 *   that fired this run (regex misses, missing files).
 * @returns {{
 *   event: string,
 *   success: boolean,
 *   status: string,
 *   data_changed: number,
 *   lookup_changed: number,
 *   shared_changed: number,
 *   drift_pin_changed: number,
 *   warnings: number
 * }} summary — `success` mirrors the runner's exit code (a partial run
 *   still exits 0 by design: the record reports the warning count, it
 *   does not change the outcome).
 */
function buildSummaryRecord({
  dataChanged,
  lookupChanged,
  sharedChanged,
  driftPinChanged,
  warnings,
}) {
  const changedAny =
    dataChanged + lookupChanged + sharedChanged + driftPinChanged > 0;
  return {
    event: "update_version_summary",
    success: true,
    // A warned run is never a clean no-op: the warn-and-continue arms
    // firing means the run wanted to keep something in step and could
    // not, which is exactly the fact a green run must not hide (the
    // absent-measurement polarity the patrol-summary record carries).
    status: warnings > 0 ? "partial" : changedAny ? "updated" : "noop",
    data_changed: dataChanged,
    lookup_changed: lookupChanged,
    shared_changed: sharedChanged,
    drift_pin_changed: driftPinChanged,
    warnings,
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the summary record; the runner only
 * decides whether to call it based on env presence (and a failed append
 * must never fail the script — the summary is observability, never a
 * gate).
 *
 * @param {ReturnType<typeof buildSummaryRecord>} summary
 * @returns {string} markdown
 */
function renderSummaryMarkdown(summary) {
  const status =
    summary.status === "updated"
      ? "✅ updated"
      : summary.status === "noop"
        ? "∅ noop"
        : "⚠️ partial";
  const note =
    summary.status === "partial"
      ? "\nSome config surface changed but a warn-and-continue arm fired; a pin or pattern the script keeps in step may now be out of step. Check the step log's `Warning:` lines and the runbook's \"Detecting a failed sync\" section.\n"
      : "";
  return [
    "### Version Config Update",
    "",
    `**Status:** ${status}`,
    "",
    "| Data file | Lookup | shared.json | Drift-test pin | Warnings |",
    "|---|---|---|---|---|",
    `| ${summary.data_changed ? "✏️" : "—"} | ${summary.lookup_changed ? "✏️" : "—"} | ${summary.shared_changed ? "✏️" : "—"} | ${summary.drift_pin_changed ? "✏️" : "—"} | ${summary.warnings} |`,
    "",
    note,
  ].join("\n");
}

module.exports = {
  UPDATE_VERSION_STATUSES,
  buildSummaryRecord,
  renderSummaryMarkdown,
};
