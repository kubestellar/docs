/**
 * Unit tests for scripts/lib/ga4-site-monitor.mjs — the docs site's
 * GA4 property monitor (issue #8226, script half).
 *
 * What a regression here would hide: the outcome aggregation's
 * absent-measurement polarity (an unregistered customEvent:outcome
 * dimension must read `split: "unavailable"`, never a fabricated
 * zero-failure clean window — the console #26412 lesson this monitor
 * was designed around), the threshold's degradation basis (an
 * event-level count deciding only when the split is unavailable, and
 * the record saying which), the tracker title's stability (the dedup
 * search keys on it; a drifting title files a duplicate per run), and
 * the bounded-body rule (no API-sourced URLs or free text reach the
 * issue body — only this module's own vocabulary and integer counts).
 *
 * Pure functions only: synthetic GA4 runReport rows, no network, no
 * credentials. Runner: Vitest, alongside every other scripts/lib
 * suite (the repo's lib-plus-thin-CLI convention).
 */
import { describe, it, expect, afterAll } from "vitest";
import {
  DEFAULT_FAILURE_THRESHOLD,
  DEFAULT_LOOKBACK_DAYS,
  WATCHED_EVENTS,
  WATCHED_EVENT_NAMES,
  isoDaysAgo,
  splitReportBody,
  eventCountBody,
  isRealOutcomeValue,
  aggregateOutcomes,
  eventTotal,
  failureOutcomeCount,
  evaluateEvent,
  evaluateWindow,
  trackerTitle,
  mdEscape,
  renderTrackerBody,
  renderCleanWindowBody,
  renderSummaryRecord,
} from "./ga4-site-monitor.mjs";

/** A GA4 runReport row: dimensionValues parallel the request's
 * dimensions, metricValues its metrics. */
function row(dim1, dim2, count, users) {
  return {
    dimensionValues: [{ value: dim1 }, { value: dim2 }],
    metricValues: [{ value: String(count) }, { value: String(users) }],
  };
}

describe("watched-event set", () => {
  it("watches exactly the three outcome-bearing events", () => {
    expect(WATCHED_EVENT_NAMES).toEqual([
      "marketplace_registry_load",
      "marketplace_install",
      "contact_form_submit",
    ]);
  });

  it("names each event's failure outcomes as a closed set", () => {
    const byName = Object.fromEntries(
      WATCHED_EVENTS.map(e => [e.eventName, e])
    );
    expect(byName.marketplace_registry_load.failureOutcomes).toEqual([
      "error",
      "timeout",
    ]);
    expect(byName.marketplace_install.failureOutcomes).toEqual([
      "manual_fallback",
    ]);
    expect(byName.contact_form_submit.failureOutcomes).toEqual(["error"]);
  });

  // The split query must ask for the dimension each emitter actually
  // writes. contact_form_submit's emitter labels its arms `status`
  // (src/hooks/useContactForm.ts), not `outcome` — before issue #8286
  // the query asked every event for customEvent:outcome, so the third
  // watched event's split read the nonexistent parameter and its
  // failure arm could never fire no matter what the property held.
  it("names each event's split dimension parameter as its emitter writes it", () => {
    const byName = Object.fromEntries(
      WATCHED_EVENTS.map(e => [e.eventName, e])
    );
    expect(byName.marketplace_registry_load.outcomeParam).toBe("outcome");
    expect(byName.marketplace_install.outcomeParam).toBe("outcome");
    expect(byName.contact_form_submit.outcomeParam).toBe("status");
  });
});

describe("isoDaysAgo", () => {
  it("returns the ISO date N days before now, in UTC", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    expect(isoDaysAgo(1, now)).toBe("2026-12-23");
    expect(isoDaysAgo(0, now)).toBe("2026-12-24");
  });
});

describe("request bodies", () => {
  it("the split report filters by eventName and asks for the outcome dimension", () => {
    const body = splitReportBody("marketplace_registry_load", {
      lookbackDays: 1,
    });
    expect(body.dimensions.map(d => d.name)).toEqual([
      "eventName",
      "customEvent:outcome",
    ]);
    expect(body.dimensionFilter).toEqual({
      filter: {
        fieldName: "eventName",
        stringFilter: { value: "marketplace_registry_load" },
      },
    });
    expect(body.metrics.map(m => m.name)).toEqual(["eventCount", "totalUsers"]);
  });

  // Issue #8286: the split dimension is per event. contact_form_submit's
  // emitter writes `status` (src/hooks/useContactForm.ts), so its split
  // report must ask for customEvent:status — asking for customEvent:outcome
  // (the pre-fix shape, pinned green by the assertion this replaces) read
  // the event's nonexistent parameter and permanently degraded the third
  // watched event's split to `unavailable`.
  it("the split report asks for the dimension parameter each emitter writes: customEvent:status for contact_form_submit", () => {
    const body = splitReportBody("contact_form_submit", {
      lookbackDays: 1,
      outcomeParam: "status",
    });
    expect(body.dimensions.map(d => d.name)).toEqual([
      "eventName",
      "customEvent:status",
    ]);
    expect(body.dimensionFilter).toEqual({
      filter: {
        fieldName: "eventName",
        stringFilter: { value: "contact_form_submit" },
      },
    });
  });

  it("the split report keeps its default dimension when no parameter is named (the two marketplace events' shape)", () => {
    const body = splitReportBody("marketplace_install", { lookbackDays: 1 });
    expect(body.dimensions.map(d => d.name)).toEqual([
      "eventName",
      "customEvent:outcome",
    ]);
  });

  it("the event report is always queryable: eventName only, no custom dimension", () => {
    const body = eventCountBody("contact_form_submit", { lookbackDays: 1 });
    expect(body.dimensions.map(d => d.name)).toEqual(["eventName"]);
    expect(body.dimensionFilter).toEqual({
      filter: {
        fieldName: "eventName",
        stringFilter: { value: "contact_form_submit" },
      },
    });
  });

  it("the window is bounded by the lookback and ends today", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    const body = splitReportBody("contact_form_submit", {
      lookbackDays: 3,
      now,
    });
    expect(body.dateRanges).toEqual([
      { startDate: "2026-12-21", endDate: "today" },
    ]);
  });

  it("both bodies cap their row limits", () => {
    expect(splitReportBody("x").limit).toBeLessThanOrEqual(1000);
    expect(eventCountBody("x").limit).toBeLessThanOrEqual(100);
  });
});

describe("isRealOutcomeValue", () => {
  it("accepts real outcome labels", () => {
    expect(isRealOutcomeValue("error")).toBe(true);
    expect(isRealOutcomeValue("manual_fallback")).toBe(true);
    expect(isRealOutcomeValue("success")).toBe(true);
  });

  it("rejects the placeholders an unregistered dimension yields", () => {
    expect(isRealOutcomeValue("")).toBe(false);
    expect(isRealOutcomeValue("  ")).toBe(false);
    expect(isRealOutcomeValue("(not set)")).toBe(false);
    expect(isRealOutcomeValue("(other)")).toBe(false);
    expect(isRealOutcomeValue("(none)")).toBe(false);
    expect(isRealOutcomeValue(undefined)).toBe(false);
    expect(isRealOutcomeValue(7)).toBe(false);
  });
});

describe("aggregateOutcomes", () => {
  it("sums per-outcome counts across rows", () => {
    const rows = [
      row("marketplace_registry_load", "error", 12, 5),
      row("marketplace_registry_load", "error", 3, 2),
      row("marketplace_registry_load", "success", 40, 30),
    ];
    const agg = aggregateOutcomes(rows);
    expect(agg.splitAvailable).toBe(true);
    expect(agg.outcomes.get("error")).toEqual({
      eventCount: 15,
      totalUsers: 7,
    });
    expect(agg.outcomes.get("success")).toEqual({
      eventCount: 40,
      totalUsers: 30,
    });
  });

  it("reads splitAvailable false when no row carries a real outcome", () => {
    const agg = aggregateOutcomes([
      row("marketplace_registry_load", "(not set)", 30, 20),
    ]);
    expect(agg.splitAvailable).toBe(false);
    expect(agg.outcomes.size).toBe(0);
  });

  it("tolerates a missing rows array without inventing a split", () => {
    expect(aggregateOutcomes(undefined).splitAvailable).toBe(false);
    expect(aggregateOutcomes(null).splitAvailable).toBe(false);
    expect(aggregateOutcomes([]).splitAvailable).toBe(false);
  });
});

describe("eventTotal", () => {
  it("sums the event-level metric across rows", () => {
    expect(eventTotal([row("e", "x", 12, 5), row("e", "y", 3, 2)])).toBe(15);
  });

  it("returns 0 for a missing or empty row set", () => {
    expect(eventTotal(undefined)).toBe(0);
    expect(eventTotal([])).toBe(0);
  });
});

describe("failureOutcomeCount", () => {
  const spec = WATCHED_EVENTS[0]; // marketplace_registry_load: error, timeout

  it("sums only the spec's failure outcomes", () => {
    const agg = aggregateOutcomes([
      row("e", "error", 10, 4),
      row("e", "timeout", 5, 3),
      row("e", "success", 99, 50),
    ]);
    expect(failureOutcomeCount(spec, agg)).toBe(15);
  });

  it("returns null — never 0 — when the split is unavailable", () => {
    const agg = aggregateOutcomes([row("e", "(not set)", 99, 50)]);
    expect(failureOutcomeCount(spec, agg)).toBeNull();
  });
});

describe("evaluateEvent", () => {
  const spec = WATCHED_EVENTS[0];

  it("detects on the outcome split when available, naming the basis", () => {
    const split = aggregateOutcomes([row("e", "error", 12, 4)]);
    const verdict = evaluateEvent(spec, { split, eventCount: 20 });
    expect(verdict.basis).toBe("outcome_split");
    expect(verdict.failureCount).toBe(12);
    expect(verdict.thresholdMet).toBe(true);
    expect(verdict.split).toBe("available");
  });

  it("falls back to the event count only when the split is unavailable, recording it as context that never fires the tracker", () => {
    const split = aggregateOutcomes([row("e", "(not set)", 20, 8)]);
    const verdict = evaluateEvent(spec, { split, eventCount: 20 });
    expect(verdict.basis).toBe("event_count");
    expect(verdict.failureCount).toBe(20);
    expect(verdict.split).toBe("unavailable");
    // The event-level count cannot tell a failure burst from a
    // success burst (a marketplace_install spike of direct_api
    // outcomes is the funnel working, not an incident), so an
    // unclassified count never meets the threshold: the degraded
    // basis is recorded, the tracker is not fired. Registering the
    // dimension upgrades the verdict, not the volume.
    expect(verdict.thresholdMet).toBe(false);
  });

  it("a split whose failure outcomes sit below the threshold is not detected", () => {
    const split = aggregateOutcomes([row("e", "error", 2, 1)]);
    const verdict = evaluateEvent(spec, { split, eventCount: 50 });
    expect(verdict.thresholdMet).toBe(false);
    expect(verdict.failureCount).toBe(2);
  });

  it("uses the default threshold constant", () => {
    expect(DEFAULT_FAILURE_THRESHOLD).toBe(10);
  });

  // Issue #8286, the end-to-end shape: a contact_form_submit split whose
  // rows carry the `status` values the emitter writes aggregates into the
  // error outcome and reaches the threshold on the outcome-split basis.
  // Before the per-event dimension fix this same window read
  // split: "unavailable" (the query asked for customEvent:outcome, a
  // parameter the emitter never writes), the burst degraded to an
  // unclassified event-level count, and the tracker never fired.
  it("a status-valued contact_form_submit split detects on the outcome basis (issue #8286)", () => {
    const spec = WATCHED_EVENTS.find(
      e => e.eventName === "contact_form_submit"
    );
    const split = aggregateOutcomes([
      row("contact_form_submit", "success", 30, 20),
      row("contact_form_submit", "error", 12, 5),
    ]);
    const verdict = evaluateEvent(spec, { split, eventCount: 42 });
    expect(verdict.basis).toBe("outcome_split");
    expect(verdict.split).toBe("available");
    expect(verdict.failureCount).toBe(12);
    expect(verdict.thresholdMet).toBe(true);
  });
});

describe("evaluateWindow", () => {
  it("fires only when at least one event meets its threshold", () => {
    const detected = evaluateEvent(WATCHED_EVENTS[0], {
      split: aggregateOutcomes([row("e", "error", 11, 4)]),
      eventCount: 11,
    });
    const quiet = evaluateEvent(WATCHED_EVENTS[1], {
      split: aggregateOutcomes([row("e", "direct_api", 500, 100)]),
      eventCount: 500,
    });
    const w = evaluateWindow([detected, quiet]);
    expect(w.detected).toBe(true);
    expect(w.detectedEvents).toEqual(["marketplace_registry_load"]);
  });

  it("a clean window reads detected false", () => {
    const w = evaluateWindow([]);
    expect(w.detected).toBe(false);
    expect(w.detectedEvents).toEqual([]);
  });
});

describe("tracker title and body", () => {
  it("the tracker title is stable across calls (the dedup key)", () => {
    expect(trackerTitle()).toBe(
      "[GA4-Site] docs site client-side failure outcomes detected"
    );
    expect(trackerTitle()).toBe(trackerTitle());
  });

  it("the body renders only threshold-met events with counts and basis", () => {
    const verdicts = [
      evaluateEvent(WATCHED_EVENTS[0], {
        split: aggregateOutcomes([row("e", "error", 12, 4)]),
        eventCount: 12,
      }),
      evaluateEvent(WATCHED_EVENTS[1], {
        split: aggregateOutcomes([row("e", "direct_api", 400, 90)]),
        eventCount: 400,
      }),
    ];
    const body = renderTrackerBody(verdicts, { lookbackDays: 1 });
    expect(body).toContain(
      "| `marketplace_registry_load` | 12 | outcome_split | 10 |"
    );
    expect(body).toContain("marketplace registry load failing for visitors");
    expect(body).not.toContain("marketplace_install");
    expect(body).toContain("runbooks/ga4-site-monitor.md");
  });

  it("the body carries no API-sourced free text: no http URLs outside the runbook link", () => {
    const verdicts = [
      evaluateEvent(WATCHED_EVENTS[2], {
        split: aggregateOutcomes([row("e", "error", 40, 9)]),
        eventCount: 40,
      }),
    ];
    const body = renderTrackerBody(verdicts, { lookbackDays: 1 });
    const urls = body.match(/https?:\/\/[^\s)]+/g) ?? [];
    expect(
      urls.every(u =>
        u.startsWith("https://github.com/kubestellar/docs/blob/main/runbooks/")
      )
    ).toBe(true);
  });

  it("mdEscape neutralizes table-breaking characters", () => {
    expect(mdEscape("a|b`c[d")).toBe("a\\|b&#96;c&#91;d");
    expect(mdEscape("<x>&")).toBe("&lt;x&gt;&amp;");
  });
});

describe("clean-window and summary records", () => {
  it("the clean-window body names the window and leaves closing to a maintainer", () => {
    const body = renderCleanWindowBody({ lookbackDays: 1 });
    expect(body).toContain("Clean window");
    expect(body).toContain("Closing is left to a maintainer");
  });

  it("the summary record carries the verdict, splits and action in one line", () => {
    const verdicts = [
      evaluateEvent(WATCHED_EVENTS[0], {
        split: aggregateOutcomes([row("e", "error", 12, 4)]),
        eventCount: 12,
      }),
    ];
    const line = renderSummaryRecord({
      lookbackDays: 1,
      perEvent: verdicts,
      verdict: evaluateWindow(verdicts),
      action: "issue",
    });
    expect(line.startsWith("GA4_SITE_MONITOR_SUMMARY: ")).toBe(true);
    const record = JSON.parse(line.slice("GA4_SITE_MONITOR_SUMMARY: ".length));
    expect(record.status).toBe("detected");
    expect(record.detected_events).toBe("marketplace_registry_load");
    expect(record.action).toBe("issue");
    expect(record.splits).toBe("marketplace_registry_load=available");
    expect(record.lookback_days).toBe("1");
  });

  it("an absent action reads unknown, never none", () => {
    const line = renderSummaryRecord({
      lookbackDays: 1,
      perEvent: [],
      verdict: evaluateWindow([]),
      action: undefined,
    });
    expect(line).toContain('"action":"unknown"');
    expect(line).toContain('"status":"clean"');
  });

  it("a status override is composed before serialization, never string-surgery on a rendered record", () => {
    // The degenerate arms name themselves through the override
    // argument, not by post-serializing `.replace` on a clean record:
    // the replace form no-ops silently on any key-order or
    // formatting change to this function and reads a dead query back
    // as clean — the polarity inversion the record exists to
    // prevent. This pins the override leg and its precedence over
    // the verdict-derived status.
    const line = renderSummaryRecord({
      lookbackDays: 1,
      perEvent: [],
      verdict: { detected: false, detectedEvents: [] },
      action: "unknown",
      statusOverride: "query_error",
    });
    const record = JSON.parse(line.slice("GA4_SITE_MONITOR_SUMMARY: ".length));
    expect(record.status).toBe("query_error");
    // precedence: the override wins over a detected verdict too
    const detectedLine = renderSummaryRecord({
      lookbackDays: 1,
      perEvent: [],
      verdict: { detected: true, detectedEvents: ["e"] },
      action: "unknown",
      statusOverride: "credentials_missing",
    });
    expect(detectedLine).toContain('"status":"credentials_missing"');
    // and no override falls back to the verdict's own status
    const cleanLine = renderSummaryRecord({
      lookbackDays: 1,
      perEvent: [],
      verdict: { detected: false, detectedEvents: [] },
      action: "unknown",
    });
    expect(cleanLine).toContain('"status":"clean"');
  });

  it("the default lookback is one day", () => {
    expect(DEFAULT_LOOKBACK_DAYS).toBe(1);
  });
});

// ── CLI wiring (the runCli seam, no network and no credentials) ────────────
// The CLI's own contracts: the exit-2 credentials refusal, the query
// happy path against a fetch stub, the file mode's three branches
// against a gh stub, and the emit-before-exit record on the error arm.
import { runCli } from "../ga4-site-monitor.mjs";
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Captures writes into a string. */
function capture() {
  let text = "";
  return {
    write: s => {
      text += s;
    },
    toString: () => text,
  };
}

/**
 * The parsed status of the one GA4_SITE_MONITOR_SUMMARY record in a
 * captured stream (undefined when no record was emitted): the
 * emit-before-exit contract asserts the record's STATUS, not the
 * surrounding prose, so every exit-path arm reduces to this call
 * instead of repeating the find-and-parse block.
 */
function recordStatus(stream) {
  const line = stream
    .toString()
    .split("\n")
    .find(l => l.startsWith("GA4_SITE_MONITOR_SUMMARY: "));
  return line === undefined
    ? undefined
    : JSON.parse(line.slice("GA4_SITE_MONITOR_SUMMARY: ".length)).status;
}

/**
 * A throwaway RSA keypair per suite run, so the service-account JWT
 * signing path is exercised against a key node:crypto can actually
 * parse (a placeholder PEM fails at createPrivateKey, which is the
 * query-mode failure the first draft of this suite hit).
 */
function testServiceAccountKey() {
  const { generateKeyPairSync } = require("node:crypto");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return JSON.stringify({
    client_email: "monitor-test@example.iam.gserviceaccount.com",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  });
}

describe("CLI (runCli seam)", () => {
  it("query mode exits 2 with a clear message when either secret is missing", async () => {
    const out = capture();
    const err = capture();
    const code = await runCli({
      argv: ["query"],
      env: {},
      stdout: out,
      stderr: err,
    });
    expect(code).toBe(2);
    expect(err.toString()).toContain("GA4_SERVICE_ACCOUNT_KEY");
    expect(err.toString()).toContain("G-PXWNVQ8D1T");
    // Emit-before-exit holds on the credentials arm: the interim red
    // runs (this monitor's whole existence until the owner's secrets
    // step lands) leave the same grep-able trace every other path
    // does, with a status that names the expected red.
    expect(recordStatus(err)).toBe("credentials_missing");
  });

  /** Runs the query mode against a fetch stub, returning { code, out, err }. */
  async function runQuery(fetchImpl) {
    const out = capture();
    const err = capture();
    const code = await runCli({
      argv: ["query"],
      env: {
        GA4_SERVICE_ACCOUNT_KEY: testServiceAccountKey(),
        GA4_PROPERTY_ID: "123",
      },
      stdout: out,
      stderr: err,
      fetchImpl,
    });
    return { code, out, err };
  }

  /**
   * A fetch stub for the query mode's runReport leg: answers the OAuth
   * token endpoint, then delegates every runReport to `rowsFor`, which
   * receives the requested event name and split dimension (null for
   * the event-count report) and returns [eventName, dim, count, users]
   * tuples rendered into GA4 row shape. The token leg parses the
   * request origin (never a startsWith on the raw URL — the CodeQL
   * incomplete-URL-substring-sanitization class the happy-path stub
   * documents).
   */
  function stubbedReportFetch(rowsFor) {
    return async (url, init) => {
      if (new URL(String(url)).origin === "https://oauth2.googleapis.com") {
        return { ok: true, json: async () => ({ access_token: "stub-token" }) };
      }
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : null;
      const rows = rowsFor(
        body?.dimensionFilter?.filter?.stringFilter?.value,
        body?.dimensions?.find(d => d.name?.startsWith("customEvent:"))?.name ??
          null
      ).map(([eventName, dim, count, users]) => ({
        dimensionValues: [{ value: eventName }, { value: dim }],
        metricValues: [{ value: String(count) }, { value: String(users) }],
      }));
      return { ok: true, json: async () => ({ rows }) };
    };
  }

  it("query mode evaluates the window from stubbed runReport responses", async () => {
    // A fetch stub: the OAuth token endpoint answers a token; every
    // runReport answers per the requested event name (the split rows
    // carry a real outcome for registry_load, a placeholder for
    // install, and the event report always answers counts).
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push(String(url));
      // The OAuth token leg posts a URLSearchParams body (not JSON):
      // answer it before any JSON parsing of the request body, the way
      // the real endpoint's content types differ. The parsed origin
      // (scheme + host + port), never a startsWith on the raw string:
      // a prefix match would also route an
      // oauth2.googleapis.com.<arbitrary-host> URL down the token leg
      // (CodeQL's incomplete-URL-substring-sanitization class).
      if (new URL(String(url)).origin === "https://oauth2.googleapis.com") {
        return { ok: true, json: async () => ({ access_token: "stub-token" }) };
      }
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : null;
      const respond = payload => ({
        ok: true,
        json: async () => payload,
      });
      const eventName = body?.dimensionFilter?.filter?.stringFilter?.value;
      if (eventName === "marketplace_registry_load") {
        if (body?.dimensions?.some(d => d.name === "customEvent:outcome")) {
          return respond({
            rows: [
              {
                dimensionValues: [{ value: eventName }, { value: "error" }],
                metricValues: [{ value: "25" }, { value: "9" }],
              },
              {
                dimensionValues: [{ value: eventName }, { value: "success" }],
                metricValues: [{ value: "40" }, { value: "30" }],
              },
            ],
          });
        }
        return respond({
          rows: [
            {
              dimensionValues: [{ value: eventName }],
              metricValues: [{ value: "65" }, { value: "35" }],
            },
          ],
        });
      }
      if (eventName === "marketplace_install") {
        if (body?.dimensions?.some(d => d.name === "customEvent:outcome")) {
          // The unregistered-dimension shape: a placeholder value.
          return respond({
            rows: [
              {
                dimensionValues: [{ value: eventName }, { value: "(not set)" }],
                metricValues: [{ value: "4" }, { value: "3" }],
              },
            ],
          });
        }
        return respond({
          rows: [
            {
              dimensionValues: [{ value: eventName }],
              metricValues: [{ value: "4" }, { value: "3" }],
            },
          ],
        });
      }
      // contact_form_submit: no rows at all.
      return respond({ rows: [] });
    };
    const { code, out, err } = await runQuery(fetchImpl);
    expect(code).toBe(0);
    const result = JSON.parse(out.toString());
    expect(result.verdict.detected).toBe(true);
    expect(result.verdict.detectedEvents).toEqual([
      "marketplace_registry_load",
    ]);
    expect(err.toString()).toContain("GA4_SITE_MONITOR_SUMMARY");
    // Six runReport calls: two per watched event.
    const reportCalls = calls.filter(c => c.includes(":runReport"));
    expect(reportCalls.length).toBe(6);
  });

  it("query mode exits 1 on a failed runReport (a dead query never reads clean)", async () => {
    const fetchImpl = async () => ({
      ok: false,
      status: 403,
      text: async () => "forbidden",
    });
    const { code, err } = await runQuery(fetchImpl);
    expect(code).toBe(1);
    expect(err.toString()).toContain("query failed");
    // The record's polarity is pinned, not just the message: a dead
    // query's summary must read status=query_error (composed by the
    // renderSummaryRecord override, never string-surgery on a clean
    // record — see the lib suite's override case).
    expect(recordStatus(err)).toBe("query_error");
  });

  // Issue #8286, the wiring-level pin: the CLI's query loop must pass
  // each watched event's own dimension parameter into the split report,
  // so the contact_form_submit split asks for customEvent:status (the
  // parameter its emitter writes) while the two marketplace events keep
  // customEvent:outcome. Before the fix the CLI asked every event for
  // customEvent:outcome and the contact form's split was dead by
  // construction. The stub answers status-valued rows for the
  // status-dimension split and a real burst for error, so the window
  // detects on the third watched event — the exact arm that could never
  // fire before.
  it("query mode asks each event's own split dimension and detects a contact_form_submit status burst (issue #8286)", async () => {
    const splitDimensions = [];
    const fetchImpl = stubbedReportFetch((eventName, splitDim) => {
      if (splitDim) {
        splitDimensions.push(`${eventName}:${splitDim}`);
      }
      if (
        eventName === "contact_form_submit" &&
        splitDim === "customEvent:status"
      ) {
        // A real contact-form burst: the `status` values the emitter
        // writes, with the error arm over the threshold.
        return [
          [eventName, "success", 30, 20],
          [eventName, "error", 14, 6],
        ];
      }
      // The other two watched events (and any event-count report):
      // quiet.
      return [];
    });
    const { code, out } = await runQuery(fetchImpl);
    expect(code).toBe(0);
    expect(splitDimensions).toContain("contact_form_submit:customEvent:status");
    expect(splitDimensions).toContain(
      "marketplace_registry_load:customEvent:outcome"
    );
    expect(splitDimensions).toContain(
      "marketplace_install:customEvent:outcome"
    );
    const result = JSON.parse(out.toString());
    expect(result.verdict.detected).toBe(true);
    expect(result.verdict.detectedEvents).toEqual(["contact_form_submit"]);
    const contact = result.perEvent.find(
      e => e.eventName === "contact_form_submit"
    );
    expect(contact.basis).toBe("outcome_split");
    expect(contact.split).toBe("available");
    expect(contact.failureCount).toBe(14);
  });

  it("an unknown mode prints usage and exits 1", async () => {
    const err = capture();
    const code = await runCli({
      argv: [],
      env: {},
      stdout: capture(),
      stderr: err,
    });
    expect(code).toBe(1);
    expect(err.toString()).toContain("usage:");
  });
});

// ── file mode (a gh stub on PATH, the burst-tracker suite's fixture shape) ──

/** Writes a Node gh stub recording its invocations; returns { gh, calls }. */
function writeGhStub(dir, routes) {
  const logFile = join(dir, "gh-calls.log");
  const gh = join(dir, "gh");
  const script = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(args) + "\\n");
const routes = ${JSON.stringify(routes)};
for (const [pattern, response] of routes) {
  if (args.join(" ").includes(pattern)) {
    process.stdout.write(response);
    process.exit(0);
  }
}
process.stderr.write("gh stub: no route for: " + args.join(" ") + "\\n");
process.exit(1);
`;
  writeFileSync(gh, script);
  chmodSync(gh, 0o755);
  return {
    gh,
    readCalls: () =>
      readFileSync(logFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map(l => JSON.parse(l)),
  };
}

describe("CLI file mode (gh stub)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "ga4-site-monitor-"));

  afterAll(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function writeResult(name, verdict, perEvent) {
    const path = join(tmp, name);
    writeFileSync(path, JSON.stringify({ lookbackDays: 1, perEvent, verdict }));
    return path;
  }

  const detectedResult = () =>
    writeResult(
      "detected.json",
      { detected: true, detectedEvents: ["marketplace_registry_load"] },
      [
        {
          eventName: "marketplace_registry_load",
          basis: "outcome_split",
          failureCount: 25,
          thresholdMet: true,
          split: "available",
          failureKind: "marketplace registry load failing for visitors",
        },
      ]
    );
  const cleanResult = () =>
    writeResult("clean.json", { detected: false, detectedEvents: [] }, []);

  /**
   * Runs the file mode against a fresh gh stub with the given routes,
   * returning { code, out, err, calls } (the stub's recorded
   * invocations). Owns its tmpdir.
   */
  async function runFile(resultPath, routes) {
    const dir = mkdtempSync(join(tmpdir(), "ga4-site-file-"));
    try {
      const stub = writeGhStub(dir, routes);
      const out = capture();
      const err = capture();
      const code = await runCli({
        argv: ["file", "--result", resultPath],
        env: {
          ...process.env,
          REPOSITORY: "kubestellar/docs",
          GH_TOKEN: "t",
          GH: stub.gh,
        },
        stdout: out,
        stderr: err,
      });
      return { code, out, err, calls: stub.readCalls() };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("a detected window with no open tracker files a new issue", async () => {
    const { code, out, calls } = await runFile(detectedResult(), [
      ["label create", ""],
      ["state:open", "[]"],
      ["issue create", "https://github.com/kubestellar/docs/issues/1000"],
    ]);
    expect(code).toBe(0);
    expect(out.toString()).toContain('"action":"issue"');
    expect(calls.some(c => c.includes("issue") && c.includes("create"))).toBe(
      true
    );
    expect(
      calls.some(c => c.includes("--label") && c.join(" ").includes("ga4-site"))
    ).toBe(true);
    // The CLI ensures the label exists before gh issue create cites
    // it (gh validates labels on create and exits non-zero when one
    // is missing, so the first detected window's filing pass would
    // die instead of filing). Idempotent: an already-exists failure
    // is swallowed, so the create is unconditional here.
    expect(
      calls.some(
        c =>
          c[0] === "label" &&
          c[1] === "create" &&
          c.join(" ").includes("ga4-site")
      )
    ).toBe(true);
  });

  it("a detected window with an open tracker comments instead of filing", async () => {
    const { code, out, calls } = await runFile(detectedResult(), [
      ["label create", ""],
      ["state:open", JSON.stringify([{ number: 999 }])],
      ["issue comment", ""],
    ]);
    expect(code).toBe(0);
    expect(out.toString()).toContain('"action":"comment"');
    expect(
      calls.some(
        c => c.includes("issue") && c.includes("comment") && c.includes("999")
      )
    ).toBe(true);
    // no ISSUE create (the label-create call is expected and separate)
    expect(calls.some(c => c.includes("issue") && c.includes("create"))).toBe(
      false
    );
  });

  it("a multi-match dedup acts on the oldest open tracker and warns, never the relevance-first", async () => {
    // The select-tracker contract the patrol landed for exactly this
    // dedup (issue #7860): gh search returns best-match relevance
    // order, so the numbers arrive unsorted; the reduce is to the
    // lowest number (the oldest open tracker) with a warning, not a
    // silent numbers[0]. Here the relevance order puts 1203 first —
    // the comment must land on 788.
    const { code, out, err, calls } = await runFile(detectedResult(), [
      ["label create", ""],
      [
        "state:open",
        JSON.stringify([{ number: 1203 }, { number: 788 }, { number: 942 }]),
      ],
      ["issue comment", ""],
    ]);
    expect(code).toBe(0);
    expect(out.toString()).toContain('"action":"comment"');
    expect(calls.some(c => c.includes("comment") && c.includes("788"))).toBe(
      true
    );
    expect(calls.some(c => c.includes("comment") && c.includes("1203"))).toBe(
      false
    );
    expect(err.toString()).toContain("matched 3 open issues");
    expect(err.toString()).toContain("acting on the oldest only (#788)");
  });

  it("a clean window with an open tracker posts the all-clear and never closes", async () => {
    const { code, out, calls } = await runFile(cleanResult(), [
      ["label create", ""],
      ["state:open", JSON.stringify([{ number: 999 }])],
      ["issue comment", ""],
    ]);
    expect(code).toBe(0);
    expect(out.toString()).toContain('"action":"clean_window"');
    expect(calls.some(c => c.includes("close"))).toBe(false);
  });

  it("a clean window with no open tracker records action none", async () => {
    const { code, out } = await runFile(cleanResult(), [
      ["label create", ""],
      ["state:open", "[]"],
    ]);
    expect(code).toBe(0);
    expect(out.toString()).toContain('"action":"none"');
  });

  it("a label-create failure (already exists, no permission) never kills the filing pass", async () => {
    // The ensure-label create is best-effort from the CLI's side: gh
    // label create exits non-zero when the label already exists (the
    // common case, since the workflow's own step creates it first)
    // and when the token lacks label-admin. The stub serves no route
    // for `label create`, so it fails — and the filing pass must
    // still run to completion against the issue-create route.
    const { code, out } = await runFile(detectedResult(), [
      ["state:open", "[]"],
      ["issue create", "https://github.com/kubestellar/docs/issues/1000"],
    ]);
    expect(code).toBe(0);
    expect(out.toString()).toContain('"action":"issue"');
  });

  it("file mode without REPOSITORY/GH_TOKEN exits 2 and still emits the record", async () => {
    const err = capture();
    const code = await runCli({
      argv: ["file", "--result", cleanResult()],
      env: {},
      stdout: capture(),
      stderr: err,
    });
    expect(code).toBe(2);
    // Emit-before-exit holds on this credentials arm too: a
    // missing-token refusal names itself in the record rather than
    // reading as a run that produced no trace.
    expect(recordStatus(err)).toBe("credentials_missing");
  });

  it("file mode with a missing result file prints usage and exits 1", async () => {
    const err = capture();
    const code = await runCli({
      argv: ["file", "--result", "/nonexistent/path.json"],
      env: { REPOSITORY: "kubestellar/docs", GH_TOKEN: "t" },
      stdout: capture(),
      stderr: err,
    });
    expect(code).toBe(1);
    expect(err.toString()).toContain("usage:");
  });
});
