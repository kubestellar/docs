/**
 * Pure decision logic for scripts/prettier-ratchet.mjs (issue #8039),
 * extracted so the ratchet's pass/fail/notice branches can be
 * unit-tested independently of the prettier subprocess and filesystem
 * I/O in the runner - the same shape as jscpd-ratchet-helpers.mjs.
 *
 * The ratchet holds the line on the committed prettier-baseline.json:
 * existing unformatted files never fail the gate (339 non-vendor files
 * at landing, the backlog the Netlify migration left when it deleted
 * the last workflow that ran format:check); a PR that adds a new
 * unformatted file fails, and a PR that formats files shrinks the
 * baseline in the same PR. This is the accepted kubestellar/console
 * #25922 ruling's shape (new-file-only gofmt ratchet, merged PR #25925)
 * ported to this repository's Prettier surface.
 */

/**
 * Decide the ratchet outcome for a set of unformatted files against the
 * committed baseline list.
 *
 * @param {string[]} unformatted - file paths prettier reported as
 *   unformatted, sorted.
 * @param {string[]} baseline - the "files" array from
 *   prettier-baseline.json, sorted.
 * @returns {{ ok: boolean, newFiles: string[], removedFiles: string[], logLines: string[], errorLine: string | null }}
 *   ok: false means the CLI must exit non-zero (files regressed).
 *   newFiles: unformatted paths absent from the baseline (the failure).
 *   removedFiles: baseline paths now formatted (the ratchet-down set).
 */
export function evaluateRatchet(unformatted, baseline) {
  const unformattedSet = new Set(unformatted);
  const baselineSet = new Set(baseline);
  const newFiles = unformatted.filter(f => !baselineSet.has(f));
  const removedFiles = baseline.filter(f => !unformattedSet.has(f));

  const logLines = [
    `\nprettier ratchet: ${unformatted.length} unformatted file(s) found, baseline ${baseline.length}`,
  ];

  if (newFiles.length > 0) {
    logLines.push(`  new unformatted file(s): ${newFiles.join(", ")}`);
    return {
      ok: false,
      newFiles,
      removedFiles,
      logLines,
      errorLine: `::error::Formatting regressed: ${newFiles.length} new unformatted file(s) (${newFiles.join(", ")}). Run 'npx prettier --write <file>' on them, or add formatted files only.`,
    };
  }

  if (removedFiles.length > 0) {
    logLines.push(
      `::notice::Formatting improved: ${removedFiles.length} baseline file(s) now formatted - regenerate prettier-baseline.json in this PR to ratchet down.`
    );
  }

  return { ok: true, newFiles, removedFiles, logLines, errorLine: null };
}

/**
 * Build the fixed-shape CI-observability summary record, mirroring
 * buildSummaryRecord() in jscpd-ratchet-helpers.mjs: one bounded JSON
 * line to stdout plus a Markdown block appended to
 * $GITHUB_STEP_SUMMARY. The file lists stay OUT of the record (they
 * are unbounded and live in the log lines); only counts and the
 * verdict shape travel.
 *
 * @param {number} unformattedCount
 * @param {number} baselineCount
 * @param {{ ok: boolean }} result - the evaluateRatchet() outcome.
 * @returns {{ event: string, success: boolean, unformatted: number, baseline: number, status: string }}
 */
export function buildSummaryRecord(unformattedCount, baselineCount, result) {
  return {
    event: "prettier_ratchet_summary",
    success: result.ok,
    unformatted: unformattedCount,
    baseline: baselineCount,
    // "pass" | "regression" | "ratchet_down" - the three evaluateRatchet
    // outcomes, disjoint from success so a ratchet-down notice is
    // distinguishable from a plain pass.
    status: !result.ok
      ? "regression"
      : unformattedCount < baselineCount
        ? "ratchet_down"
        : "pass",
  };
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the summary record.
 *
 * @param {{ event: string, success: boolean, unformatted: number, baseline: number, status: string }} record
 * @returns {string}
 */
export function renderSummaryMarkdown(record) {
  const lines = [
    "### Prettier Ratchet",
    "",
    "| Field | Value |",
    "|---|---|",
    `| Unformatted files | ${record.unformatted} |`,
    `| Baseline | ${record.baseline} |`,
    `| Status | ${record.status} |`,
    "",
  ];
  return lines.join("\n");
}

/**
 * Parse prettier's `--check` output into the sorted list of unformatted
 * file paths. Prettier prints one `[warn] <path>` line per unformatted
 * file (and a trailing "Code style issues found..." summary line the
 * filter drops). Extracted so the parse is unit-testable.
 *
 * ANSI-robustness: the runner spawns prettier with `--no-color` (see
 * runPrettierCheck), but the parse also strips ANSI escapes before
 * matching, because prettier 3.x force-enables color when the CI env
 * var is truthy (internal/legacy-cli.mjs, isStderrColorSupported =
 * ... || Boolean(env.CI)) - GitHub Actions sets CI=true on every
 * runner, so a runner that ever loses the flag still receives
 * `[\x1b[33mwarn\x1b[39m] <path>` lines (prettier's logger colors the
 * word inside the brackets: `"[" + colors.yellow("warn") + "] "`)
 * rather than plain `[warn] <path>` ones. Without the strip, that
 * shape matched nothing and the ratchet read ZERO unformatted files -
 * failing open on every CI run while green - the exact dropped-gate
 * shape (issue #8039) the ratchet exists to prevent.
 *
 * @param {string} output - combined stdout/stderr of the check run.
 * @returns {string[]} sorted file paths.
 */
export function parseUnformattedFiles(output) {
  const files = [];
  for (const rawLine of output.split("\n")) {
    // Strip SGR escapes (incl. the picocolors yellow/reset pair) so a
    // colored "[warn]" prefix matches the plain shape.
    const line = rawLine.replace(/\x1b\[[0-9;]*m/g, "");
    const match = line.match(/^\[warn\] (.+)$/);
    if (match && !line.includes("Code style issues found")) {
      files.push(match[1].trim());
    }
  }
  return files.sort();
}
