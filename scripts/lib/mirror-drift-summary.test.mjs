/**
 * Unit tests for scripts/lib/mirror-drift-summary.mjs - the
 * CI-observability record builders extracted from
 * scripts/check-mcp-mirror-drift.mjs so the record shape is pinned
 * independently of the runner's raw.githubusercontent.com fetch and
 * filesystem walk (same pattern as acmm-history-summary.test.mjs).
 *
 * The motivating gap: the weekly mirror drift gate (Monday 04:30 UTC)
 * left only free-text OK/DRIFT/ERROR/UNLISTED lines - its newest
 * scheduled run at filing (50729203200, 2026-12-21) printed exactly one
 * stdout line, "OK: all 27 ... match". The record must make the
 * runbook's DRIFT-vs-ERROR (stale-vs-blind) vocabulary grep-able as one
 * bounded line, on every exit path.
 */
import { describe, it, expect } from "vitest";
import {
  MIRROR_DRIFT_STATUSES,
  buildSummaryRecord,
  renderSummaryMarkdown,
  emitMirrorDriftObservability,
} from "./mirror-drift-summary.mjs";

describe("buildSummaryRecord", () => {
  it("marks a healthy run as status=in_sync with the full checked count", () => {
    const record = buildSummaryRecord({
      checked: 27,
      drifted: 0,
      errors: 0,
      unlisted: 0,
    });
    expect(record).toEqual({
      event: "mirror_drift_summary",
      success: true,
      status: "in_sync",
      checked: 27,
      drifted: 0,
      errors: 0,
      unlisted: 0,
    });
  });

  it("marks the stale-mirror class as status=drift with success=false", () => {
    const record = buildSummaryRecord({
      checked: 27,
      drifted: 1,
      errors: 0,
      unlisted: 0,
    });
    expect(record.status).toBe("drift");
    expect(record.success).toBe(false);
  });

  it("marks the blind-gate class (ERROR, no DRIFT) as status=blind, disjoint from drift", () => {
    // The runbook's sharpest distinction: a raw CDN outage produces the
    // same red X as real drift. The record must not call it drift.
    const record = buildSummaryRecord({
      checked: 27,
      drifted: 0,
      errors: 27,
      unlisted: 0,
    });
    expect(record.status).toBe("blind");
    expect(record.success).toBe(false);
  });

  it("marks an unlisted-banner-only run as status=unlisted", () => {
    const record = buildSummaryRecord({
      checked: 27,
      drifted: 0,
      errors: 0,
      unlisted: 2,
    });
    expect(record.status).toBe("unlisted");
    expect(record.success).toBe(false);
  });

  it("ranks drift above errors above unlisted when several classes coincide", () => {
    // The response order the runbook's triage teaches: content first,
    // fetch second, table third. A run that found all three reads as
    // drift, the class a responder must act on first.
    const all = buildSummaryRecord({
      checked: 27,
      drifted: 1,
      errors: 1,
      unlisted: 1,
    });
    expect(all.status).toBe("drift");
    const blindPlusUnlisted = buildSummaryRecord({
      checked: 27,
      drifted: 0,
      errors: 1,
      unlisted: 1,
    });
    expect(blindPlusUnlisted.status).toBe("blind");
  });

  it("carries checked=0 as a plain in_sync shape so the checked-nothing signal is the count itself", () => {
    // An empty MIRROR_TABLE or a walk that compared nothing must not
    // read as a healthy 27-page verdict: the record's checked leg is
    // the signal a grep compares against the known table size.
    const record = buildSummaryRecord({
      checked: 0,
      drifted: 0,
      errors: 0,
      unlisted: 0,
    });
    expect(record.checked).toBe(0);
    expect(record.success).toBe(true);
    expect(record.status).toBe("in_sync");
  });

  it("exposes the closed status vocabulary the runbook's leg table names", () => {
    expect(MIRROR_DRIFT_STATUSES).toEqual([
      "in_sync",
      "drift",
      "blind",
      "unlisted",
    ]);
    for (const counts of [
      { checked: 27, drifted: 0, errors: 0, unlisted: 0 },
      { checked: 27, drifted: 1, errors: 0, unlisted: 0 },
      { checked: 27, drifted: 0, errors: 1, unlisted: 0 },
      { checked: 27, drifted: 0, errors: 0, unlisted: 1 },
    ]) {
      expect(MIRROR_DRIFT_STATUSES).toContain(
        buildSummaryRecord(counts).status
      );
    }
  });
});

describe("renderSummaryMarkdown", () => {
  it("renders a table with the four count legs and the status line", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord({
        checked: 27,
        drifted: 1,
        errors: 0,
        unlisted: 0,
      })
    );
    expect(md).toContain("### kubestellar-mcp Mirror Drift");
    expect(md).toContain("**Status:** ❌ drift");
    expect(md).toContain("| Checked | Drifted | Errors | Unlisted |");
    expect(md).toContain("| 27 | 1 | 0 | 0 |");
  });

  it("uses the blind icon for the blind class and the check for in_sync", () => {
    expect(
      renderSummaryMarkdown(
        buildSummaryRecord({ checked: 27, drifted: 0, errors: 3, unlisted: 0 })
      )
    ).toContain("🙈 blind");
    expect(
      renderSummaryMarkdown(
        buildSummaryRecord({ checked: 27, drifted: 0, errors: 0, unlisted: 0 })
      )
    ).toContain("✅ in_sync");
  });
});

describe("emitMirrorDriftObservability", () => {
  it("logs one MIRROR_DRIFT_SUMMARY line and appends the table when a summary path is set", () => {
    const lines = [];
    const appends = [];
    const line = emitMirrorDriftObservability(
      { checked: 27, drifted: 0, errors: 0, unlisted: 0 },
      (p, text) => appends.push([p, text]),
      "/tmp/step-summary.md",
      s => lines.push(s)
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toBe(line);
    expect(line).toMatch(
      /^MIRROR_DRIFT_SUMMARY \{"event":"mirror_drift_summary","success":true,"status":"in_sync","checked":27,"drifted":0,"errors":0,"unlisted":0\}$/
    );
    expect(appends).toEqual([
      ["/tmp/step-summary.md", expect.stringContaining("| 27 | 0 | 0 | 0 |")],
    ]);
  });

  it("skips the append entirely when no step summary path is set", () => {
    // An explicit empty string, not undefined: a default parameter
    // replaces an undefined argument, so on a runner that exports
    // GITHUB_STEP_SUMMARY (GitHub Actions sets it on every step) an
    // undefined here would resolve to the env value and the append
    // would fire - the exact failure the first CI run of this suite
    // caught. Empty string is falsy without triggering the default.
    const lines = [];
    let appended = false;
    emitMirrorDriftObservability(
      { checked: 27, drifted: 1, errors: 0, unlisted: 0 },
      () => {
        appended = true;
      },
      "",
      s => lines.push(s)
    );
    expect(appended).toBe(false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"status":"drift"');
  });

  it("never lets a failed step-summary append fail the gate (observability, never a gate)", () => {
    const lines = [];
    expect(() =>
      emitMirrorDriftObservability(
        { checked: 27, drifted: 0, errors: 2, unlisted: 0 },
        () => {
          throw new Error("read-only filesystem");
        },
        "/tmp/step-summary.md",
        s => lines.push(s)
      )
    ).not.toThrow();
    // The stdout line is still the record even when the append failed.
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"status":"blind"');
  });
});
