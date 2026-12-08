/**
 * Pure decision logic extracted from scripts/jscpd-ratchet.mjs so the
 * ratchet's pass/fail/notice branches can be unit-tested independently of
 * the jscpd subprocess call and filesystem I/O in the runner.
 *
 * See scripts/jscpd-ratchet-helpers.test.mjs for the contract this function
 * must uphold.
 */

/**
 * Decide the ratchet outcome for a given clone count against the committed
 * baseline.
 *
 * @param {number} clones - clone count from the jscpd report just produced.
 * @param {number} baselineClones - "clones" value from jscpd-baseline.json.
 * @returns {{ ok: boolean, logLines: string[], errorLine: string | null }}
 *   ok: false means the CLI should exit non-zero (duplication grew).
 *   logLines: messages to print via console.log, in order.
 *   errorLine: an "::error::..." line to print via console.error, or null
 *     when the ratchet passes.
 */
export function evaluateRatchet(clones, baselineClones) {
  const logLines = [
    `\njscpd ratchet: ${clones} clone(s) found, baseline ${baselineClones}`,
  ];

  if (clones > baselineClones) {
    return {
      ok: false,
      logLines,
      errorLine: `::error::Duplication increased: ${clones} clones > baseline ${baselineClones}. Remove the new duplication (see clones above).`,
    };
  }

  if (clones < baselineClones) {
    logLines.push(
      `::notice::Duplication decreased; lower "clones" in jscpd-baseline.json to ${clones} in this PR to ratchet.`
    );
  }

  return { ok: true, logLines, errorLine: null };
}

/**
 * Build the fixed-shape CI-observability summary record for the ratchet
 * run, mirroring buildSummaryRecord() in lib/acmm-history-summary.mjs: one
 * bounded JSON line to stdout plus a short Markdown block appended to
 * $GITHUB_STEP_SUMMARY by the runner, so a duplication-check CI run has
 * a machine-readable verdict and a Summary-tab table instead of only
 * free-text log lines. Every field is a number or boolean — no file
 * paths, clone locations, or other unbounded strings.
 *
 * @param {number} clones - clone count from the jscpd report just produced.
 * @param {number} baselineClones - "clones" value from jscpd-baseline.json.
 * @param {{ ok: boolean, errorLine: string | null }} result - the
 *   evaluateRatchet() outcome for those counts.
 * @returns {{ event: string, success: boolean, clones: number, baseline: number, status: string }}
 */
export function buildSummaryRecord(clones, baselineClones, result) {
  return {
    event: "jscpd_ratchet_summary",
    success: result.ok,
    clones,
    baseline: baselineClones,
    // "pass" | "regression" | "ratchet_down" — the three evaluateRatchet
    // outcomes, kept disjoint from success so a ratchet-down notice is
    // distinguishable from a plain pass at a glance.
    status: !result.ok
      ? "regression"
      : clones < baselineClones
        ? "ratchet_down"
        : "pass",
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the summary record; the runner only
 * decides whether to call it based on env presence.
 *
 * @param {{ success: boolean, clones: number, baseline: number, status: string }} summary
 *   Summary produced by buildSummaryRecord().
 * @returns {string} markdown
 */
export function renderSummaryMarkdown(summary) {
  const status = summary.success ? "✅ pass" : "❌ regression";
  return [
    "### JSCPD Duplication Ratchet",
    "",
    `**Status:** ${status} (${summary.status})`,
    "",
    "| Clones | Baseline | Status |",
    "|---|---|---|",
    `| ${summary.clones} | ${summary.baseline} | ${summary.status} |`,
    "",
  ].join("\n");
}
