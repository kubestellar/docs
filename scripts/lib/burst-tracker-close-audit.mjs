/**
 * burst-tracker-close-audit.mjs (lib half)
 *
 * Pure classification, query-shaping and rendering helpers for the
 * burst-tracker close audit: the post-hoc observer of the
 * burst-tracking issue's close condition, documented in
 * runbooks/pr-target-startup-failure.md's "Closing the loop"
 * paragraph. The thin CLI lives in
 * scripts/check-burst-tracker-closes.mjs; this module holds the logic
 * both the CLI and the tests drive, mirroring the lib-plus-thin-CLI
 * convention `startup-failure-patrol.mjs`/`lib/startup-failure-patrol.mjs`
 * (and `generate-acmm-history.mjs` before it) established.
 *
 * Why an audit at all: the tracker's close condition - "the burst
 * clears AND a patrol window reports a clean pass" - is written policy
 * (the runbook's Recovery step 3 and Escalation section, the
 * drift-pinned close-condition guard), and its violation class has
 * already fired in this repository: the patrol's own finding #7846
 * was closed one second after its half-done PR #7847 merged
 * (2026-12-09T06:18:13Z), by the relay's closing-keyword rewrite of a
 * body whose submitted line said "Refs" and no closing keyword, while
 * the workflow half had not landed. The written rule cannot observe a
 * close that arrives through a rewritten body, a Development-side
 * connection, or the association sweep; this module re-derives the
 * contract from the tracker's own timeline instead - whatever closed
 * it, a close with no clean-window all-clear on the timeline is a
 * violation. Every sibling repository that runs this patrol also runs
 * a close audit (console-kb scripts/check-burst-tracker-closes.mjs,
 * kubestellar-mcp and console-marketplace's audit-tracker-closes
 * modes, homebrew-tap's check_burst_tracker_closes.py); this is the
 * docs port of the console-kb reference.
 *
 * The patrol never closes the tracker itself (ending an incident
 * stays a human act), so the all-clear comment its `clean-window-body`
 * mode renders is the only evidence the close condition accepts from
 * a bot close; pinning the comment's heading (not a looser phrase)
 * means only the patrol's own resolution comment counts - prose
 * describing the close condition, including the reopen comments the
 * collateral closes produce, cannot satisfy it.
 *
 * The audit judges every close a tracker's history carries, not only
 * the finally-closed state: a collateral-closed tracker that a lane
 * reopens (the established remediation for the class, used on every
 * sibling's tracker) returns to `state=open` and vanishes from a
 * closed-only issue listing, taking its past closes with it (the
 * console-kb #4131 lesson: all five recorded closes on that
 * repository's tracker ended in a reopen, so a closed-only audit
 * reported zero verdicts over a live incident). The CLI therefore
 * walks an `open` listing beside the closed one and reads each
 * tracker's close-event history (`repos/{repo}/issues/{n}/events`),
 * and the classifier returns one verdict per close event - applied
 * here from day one rather than as a follow-up finding.
 *
 * No exporter, metrics backend, or off-box data flow: the callers
 * print stdout only. The query helpers build paths and argv; the
 * caller decides how to fetch them (the CLI uses `gh api`, overridable
 * for tests).
 */

/**
 * The stable title the patrol files under: the dedup key the patrol
 * workflow's "Check for existing open burst issue" step searches for.
 */
export const BURST_TRACKER_TITLE =
  "Workflow failure: pull_request_target startup_failure burst";

/**
 * The heading the tested `clean-window-body` mode renders as the first
 * line of the all-clear comment (`renderCleanWindowBody` in
 * `lib/startup-failure-patrol.mjs`). Only a comment whose body starts
 * with this heading (after leading whitespace) counts as the
 * all-clear, so prose cannot satisfy the contract.
 */
export const CLEAN_WINDOW_HEADING =
  "## Clean window: pull_request_target startup_failure burst";

/**
 * Tracker-discovery pagination, over the search endpoint (see
 * buildTrackerSearchPath for why search rather than the issue
 * listing). The search API returns up to `per_page` items per page;
 * a page-1-only read goes blind once more trackers exist than one
 * page holds, so the candidate walk is paged to its end with a loud
 * cap exactly as the sibling audits page their listings.
 */
export const SEARCH_PAGE_SIZE = 100;

/**
 * Page cap for the tracker-discovery search walk: a search still full
 * at the cap fails loudly instead of auditing a truncated read, the
 * same truncation-polarity rule the patrol's list-runs mode carries
 * (a truncated read must never read as a complete, clean audit).
 */
export const SEARCH_PAGE_CAP = 10;

/**
 * The search API's own ceiling on addressable results (documented
 * GitHub behavior: only the first 1000 search results are reachable).
 * The exact-title candidate set is orders of magnitude below it; the
 * check exists so a pathological state fails loudly rather than
 * reading as complete.
 */
export const SEARCH_TOTAL_CEILING = 1000;

/**
 * Per-tracker comment read page size. The comment volume on a burst
 * tracker is patrol- and lane-driven (the sibling repositories'
 * trackers carried 5-15 comments through their close/reopen cycles),
 * far below 100 per page. A tracker whose comment timeline exceeds
 * one page would be mis-audited (comments past page 1 unseen), so the
 * audit fails loudly on a full comment page rather than guessing.
 */
export const COMMENTS_PAGE_SIZE = 100;

/**
 * Per-tracker close-event history page size. The events endpoint
 * (`repos/{repo}/issues/{n}/events`) carries every label churn,
 * cross-reference and timeline event, not only closes (the sibling
 * reference repository's tracker held 112 events on day two of its
 * burst), so the history is paged with the same loud-cap polarity the
 * listing walk carries rather than assumed short.
 */
export const EVENTS_PAGE_SIZE = 100;

/**
 * Page cap for the close-event history walk: an events history still
 * full at the cap fails loudly instead of auditing a
 * possibly-truncated close-event read (a missed close event is a
 * missed verdict - the same truncation-polarity rule the listing
 * walk's cap carries, and the reason the history cannot be a
 * single-page read like the comments).
 */
export const EVENTS_PAGE_CAP = 20;

/**
 * Classifies one tracker close against the runbook's close contract.
 *
 * The all-clear is not time-ordered against the close: the runbook's
 * contract is that a maintainer closes *with that comment as the
 * evidence*, and an all-clear that exists on the timeline is the
 * evidence regardless of which second each event landed in (the
 * sibling rulings, kept identical so the audits cannot disagree on a
 * shared timeline). An open issue is always compliant - nothing to
 * judge yet.
 *
 * @param {Array<{body: string, created_at?: string}>} comments - the
 *        issue's comment timeline (the shape the GitHub API returns;
 *        tests supply fixtures)
 * @param {string|null} closedAt - the close timestamp, or null for an
 *        open issue
 * @param {string} [state] - the issue state ('open' or 'closed')
 * @returns {{compliant: boolean, reason: string}}
 */
export function classifyClose(comments, closedAt, state = "closed") {
  if (state !== "closed") {
    return { compliant: true, reason: "open: no close to judge" };
  }
  const hasAllClear = (comments || []).some(
    comment =>
      typeof comment.body === "string" &&
      comment.body.replace(/^\s+/, "").startsWith(CLEAN_WINDOW_HEADING)
  );
  if (hasAllClear) {
    return {
      compliant: true,
      reason: "clean-window all-clear present on the timeline",
    };
  }
  return {
    compliant: false,
    reason:
      `closed at ${closedAt || "unknown time"} with no clean-window all-clear comment on its ` +
      `timeline (the patrol's clean-window-body mode is the only evidence the close condition accepts)`,
  };
}

/**
 * Classifies every close a tracker's history carries against the
 * runbook's close contract: one verdict per close event.
 *
 * Why per close event: the finally-closed path above judges one close
 * per tracker (the listing's `closed_at`), which is correct only for
 * a tracker that was never reopened. A collateral-closed tracker that
 * a lane reopens - the established remediation for the class - carries
 * its violations in its PAST closes, and reads as `open` on every
 * other surface. Each close event is judged by the same all-clear
 * rule `classifyClose` applies: the all-clear is present-or-absent on
 * the timeline, not time-ordered against each close.
 *
 * The fallback: a finally-closed tracker whose event history returns
 * no close events (the events endpoint can lag or page oddly) is
 * still judged once, on the listing's `closed_at`, so the
 * finally-closed path's verdicts cannot silently disappear.
 *
 * @param {Array<{body: string}>} comments - the tracker's comment
 *        timeline (the all-clear evidence, shared by every close)
 * @param {Array<{event: string, created_at: string|null}>} closeEvents -
 *        the tracker's event history; only `closed` events are judged
 *        (selectCloseEvents is applied internally, so a mixed history
 *        and its filtered output both work)
 * @param {string} state - the tracker's current state ('open' or
 *        'closed')
 * @param {string|null} closedAt - the listing's close timestamp (the
 *        finally-closed fallback when closeEvents is empty)
 * @returns {Array<{closedAt: string|null, compliant: boolean, reason: string}>}
 *         one verdict per close, in event order
 */
export function classifyTrackerCloses(comments, closeEvents, state, closedAt) {
  const events = selectCloseEvents(closeEvents);
  if (events.length === 0) {
    if (state !== "closed") return [];
    const verdict = classifyClose(comments, closedAt);
    return [{ closedAt: closedAt ?? null, ...verdict }];
  }
  return events.map(closeEvent => {
    const verdict = classifyClose(comments, closeEvent.created_at);
    const reopened = state !== "closed";
    return {
      closedAt: closeEvent.created_at,
      ...verdict,
      ...(reopened
        ? {
            reason: `${verdict.reason}; the tracker was reopened (state: open)`,
          }
        : {}),
    };
  });
}

/**
 * The server-side `gh api --jq` projection for one search-results page
 * (the same projection discipline the patrol's RUNS_JQ applies to its
 * own read: only the fields the consumer reads cross the pipe, so the
 * child's stdout stays in kilobytes regardless of result size). The
 * search response wraps its items in `.items`, so the projection reads
 * that field; `total_count` and `incomplete_results` ride the same
 * read so the walk can verify completeness without a second query.
 */
export const SEARCH_JQ =
  "{total_count, incomplete_results, items: [.items[] | {number, title, closed_at, state}]}";

/**
 * The server-side `gh api --jq` projection for one tracker's comment
 * timeline: the two fields `classifyClose` reads.
 */
export const COMMENTS_JQ = "map({body, created_at})";

/**
 * The server-side `gh api --jq` projection for one page of a
 * tracker's close-event history: the two fields the close-event
 * selection reads.
 */
export const EVENTS_JQ = "map({event, created_at})";

/**
 * `maxBuffer` for the `gh api` child calls, bytes (the patrol's
 * MAX_BUFFER_BYTES value, kept identical). The projections keep real
 * pages in kilobytes, so this bound only matters for the degenerate
 * case and must stay well under the runner's memory budget.
 */
export const MAX_BUFFER_BYTES = 16 * 1024 * 1024;

/**
 * Builds the `gh api` path for one page of the tracker-discovery
 * search.
 *
 * Search rather than the `repos/{repo}/issues?state=...` listing the
 * sibling audits walk: this repository's closed listing is ~79 pages
 * of 100 (issues AND PRs, 7,919 items), within reach of the GitHub
 * REST API's 10,000-item "large dataset" threshold - past it the API
 * refuses page-based pagination outright (a 422 "Pagination with the
 * page parameter is not supported for large datasets"), while below
 * it the same oversize listing serves pages past the dataset's end as
 * EMPTY arrays rather than errors, so a listing walk here stops short
 * on reads that look exhausted without ever seeing the wall - the
 * sibling repos' listings sit at 10-42 pages, below both their caps
 * and the threshold, so their walk shape cannot be imported whole.
 * The search endpoint carries no such wall for an exact-title candidate set:
 * it returns every issue whose title matches, in BOTH states at once
 * (so the reopened-tracker walk needs no second query), ordered by
 * creation ascending for a deterministic verdict order.
 *
 * The title is quoted in the query so multi-word phrases match as a
 * phrase; `is:issue` excludes PRs (the patrol files trackers as
 * issues); `in:title` scopes the match to the title field. The
 * client-side `selectBurstTrackers` exact-equality filter remains the
 * correctness key: the search is only the candidate read, so its
 * fuzzy matching (a near-titled issue also matching the phrase)
 * affects read size, never verdicts. The query string is
 * URI-encoded with `encodeURIComponent` so the title's colons and
 * spaces cannot alter the query's structure.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {number} [page] - 1-based page number
 * @returns {string} the `gh api` path (no leading slash)
 */
export function buildTrackerSearchPath(repository, page = 1) {
  const query = `repo:${repository} is:issue in:title "${BURST_TRACKER_TITLE}"`;
  const params = [
    `q=${encodeURIComponent(query)}`,
    `per_page=${SEARCH_PAGE_SIZE}`,
    `page=${page}`,
    "sort=created",
    "order=asc",
  ];
  return `search/issues?${params.join("&")}`;
}

/**
 * Builds the `gh api` path for one tracker's comment timeline.
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {number|string} issueNumber
 * @returns {string} the `gh api` path (no leading slash)
 */
export function buildCommentsPath(repository, issueNumber) {
  return `repos/${repository}/issues/${issueNumber}/comments?per_page=${COMMENTS_PAGE_SIZE}`;
}

/**
 * Builds the `gh api` path for one page of a tracker's close-event
 * history.
 *
 * The events endpoint is the only read that carries a tracker's PAST
 * closes: `repos/{repo}/issues/{n}` and the issue listing expose only
 * the current state, so a collateral-closed-then-reopened tracker
 * reads as `open` everywhere else. The history is walked to its end
 * with the same loud-cap polarity the listing walk carries (see
 * EVENTS_PAGE_CAP).
 *
 * @param {string} repository - e.g. "kubestellar/docs"
 * @param {number|string} issueNumber
 * @param {number} [page] - 1-based page number
 * @returns {string} the `gh api` path (no leading slash)
 */
export function buildEventsPath(repository, issueNumber, page = 1) {
  return `repos/${repository}/issues/${issueNumber}/events?per_page=${EVENTS_PAGE_SIZE}&page=${page}`;
}

/**
 * Whether the tracker-discovery search walk should continue after a
 * page.
 *
 * A short page (fewer items than the page size) means the result set
 * is exhausted; a full page means another page may exist. The caller
 * enforces the page cap separately so a pathological result set fails
 * loudly rather than looping.
 *
 * @param {number} itemCount - items in the page just read
 * @returns {boolean} true when another page should be fetched
 */
export function hasMoreSearchPages(itemCount) {
  return itemCount >= SEARCH_PAGE_SIZE;
}

/**
 * The maximum page number the search walk may request before the audit
 * must fail as truncated.
 *
 * @param {number} page - the page just read (1-based)
 * @returns {boolean} true when the walk hit its cap on a full page
 */
export function searchHitPageCap(page) {
  return page >= SEARCH_PAGE_CAP;
}

/**
 * Whether a search response verifies the walk saw the whole result
 * set: `incomplete_results` false and `total_count` at or below the
 * search API's addressable ceiling. A response that cannot verify
 * completeness reads as truncated - the audit refuses it rather than
 * judging a partial discovery, the same polarity rule the walk's cap
 * carries (a truncated read must never read as a complete, clean
 * audit).
 *
 * @param {{total_count?: number, incomplete_results?: boolean}} searchMeta -
 *        the meta fields SEARCH_JQ projects from one search page
 * @returns {boolean} true when the result set is verified complete
 */
export function searchVerifiedComplete(searchMeta) {
  if (!searchMeta || typeof searchMeta !== "object") return false;
  if (searchMeta.incomplete_results !== false) return false;
  const total = searchMeta.total_count;
  if (typeof total !== "number" || !Number.isFinite(total)) return false;
  return total <= SEARCH_TOTAL_CEILING;
}

/**
 * Whether a tracker's comment-timeline read may have truncated: a page
 * that comes back full (exactly COMMENTS_PAGE_SIZE items) can hold
 * more comments past page 1, and the all-clear the classifier keys on
 * can be one of them. The audit refuses to judge a possibly-truncated
 * timeline instead of guessing - the same truncation polarity rule the
 * listing walk carries (the sibling #4118 lesson: a doc block stated
 * this guard while the code did not hold it; here the guard and its
 * test land together).
 *
 * @param {number} commentCount - items in the comment page just read
 * @returns {boolean} true when the timeline may be truncated
 */
export function commentsHitPageFull(commentCount) {
  return commentCount >= COMMENTS_PAGE_SIZE;
}

/**
 * Whether the close-event history walk should continue after a page.
 * A short page means the history is exhausted; a full page means
 * another page may exist. The caller enforces the events page cap
 * separately, the same split the listing walk uses.
 *
 * @param {number} eventCount - items in the page just read
 * @returns {boolean} true when another page should be fetched
 */
export function hasMoreEventsPages(eventCount) {
  return eventCount >= EVENTS_PAGE_SIZE;
}

/**
 * The maximum page number the close-event history walk may request
 * before the audit must fail as truncated (a missed close event is a
 * missed verdict, so a possibly-truncated history is never judged).
 *
 * @param {number} page - the page just read (1-based)
 * @returns {boolean} true when the walk hit its cap on a full page
 */
export function eventsHitPageCap(page) {
  return page >= EVENTS_PAGE_CAP;
}

/**
 * Selects the close events from a tracker's event history.
 *
 * The history carries every event kind (labeled, cross-referenced,
 * commented, ...); only `closed` events are verdicts. `reopened`
 * events are deliberately NOT returned: the reopen is the remediation,
 * not the violation, and the per-close classifier reads each close's
 * own compliance from the comment timeline, exactly as the
 * finally-closed path does.
 *
 * @param {Array<{event: string, created_at?: string}>} events - one
 *        history page's items (the shape EVENTS_JQ projects)
 * @returns {Array<{event: string, created_at: string|null}>}
 */
export function selectCloseEvents(events) {
  if (!Array.isArray(events)) return [];
  return events
    .filter(event => event && typeof event === "object")
    .filter(event => event.event === "closed")
    .map(event => ({
      event: "closed",
      created_at: event.created_at ?? null,
    }));
}

/**
 * Selects the burst trackers from one issue-listing page.
 *
 * The listing carries every issue AND PR in the walked state; the
 * exact title is the key (the same dedup key the patrol searches
 * for). Returns the tracker-shaped entries in page order.
 *
 * @param {Array<object>} issues - one listing page's items
 * @returns {Array<{number: number, closed_at: string|null, title: string, state: string}>}
 */
export function selectBurstTrackers(issues) {
  if (!Array.isArray(issues)) return [];
  return issues
    .filter(issue => issue && typeof issue === "object")
    .filter(issue => issue.title === BURST_TRACKER_TITLE)
    .map(issue => ({
      number: issue.number,
      closed_at: issue.closed_at ?? null,
      title: issue.title,
      state: issue.state ?? "closed",
    }));
}

/**
 * Builds the structured outcome record for the audit run: one bounded
 * object for the summary JSON line and the step-summary table (a clean
 * run leaves a record too, so "the audit ran and found N trackers" is
 * distinguishable from "the audit never ran").
 *
 * Historical violations are recorded facts, not gate regressions (the
 * sibling rulings, kept here): `status` is `pass` when the query
 * succeeded and every judged close is compliant, `violations` when the
 * query succeeded and at least one close broke the contract, and
 * `query_error` only when the query itself failed - a dead query must
 * never read as a clean audit.
 *
 * @param {object} options
 * @param {'pass'|'violations'|'query_error'} options.status
 * @param {number} options.trackers - trackers audited (finally closed
 *        and reopened alike)
 * @param {number} options.violations - non-compliant closes among them
 * @param {number} [options.closes] - close events judged (distinct
 *        from trackers: a reopened tracker can carry several); the
 *        finally-closed fallback counts one per finally-closed tracker
 * @returns {Record<string, string|number>}
 */
export function buildAuditSummaryRecord({
  status,
  trackers,
  violations,
  closes,
}) {
  return {
    level:
      status === "query_error"
        ? "error"
        : status === "violations"
          ? "warn"
          : "info",
    status,
    trackers: Number(trackers) || 0,
    closes: Number(closes) || 0,
    violations: Number(violations) || 0,
  };
}

/**
 * The (record key, table label) pairs the audit's step-summary table
 * renders, in table order. Lives beside the record builder (the
 * PATROL_SUMMARY_ROWS convention the patrol's summary mode uses) so
 * the record and its table cannot drift apart.
 */
export const AUDIT_SUMMARY_ROWS = [
  ["status", "Status"],
  ["trackers", "Trackers audited"],
  ["closes", "Close events judged"],
  ["violations", "Contract violations"],
];

/**
 * The classification of a measured audit outcome into the status
 * vocabulary, shared with the CLI's exit wiring.
 *
 * @param {number} violationCount - non-compliant closes found
 * @returns {'pass'|'violations'} - historical violations are the
 *         detected state, not an audit failure; only the caller's
 *         query state can produce `query_error`
 */
export function auditStatus(violationCount) {
  return violationCount > 0 ? "violations" : "pass";
}
