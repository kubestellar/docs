/**
 * Unit tests for scripts/lib/update-version-summary.cjs — the
 * CI-observability record builders for scripts/update-version.js, the
 * release-automation script both version workflows invoke (the daily
 * sync-console-release-versions.yml and the on-release
 * create-version-branch.yml).
 *
 * The motivating gap: the script's only output was free text
 * ("✅ Updated ...", "Warning: Could not find ..."), so a green no-op
 * run, a green everything-updated run, and a green run whose
 * keep-in-step arms (the drift-test pin rewrite, docs#7880) missed were
 * indistinguishable without reading the raw step log. The record must
 * make those three worlds unmistakable from the summary line alone.
 */
import { describe, it, expect } from "vitest";
import {
  UPDATE_VERSION_STATUSES,
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./update-version-summary.cjs";

describe("buildSummaryRecord", () => {
  it("marks a run that rewrote every surface with no warnings as status=updated", () => {
    const record = buildSummaryRecord({
      dataChanged: 1,
      lookupChanged: 1,
      sharedChanged: 1,
      driftPinChanged: 1,
      warnings: 0,
    });
    expect(record).toEqual({
      event: "update_version_summary",
      success: true,
      status: "updated",
      data_changed: 1,
      lookup_changed: 1,
      shared_changed: 1,
      drift_pin_changed: 1,
      warnings: 0,
    });
  });

  it("marks a run that rewrote nothing as status=noop (the daily sync's common case)", () => {
    const record = buildSummaryRecord({
      dataChanged: 0,
      lookupChanged: 0,
      sharedChanged: 0,
      driftPinChanged: 0,
      warnings: 0,
    });
    expect(record.status).toBe("noop");
    expect(record.success).toBe(true);
  });

  it("marks a run whose keep-in-step arms fired a warning as status=partial even though surfaces changed", () => {
    // The live 2026-12-13 kubestellar-mcp v0.9.27 shape: all three config
    // surfaces rewritten, but the drift-test pin arm warned twice because
    // the pin is console-scoped and no v0.9.26 pair exists to rewrite.
    const record = buildSummaryRecord({
      dataChanged: 1,
      lookupChanged: 1,
      sharedChanged: 1,
      driftPinChanged: 0,
      warnings: 2,
    });
    expect(record.status).toBe("partial");
    // The record reports the warning count, it does not change the outcome:
    // the runner still exits 0 (the drift test stays the gate).
    expect(record.success).toBe(true);
  });

  it("keeps status=updated for a zero-warning run that changed only one surface", () => {
    const record = buildSummaryRecord({
      dataChanged: 1,
      lookupChanged: 0,
      sharedChanged: 0,
      driftPinChanged: 0,
      warnings: 0,
    });
    expect(record.status).toBe("updated");
  });

  it("counts a warning with no surface change as partial, not noop (a warned run is never a clean no-op)", () => {
    const record = buildSummaryRecord({
      dataChanged: 0,
      lookupChanged: 0,
      sharedChanged: 0,
      driftPinChanged: 0,
      warnings: 1,
    });
    expect(record.status).toBe("partial");
  });

  it("derives status from the closed vocabulary only", () => {
    for (const surfaces of [0, 1]) {
      for (const warnings of [0, 1, 3]) {
        const record = buildSummaryRecord({
          dataChanged: surfaces,
          lookupChanged: surfaces,
          sharedChanged: surfaces,
          driftPinChanged: surfaces,
          warnings,
        });
        expect(UPDATE_VERSION_STATUSES).toContain(record.status);
      }
    }
  });

  it("emits only bounded fields: no project names, versions, branches, paths, or warning texts", () => {
    const record = buildSummaryRecord({
      dataChanged: 1,
      lookupChanged: 0,
      sharedChanged: 1,
      driftPinChanged: 0,
      warnings: 2,
    });
    expect(Object.keys(record).sort()).toEqual([
      "data_changed",
      "drift_pin_changed",
      "event",
      "lookup_changed",
      "shared_changed",
      "status",
      "success",
      "warnings",
    ]);
    for (const [key, value] of Object.entries(record)) {
      if (key === "status") {
        expect(UPDATE_VERSION_STATUSES).toContain(value);
      } else if (key === "event") {
        expect(value).toBe("update_version_summary");
      } else {
        expect(typeof value === "number" || typeof value === "boolean").toBe(
          true
        );
      }
    }
  });
});

describe("renderSummaryMarkdown", () => {
  it("renders the summary table for an updated run", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord({
        dataChanged: 1,
        lookupChanged: 1,
        sharedChanged: 1,
        driftPinChanged: 0,
        warnings: 0,
      })
    );
    expect(md).toContain("### Version Config Update");
    expect(md).toContain("✅ updated");
    expect(md).not.toContain("partial");
  });

  it("renders the partial marker and out-of-step note for the warned run", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord({
        dataChanged: 1,
        lookupChanged: 1,
        sharedChanged: 1,
        driftPinChanged: 0,
        warnings: 2,
      })
    );
    expect(md).toContain("⚠️ partial");
    expect(md).toContain("| 2 |");
    expect(md).toContain("may now be out of step");
    expect(md).toContain("Detecting a failed sync");
  });

  it("renders the noop marker without an out-of-step note", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord({
        dataChanged: 0,
        lookupChanged: 0,
        sharedChanged: 0,
        driftPinChanged: 0,
        warnings: 0,
      })
    );
    expect(md).toContain("∅ noop");
    expect(md).not.toContain("out of step");
  });
});
