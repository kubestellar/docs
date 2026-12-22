/**
 * Pure CI-observability record builders for
 * scripts/check-mcp-mirror-drift.mjs, extracted so the record shape is
 * unit-testable independently of the runner's network fetch and
 * filesystem walk (same pattern as scripts/lib/acmm-history-summary.mjs
 * and scripts/jscpd-ratchet-helpers.mjs).
 *
 * Why this exists: the weekly mirror drift gate (.github/workflows/
 * check-mcp-mirror-drift.yml, Monday 04:30 UTC) is this repository's
 * only scheduled content gate with no structured record. Its whole
 * verdict - 27 mirror pages compared against upstream, how many
 * drifted, how many fetches failed, how many unlisted banners - lives
 * in free-text DRIFT/ERROR/UNLISTED lines on stderr and one "OK: all
 * 27 ... match" line on stdout (run 50729203200, the gate's newest
 * scheduled run at filing). The failure vocabulary the runbook teaches
 * is excellent prose, but the sibling record conventions the repo's
 * other gates carry (CI_OBSERVABILITY lines in the Internal Links job,
 * DASHBOARD_LINT_SUMMARY, JSCPD_RATCHET_SUMMARY, PRETTIER_RATCHET_SUMMARY,
 * ACMM_HISTORY_SUMMARY) all exist so a run's measured outcome is
 * grep-able as one bounded line without opening the raw step log.
 *
 * The sharpest need is the blind-gate class the runbook already
 * documents: a raw.githubusercontent.com outage produces exit 1 with
 * zero DRIFT findings - the same red X as real drift - and a
 * fetch-layer regression that checked nothing (an empty MIRROR_TABLE,
 * a walk that returns no banners) would otherwise be indistinguishable
 * from a healthy all-27-in-sync run. checked=0 with drifted=0 is the
 * checked-nothing signal; the record makes it a grep instead of an
 * inference.
 *
 * Field discipline (the same cardinality rules every sibling record
 * carries): every field is a number, boolean, or a value from the
 * closed status vocabulary below - no page names, drift diffs, or
 * error strings, which are unbounded and stay on the stderr lines.
 */

/**
 * Closed status vocabulary, one value per runner outcome, mirroring the
 * runbook's failure-vocabulary classes (runbooks/mcp-mirror-drift-gate.md,
 * "The expected state is red"):
 *   - "in_sync":     every listed page matched upstream; exit 0.
 *   - "drift":       at least one DRIFT finding; the mirrors went
 *                    stale. The stale-mirror class.
 *   - "blind":       at least one ERROR (a fetch or read failed) with
 *                    no DRIFT findings - the watching stopped. Kept
 *                    disjoint from "drift" so a blind gate is
 *                    distinguishable at a glance, per the runbook's
 *                    ERROR-vs-DRIFT distinction.
 *   - "unlisted":    at least one UNLISTED banner page (no ERROR, no
 *                    DRIFT) - the gate is out of date with the tree.
 * When more than one class is present, DRIFT outranks ERROR which
 * outranks UNLISTED, because that is the response order the runbook's
 * triage teaches (content first, fetch second, table third).
 */
export const MIRROR_DRIFT_STATUSES = [
  "in_sync",
  "drift",
  "blind",
  "unlisted",
];

/**
 * Build the fixed-shape CI-observability summary record for one gate
 * run.
 *
 * @param {object} counts
 * @param {number} counts.checked - size of MIRROR_TABLE, the pages the
 *   run attempted to compare.
 * @param {number} counts.drifted - pages whose comparison found drift.
 * @param {number} counts.errors - pages whose compare or fetch failed
 *   (the ERROR lines).
 * @param {number} counts.unlisted - banner-carrying pages missing from
 *   MIRROR_TABLE (the UNLISTED lines).
 * @returns {{
 *   event: string,
 *   success: boolean,
 *   status: string,
 *   checked: number,
 *   drifted: number,
 *   errors: number,
 *   unlisted: number
 * }} summary - `success` mirrors the exit code (false iff any of the
 * three finding lists is non-empty). The record reports the outcome; it
 * never changes it.
 */
export function buildSummaryRecord({
  checked,
  drifted,
  errors,
  unlisted,
}) {
  const status =
    drifted > 0
      ? "drift"
      : errors > 0
        ? "blind"
        : unlisted > 0
          ? "unlisted"
          : "in_sync";
  return {
    event: "mirror_drift_summary",
    success: drifted === 0 && errors === 0 && unlisted === 0,
    status,
    checked,
    drifted,
    errors,
    unlisted,
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the summary record; the runner only
 * decides whether to call it based on env presence, and a failed append
 * never fails the gate (the runner wraps it in try/catch - the
 * observability-never-a-gate shape every sibling emitter carries).
 *
 * @param {ReturnType<typeof buildSummaryRecord>} summary
 * @returns {string} markdown
 */
export function renderSummaryMarkdown(summary) {
  const icon =
    summary.success ? "✅" : summary.status === "blind" ? "🙈" : "❌";
  return [
    "### kubestellar-mcp Mirror Drift",
    "",
    `**Status:** ${icon} ${summary.status}`,
    "",
    "| Checked | Drifted | Errors | Unlisted |",
    "| --- | --- | --- | --- |",
    `| ${summary.checked} | ${summary.drifted} | ${summary.errors} | ${summary.unlisted} |`,
    "",
  ].join("\n");
}

/**
 * Emit the gate's whole CI-observability record: the bounded
 * MIRROR_DRIFT_SUMMARY line on stdout plus the best-effort
 * $GITHUB_STEP_SUMMARY table append. Called by the runner on every
 * exit path, ahead of process.exit, so a failing run still leaves its
 * record behind (the record-first contract).
 *
 * @param {{ checked: number, drifted: number, errors: number, unlisted: number }} counts
 * @param {(path: string, text: string) => void} appendFile - the
 *   fs.appendFileSync-shaped writer (injected so tests can capture or
 *   break it).
 * @param {string | undefined} stepSummaryPath -
 *   process.env.GITHUB_STEP_SUMMARY by default; falsy skips the append.
 * @param {(line: string) => void} [log] - the console.log-shaped writer
 *   (injected so tests can capture it).
 * @returns {string} the MIRROR_DRIFT_SUMMARY line that was logged
 */
export function emitMirrorDriftObservability(
  counts,
  appendFile,
  stepSummaryPath = process.env.GITHUB_STEP_SUMMARY,
  log = console.log
) {
  const record = buildSummaryRecord(counts);
  const line = `MIRROR_DRIFT_SUMMARY ${JSON.stringify(record)}`;
  log(line);
  if (!stepSummaryPath) return line;
  try {
    appendFile(stepSummaryPath, renderSummaryMarkdown(record));
  } catch {
    // Observability, never a gate: a read-only $GITHUB_STEP_SUMMARY in
    // a fork run must not turn a passing drift check red.
  }
  return line;
}
