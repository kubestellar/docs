/**
 * Shared CI-observability emitter for the content-gate scripts the
 * Internal Links workflow runs after its namesake link check:
 * check-news-twins.mjs, check-content-twins.mjs, check-news-index.mjs
 * and check-nav-reachability.mjs (issue #8044's twins half; issue
 * #8082's fifth and sixth gates).
 *
 * Why shared: the twins gates answer the same question (do the
 * byte-identical twin routes still hold?) over different pair lists,
 * and the two #8070-wired gates (news-index completeness,
 * nav-reachability) answer listing questions with the same record
 * shape, all in the same CI job, and previously left the same nothing
 * behind - a green run's only output was a free-text "OK:" line on
 * stdout and a red run's only aggregate was a stderr heading. The
 * Internal Links job is the repo's content gate batch: its first step
 * (check-links) has emitted a bounded CI_OBSERVABILITY line since
 * #6801, its second (check-mdx-compile) emits a $GITHUB_STEP_SUMMARY
 * table, and until #8082 the twins steps and the two #8070-wired steps
 * were the only ones with no structured record at all. One emitter
 * keeps the gates' records the same shape so a grep across the job log
 * reads every step's outcome the same way.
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

/**
 * Emit the news-index gate's bounded CI_OBSERVABILITY line (issue #8082,
 * the fifth of the job's six gates to gain a record). The legs are the
 * gate's own measured counts: articles in docs/content/news the gate
 * compared against the index, and how many of them were unlisted.
 *
 * Same contract as the twins line: the stdout line is the record, the
 * counts are numbers only (never article names), and the status is the
 * closed pass|fail vocabulary.
 *
 * @param {object} args
 * @param {(line: string) => void} [args.log] - the console.log-shaped
 *   writer (injected so tests can capture it).
 * @param {number} args.articles - the number of articles the gate checked.
 * @param {number} args.unlisted - the number of unlisted articles found.
 * @returns {string} the CI_OBSERVABILITY line that was logged.
 */
export function reportNewsIndexObservability(
  log = console.log,
  { articles, unlisted }
) {
  const status = unlisted > 0 ? "fail" : "pass";
  const line = `CI_OBSERVABILITY check=news-index articles=${articles} unlisted=${unlisted} status=${status}`;
  log(line);
  return line;
}

/**
 * Render the news-index gate's $GITHUB_STEP_SUMMARY table. Deterministic
 * pure function of the record's legs.
 *
 * @param {{ articles: number, unlisted: number }} args
 * @returns {string} markdown
 */
export function renderNewsIndexSummaryMarkdown({ articles, unlisted }) {
  const icon = unlisted > 0 ? "❌" : "✅";
  return [
    "## News Index Completeness",
    "",
    "| Articles checked | Unlisted | Status |",
    "| --- | --- | --- |",
    `| ${articles} | ${unlisted} | ${icon} ${unlisted > 0 ? "fail" : "pass"} |`,
    "",
  ].join("\n");
}

/**
 * Emit the news-index gate's whole CI-observability record: the bounded
 * stdout line plus the best-effort $GITHUB_STEP_SUMMARY table append.
 *
 * @param {{ articles: number, unlisted: number }} legs
 * @param {(path: string, text: string) => void} appendFile - the
 *   fs.appendFileSync-shaped writer (injected so tests can capture it).
 */
export function emitNewsIndexObservability(
  legs,
  appendFile,
  stepSummaryPath = process.env.GITHUB_STEP_SUMMARY,
  log = console.log
) {
  reportNewsIndexObservability(log, legs);
  if (!stepSummaryPath) return;
  try {
    appendFile(stepSummaryPath, renderNewsIndexSummaryMarkdown(legs));
  } catch {
    // Observability, never a gate: a read-only $GITHUB_STEP_SUMMARY in a
    // fork run must not turn a passing completeness check red.
  }
}

/**
 * Emit the nav-reachability gate's bounded CI_OBSERVABILITY line (issue
 * #8082, the sixth of the job's six gates to gain a record). The legs
 * are the gate's own measured counts: content files the sweep walked,
 * allowlist entries it recognized, and pages it found unreachable.
 *
 * Same contract as the twins line: the stdout line is the record, the
 * counts are numbers only (never page paths), and the status is the
 * closed pass|fail vocabulary.
 *
 * @param {object} args
 * @param {(line: string) => void} [args.log] - the console.log-shaped
 *   writer (injected so tests can capture it).
 * @param {number} args.files - the number of content files walked.
 * @param {number} args.allowlist - the number of allowlist entries.
 * @param {number} args.unreachable - the number of unreachable pages found.
 * @returns {string} the CI_OBSERVABILITY line that was logged.
 */
export function reportNavReachabilityObservability(
  log = console.log,
  { files, allowlist, unreachable }
) {
  const status = unreachable > 0 ? "fail" : "pass";
  const line = `CI_OBSERVABILITY check=nav-reachability files=${files} allowlist=${allowlist} unreachable=${unreachable} status=${status}`;
  log(line);
  return line;
}

/**
 * Render the nav-reachability gate's $GITHUB_STEP_SUMMARY table.
 * Deterministic pure function of the record's legs.
 *
 * @param {{ files: number, allowlist: number, unreachable: number }} args
 * @returns {string} markdown
 */
export function renderNavReachabilitySummaryMarkdown({
  files,
  allowlist,
  unreachable,
}) {
  const icon = unreachable > 0 ? "❌" : "✅";
  return [
    "## Nav Reachability",
    "",
    "| Files walked | Allowlist | Unreachable | Status |",
    "| --- | --- | --- | --- |",
    `| ${files} | ${allowlist} | ${unreachable} | ${icon} ${unreachable > 0 ? "fail" : "pass"} |`,
    "",
  ].join("\n");
}

/**
 * Emit the nav-reachability gate's whole CI-observability record: the
 * bounded stdout line plus the best-effort $GITHUB_STEP_SUMMARY table
 * append.
 *
 * @param {{ files: number, allowlist: number, unreachable: number }} legs
 * @param {(path: string, text: string) => void} appendFile - the
 *   fs.appendFileSync-shaped writer (injected so tests can capture it).
 */
export function emitNavReachabilityObservability(
  legs,
  appendFile,
  stepSummaryPath = process.env.GITHUB_STEP_SUMMARY,
  log = console.log
) {
  reportNavReachabilityObservability(log, legs);
  if (!stepSummaryPath) return;
  try {
    appendFile(stepSummaryPath, renderNavReachabilitySummaryMarkdown(legs));
  } catch {
    // Observability, never a gate: a read-only $GITHUB_STEP_SUMMARY in a
    // fork run must not turn a passing reachability check red.
  }
}
