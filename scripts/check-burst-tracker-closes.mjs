#!/usr/bin/env node
/**
 * check-burst-tracker-closes.mjs
 *
 * CLI entry point for the burst-tracker close audit: the post-hoc
 * observer of the burst-tracking issue's close condition
 * (runbooks/pr-target-startup-failure.md's "Closing the loop"
 * paragraph). The pure half lives in
 * scripts/lib/burst-tracker-close-audit.mjs; this file holds the
 * process plumbing, mirroring scripts/startup-failure-patrol.mjs's
 * shape for the patrol workflow. Ported from the console-kb reference
 * implementation (scripts/check-burst-tracker-closes.mjs there, the
 * homebrew-tap Python original's lineage) to this repository's Node
 * layout (issue #7869).
 *
 * Modes:
 *   node scripts/check-burst-tracker-closes.mjs --audit <owner/name>
 *     Live mode: discovers every burst tracker via the exact-title
 *     search (both states in one query, walked to its end with a loud
 *     page cap and the search's own completeness verification, so a
 *     truncated read can never read as a clean audit - search rather
 *     than the issue listing because this repository's closed listing
 *     sits at the GitHub REST API's 10,000-item page-pagination wall,
 *     and below it the oversize listing reads as exhausted on empty
 *     pages, so a listing walk stops short without ever seeing an
 *     error), reads each
 *     tracker's comment timeline and close-event history, and prints
 *     one verdict line per close event:
 *     `burst-tracker close audit: #<n> closed <at>: OK|VIOLATION - <reason>`.
 *     Both states matter because a collateral-closed tracker that a
 *     lane reopens (the established remediation for the class) carries
 *     its past closes as violations a closed-only read cannot see (all
 *     of the sibling reference repository's recorded closes ended in a
 *     reopen, so a closed-only audit reported zero verdicts over a
 *     live incident). Prints `no ... tracker issues found` when no
 *     tracker matches. Historical violations are reported and exit 0
 *     (recorded facts, not gate regressions); only a failed query
 *     exits 1, so a dead query can never read as a clean audit. Emits
 *     the `burst-tracker-close-audit-summary` structured record plus
 *     the $GITHUB_STEP_SUMMARY table on every path.
 *   node scripts/check-burst-tracker-closes.mjs --selftest
 *     Prints the pure classification verdicts for built-in fixtures
 *     (no network), so the contract is checkable in one command from
 *     anywhere.
 *
 * Required env vars:
 *   REPOSITORY      - e.g. "kubestellar/docs" (only when no --audit
 *                     argument names the repository)
 * Optional:
 *   GH              - override the gh binary (used by tests)
 *
 * Exit status: 0 on a successful audit (clean or with historical
 * violations), 1 on a failed query (a dead query must never read as a
 * clean audit), 2 on a usage error (no mode given).
 *
 * Stdout-only structured output: no exporter, metrics backend, or
 * off-box data flow is added. The query uses `gh api` with the same
 * read-only REST shape the patrol's dedup path uses.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import {
  BURST_TRACKER_TITLE,
  classifyClose,
  classifyTrackerCloses,
  buildTrackerSearchPath,
  buildCommentsPath,
  buildEventsPath,
  hasMoreSearchPages,
  searchHitPageCap,
  searchVerifiedComplete,
  commentsHitPageFull,
  hasMoreEventsPages,
  eventsHitPageCap,
  selectCloseEvents,
  selectBurstTrackers,
  buildAuditSummaryRecord,
  auditStatus,
  AUDIT_SUMMARY_ROWS,
  SEARCH_PAGE_CAP,
  SEARCH_PAGE_SIZE,
  SEARCH_TOTAL_CEILING,
  COMMENTS_PAGE_SIZE,
  EVENTS_PAGE_SIZE,
  EVENTS_PAGE_CAP,
  SEARCH_JQ,
  COMMENTS_JQ,
  EVENTS_JQ,
  MAX_BUFFER_BYTES,
} from "./lib/burst-tracker-close-audit.mjs";

/**
 * Runs one read-only `gh api` query and parses its JSON output.
 *
 * Raises on a non-zero exit so the audit can fail loudly on a dead
 * query instead of reporting an empty (clean) result - the same
 * polarity rule the patrol's list-runs mode carries. The query is
 * projected server-side (`--jq`): only the fields the audit consumes
 * cross the pipe, so each page stays in kilobytes regardless of
 * listing size; `maxBuffer` covers the degenerate projected case.
 *
 * @param {string} ghBin - the gh binary to run
 * @param {string} path - the `gh api` path (no leading slash)
 * @param {string} jq - the server-side projection for this query
 * @returns {Array<object>} the parsed JSON array
 */
function ghApi(ghBin, path, jq) {
  const out = execFileSync(ghBin, ["api", path, "--jq", jq], {
    encoding: "utf8",
    maxBuffer: MAX_BUFFER_BYTES,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const text = out.trim();
  if (text === "") return [];
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : [parsed];
}

/**
 * Discovers every burst tracker in the repository via the exact-title
 * search, walking the result set to its end.
 *
 * Why search rather than the state-filtered issue listing the sibling
 * audits walk: this repository's closed listing is ~79 pages of 100
 * (7,919 issues and PRs), close enough to the GitHub REST API's
 * 10,000-item "large dataset" threshold (a 422 "Pagination with the
 * page parameter is not supported for large datasets" once the dataset
 * passes it; below it, pages past the dataset's end return empty
 * arrays, not errors) that a listing walk here cannot be trusted to
 * reach the end it must reach to be complete: the oversize listing
 * reads as exhausted on empty pages long before any error, so the walk
 * stops short without ever seeing the wall. The search endpoint
 * carries no such wall for an exact-title candidate set, returns BOTH
 * states in one query (so the reopened-tracker half of the contract
 * needs no second walk), and verifies its own completeness through
 * the `incomplete_results` flag and `total_count` (checked against
 * the search API's 1000-result addressability ceiling). The walk
 * pages until a short page and fails loudly at the page cap on a full
 * page, the same truncation-polarity rule the sibling audits' listing
 * walks carry; the client-side exact-title filter (selectBurstTrackers)
 * remains the correctness key, so the search's fuzzy matching affects
 * read size, never verdicts.
 *
 * @param {string} ghBin
 * @param {string} repository
 * @returns {Array<{number: number, closed_at: string|null, title: string, state: string}>}
 *         the trackers in search order (creation ascending), deduped
 *         by number (a tracker whose state flips between pages can
 *         surface twice)
 */
function listTrackers(ghBin, repository) {
  const trackers = [];
  const seen = new Set();
  let searchMeta = null;
  for (let page = 1; page <= SEARCH_PAGE_CAP; page += 1) {
    const response = ghApi(
      ghBin,
      buildTrackerSearchPath(repository, page),
      SEARCH_JQ
    );
    // SEARCH_JQ projects {total_count, incomplete_results, items};
    // ghApi returns a one-element array for a single-object response.
    const payload =
      Array.isArray(response) && response.length === 1 && response[0].items
        ? response[0]
        : response;
    if (
      !payload ||
      typeof payload !== "object" ||
      !Array.isArray(payload.items)
    ) {
      throw new Error(
        `tracker search for ${repository} returned an unparseable shape at page ${page} ` +
          `(got ${JSON.stringify(response).slice(0, 120)}); refusing to audit a malformed read`
      );
    }
    searchMeta = payload;
    for (const tracker of selectBurstTrackers(payload.items)) {
      if (!seen.has(tracker.number)) {
        seen.add(tracker.number);
        trackers.push(tracker);
      }
    }
    if (!hasMoreSearchPages(payload.items.length)) break;
    if (searchHitPageCap(page)) {
      throw new Error(
        `tracker search for ${repository} still full at page ${page} ` +
          `(> ${(SEARCH_PAGE_CAP - 1) * SEARCH_PAGE_SIZE} items); refusing to audit a truncated read`
      );
    }
  }
  // The search's own completeness verification: `incomplete_results`
  // false and a total under the API's addressability ceiling. A result
  // set that cannot verify complete reads as truncated - never judged.
  if (!searchVerifiedComplete(searchMeta)) {
    throw new Error(
      `tracker search for ${repository} cannot verify completeness ` +
        `(meta ${JSON.stringify(searchMeta)}); refusing to audit a possibly truncated discovery`
    );
  }
  return trackers;
}

/**
 * Reads one tracker's close-event history to its end.
 *
 * The events endpoint is the only read that carries a tracker's PAST
 * closes (the issue object and the listing expose only the current
 * state), so the reopened-tracker audit keys on it. The walk pages
 * until a short page and fails loudly at the events page cap on a
 * full page - a missed close event is a missed verdict, so a
 * possibly-truncated history is never judged (the same polarity the
 * listing walk and the comment-page guard carry).
 *
 * @param {string} ghBin
 * @param {string} repository
 * @param {number|string} issueNumber
 * @returns {Array<{event: string, created_at: string|null}>} the
 *         tracker's close events, in history order
 */
function listCloseEvents(ghBin, repository, issueNumber) {
  const closeEvents = [];
  for (let page = 1; page <= EVENTS_PAGE_CAP; page += 1) {
    const batch = ghApi(
      ghBin,
      buildEventsPath(repository, issueNumber, page),
      EVENTS_JQ
    );
    closeEvents.push(...selectCloseEvents(batch));
    if (!hasMoreEventsPages(batch.length)) break;
    if (eventsHitPageCap(page)) {
      throw new Error(
        `close-event history for #${issueNumber} still full at page ${page} ` +
          `(> ${(EVENTS_PAGE_CAP - 1) * EVENTS_PAGE_SIZE} events); refusing to audit a possibly truncated read`
      );
    }
  }
  return closeEvents;
}

/**
 * Audits one repository's burst trackers: every close each tracker's
 * history carries, finally closed or reopened. Network reads only;
 * nothing is written.
 *
 * @param {string} ghBin
 * @param {string} repository
 * @returns {{trackers: number, verdicts: Array<{number: number, closed_at: string|null, compliant: boolean, reason: string}>}}
 *         the tracker count audited (for the summary record) and one
 *         verdict per close event (or per finally-closed tracker when
 *         no close events are readable), in tracker then event order
 */
function auditRepository(ghBin, repository) {
  const trackers = listTrackers(ghBin, repository);
  const verdicts = [];
  for (const tracker of trackers) {
    const comments = ghApi(
      ghBin,
      buildCommentsPath(repository, tracker.number),
      COMMENTS_JQ
    );
    // The full-page guard the lib's COMMENTS_PAGE_SIZE contract states:
    // a page that came back full may be page 1 of a longer timeline,
    // and the all-clear the classification keys on can sit past it. A
    // possibly-truncated timeline is never judged - the same polarity
    // rule the listing walk's cap carries, applied to the one read
    // that walks no further.
    if (commentsHitPageFull(comments.length)) {
      throw new Error(
        `comment timeline for #${tracker.number} possibly truncated: ` +
          `the page returned exactly ${COMMENTS_PAGE_SIZE} comments, so the ` +
          `timeline may hold more past page 1 and the all-clear can be among ` +
          `them; walk the timeline by hand (or raise COMMENTS_PAGE_SIZE) ` +
          `before judging this close`
      );
    }
    const closeEvents = listCloseEvents(ghBin, repository, tracker.number);
    const trackerVerdicts = classifyTrackerCloses(
      comments.map(c => ({ body: c.body ?? "", created_at: c.created_at })),
      closeEvents,
      tracker.state,
      tracker.closed_at
    );
    for (const verdict of trackerVerdicts) {
      verdicts.push({
        number: tracker.number,
        closed_at: verdict.closedAt,
        ...verdict,
      });
    }
  }
  return { trackers: trackers.length, verdicts };
}

/**
 * Renders the step-summary table for the audit (the same markdown the
 * patrol's summary mode appends to $GITHUB_STEP_SUMMARY).
 *
 * @param {Array<[string, string|number]>} rows - (label, value) pairs
 * @returns {string} the markdown block, newline-terminated
 */
function renderStepSummaryTable(rows) {
  const lines = [
    "### Burst Tracker Close Audit",
    "",
    "| Metric | Value |",
    "|--------|-------|",
  ];
  for (const [label, value] of rows) {
    lines.push(`| ${label} | ${value} |`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * CLI entry, exported for in-process testing (the runCli convention of
 * the sibling gate scripts: v8 does not attribute subprocess coverage
 * back to the parent, so the exit-code wiring CI depends on is driven
 * through this seam instead of a spawn).
 *
 * Returns a POSIX exit code instead of calling process.exit.
 */
export function runCli({
  argv = process.argv.slice(2),
  env = process.env,
  stdout = process.stdout,
  stderr = process.stderr,
  appendFile = appendFileSync,
  ghBin: ghBinOverride,
  audit = auditRepository,
} = {}) {
  const ghBin = ghBinOverride || env.GH || "gh";
  const mode = argv[0];
  if (mode === "--selftest") {
    // Two fixtures, one per judgeable shape: a finally-closed
    // tracker's close (no all-clear: violation), and a reopened
    // tracker's two past closes (the shape the closed-only walk
    // hides).
    const closedFixture = [
      { body: "classification comment", created_at: "2026-12-09T06:05:00Z" },
      { body: "claim comment", created_at: "2026-12-09T06:10:00Z" },
    ];
    const verdict = classifyClose(closedFixture, "2026-12-09T06:18:13Z");
    stdout.write(
      `burst-tracker close audit selftest: compliant=${verdict.compliant} (${verdict.reason})\n`
    );
    const reopenedFixture = [
      {
        body: "## Workflow failure: pull_request_target startup_failure burst\n\n(run table)",
        created_at: "2026-12-08T08:00:00Z",
      },
      {
        body: "Reopened: the close condition is unmet.",
        created_at: "2026-12-08T19:00:00Z",
      },
    ];
    const reopenedVerdicts = classifyTrackerCloses(
      reopenedFixture,
      [
        { event: "closed", created_at: "2026-12-08T14:07:19Z" },
        { event: "closed", created_at: "2026-12-08T20:21:38Z" },
      ],
      "open",
      null
    );
    stdout.write(
      `burst-tracker close audit selftest: reopened tracker closes=${reopenedVerdicts.length} ` +
        `violations=${reopenedVerdicts.filter(v => !v.compliant).length} ` +
        `(${reopenedVerdicts[0]?.reason ?? "no verdict"})\n`
    );
    return 0;
  }
  if (mode !== "--audit") {
    stderr.write(
      `check-burst-tracker-closes.mjs: expected --audit <owner/name> or --selftest (got ${JSON.stringify(mode ?? "")})\n`
    );
    return 2;
  }
  const repository = argv[1] || env.REPOSITORY;
  if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    stderr.write(
      `check-burst-tracker-closes.mjs: --audit needs an owner/name repository (got ${JSON.stringify(repository ?? "")})\n`
    );
    return 2;
  }

  let verdicts;
  let trackersAudited;
  try {
    const auditResult = audit(ghBin, repository);
    verdicts = auditResult.verdicts;
    trackersAudited = auditResult.trackers;
  } catch (err) {
    // A dead query must fail the audit, never read as a clean one.
    // The record is emitted first (level error, status query_error,
    // unknown-shaped counts) so the failure stays grep-able, then the
    // exit status carries it.
    stdout.write(
      `${JSON.stringify({ event: "burst-tracker-close-audit-summary", level: "error", status: "query_error", trackers: 0, closes: 0, violations: 0 })}\n`
    );
    if (env.GITHUB_STEP_SUMMARY) {
      appendFile(
        env.GITHUB_STEP_SUMMARY,
        renderStepSummaryTable(
          AUDIT_SUMMARY_ROWS.map(([key, label]) => [
            label,
            key === "status" ? "query_error" : "unknown",
          ])
        )
      );
    }
    stderr.write(`burst-tracker close audit: query failed: ${err.message}\n`);
    return 1;
  }

  if (verdicts.length === 0) {
    stdout.write(
      `burst-tracker close audit: no ${BURST_TRACKER_TITLE} issues found\n`
    );
  }
  let violations = 0;
  for (const verdict of verdicts) {
    const marker = verdict.compliant ? "OK" : "VIOLATION";
    if (!verdict.compliant) violations += 1;
    stdout.write(
      `burst-tracker close audit: #${verdict.number} closed ${verdict.closed_at}: ${marker} - ${verdict.reason}\n`
    );
  }

  // Structured record + step-summary table on every path: a clean run
  // leaves "0 trackers" in the summary, so "the audit ran" is
  // distinguishable from "the audit never ran".
  const record = buildAuditSummaryRecord({
    status: auditStatus(violations),
    trackers: trackersAudited,
    closes: verdicts.length,
    violations,
  });
  stdout.write(
    `${JSON.stringify({ event: "burst-tracker-close-audit-summary", ...record })}\n`
  );
  if (env.GITHUB_STEP_SUMMARY) {
    appendFile(
      env.GITHUB_STEP_SUMMARY,
      renderStepSummaryTable(
        AUDIT_SUMMARY_ROWS.map(([key, label]) => [label, record[key]])
      )
    );
  }
  return 0;
}

// Run runCli() only when invoked as a script; skip on import so the
// behavior tests can exercise the wiring without spawning a process.
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  process.exit(runCli());
}
