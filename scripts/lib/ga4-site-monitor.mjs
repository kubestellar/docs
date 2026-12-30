/**
 * ga4-site-monitor.mjs (lib half)
 *
 * Pure query-shaping, aggregation and rendering helpers for the docs
 * site's GA4 property monitor (issue #8226, the script half; the
 * workflow half landed as part of the same issue's delivery, PR
 * #8229).
 *
 * Why a monitor at all: the docs site reports 22 bounded event names
 * from 33 call sites into exactly one GA4 property (G-PXWNVQ8D1T,
 * src/components/GoogleAnalytics.tsx), several carrying outcome labels
 * designed for failure reading — `marketplace_registry_load` fires
 * `outcome: "error" | "timeout"` on the catch arm of the registry
 * fetch (src/app/[locale]/marketplace/page.tsx), `marketplace_install`
 * fires `outcome: "manual_fallback"` when the one-click install
 * degrades (InstallModal.tsx), and `contact_form_submit` fires
 * `status: "error"` when the Netlify form POST rejects
 * (src/hooks/useContactForm.ts). Nothing in this repository — or
 * anywhere in the org: the console repository's four GA4 workflows all
 * read the console property and filter hostname to
 * console.kubestellar.io — ever queries the docs property back, so
 * every one of those failure signals lands unread. The gap has a
 * proven live instance: the #8223 CSP break made the marketplace
 * registry fetch fail for every normal-browser visitor, and the only
 * record of that outage is a 100% `outcome: "error"` series in a
 * property nothing reads.
 *
 * Shape: the same two-half convention the repo's other monitors use
 * (scripts/startup-failure-patrol.mjs + its lib). This module holds
 * the pure functions; the thin CLI in scripts/ga4-site-monitor.mjs
 * holds auth and process plumbing. No exporter, no metrics backend,
 * no off-box data flow beyond the GA4 Data API read the CLI performs
 * with the caller's credentials: these helpers build and reshape
 * request/response objects only, so the unit tests run with no
 * network and no credentials.
 */

/**
 * The default lookback window, in days. A daily cadence with a 1-day
 * window misses nothing that a 2-day window would catch except
 * double-counting yesterday's burst; the workflow_dispatch input lets
 * an operator widen it for backfills.
 */
export const DEFAULT_LOOKBACK_DAYS = 1;

/**
 * Minimum failure-outcome event count in the window for the monitor to
 * file. Deliberately above zero: a single visitor on a flaky connection
 * produces a legitimate lone `outcome: "error"`, and an alert per
 * isolated failure would train everyone to ignore the tracker. Ten
 * failures in a day on a site this size means a real break (the #8223
 * instance would have produced one per visitor).
 */
export const DEFAULT_FAILURE_THRESHOLD = 10;

/**
 * The three outcome-bearing events the monitor watches. Kept as data
 * (not a switch) so the test suite can pin the set and the runbook can
 * render it; an event joins the set by landing its emitter with a
 * bounded outcome label and a line here in the same change.
 *
 * Each entry names its failure outcome values — the closed set the
 * emitter's catch arm writes — so the aggregation can tell a failure
 * burst from a success burst (a `marketplace_install` spike of
 * `direct_api` outcomes is the funnel working, not an incident).
 */
export const WATCHED_EVENTS = [
  {
    eventName: "marketplace_registry_load",
    failureOutcomes: ["error", "timeout"],
    // The custom event parameter whose values the failureOutcomes set
    // names — the dimension the split report must ask for. The two
    // marketplace emitters label their arms `outcome`
    // (marketplace/page.tsx, InstallModal.tsx).
    outcomeParam: "outcome",
    // The only measurable trace of the marketplace section failing
    // wholesale for a visitor (no server-side log exists for a static
    // Netlify deploy's client-side fetches).
    failureKind: "marketplace registry load failing for visitors",
  },
  {
    eventName: "marketplace_install",
    failureOutcomes: ["manual_fallback"],
    outcomeParam: "outcome",
    // The one-click install degrading to the manual link: not a hard
    // outage (the user still has a path) but the funnel's degraded arm.
    failureKind: "one-click install falling back to the manual link",
  },
  {
    eventName: "contact_form_submit",
    failureOutcomes: ["error"],
    // The contact form's emitter labels its arms `status`
    // (src/hooks/useContactForm.ts), not `outcome` — before issue
    // #8286 the split report asked every event for
    // customEvent:outcome, so this event's split read the nonexistent
    // parameter and its failure arm could never fire no matter what
    // the property held.
    outcomeParam: "status",
    // A failed Netlify form POST: otherwise visible only in the
    // visitor's own browser console.
    failureKind: "contact form submissions failing",
  },
];

/** The event names the monitor queries, derived from WATCHED_EVENTS. */
export const WATCHED_EVENT_NAMES = WATCHED_EVENTS.map(e => e.eventName);

/**
 * ISO date (YYYY-MM-DD) `days` before `now`, in UTC. GA4 accepts date
 * ranges as property-local dates; the one-day skew at most timezone
 * boundaries is within the tolerance a failure-burst window carries
 * (the same reasoning the console collector's isoDaysAgo documents).
 */
export function isoDaysAgo(days, now = new Date()) {
  const d = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

/**
 * The runReport request body for one watched event: eventCount and
 * totalUsers by the outcome dimension, over the lookback window.
 *
 * The dimension caveat (issue #8226's "Custom-dimension caveat", the
 * console #26412 lesson): a custom event parameter is queryable as
 * `customEvent:<param>` only when the property has it registered as a
 * custom dimension — a GA4-admin UI step no repository file can
 * verify. The CLI's `query` mode therefore runs TWO reports per event
 * and this module's aggregation prefers whichever answered:
 *
 *   1. the split report (this body): dimensions eventName +
 *      customEvent:<outcomeParam>. The parameter is per event (issue
 *      #8286): each WATCHED_EVENTS entry names the parameter its own
 *      emitter writes (`outcome` for the two marketplace events,
 *      `status` for contact_form_submit), and the caller passes the
 *      spec's outcomeParam here — a query naming a parameter the
 *      emitter never writes reads the same placeholder as an
 *      unregistered dimension, permanently degrading that event's
 *      split. A registered dimension returns per-outcome rows; an
 *      unregistered one returns rows with an empty/ga:* placeholder
 *      dimension value, which `aggregateOutcomes` treats as "no split
 *      available".
 *   2. the event report (eventCountBody): eventName only, always
 *      queryable, so the monitor never fails because a dimension was
 *      never registered — it degrades to recording the event-level
 *      count (context only: an unclassified count never fires the
 *      tracker; see evaluateEvent) and says so in the record it
 *      emits.
 *
 * No hostname filter is applied: the site serves from kubestellar.io,
 * docs.kubestellar.io and the netlify.app host behind them, and the
 * emitters already gate themselves on isProductionDeploy() (main and
 * docs/* release branches only — PR-preview traffic never loads gtag),
 * so a hostname filter would need the property's full host list to
 * avoid silently dropping a mirror's failures.
 */
export function splitReportBody(
  eventName,
  {
    lookbackDays = DEFAULT_LOOKBACK_DAYS,
    now = new Date(),
    outcomeParam = "outcome",
  } = {}
) {
  return {
    dateRanges: [
      { startDate: isoDaysAgo(lookbackDays, now), endDate: "today" },
    ],
    dimensions: [
      { name: "eventName" },
      { name: `customEvent:${outcomeParam}` },
    ],
    metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
    dimensionFilter: {
      filter: { fieldName: "eventName", stringFilter: { value: eventName } },
    },
    orderBys: [{ metric: { metricName: "eventCount" }, desc: true }],
    limit: 1000,
  };
}

/**
 * The always-queryable event report: eventCount + totalUsers by
 * eventName over the window, the fallback when the outcome dimension
 * is unregistered (and the cross-check that the event itself is being
 * received at all).
 */
export function eventCountBody(
  eventName,
  { lookbackDays = DEFAULT_LOOKBACK_DAYS, now = new Date() } = {}
) {
  return {
    dateRanges: [
      { startDate: isoDaysAgo(lookbackDays, now), endDate: "today" },
    ],
    dimensions: [{ name: "eventName" }],
    metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
    dimensionFilter: {
      filter: { fieldName: "eventName", stringFilter: { value: eventName } },
    },
    limit: 100,
  };
}

/**
 * Whether a dimension value returned by the split report is a real
 * outcome label or the placeholder an unregistered dimension yields.
 * GA4 renders unregistered/absent custom-dimension values as an empty
 * string or a `(not set)`-style placeholder; both mean "no split".
 */
export function isRealOutcomeValue(value) {
  if (typeof value !== "string") return false;
  const v = value.trim();
  if (v === "") return false;
  if (v === "(not set)" || v === "(other)" || v === "(none)") return false;
  return true;
}

/**
 * Aggregate one split report's rows into per-outcome counts.
 *
 * Input: the `rows` array of a GA4 runReport response (each row
 * carries `dimensionValues` parallel to the request's `dimensions` and
 * `metricValues` parallel to its `metrics`). Returns a Map from
 * outcome label to { eventCount, totalUsers } for every row whose
 * dimension value is a real outcome, and a `splitAvailable: false`
 * reading when no row carries one — never a fabricated zero-outcome
 * clean window (the absent-measurement polarity every sibling
 * monitor's record carries: an unreadable split is `unknown`, not
 * `clean`).
 */
export function aggregateOutcomes(rows) {
  const result = new Map();
  if (!Array.isArray(rows)) {
    return { splitAvailable: false, outcomes: result };
  }
  for (const row of rows) {
    const dim = row?.dimensionValues?.[1]?.value;
    if (!isRealOutcomeValue(dim)) continue;
    const count = Number(row?.metricValues?.[0]?.value ?? 0);
    const users = Number(row?.metricValues?.[1]?.value ?? 0);
    const existing = result.get(dim) ?? { eventCount: 0, totalUsers: 0 };
    existing.eventCount += count;
    existing.totalUsers += users;
    result.set(dim, existing);
  }
  return { splitAvailable: result.size > 0, outcomes: result };
}

/**
 * The event-level total from the always-queryable report: one number,
 * the event's whole window count regardless of outcome.
 */
export function eventTotal(rows) {
  if (!Array.isArray(rows)) return 0;
  let total = 0;
  for (const row of rows) {
    total += Number(row?.metricValues?.[0]?.value ?? 0);
  }
  return total;
}

/**
 * The failure-outcome count for one watched event, from its
 * aggregation. When the split is unavailable the function returns
 * `null` (not 0): the caller records `split: "unavailable"` with the
 * event-level count as context, so an unregistered dimension
 * degrades the monitor's resolution without either fabricating a
 * clean window, silencing the event, or firing the tracker on
 * success-only volume the event count cannot classify.
 */
export function failureOutcomeCount(eventSpec, aggregation) {
  if (!aggregation.splitAvailable) return null;
  let n = 0;
  for (const outcome of eventSpec.failureOutcomes) {
    n += aggregation.outcomes.get(outcome)?.eventCount ?? 0;
  }
  return n;
}

/**
 * The per-event detection verdict.
 *
 * `detected` fires when the failure-outcome count meets the
 * threshold. The `basis` field names which count decided, so the issue
 * body and the record never let a reader mistake an event-level count
 * for a measured outcome split.
 *
 * The event-level fallback never sets `thresholdMet`. The fallback
 * exists so an unregistered customEvent:outcome dimension degrades
 * the monitor's resolution (the record says `split:
 * "unavailable"` with the raw count recorded) — but the event-level
 * count cannot tell a failure-outcome burst from a success burst: a
 * healthy site where `marketplace_install` records ten-plus
 * `direct_api` outcomes a day is the funnel working (this module's
 * own watch-list comment), and firing the detected-window tracker on
 * that volume would file a false incident every day until someone
 * closed it. The tracker fires only on a measured outcome split; the
 * unregistered-dimension state is surfaced as a degraded record, and
 * the runbook names registering the dimension as the fix.
 */
export function evaluateEvent(eventSpec, { split, eventCount }) {
  const failureCount = failureOutcomeCount(eventSpec, split);
  if (failureCount === null) {
    return {
      eventName: eventSpec.eventName,
      basis: "event_count",
      failureCount: eventCount,
      thresholdMet: false,
      split: "unavailable",
      failureKind: eventSpec.failureKind,
    };
  }
  return {
    eventName: eventSpec.eventName,
    basis: "outcome_split",
    failureCount,
    thresholdMet: failureCount >= DEFAULT_FAILURE_THRESHOLD,
    split: "available",
    failureKind: eventSpec.failureKind,
  };
}

/** The whole-window verdict over every watched event. */
export function evaluateWindow(perEvent) {
  const detected = perEvent.filter(e => e.thresholdMet);
  return {
    detected: detected.length > 0,
    detectedEvents: detected.map(e => e.eventName),
  };
}

/**
 * Render the tracker issue title. Stable across runs so the workflow's
 * dedup-by-title search finds the open tracker instead of filing a
 * duplicate (the same contract every sibling monitor's title carries).
 */
export function trackerTitle() {
  return "[GA4-Site] docs site client-side failure outcomes detected";
}

/**
 * Markdown-escape a value interpolated into the issue body. The
 * outcome labels and event names come from this repository's own
 * emitters (bounded by tests), but the escaping keeps a future
 * parameter value from breaking out of the table (the entity-table
 * rule the step_summary writers pin).
 */
export function mdEscape(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("`", "&#96;")
    .replaceAll("[", "&#91;")
    .replaceAll("]", "&#93;")
    .replaceAll("|", "\\|");
}

/**
 * Render the tracker issue body from the per-event verdicts.
 *
 * Fixed shape, bounded fields only: event names, counts, thresholds
 * and basis words from this module's own vocabulary. No URLs from the
 * API response, no user identifiers, no query text — totalUsers is
 * used only in aggregate to express the per-user density the console
 * monitors established (a burst from one user is a retry loop, not an
 * outage).
 */
export function renderTrackerBody(perEvent, { lookbackDays } = {}) {
  const lines = [];
  lines.push("## GA4 site monitor: client-side failure outcomes");
  lines.push("");
  lines.push(
    `The docs site's GA4 property recorded failure outcomes above the threshold over the last ${lookbackDays} day(s).`
  );
  lines.push("");
  lines.push("| Event | Failure outcomes | Basis | Threshold |");
  lines.push("|---|---|---|---|");
  for (const e of perEvent) {
    if (!e.thresholdMet) continue;
    lines.push(
      `| \`${mdEscape(e.eventName)}\` | ${e.failureCount} | ${mdEscape(e.basis)} | ${DEFAULT_FAILURE_THRESHOLD} |`
    );
  }
  lines.push("");
  for (const e of perEvent) {
    if (!e.thresholdMet) continue;
    lines.push(
      `- **${mdEscape(e.failureKind)}** (\`${mdEscape(e.eventName)}\`, ${e.failureCount} failures)`
    );
  }
  lines.push("");
  lines.push("### Triage");
  lines.push("");
  lines.push(
    "See [runbooks/ga4-site-monitor.md](https://github.com/kubestellar/docs/blob/main/runbooks/ga4-site-monitor.md) for the triage split (CSP/config break vs backend down vs emitter regression) and the manual fallback query."
  );
  lines.push("");
  lines.push("### Verifying recovery");
  lines.push("");
  lines.push(
    `The next clean window (zero failure outcomes over ${lookbackDays} day(s)) is the recovery condition; the monitor comments the all-clear on this issue when it observes one.`
  );
  return lines.join("\n");
}

/**
 * The all-clear comment body a clean window posts on an open tracker:
 * the close condition has a detector for its second half, the same
 * contract the patrol's clean-window-body mode holds. Does NOT close
 * the issue — ending an incident stays a human act.
 */
export function renderCleanWindowBody({ lookbackDays } = {}) {
  return [
    "## Clean window",
    "",
    `The last ${lookbackDays} day(s) recorded no failure outcomes above the threshold for any watched event.`,
    "",
    "Recovery condition met. Closing is left to a maintainer per the runbook.",
  ].join("\n");
}

/**
 * The bounded outcome record the CLI prints on every path
 * (emit-before-exit): one grep-able line carrying the window's verdict,
 * the per-event split availability and the action taken, so a skipped
 * or failing monitor run leaves a trace in the log rather than nothing.
 *
 * `statusOverride` is how the degenerate arms name themselves: a dead
 * query records status=query_error and a credentials refusal records
 * status=credentials_missing by passing the word here, NOT by
 * post-serializing string surgery on a rendered clean record (a
 * `.replace` on the serialized JSON silently no-ops on any key-order
 * or formatting change here and would read a dead query back as
 * clean — the exact polarity inversion the record exists to prevent;
 * the override composes the status before serialization, so the
 * record's polarity is this function's contract, not its formatting).
 */
export function renderSummaryRecord({
  lookbackDays,
  perEvent,
  verdict,
  action,
  statusOverride,
}) {
  const record = {
    lookback_days: String(lookbackDays),
    status: statusOverride ?? (verdict.detected ? "detected" : "clean"),
    detected_events: verdict.detectedEvents.join(","),
    action: action ?? "unknown",
    splits: perEvent.map(e => `${e.eventName}=${e.split}`).join(","),
  };
  return `GA4_SITE_MONITOR_SUMMARY: ${JSON.stringify(record)}`;
}
