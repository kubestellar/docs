/**
 * Shared CI-observability emitter for the content-gate scripts the
 * Internal Links workflow runs after its namesake link check:
 * check-news-twins.mjs and check-content-twins.mjs (issue #8044's
 * twins half).
 *
 * Why shared: both gates answer the same question (do the byte-identical
 * twin routes still hold?) over different pair lists, run in the same CI
 * job, and previously left the same nothing behind - a green run's only
 * output was a free-text "OK: N twin pairs identical." line on stdout and
 * a red run's only aggregate was a stderr heading. The Internal Links job
 * is the repo's content gate batch: its first step (check-links) has
 * emitted a bounded CI_OBSERVABILITY line since #6801, its second
 * (check-mdx-compile) emits a $GITHUB_STEP_SUMMARY table, and the two
 * twins steps were the only ones with no structured record at all. One
 * emitter keeps the two gates' records the same shape so a grep across
 * the job log reads every step's outcome the same way.
 *
 * Field discipline (the same cardinality rule every sibling record
 * carries): the check name is a fixed literal per gate, the status is the
 * closed pass|fail vocabulary, and the counts are numbers - never pair
 * names, file paths, or drift diffs, which are unbounded.
 */

/**
 * Emit one bounded CI_OBSERVABILITY line on stdout and, when
 * $GITHUB_STEP_SUMMARY names a real path, append a short Markdown table.
 *
 * The stdout line is the record: a step-summary append failure (a
 * read-only filesystem in a fork run) must never fail the gate - the
 * summary is observability, never a gate.
 *
 * @param {object} args
 * @param {string} args.check - the fixed check name in the record
 *   ("news-twins" or "content-twins").
 * @param {number} args.pairs - the number of twin pairs the gate compared.
 * @param {number} args.drifts - the number of drifted pairs found.
 * @returns {string} the CI_OBSERVABILITY line that was logged (returned so
 *   tests can assert the contract without spying on stdout).
 */
export function reportTwinsObservability(
  log = console.log,
  { check, pairs, drifts }
) {
  const status = drifts > 0 ? "fail" : "pass";
  const line = `CI_OBSERVABILITY check=${check} pairs=${pairs} drifts=${drifts} status=${status}`;
  log(line);
  return line;
}

/**
 * Render the Markdown block appended to $GITHUB_STEP_SUMMARY.
 * Deterministic pure function of the record's legs; the caller only
 * decides whether to append it (and a failed append never fails the
 * gate).
 *
 * @param {{ check: string, pairs: number, drifts: number }} args
 * @returns {string} markdown
 */
export function renderTwinsSummaryMarkdown({ check, pairs, drifts }) {
  const icon = drifts > 0 ? "❌" : "✅";
  const label =
    check === "news-twins" ? "News twin drift" : "Content twin drift";
  return [
    `## ${label}`,
    "",
    "| Pairs checked | Drifted | Status |",
    "| --- | --- | --- |",
    `| ${pairs} | ${drifts} | ${icon} ${drifts > 0 ? "fail" : "pass"} |`,
    "",
  ].join("\n");
}

/**
 * Emit a twins gate's whole CI-observability record: the bounded stdout
 * line plus the best-effort $GITHUB_STEP_SUMMARY table append. Both
 * twins mains call this one function so their emission preambles cannot
 * drift apart into two near-identical copies (the jscpd ratchet caught
 * exactly that shape on this module's first cut).
 *
 * @param {{ check: string, pairs: number, drifts: number }} legs
 * @param {(path: string, text: string) => void} appendFile - the
 *   fs.appendFileSync-shaped writer (injected so tests can capture it).
 */
export function emitTwinsObservability(
  legs,
  appendFile,
  stepSummaryPath = process.env.GITHUB_STEP_SUMMARY,
  log = console.log
) {
  reportTwinsObservability(log, legs);
  if (!stepSummaryPath) return;
  try {
    appendFile(stepSummaryPath, renderTwinsSummaryMarkdown(legs));
  } catch {
    // Observability, never a gate: a read-only $GITHUB_STEP_SUMMARY in a
    // fork run must not turn a passing drift check red.
  }
}
