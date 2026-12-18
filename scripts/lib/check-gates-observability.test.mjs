/**
 * Unit tests for scripts/lib/check-gates-observability.mjs — the shared
 * CI-observability emitter the twins gates call on every exit path
 * (issue #8044's twins half) and the news-index / nav-reachability gates
 * call on theirs (issue #8082's fifth and sixth gates).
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
  emitNewsIndexObservability,
  reportNewsIndexObservability,
  renderNewsIndexSummaryMarkdown,
  emitNavReachabilityObservability,
  reportNavReachabilityObservability,
  renderNavReachabilitySummaryMarkdown,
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

/** Assert one emit* function never lets a failed $GITHUB_STEP_SUMMARY
 *  append fail the gate: the call must not throw and the stdout line is
 *  still the record. The three emit functions share this contract, so
 *  the shared arm keeps the three assertions one shape (the jscpd
 *  ratchet caught exactly the three-copy version on this suite's first
 *  #8082 cut). */
function expectFailedAppendNeverFailsGate(emitFn, legs) {
  const lines = [];
  expect(() =>
    emitFn(
      legs,
      () => {
        throw new Error("read-only filesystem");
      },
      "/tmp/step-summary.md",
      s => lines.push(s)
    )
  ).not.toThrow();
  // The stdout line is still the record even when the append failed.
  expect(lines).toHaveLength(1);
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
    expectFailedAppendNeverFailsGate(emitTwinsObservability, {
      check: "news-twins",
      pairs: 3,
      drifts: 1,
    });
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

describe("reportNewsIndexObservability (issue #8082)", () => {
  it("logs the bounded CI_OBSERVABILITY line with the article and unlisted counts on a green run", () => {
    const lines = [];
    const line = reportNewsIndexObservability(s => lines.push(s), {
      articles: 17,
      unlisted: 0,
    });
    expect(line).toBe(
      "CI_OBSERVABILITY check=news-index articles=17 unlisted=0 status=pass"
    );
    expect(lines).toEqual([line]);
  });

  it("reports the measured unlisted count and the fail status on a red run", () => {
    const line = reportNewsIndexObservability(() => {}, {
      articles: 17,
      unlisted: 2,
    });
    expect(line).toBe(
      "CI_OBSERVABILITY check=news-index articles=17 unlisted=2 status=fail"
    );
  });

  it("logs exactly one line per call (no article names ride the record)", () => {
    const lines = [];
    reportNewsIndexObservability(s => lines.push(s), {
      articles: 17,
      unlisted: 1,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/\.md/);
  });
});

describe("renderNewsIndexSummaryMarkdown", () => {
  it("renders the pass table with the icon on a complete index", () => {
    const md = renderNewsIndexSummaryMarkdown({ articles: 17, unlisted: 0 });
    expect(md).toContain("## News Index Completeness");
    expect(md).toContain("| 17 | 0 | ✅ pass |");
  });

  it("renders the fail table with the icon on an incomplete index", () => {
    const md = renderNewsIndexSummaryMarkdown({ articles: 17, unlisted: 3 });
    expect(md).toContain("| 17 | 3 | ❌ fail |");
  });
});

describe("emitNewsIndexObservability", () => {
  it("logs the line and appends the table when a summary path is given", () => {
    const lines = [];
    const appends = [];
    emitNewsIndexObservability(
      { articles: 17, unlisted: 0 },
      (p, text) => appends.push([p, text]),
      "/tmp/step-summary.md",
      s => lines.push(s)
    );
    expect(lines).toEqual([
      "CI_OBSERVABILITY check=news-index articles=17 unlisted=0 status=pass",
    ]);
    expect(appends).toHaveLength(1);
    expect(appends[0][0]).toBe("/tmp/step-summary.md");
    expect(appends[0][1]).toContain("## News Index Completeness");
  });

  it("never lets a failed append fail the gate (observability, never a gate)", () => {
    expectFailedAppendNeverFailsGate(emitNewsIndexObservability, {
      articles: 17,
      unlisted: 2,
    });
  });
});

describe("reportNavReachabilityObservability (issue #8082)", () => {
  it("logs the bounded CI_OBSERVABILITY line with the walk counts on a green run", () => {
    const lines = [];
    const line = reportNavReachabilityObservability(s => lines.push(s), {
      files: 235,
      allowlist: 36,
      unreachable: 0,
    });
    expect(line).toBe(
      "CI_OBSERVABILITY check=nav-reachability files=235 allowlist=36 unreachable=0 status=pass"
    );
    expect(lines).toEqual([line]);
  });

  it("reports the measured unreachable count and the fail status on a red run", () => {
    const line = reportNavReachabilityObservability(() => {}, {
      files: 235,
      allowlist: 36,
      unreachable: 4,
    });
    expect(line).toBe(
      "CI_OBSERVABILITY check=nav-reachability files=235 allowlist=36 unreachable=4 status=fail"
    );
  });

  it("logs exactly one line per call (no page paths ride the record)", () => {
    const lines = [];
    reportNavReachabilityObservability(s => lines.push(s), {
      files: 235,
      allowlist: 36,
      unreachable: 1,
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toMatch(/\.md/);
  });
});

describe("renderNavReachabilitySummaryMarkdown", () => {
  it("renders the pass table with the icon on a fully reached tree", () => {
    const md = renderNavReachabilitySummaryMarkdown({
      files: 235,
      allowlist: 36,
      unreachable: 0,
    });
    expect(md).toContain("## Nav Reachability");
    expect(md).toContain("| 235 | 36 | 0 | ✅ pass |");
  });

  it("renders the fail table with the icon on an unreachable page", () => {
    const md = renderNavReachabilitySummaryMarkdown({
      files: 235,
      allowlist: 36,
      unreachable: 2,
    });
    expect(md).toContain("| 235 | 36 | 2 | ❌ fail |");
  });
});

describe("emitNavReachabilityObservability", () => {
  it("logs the line and appends the table when a summary path is given", () => {
    const lines = [];
    const appends = [];
    emitNavReachabilityObservability(
      { files: 235, allowlist: 36, unreachable: 0 },
      (p, text) => appends.push([p, text]),
      "/tmp/step-summary.md",
      s => lines.push(s)
    );
    expect(lines).toEqual([
      "CI_OBSERVABILITY check=nav-reachability files=235 allowlist=36 unreachable=0 status=pass",
    ]);
    expect(appends).toHaveLength(1);
    expect(appends[0][1]).toContain("## Nav Reachability");
  });

  it("never lets a failed append fail the gate (observability, never a gate)", () => {
    expectFailedAppendNeverFailsGate(emitNavReachabilityObservability, {
      files: 235,
      allowlist: 36,
      unreachable: 1,
    });
  });
});

describe("the fifth and sixth gates emit the record from their mains (issue #8082)", () => {
  // The behavioral half, mirroring the twins cases above: spawning the
  // real scripts against the real tree proves each main wires its
  // emitter (a helper that exists but is never called is the dead-emitter
  // shape the doc-drift pin also guards). The spawned process prints its
  // CI_OBSERVABILITY line on stdout whether the tree is green (it is, on
  // main) or drifted; both exit codes keep their pre-existing contract.
  it("check-news-index.mjs logs its CI_OBSERVABILITY line on the green tree", () => {
    const out = spawnCapture("check-news-index.mjs");
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(
      /^CI_OBSERVABILITY check=news-index articles=\d+ unlisted=0 status=pass$/m
    );
  });

  it("check-nav-reachability.mjs logs its CI_OBSERVABILITY line on the green tree", () => {
    const out = spawnCapture("check-nav-reachability.mjs");
    expect(out.code).toBe(0);
    expect(out.stdout).toMatch(
      /^CI_OBSERVABILITY check=nav-reachability files=\d+ allowlist=\d+ unreachable=0 status=pass$/m
    );
  });

  it("check-news-index.mjs reports the unlisted count and exit 1 on an unlisted-article tree", () => {
    // The script resolves its news dir from process.cwd() (the DEFAULT_
    // NEWS_DIR default) and its emitter import from its own location, so
    // the temp tree runs the repo's own script with the fixture news dir
    // as cwd, one unlisted article planted beside a fixture index
    // (articles=2: listed.md and unlisted.md both count; index.md is a
    // NON_ARTICLES entry and is never counted as an article).
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "news-index-rec-"));
    const news = path.join(dir, "docs", "content", "news");
    fs.mkdirSync(news, { recursive: true });
    fs.writeFileSync(
      path.join(news, "index.md"),
      "## April 2026\n- [Listed](./listed.md)\n"
    );
    fs.writeFileSync(path.join(news, "listed.md"), "# Listed");
    fs.writeFileSync(path.join(news, "unlisted.md"), "# Unlisted");
    const cli = path.join(process.cwd(), "scripts", "check-news-index.mjs");
    const run = spawnSync(process.execPath, [cli], {
      encoding: "utf8",
      cwd: dir,
    });
    fs.rmSync(dir, { recursive: true, force: true });
    expect(run.status).toBe(1);
    expect(run.stdout ?? "").toMatch(
      /^CI_OBSERVABILITY check=news-index articles=2 unlisted=1 status=fail$/m
    );
  });
});
