/**
 * Unit tests for scripts/lib/check-gates-observability.mjs — the shared
 * CI-observability emitter the two twins gates call on every exit path
 * (issue #8044's twins half).
 *
 * The contract under test is the one the Internal Links job's first step
 * established with its own line (#6801): a bounded stdout record plus a
 * best-effort $GITHUB_STEP_SUMMARY table, counts only (never pair names
 * or file paths, which are unbounded), status drawn from the closed
 * pass|fail vocabulary.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  emitTwinsObservability,
  reportTwinsObservability,
  renderTwinsSummaryMarkdown,
} from "./check-gates-observability.mjs";

/** Run one twins script against the real repo tree and capture the exit
 *  code plus stdout (the helper exists to keep the three behavioral
 *  cases below in one shape). */
function spawnCapture(script) {
  const run = spawnSync(process.execPath, [path.join("scripts", script)], {
    encoding: "utf8",
    cwd: process.cwd(),
  });
  return { code: run.status, stdout: run.stdout ?? "" };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("reportTwinsObservability", () => {
  it("logs the bounded CI_OBSERVABILITY line with counts and status on a green run", () => {
    const lines = [];
    const line = reportTwinsObservability(s => lines.push(s), {
      check: "news-twins",
      pairs: 3,
      drifts: 0,
    });
    expect(line).toBe(
      "CI_OBSERVABILITY check=news-twins pairs=3 drifts=0 status=pass"
    );
    expect(lines).toEqual([line]);
  });

  it("reports the real drift count and the fail status on a red run", () => {
    const line = reportTwinsObservability(() => {}, {
      check: "content-twins",
      pairs: 9,
      drifts: 2,
    });
    // The drift count must be the measured number, never a constant: the
    // record is the gate's only aggregate outcome line.
    expect(line).toBe(
      "CI_OBSERVABILITY check=content-twins pairs=9 drifts=2 status=fail"
    );
  });

  it("logs exactly one line per call (no pair names or paths ride the record)", () => {
    const lines = [];
    reportTwinsObservability(s => lines.push(s), {
      check: "news-twins",
      pairs: 3,
      drifts: 1,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/\.md/);
  });
});

describe("renderTwinsSummaryMarkdown", () => {
  it("renders the news gate's table with the fail icon on a drifted set", () => {
    const md = renderTwinsSummaryMarkdown({
      check: "news-twins",
      pairs: 3,
      drifts: 1,
    });
    expect(md).toContain("## News twin drift");
    expect(md).toContain("| 3 | 1 | ❌ fail |");
  });

  it("renders the content gate's table with the pass icon on an identical set", () => {
    const md = renderTwinsSummaryMarkdown({
      check: "content-twins",
      pairs: 9,
      drifts: 0,
    });
    expect(md).toContain("## Content twin drift");
    expect(md).toContain("| 9 | 0 | ✅ pass |");
  });
});

describe("emitTwinsObservability", () => {
  it("logs the line and appends the table when a summary path is given", () => {
    const lines = [];
    const appends = [];
    emitTwinsObservability(
      { check: "news-twins", pairs: 3, drifts: 0 },
      (p, text) => appends.push([p, text]),
      "/tmp/step-summary.md",
      s => lines.push(s)
    );
    expect(lines).toEqual([
      "CI_OBSERVABILITY check=news-twins pairs=3 drifts=0 status=pass",
    ]);
    expect(appends).toHaveLength(1);
    expect(appends[0][0]).toBe("/tmp/step-summary.md");
    expect(appends[0][1]).toContain("## News twin drift");
  });

  it("skips the append entirely when no summary path is set", () => {
    // The env is stubbed, not deleted: CI sets $GITHUB_STEP_SUMMARY for
    // every vitest run, and the emitter's default parameter would read
    // it - the case under test is the explicitly-empty argument, so the
    // test must hold under either ambient value.
    const appends = [];
    vi.stubEnv("GITHUB_STEP_SUMMARY", "/tmp/ambient-step-summary.md");
    emitTwinsObservability(
      { check: "content-twins", pairs: 9, drifts: 0 },
      (p, text) => appends.push([p, text]),
      "",
      () => {}
    );
    vi.unstubAllEnvs();
    expect(appends).toHaveLength(0);
  });

  it("never lets a failed append fail the gate (observability, never a gate)", () => {
    const lines = [];
    expect(() =>
      emitTwinsObservability(
        { check: "news-twins", pairs: 3, drifts: 1 },
        () => {
          throw new Error("read-only filesystem");
        },
        "/tmp/step-summary.md",
        s => lines.push(s)
      )
    ).not.toThrow();
    // The stdout line is still the record even when the append failed.
    expect(lines).toHaveLength(1);
  });
});

describe("the twins gates emit the record from their mains", () => {
  // The behavioral half: spawning the real scripts against the real tree
  // proves the main wires the emitter (a helper that exists but is never
  // called is the dead-emitter shape the doc-drift pin also guards). The
  // spawned process prints its CI_OBSERVABILITY line on stdout whether
  // the tree is green (it is, on main) or drifted; both exit codes keep
  // their pre-existing contract.
  it("check-news-twins.mjs logs its CI_OBSERVABILITY line on the green tree", () => {
    const out = spawnCapture("check-news-twins.mjs");
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(
      /^CI_OBSERVABILITY check=news-twins pairs=\d+ drifts=0 status=pass$/m
    );
  });

  it("check-content-twins.mjs logs its CI_OBSERVABILITY line on the green tree", () => {
    const out = spawnCapture("check-content-twins.mjs");
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(
      /^CI_OBSERVABILITY check=content-twins pairs=\d+ drifts=0 status=pass$/m
    );
  });

  it("check-news-twins.mjs reports the drift count and exit 1 on a drifted tree", () => {
    // The script resolves its news dir relative to its own file, not the
    // cwd, so the temp tree mirrors the repo layout (scripts/ + the news
    // dir) and runs its own copy of the script with one pair drifted.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "news-twins-rec-"));
    fs.mkdirSync(path.join(dir, "scripts", "lib"), { recursive: true });
    fs.copyFileSync(
      path.join(process.cwd(), "scripts/check-news-twins.mjs"),
      path.join(dir, "scripts/check-news-twins.mjs")
    );
    fs.copyFileSync(
      path.join(process.cwd(), "scripts/lib/check-gates-observability.mjs"),
      path.join(dir, "scripts/lib/check-gates-observability.mjs")
    );
    fs.cpSync(
      path.join(process.cwd(), "docs/content/news"),
      path.join(dir, "docs/content/news"),
      { recursive: true }
    );
    fs.appendFileSync(
      path.join(dir, "docs/content/news/index.md"),
      "\ndrifted\n"
    );
    const run = spawnSync(
      process.execPath,
      [path.join(dir, "scripts/check-news-twins.mjs")],
      { encoding: "utf8" }
    );
    fs.rmSync(dir, { recursive: true, force: true });
    expect(run.status).toBe(1);
    expect(run.stdout ?? "").toMatch(
      /^CI_OBSERVABILITY check=news-twins pairs=3 drifts=1 status=fail$/m
    );
  });
});
