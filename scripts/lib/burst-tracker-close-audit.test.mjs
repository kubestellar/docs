/**
 * Unit tests for scripts/lib/burst-tracker-close-audit.mjs and the
 * thin CLI in scripts/check-burst-tracker-closes.mjs — the burst
 * tracker close audit (issue #7869), the post-hoc observer of the
 * burst-tracking issue's close condition.
 *
 * Why the audit exists here: the collateral-close class already fired
 * in this repository — the patrol's own finding #7846 was closed one
 * second after its half-done PR #7847 merged (2026-12-09T06:18:13Z)
 * by the relay's closing-keyword rewrite of a body whose submitted
 * line said "Refs" and no closing keyword. The written
 * Refs-not-Closes rule cannot observe a close that arrives through a
 * rewritten body, a Development-side connection, or the association
 * sweep; the audit re-derives the contract from the tracker's own
 * timeline instead. What a regression here would hide: the all-clear
 * classification key (the exact CLEAN_WINDOW_HEADING the
 * clean-window-body mode renders), the per-close-event verdicts on a
 * reopened tracker (the closed-only blind spot), the search-based
 * discovery's completeness verification, the truncation refusals
 * (search page cap, events page cap, full comment page), and the
 * dead-query exit contract (a dead query must never read as a clean
 * audit).
 *
 * The same audit shape runs in every sibling repository (console-kb's
 * scripts/check-burst-tracker-closes.mjs, kubestellar-mcp's and
 * console-marketplace's audit-tracker-closes modes, homebrew-tap's
 * check_burst_tracker_closes.py); this suite pins this repository's
 * port, including its one deliberate adaptation: tracker discovery
 * goes through the exact-title search (both states in one query)
 * rather than the state-filtered issue listing, because this
 * repository's closed listing is ~79 pages of 100 (7,919 items),
 * within reach of the GitHub REST API's 10,000-item "large dataset"
 * threshold, past which the API refuses page-based pagination
 * outright - and below which an oversize listing reads as exhausted
 * on empty pages, so a listing walk stops short without an error.
 *
 * Runner: Vitest, alongside every other scripts/lib suite. The CLI is
 * exercised in-process through the runCli seam (an injectable gh
 * binary and captured stdout, the same fixture discipline the patrol
 * suite established) and as a spawned child for the wiring-level
 * cases.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BURST_TRACKER_TITLE,
  CLEAN_WINDOW_HEADING,
  SEARCH_PAGE_SIZE,
  SEARCH_PAGE_CAP,
  SEARCH_TOTAL_CEILING,
  COMMENTS_PAGE_SIZE,
  EVENTS_PAGE_SIZE,
  EVENTS_PAGE_CAP,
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
  SEARCH_JQ,
  COMMENTS_JQ,
  EVENTS_JQ,
} from "./burst-tracker-close-audit.mjs";
import { runCli } from "../check-burst-tracker-closes.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const CLI = join(REPO_ROOT, "scripts", "check-burst-tracker-closes.mjs");

/** Captures writes into a string (the runCli seam's stdout/stderr). */
function capture() {
  const chunks = [];
  return {
    write: s => chunks.push(String(s)),
    text: () => chunks.join(""),
  };
}

/**
 * Writes a Node gh stub serving scripted `gh api` calls, keyed by
 * path substring in call order (the first matching route wins): a
 * string payload answers every matching call, an array payload
 * answers the matching calls in sequence (the paged-walk fixture
 * shape), and null answers with a failure. The patrol suite's
 * fixture discipline, in the Node-script form the kb audit suite
 * uses (no shell-quoting hazards in the JSON payloads).
 *
 * @param {string} dir - the tmpdir for the stub
 * @param {Array<[string, string|Array<string>|null]>} routes -
 *        (needle, payload) pairs, matched against the joined argv
 * @returns {string} the gh binary path
 */
function writeGhStub(dir, routes) {
  const ghPath = join(dir, "gh.mjs");
  // The array-shaped route answers by the requested page number (the
  // `page=N` query param of the gh api path): each gh api call is a
  // fresh process, so sequential answers cannot key on process state.
  // Page 1 (or a call with no page param) answers payload[0], page N
  // answers payload[N-1]; a missing answer for the requested page is
  // a stub error, not an empty result.
  const script = [
    "#!/usr/bin/env node",
    `const routes = ${JSON.stringify(routes)}`,
    'const argv = process.argv.slice(2).join(" ")',
    "for (const [needle, payload] of routes) {",
    "  if (argv.includes(needle)) {",
    '    if (payload === null) { console.error("gh api: Not Found"); process.exit(1) }',
    "    if (Array.isArray(payload)) {",
    "      const pageParam = argv.split('&').find(p => p.startsWith('page='))",
    "      const n = pageParam ? Number(pageParam.slice(5)) : 1",
    "      const answer = payload[n - 1]",
    "      if (answer === undefined) { console.error('gh api: no scripted page ' + n + ' for: ' + argv); process.exit(1) }",
    "      if (answer === null) { console.error('gh api: Not Found'); process.exit(1) }",
    "      process.stdout.write(answer)",
    "      process.exit(0)",
    "    }",
    "    process.stdout.write(payload)",
    "    process.exit(0)",
    "  }",
    "}",
    'console.error("gh api: no scripted route matched: " + argv)',
    "process.exit(1)",
  ].join("\n");
  writeFileSync(ghPath, script);
  const shim = join(dir, "gh");
  writeFileSync(shim, `#!/bin/sh\nexec ${process.execPath} "${ghPath}" "$@"\n`);
  chmodSync(shim, 0o755);
  return shim;
}

/** A search-response payload with the SEARCH_JQ projection applied. */
function searchPayload(
  items,
  { total = items.length, incomplete = false } = {}
) {
  return JSON.stringify({
    total_count: total,
    incomplete_results: incomplete,
    items,
  });
}

/** A tracker-shaped search item. */
function trackerItem(number, state, closedAt) {
  return {
    number,
    title: BURST_TRACKER_TITLE,
    state,
    closed_at: closedAt ?? null,
  };
}

/**
 * One audit-fixture route set: the search discovery plus the
 * per-tracker comment and close-event reads for a single tracker.
 * The repeated fixture shape across the CLI cases (the jscpd
 * ratchet guards scripts/ duplication; the route arrays were 4
 * internal clones before this extraction).
 *
 * @param {object} tracker - a trackerItem(...)-shaped item
 * @param {Array<{body: string, created_at?: string}>} comments - the
 *        tracker's comment timeline fixture
 * @param {Array<{event: string, created_at?: string}>} events - the
 *        tracker's event-history fixture
 * @returns {Array<[string, string]>} the writeGhStub routes
 */
function singleTrackerRoutes(tracker, comments, events) {
  return [
    ["search/issues", searchPayload([tracker])],
    [`issues/${tracker.number}/comments`, JSON.stringify(comments)],
    [`issues/${tracker.number}/events`, JSON.stringify(events)],
  ];
}

/** The #7846 collateral-close fixture: comments, no all-clear. */
const NO_ALL_CLEAR_COMMENTS = [
  { body: "classification comment", created_at: "2026-12-09T06:05:00Z" },
  { body: "claim comment", created_at: "2026-12-09T06:10:00Z" },
];

/** A single close-event fixture at the given timestamp. */
const closeEventAt = at => [{ event: "closed", created_at: at }];

/** Non-tracker filler items for a full search page. */
function fillerItems(count, state) {
  return Array.from({ length: count }, (_, i) => ({
    number: 9000 + i,
    title: "filler",
    closed_at: state === "closed" ? "2026-12-01T00:00:00Z" : null,
    state,
  }));
}

/** Runs the CLI against a stub gh and returns (code, stdout, stderr). */
function auditWithRoutes(dir, routes, env = {}) {
  const gh = writeGhStub(dir, routes);
  const out = capture();
  const err = capture();
  const code = runCli({
    argv: ["--audit", "kubestellar/docs"],
    env,
    stdout: out,
    stderr: err,
    ghBin: gh,
  });
  return { code, out, err };
}

/**
 * Spawns the CLI as a real child process against a stub gh built from
 * the routes, returning the spawn result (the end-to-end wiring the
 * runCli seam cannot see: process.exit, the shebang, the import
 * guard). Owns its tmpdir; the caller must not clean up.
 *
 * @param {Array<[string, string|Array<string>|null]>} routes
 * @returns {ReturnType<typeof spawnSync>}
 */
function spawnCliWithRoutes(routes) {
  const dir = mkdtempSync(join(tmpdir(), "audit-spawn-"));
  try {
    const gh = writeGhStub(dir, routes);
    return spawnSync("node", [CLI, "--audit", "kubestellar/docs"], {
      encoding: "utf8",
      env: { ...process.env, GH: gh },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── 1. Constants and classification ───────────────────────────────────────

describe("constants and classification", () => {
  it("pins the tracker title to the patrol's dedup key", () => {
    expect(BURST_TRACKER_TITLE).toBe(
      "Workflow failure: pull_request_target startup_failure burst"
    );
  });

  it("pins the all-clear heading to the clean-window-body mode's first line", () => {
    // The cross-mode pin: the heading the audit accepts must appear
    // verbatim in the patrol lib's renderer (read from the file, not
    // restated here, so the two cannot drift).
    const patrolLibText = readFileSync(
      join(__dirname, "startup-failure-patrol.mjs"),
      "utf8"
    );
    expect(patrolLibText).toContain(`'${CLEAN_WINDOW_HEADING}'`);
  });

  it("keeps the walk constants at the sibling-mirrored values", () => {
    expect(SEARCH_PAGE_SIZE).toBe(100);
    expect(SEARCH_PAGE_CAP).toBe(10);
    expect(COMMENTS_PAGE_SIZE).toBe(100);
    expect(EVENTS_PAGE_SIZE).toBe(100);
    expect(EVENTS_PAGE_CAP).toBe(20);
    expect(SEARCH_TOTAL_CEILING).toBe(1000);
  });

  it("a collateral-closed tracker with no all-clear is a violation", () => {
    // The #7846 shape: comments present (classification, claim), no
    // all-clear, closed one second after the half-done PR merged.
    const verdict = classifyClose(
      [
        { body: "classification comment", created_at: "2026-12-09T06:05:00Z" },
        { body: "claim comment", created_at: "2026-12-09T06:10:00Z" },
      ],
      "2026-12-09T06:18:13Z"
    );
    expect(verdict.compliant).toBe(false);
    expect(verdict.reason).toContain("no clean-window all-clear");
  });

  it("a close with the patrol's all-clear on the timeline is compliant", () => {
    const verdict = classifyClose(
      [
        { body: "burst comment", created_at: "2026-12-10T08:20:00Z" },
        {
          body:
            CLEAN_WINDOW_HEADING + "\n\nThe scheduled patrol found zero runs.",
          created_at: "2026-12-11T08:20:00Z",
        },
      ],
      "2026-12-11T09:00:00Z"
    );
    expect(verdict.compliant).toBe(true);
    expect(verdict.reason).toContain("all-clear present");
  });

  it("the all-clear counts regardless of which second it landed in", () => {
    // The contract is "closed with that comment as the evidence"; the
    // all-clear is present-or-absent, not time-ordered against the
    // close (the sibling ruling, kept identical).
    const verdict = classifyClose(
      [
        {
          body: CLEAN_WINDOW_HEADING + "\n\ndetail",
          created_at: "2026-12-11T08:20:00Z",
        },
      ],
      "2026-12-11T09:00:00Z"
    );
    expect(verdict.compliant).toBe(true);
  });

  it("an open tracker is not judged", () => {
    const verdict = classifyClose(
      [{ body: "burst comment", created_at: "2026-12-10T08:20:00Z" }],
      null,
      "open"
    );
    expect(verdict.compliant).toBe(true);
    expect(verdict.reason).toBe("open: no close to judge");
  });

  it("prose describing the close condition does not count as the all-clear", () => {
    // The shape every collateral close's reopen comment took.
    const verdict = classifyClose(
      [
        {
          body: "The tracker stays open until the burst clears and a patrol window reports a clean pass; this close is premature, reopening.",
          created_at: "2026-12-09T07:00:00Z",
        },
      ],
      "2026-12-09T06:18:13Z"
    );
    expect(verdict.compliant).toBe(false);
  });

  it("an all-clear heading after leading whitespace still counts", () => {
    const verdict = classifyClose(
      [
        {
          body: "  \n" + CLEAN_WINDOW_HEADING + "\n\ndetail",
          created_at: "2026-12-11T08:20:00Z",
        },
      ],
      "2026-12-11T09:00:00Z"
    );
    expect(verdict.compliant).toBe(true);
  });

  it("a heading embedded mid-comment does not count", () => {
    const verdict = classifyClose(
      [
        {
          body: "Some preamble text " + CLEAN_WINDOW_HEADING + " trailing text",
          created_at: "2026-12-11T08:20:00Z",
        },
      ],
      "2026-12-11T09:00:00Z"
    );
    expect(verdict.compliant).toBe(false);
  });

  it("an empty timeline closed is a violation with an honest unknown-time read", () => {
    const verdict = classifyClose([], null);
    expect(verdict.compliant).toBe(false);
    expect(verdict.reason).toContain("unknown time");
  });

  it("tolerates a null comments array without crashing", () => {
    expect(() => classifyClose(null, "2026-12-09T06:18:13Z")).not.toThrow();
    expect(classifyClose(null, "2026-12-09T06:18:13Z").compliant).toBe(false);
  });
});

// ── 2. Per-close-event classification (the reopened-tracker contract) ─────

describe("classifyTrackerCloses", () => {
  const comments = [
    { body: "burst comment", created_at: "2026-12-08T08:00:00Z" },
    {
      body: "Reopened: the close condition is unmet.",
      created_at: "2026-12-08T19:00:00Z",
    },
  ];

  it("returns one verdict per close event on a reopened tracker", () => {
    const verdicts = classifyTrackerCloses(
      comments,
      [
        { event: "closed", created_at: "2026-12-08T14:07:19Z" },
        { event: "reopened", created_at: "2026-12-08T15:00:00Z" },
        { event: "closed", created_at: "2026-12-08T20:21:38Z" },
      ],
      "open",
      null
    );
    expect(verdicts.length).toBe(2);
    expect(verdicts[0].closedAt).toBe("2026-12-08T14:07:19Z");
    expect(verdicts[1].closedAt).toBe("2026-12-08T20:21:38Z");
    expect(verdicts.every(v => !v.compliant)).toBe(true);
  });

  it("notes the reopen in each violation reason on an open tracker", () => {
    const verdicts = classifyTrackerCloses(
      comments,
      [{ event: "closed", created_at: "2026-12-08T14:07:19Z" }],
      "open",
      null
    );
    expect(verdicts[0].reason).toContain("the tracker was reopened");
  });

  it("an open tracker with no close events is not judged", () => {
    const verdicts = classifyTrackerCloses(comments, [], "open", null);
    expect(verdicts).toEqual([]);
  });

  it("a compliant reopen cycle (all-clear then close then reopen) is OK", () => {
    const verdicts = classifyTrackerCloses(
      [
        {
          body: CLEAN_WINDOW_HEADING + "\n\ndetail",
          created_at: "2026-12-11T08:20:00Z",
        },
      ],
      [{ event: "closed", created_at: "2026-12-11T09:00:00Z" }],
      "open",
      null
    );
    expect(verdicts.length).toBe(1);
    expect(verdicts[0].compliant).toBe(true);
  });

  it("a finally-closed tracker with no readable close events falls back to the listing closed_at", () => {
    const verdicts = classifyTrackerCloses(
      comments,
      [],
      "closed",
      "2026-12-09T06:18:13Z"
    );
    expect(verdicts.length).toBe(1);
    expect(verdicts[0].closedAt).toBe("2026-12-09T06:18:13Z");
    expect(verdicts[0].compliant).toBe(false);
  });

  it("a finally-closed tracker with readable close events judges each close", () => {
    const verdicts = classifyTrackerCloses(
      comments,
      [
        { event: "closed", created_at: "2026-12-08T14:07:19Z" },
        { event: "closed", created_at: "2026-12-09T06:18:13Z" },
      ],
      "closed",
      "2026-12-09T06:18:13Z"
    );
    expect(verdicts.length).toBe(2);
    expect(verdicts.every(v => !v.compliant)).toBe(true);
  });

  it("tolerates a null closeEvents array without crashing", () => {
    expect(() =>
      classifyTrackerCloses(comments, null, "closed", "2026-12-09T06:18:13Z")
    ).not.toThrow();
  });
});

// ── 3. Query shaping ──────────────────────────────────────────────────────

describe("query shape", () => {
  it("builds the tracker search path with the encoded exact-title query and page", () => {
    const path = buildTrackerSearchPath("kubestellar/docs");
    expect(path.startsWith("search/issues?")).toBe(true);
    // the repo, issue-only and title-scope qualifiers survive encoding
    expect(path).toContain(encodeURIComponent("repo:kubestellar/docs"));
    expect(path).toContain(encodeURIComponent("is:issue"));
    expect(path).toContain("in%3Atitle");
    // the quoted exact title rides the query, encoded
    expect(path).toContain(encodeURIComponent(`"${BURST_TRACKER_TITLE}"`));
    expect(path).toContain(`per_page=${SEARCH_PAGE_SIZE}`);
    expect(path).toContain("page=1");
    // deterministic order for deterministic verdict order
    expect(path).toContain("sort=created");
    expect(path).toContain("order=asc");
  });

  it("builds page 2 with the same shape", () => {
    expect(buildTrackerSearchPath("kubestellar/docs", 2)).toContain("page=2");
  });

  it("builds the per-tracker comments path", () => {
    expect(buildCommentsPath("kubestellar/docs", 7846)).toBe(
      `repos/kubestellar/docs/issues/7846/comments?per_page=${COMMENTS_PAGE_SIZE}`
    );
  });

  it("builds the per-tracker close-event history path with page", () => {
    expect(buildEventsPath("kubestellar/docs", 7846)).toBe(
      `repos/kubestellar/docs/issues/7846/events?per_page=${EVENTS_PAGE_SIZE}&page=1`
    );
    expect(buildEventsPath("kubestellar/docs", 7846, 3)).toContain("page=3");
  });

  it("SEARCH_JQ projects the meta fields and the four tracker fields", () => {
    expect(SEARCH_JQ).toContain("total_count");
    expect(SEARCH_JQ).toContain("incomplete_results");
    expect(SEARCH_JQ).toContain("{number, title, closed_at, state}");
  });

  it("COMMENTS_JQ and EVENTS_JQ project only the fields the classifier reads", () => {
    expect(COMMENTS_JQ).toBe("map({body, created_at})");
    expect(EVENTS_JQ).toBe("map({event, created_at})");
  });
});

// ── 4. Walk helpers and truncation polarity ───────────────────────────────

describe("walk helpers", () => {
  it("pages only while a search page is full", () => {
    expect(hasMoreSearchPages(100)).toBe(true);
    expect(hasMoreSearchPages(99)).toBe(false);
    expect(hasMoreSearchPages(0)).toBe(false);
  });

  it("flags the search page cap exactly at the cap", () => {
    expect(searchHitPageCap(10)).toBe(true);
    expect(searchHitPageCap(9)).toBe(false);
  });

  it("searchVerifiedComplete accepts a verified result set", () => {
    expect(
      searchVerifiedComplete({ total_count: 3, incomplete_results: false })
    ).toBe(true);
    expect(
      searchVerifiedComplete({ total_count: 0, incomplete_results: false })
    ).toBe(true);
  });

  it("searchVerifiedComplete refuses incomplete, missing or over-ceiling meta", () => {
    expect(
      searchVerifiedComplete({ total_count: 3, incomplete_results: true })
    ).toBe(false);
    expect(searchVerifiedComplete({ total_count: 3 })).toBe(false);
    expect(searchVerifiedComplete({ incomplete_results: false })).toBe(false);
    expect(
      searchVerifiedComplete({ total_count: 5000, incomplete_results: false })
    ).toBe(false);
    expect(searchVerifiedComplete(null)).toBe(false);
  });

  it("pages only while an events page is full, and flags the events cap", () => {
    expect(hasMoreEventsPages(100)).toBe(true);
    expect(hasMoreEventsPages(99)).toBe(false);
    expect(eventsHitPageCap(20)).toBe(true);
    expect(eventsHitPageCap(19)).toBe(false);
  });

  it("flags a full comment page as possibly truncated", () => {
    expect(commentsHitPageFull(100)).toBe(true);
    expect(commentsHitPageFull(99)).toBe(false);
  });

  it("keeps only closed events from the mixed history", () => {
    const selected = selectCloseEvents([
      { event: "labeled", created_at: "2026-12-08T08:00:00Z" },
      { event: "closed", created_at: "2026-12-08T14:07:19Z" },
      { event: "reopened", created_at: "2026-12-08T15:00:00Z" },
      { event: "commented", created_at: "2026-12-08T15:01:00Z" },
      { event: "closed", created_at: "2026-12-08T20:21:38Z" },
    ]);
    expect(selected).toEqual([
      { event: "closed", created_at: "2026-12-08T14:07:19Z" },
      { event: "closed", created_at: "2026-12-08T20:21:38Z" },
    ]);
  });

  it("returns [] for a non-array history and tolerates a missing created_at", () => {
    expect(selectCloseEvents(null)).toEqual([]);
    expect(selectCloseEvents("not an array")).toEqual([]);
    expect(selectCloseEvents([{ event: "closed" }])).toEqual([
      { event: "closed", created_at: null },
    ]);
  });

  it("keeps only exact-title issues from the mixed search page", () => {
    const trackers = selectBurstTrackers([
      {
        number: 1,
        title: "docs: unrelated issue",
        closed_at: "2026-12-01T00:00:00Z",
        state: "closed",
      },
      {
        number: 2,
        title: BURST_TRACKER_TITLE,
        closed_at: "2026-12-09T06:18:13Z",
        state: "closed",
      },
      {
        number: 3,
        title: BURST_TRACKER_TITLE + " (continued)",
        closed_at: null,
        state: "open",
      },
      { number: 4, title: BURST_TRACKER_TITLE, closed_at: null, state: "open" },
    ]);
    expect(trackers.map(t => t.number)).toEqual([2, 4]);
    expect(trackers[0].closed_at).toBe("2026-12-09T06:18:13Z");
    expect(trackers[1].state).toBe("open");
  });

  it("returns [] for a non-array page", () => {
    expect(selectBurstTrackers(null)).toEqual([]);
  });
});

// ── 5. Summary record ─────────────────────────────────────────────────────

describe("summary record", () => {
  it("classifies violations as the detected state, not an audit failure", () => {
    expect(auditStatus(0)).toBe("pass");
    expect(auditStatus(3)).toBe("violations");
  });

  it("builds the bounded record with the warn level on violations", () => {
    const record = buildAuditSummaryRecord({
      status: "violations",
      trackers: 2,
      closes: 5,
      violations: 5,
    });
    expect(record).toEqual({
      level: "warn",
      status: "violations",
      trackers: 2,
      closes: 5,
      violations: 5,
    });
  });

  it("keeps query_error at the error level", () => {
    expect(
      buildAuditSummaryRecord({
        status: "query_error",
        trackers: 0,
        violations: 0,
      }).level
    ).toBe("error");
  });

  it("carries the table rows in record-key order", () => {
    expect(AUDIT_SUMMARY_ROWS.map(([key]) => key)).toEqual([
      "status",
      "trackers",
      "closes",
      "violations",
    ]);
  });
});

// ── 6. CLI wiring (the runCli seam, real audit through a gh stub) ─────────

describe("CLI wiring", () => {
  it("prints one verdict line per closed tracker and exits 0 with historical violations", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-wiring-"));
    try {
      const { code, out, err } = auditWithRoutes(
        dir,
        singleTrackerRoutes(
          trackerItem(7846, "closed", "2026-12-09T06:18:13Z"),
          NO_ALL_CLEAR_COMMENTS,
          closeEventAt("2026-12-09T06:18:13Z")
        )
      );
      expect(code, "runCli failed: " + err.text()).toBe(0);
      expect(out.text()).toContain(
        "burst-tracker close audit: #7846 closed 2026-12-09T06:18:13Z: VIOLATION"
      );
      expect(out.text()).toContain('"status":"violations"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("emits the structured summary record with the violations status", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-record-"));
    try {
      const { out } = auditWithRoutes(
        dir,
        singleTrackerRoutes(
          trackerItem(7846, "closed", "2026-12-09T06:18:13Z"),
          [],
          closeEventAt("2026-12-09T06:18:13Z")
        )
      );
      expect(out.text()).toContain(
        '"event":"burst-tracker-close-audit-summary","level":"warn","status":"violations","trackers":1,"closes":1,"violations":1'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("judges a reopened tracker: one VIOLATION per past close, the reopen noted", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-reopened-"));
    try {
      const { code, out } = auditWithRoutes(
        dir,
        singleTrackerRoutes(
          trackerItem(4100, "open", null),
          [
            {
              body: "Reopened: the close condition is unmet.",
              created_at: "2026-12-08T19:00:00Z",
            },
          ],
          [
            { event: "closed", created_at: "2026-12-08T14:07:19Z" },
            { event: "reopened", created_at: "2026-12-08T15:00:00Z" },
            { event: "closed", created_at: "2026-12-08T20:21:38Z" },
          ]
        )
      );
      expect(code).toBe(0);
      const lines = out
        .text()
        .split("\n")
        .filter(l => l.includes(": VIOLATION") || l.includes(": OK"));
      expect(lines.length).toBe(2);
      expect(lines[0]).toContain(
        "#4100 closed 2026-12-08T14:07:19Z: VIOLATION"
      );
      expect(lines[1]).toContain(
        "#4100 closed 2026-12-08T20:21:38Z: VIOLATION"
      );
      expect(lines[0]).toContain("the tracker was reopened");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a compliant close (all-clear then close) prints OK and the pass record", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-compliant-"));
    try {
      const { code, out } = auditWithRoutes(
        dir,
        singleTrackerRoutes(
          trackerItem(4101, "closed", "2026-12-11T09:00:00Z"),
          [
            {
              body: CLEAN_WINDOW_HEADING + "\n\nzero runs in the window.",
              created_at: "2026-12-11T08:20:00Z",
            },
          ],
          closeEventAt("2026-12-11T09:00:00Z")
        )
      );
      expect(code).toBe(0);
      expect(out.text()).toContain("#4101 closed 2026-12-11T09:00:00Z: OK");
      expect(out.text()).toContain('"status":"pass"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("no trackers found prints the none line with the pass record", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-none-"));
    try {
      const { code, out } = auditWithRoutes(dir, [
        ["search/issues", searchPayload([])],
      ]);
      expect(code).toBe(0);
      expect(out.text()).toContain(
        "no Workflow failure: pull_request_target startup_failure burst issues found"
      );
      expect(out.text()).toContain('"trackers":0');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 1 and records query_error when the audit query fails", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-dead-"));
    try {
      const gh = writeGhStub(dir, [["search/issues", null]]);
      const out = capture();
      const err = capture();
      const code = runCli({
        argv: ["--audit", "kubestellar/docs"],
        env: {},
        stdout: out,
        stderr: err,
        ghBin: gh,
      });
      expect(code).toBe(1);
      expect(out.text()).toContain('"status":"query_error"');
      expect(err.text()).toContain("query failed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 on a usage error", () => {
    expect(
      runCli({ argv: [], env: {}, stdout: capture(), stderr: capture() })
    ).toBe(2);
    expect(
      runCli({
        argv: ["--audit"],
        env: {},
        stdout: capture(),
        stderr: capture(),
      })
    ).toBe(2);
    expect(
      runCli({
        argv: ["--audit", "not-a-repo"],
        env: {},
        stdout: capture(),
        stderr: capture(),
      })
    ).toBe(2);
  });

  it("selftest prints both fixture verdicts and exits 0", () => {
    const out = capture();
    const code = runCli({
      argv: ["--selftest"],
      env: {},
      stdout: out,
      stderr: capture(),
    });
    expect(code).toBe(0);
    expect(out.text()).toContain("compliant=false");
    expect(out.text()).toContain("reopened tracker closes=2 violations=2");
  });

  it("writes the step-summary table only when GITHUB_STEP_SUMMARY is set", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-summary-"));
    try {
      const gh = writeGhStub(dir, [
        [
          "search/issues",
          searchPayload([trackerItem(7846, "closed", "2026-12-09T06:18:13Z")]),
        ],
        ["issues/7846/comments", "[]"],
        [
          "issues/7846/events",
          JSON.stringify([
            { event: "closed", created_at: "2026-12-09T06:18:13Z" },
          ]),
        ],
      ]);
      const summaryFile = join(dir, "summary.md");
      const out = capture();
      runCli({
        argv: ["--audit", "kubestellar/docs"],
        env: { GITHUB_STEP_SUMMARY: summaryFile },
        stdout: out,
        stderr: capture(),
        appendFile: (path, content) => writeFileSync(path, content),
        ghBin: gh,
      });
      const written = readFileSync(summaryFile, "utf8");
      expect(written).toContain("### Burst Tracker Close Audit");
      expect(written).toContain("| Status | violations |");
      expect(out.text()).not.toContain("### Burst Tracker Close Audit");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── 7. Spawned CLI (end-to-end wiring) ────────────────────────────────────

// Every test here spawns a real node process through spawnSync, and the
// cap-walking cases (the search cap, the comment-cap boundary, the
// events cap) each pay several sequential child-process spawns plus a
// stubbed gh per page. Under prow's slower runner (node 20, shared
// CPU) that stack measured past vitest's 5s default on exactly the
// events-cap case (job 2130812791051784192: TestTimeoutError at
// 5000ms, the same tree green on the GitHub-hosted runner and in
// local runs), so the block carries an explicit timeout well above
// the slowest observed run rather than a per-test sprinkle.
describe("spawned CLI", { timeout: 30_000 }, () => {
  it("exits 0 with the pass record on a clean repository (real process)", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-cli-clean-"));
    try {
      const gh = writeGhStub(dir, [["search/issues", searchPayload([])]]);
      const res = spawnSync("node", [CLI, "--audit", "kubestellar/docs"], {
        encoding: "utf8",
        env: { ...process.env, GH: gh },
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('"status":"pass"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 1 on a dead query (a dead query is never a clean audit)", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-cli-dead-"));
    try {
      const gh = writeGhStub(dir, [["search/issues", null]]);
      const res = spawnSync("node", [CLI, "--audit", "kubestellar/docs"], {
        encoding: "utf8",
        env: { ...process.env, GH: gh },
      });
      expect(res.status).toBe(1);
      expect(res.stdout).toContain('"status":"query_error"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("selftest works through the spawned process", () => {
    const res = spawnSync("node", [CLI, "--selftest"], { encoding: "utf8" });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("burst-tracker close audit selftest:");
  });

  it("refuses to audit a search whose meta cannot verify completeness", () => {
    const res = spawnCliWithRoutes([
      ["search/issues", searchPayload([], { incomplete: true })],
    ]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("cannot verify completeness");
  });

  it("refuses to audit a search whose total exceeds the addressability ceiling", () => {
    const res = spawnCliWithRoutes([
      ["search/issues", searchPayload([], { total: 5000 })],
    ]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("cannot verify completeness");
  });

  it("refuses to audit a tracker whose comment page is full (truncation polarity)", () => {
    const comments = Array.from({ length: COMMENTS_PAGE_SIZE }, (_, i) => ({
      body: `comment ${i}`,
      created_at: "2026-12-09T06:00:00Z",
    }));
    const res = spawnCliWithRoutes(
      singleTrackerRoutes(
        trackerItem(7846, "closed", "2026-12-09T06:18:13Z"),
        comments,
        closeEventAt("2026-12-09T06:18:13Z")
      )
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("possibly truncated");
    expect(res.stderr).toContain("#7846");
  });

  it("audits a tracker at the comment-count boundary (99 comments, one short of the page)", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-cli-99-"));
    try {
      // 98 base comments + the all-clear = 99 total, one short of the
      // full page: the boundary the refusal must NOT fire on (100
      // total is the refused case above).
      const comments = Array.from(
        { length: COMMENTS_PAGE_SIZE - 2 },
        (_, i) => ({ body: `comment ${i}`, created_at: "2026-12-09T06:00:00Z" })
      );
      comments.push({
        body: CLEAN_WINDOW_HEADING + "\n\nzero runs.",
        created_at: "2026-12-11T08:20:00Z",
      });
      const gh = writeGhStub(dir, [
        [
          "search/issues",
          searchPayload([trackerItem(4101, "closed", "2026-12-11T09:00:00Z")]),
        ],
        ["issues/4101/comments", JSON.stringify(comments)],
        [
          "issues/4101/events",
          JSON.stringify([
            { event: "closed", created_at: "2026-12-11T09:00:00Z" },
          ]),
        ],
      ]);
      const res = spawnSync("node", [CLI, "--audit", "kubestellar/docs"], {
        encoding: "utf8",
        env: { ...process.env, GH: gh },
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain(": OK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to judge a close-event history still full at the events cap", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-cli-eventscap-"));
    try {
      const events = Array.from({ length: EVENTS_PAGE_SIZE }, () => ({
        event: "labeled",
        created_at: "2026-12-08T08:00:00Z",
      }));
      const gh = writeGhStub(dir, [
        [
          "search/issues",
          searchPayload([trackerItem(4100, "closed", "2026-12-09T06:18:13Z")]),
        ],
        ["issues/4100/comments", "[]"],
        ["issues/4100/events", JSON.stringify(events)],
      ]);
      const res = spawnSync("node", [CLI, "--audit", "kubestellar/docs"], {
        encoding: "utf8",
        env: { ...process.env, GH: gh },
      });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain("still full at page");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("walks a paged search: trackers from both pages, verdicts for each", () => {
    const res = spawnCliWithRoutes([
      [
        "search/issues",
        [
          searchPayload(
            [
              trackerItem(4100, "open", null),
              ...fillerItems(SEARCH_PAGE_SIZE - 1, "closed"),
            ],
            { total: 2 }
          ),
          searchPayload([trackerItem(4101, "closed", "2026-12-09T06:18:13Z")], {
            total: 2,
          }),
        ],
      ],
      ...singleTrackerRoutes(
        { ...trackerItem(4100, "open", null) },
        [],
        closeEventAt("2026-12-08T14:07:19Z")
      ).slice(1),
      ...singleTrackerRoutes(
        { ...trackerItem(4101, "closed", "2026-12-09T06:18:13Z") },
        [],
        closeEventAt("2026-12-09T06:18:13Z")
      ).slice(1),
    ]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain(
      "#4100 closed 2026-12-08T14:07:19Z: VIOLATION"
    );
    expect(res.stdout).toContain(
      "#4101 closed 2026-12-09T06:18:13Z: VIOLATION"
    );
    expect(res.stdout).toContain('"trackers":2');
  });

  it("refuses to audit a search still full at the page cap (truncation polarity)", () => {
    const res = spawnCliWithRoutes([
      [
        "search/issues",
        searchPayload(fillerItems(SEARCH_PAGE_SIZE, "open"), { total: 2000 }),
      ],
    ]);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("still full at page");
  });

  it("judges the same tracker once when the search returns it twice (dedup by number)", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-cli-dedup-"));
    try {
      // A state flip between search pages can surface one tracker in
      // both; the audit must not double-judge. The array-shaped route
      // serves the same tracker on both calls.
      const tracker = trackerItem(4100, "closed", "2026-12-09T06:18:13Z");
      const page = searchPayload(
        [
          tracker,
          ...Array.from({ length: SEARCH_PAGE_SIZE - 1 }, (_, i) => ({
            number: 9100 + i,
            title: "filler",
            closed_at: null,
            state: "open",
          })),
        ],
        { total: 1 }
      );
      const gh = writeGhStub(dir, [
        ["search/issues", [page, page, searchPayload([tracker])]],
        ["issues/4100/comments", "[]"],
        [
          "issues/4100/events",
          JSON.stringify([
            { event: "closed", created_at: "2026-12-09T06:18:13Z" },
          ]),
        ],
      ]);
      const res = spawnSync("node", [CLI, "--audit", "kubestellar/docs"], {
        encoding: "utf8",
        env: { ...process.env, GH: gh },
      });
      expect(res.status).toBe(0);
      const verdictLines = res.stdout
        .split("\n")
        .filter(l => l.includes("#4100"));
      expect(verdictLines.length).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
