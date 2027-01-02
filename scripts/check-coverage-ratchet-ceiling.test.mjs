/**
 * Unit and integration tests for
 * scripts/check-coverage-ratchet-ceiling.mjs — the CLI runner around
 * coverage-thresholds-ceiling-helpers.mjs (issue #8212, the accepted
 * console-kb#4123 ruling ported to this repository's vitest stack).
 *
 * The helpers have their own unit tests (see
 * coverage-thresholds-ceiling-helpers.test.mjs); these tests exercise
 * the runner's surfaces the helpers cannot pin:
 *
 *   1. parseGlobalThresholds() — the textual vitest.config.ts parse:
 *      global floors extracted, per-glob keys ignored, comments never
 *      parsed as floors, a missing thresholds block reported as null.
 *   2. The CLI's exit contract on fixture inputs: exit 0 with the
 *      COVERAGE_RATCHET_CEILING_SUMMARY line (warning-only window),
 *      exit 2 with a named error on a missing or malformed
 *      coverage-summary.json (a broken detector must not read green).
 *   3. The real-tree enforcement arm (the check-aw-lock-drift.test.mjs
 *      #8208 shape): the CLI runs against the actual vitest.config.ts,
 *      so a config edit that breaks the parse (a renamed thresholds
 *      key, a restructured block) surfaces in `npm test` instead of
 *      silently skipping on the next coverage run. The vitest
 *      workflow's paths filter covers scripts/** and
 *      vitest.config.ts, so this arm fires on exactly the edits that
 *      could break the parse.
 */
import { describe, it, expect, vi } from "vitest";

// This suite's arms spawn a `node` CLI subprocess (runCLI / the
// default-path invocation below), which fits comfortably inside
// vitest's 5000ms default on the GitHub Actions 4-core runner but can
// exceed it under the full-suite worker contention the prow
// `pull-kubestellar-docs-test` presubmit runs (~222 isolate-mode
// workers on a 1 CPU container; the same head passes GitHub-side -
// runbooks/prow-presubmit-slow-runner-timeouts.md, the #8000 class).
// Same remedy as scripts/lib/startup-failure-patrol.test.mjs and the
// other spawn-heavy suites: raise this file's timeout above the
// default rather than the global vitest.config.ts, so no other test's
// timeout is softened. Tracked in #8000 / #8007.
vi.setConfig({ testTimeout: 30000 });
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseGlobalThresholds } from "./check-coverage-ratchet-ceiling.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const CLI = join(__dirname, "check-coverage-ratchet-ceiling.mjs");

/** The #8209 evidence numbers: measured union on main 711473ea8. */
const MEASURED_SUMMARY = {
  total: {
    lines: { total: 5730, covered: 4473, skipped: 0, pct: 78.06 },
    statements: { total: 5730, covered: 4473, skipped: 0, pct: 78.06 },
    functions: { total: 1162, covered: 1050, skipped: 0, pct: 90.36 },
    branches: { total: 4018, covered: 3254, skipped: 0, pct: 80.99 },
  },
};

/** The current floors: #8298's 2026-12-30 union bump, with the
 * branches floor re-pinned to 78 by the #8329 branch (2027-01-02,
 * ceil(79.85 - 2) after the #8325 + #8329 branch-heavy scripts/ mains
 * eroded the 80 floor's margin - vitest's own threshold check reds the
 * run at birth, the #8209 inversion). */
const CURRENT_FLOORS = {
  lines: 77,
  statements: 77,
  functions: 89,
  branches: 78,
};

function makeTmpDir() {
  return mkdtempSync(join(tmpdir(), "coverage-ceiling-"));
}

/** Slack-inside-the-band totals: every metric 1.5 over its floor. */
const BAND_TOTALS = {
  lines: { pct: 76.5 },
  statements: { pct: 76.5 },
  functions: { pct: 89.5 },
  branches: { pct: 81.5 },
};

/** Write a healthy-band coverage-summary.json + the floors config. */
function writeBandFixture(dir) {
  writeFileSync(
    join(dir, "coverage-summary.json"),
    JSON.stringify({ total: BAND_TOTALS })
  );
  writeFileSync(
    join(dir, "vitest.config.ts"),
    `thresholds: { lines: 75, statements: 75, functions: 88, branches: 80 }`
  );
}

/** Run the CLI with explicit paths; returns {status, stdout, stderr}. */
function runCLI(summaryPath, configPath) {
  const run = spawnSync(
    process.execPath,
    [
      CLI,
      ...(summaryPath ? [summaryPath] : []),
      ...(configPath ? [configPath] : []),
    ],
    { encoding: "utf8", cwd: REPO_ROOT }
  );
  return {
    status: run.status,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
  };
}

describe("parseGlobalThresholds", () => {
  it("extracts the real config's global floors", () => {
    const floors = parseGlobalThresholds(join(REPO_ROOT, "vitest.config.ts"));
    expect(floors).toEqual(CURRENT_FLOORS);
  });

  it("reads global floors and ignores per-glob scoped keys", () => {
    const dir = makeTmpDir();
    try {
      const cfg = join(dir, "vitest.config.ts");
      writeFileSync(
        cfg,
        [
          "export default defineConfig({",
          "  test: {",
          "    coverage: {",
          "      thresholds: {",
          "        // comment naming lines: 99 must not parse",
          "        lines: 77,",
          "        statements: 77,",
          "        functions: 89,",
          "        branches: 78,",
          "        'src/**': { lines: 96, statements: 95 },",
          "        'scripts/**': { statements: 47, lines: 45 },",
          "      },",
          "    },",
          "  },",
          "})",
        ].join("\n")
      );
      expect(parseGlobalThresholds(cfg)).toEqual(CURRENT_FLOORS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns null when no thresholds block exists", () => {
    const dir = makeTmpDir();
    try {
      const cfg = join(dir, "vitest.config.ts");
      writeFileSync(cfg, "export default defineConfig({ test: {} })");
      expect(parseGlobalThresholds(cfg)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("brace-matches the per-glob sub-objects without ending the block early", () => {
    const dir = makeTmpDir();
    try {
      const cfg = join(dir, "vitest.config.ts");
      // A naive first-close-brace parse would stop at 'src/**'s inner
      // '}' and return a block that still parses lines but truncates
      // before the later keys; brace matching keeps the whole block.
      // Global floors must precede the per-glob keys (the real
      // config's shape and the documented vitest convention: the
      // un-scoped keys are the union backstop listed first).
      writeFileSync(
        cfg,
        [
          "thresholds: {",
          "  lines: 75,",
          "  statements: 75,",
          "  'src/**': { lines: { nested: 96 }, statements: 95 },",
          "  'scripts/**': { statements: 47 },",
          "}",
        ].join("\n")
      );
      const floors = parseGlobalThresholds(cfg);
      expect(floors).toEqual({ lines: 75, statements: 75 });
      // the per-glob numbers never leak into the global set
      expect(floors).not.toHaveProperty("nested");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("CLI exit contract (fixtures)", () => {
  it("exits 0 with the observability line on a healthy summary (warning-only window)", () => {
    const dir = makeTmpDir();
    try {
      const summary = join(dir, "coverage-summary.json");
      // Slack inside the band: 76.5 vs 75 = 1.5, under the tolerance.
      writeFileSync(
        summary,
        JSON.stringify({
          total: {
            lines: { pct: 76.5 },
            statements: { pct: 76.5 },
            functions: { pct: 89.5 },
            branches: { pct: 81.5 },
          },
        })
      );
      const cfg = join(dir, "vitest.config.ts");
      writeFileSync(
        cfg,
        `thresholds: { lines: 75, statements: 75, functions: 88, branches: 80 }`
      );
      const run = runCLI(summary, cfg);
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("COVERAGE_RATCHET_CEILING_SUMMARY");
      expect(run.stdout).toContain('"status":"pass"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names the stale metrics and the suggested bump, still exit 0 (the ruling's window)", () => {
    const dir = makeTmpDir();
    try {
      const summary = join(dir, "coverage-summary.json");
      writeFileSync(summary, JSON.stringify(MEASURED_SUMMARY));
      const cfg = join(dir, "vitest.config.ts");
      writeFileSync(
        cfg,
        `thresholds: { lines: 75, statements: 75, functions: 88, branches: 80 }`
      );
      const run = runCLI(summary, cfg);
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("::notice::");
      expect(run.stdout).toContain("is stale");
      expect(run.stdout).toContain("statements: 76");
      // the suggestion is floor-aware: never the current floor (a
      // no-op) and never below it (a lowering) - the live CI run at
      // this PR's head emitted both before the fix
      expect(run.stdout).not.toContain("Suggested bump - statements: 75 ");
      expect(run.stdout).not.toContain("functions: 87 ");
      expect(run.stdout).toContain('"status":"stale_floors"');
      // every thresholded metric appears in the record's floors block
      expect(run.stdout).toContain(
        '"floors":{"lines":75,"statements":75,"functions":88,"branches":80}'
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 with a named error when the coverage summary is missing", () => {
    const dir = makeTmpDir();
    try {
      const run = runCLI(
        join(dir, "nope.json"),
        join(REPO_ROOT, "vitest.config.ts")
      );
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("not found");
      expect(run.stderr).toContain("vitest run --coverage");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 on a malformed coverage summary (broken detector is not green)", () => {
    const dir = makeTmpDir();
    try {
      const summary = join(dir, "coverage-summary.json");
      writeFileSync(summary, "{ not json");
      const run = runCLI(summary, join(REPO_ROOT, "vitest.config.ts"));
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("cannot parse");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 when the summary has no numeric total block", () => {
    const dir = makeTmpDir();
    try {
      const summary = join(dir, "coverage-summary.json");
      writeFileSync(summary, JSON.stringify({ total: {} }));
      const run = runCLI(summary, join(REPO_ROOT, "vitest.config.ts"));
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("no numeric total block");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits 2 when the config has no thresholds block", () => {
    const dir = makeTmpDir();
    try {
      const summary = join(dir, "coverage-summary.json");
      writeFileSync(summary, JSON.stringify(MEASURED_SUMMARY));
      const cfg = join(dir, "vitest.config.ts");
      writeFileSync(cfg, "export default {}");
      const run = runCLI(summary, cfg);
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("no global thresholds");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("appends the step-summary table when GITHUB_STEP_SUMMARY names a writable path", () => {
    const dir = makeTmpDir();
    try {
      writeBandFixture(dir);
      const stepSummary = join(dir, "step.md");
      const run = spawnSync(
        process.execPath,
        [
          CLI,
          join(dir, "coverage-summary.json"),
          join(dir, "vitest.config.ts"),
        ],
        {
          encoding: "utf8",
          cwd: REPO_ROOT,
          env: { ...process.env, GITHUB_STEP_SUMMARY: stepSummary },
        }
      );
      expect(run.status).toBe(0);
      const written = readFileSync(stepSummary, "utf8");
      expect(written).toContain("### Coverage Thresholds Ceiling");
      expect(written).toContain("| lines | 75 |");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("real tree: the config parse the CI run depends on", () => {
  it("the real vitest.config.ts parses to the four global floors", () => {
    // The ceiling check runs from the CiObservabilityReporter on every
    // `vitest run --coverage` with no arguments, reading the real
    // config by its default path. This arm pins that the parse still
    // finds the thresholds block after a config edit: a restructure
    // that breaks it would make the check exit 2 (named error) on
    // every coverage run, and a silent null would make it skip.
    const floors = parseGlobalThresholds(join(REPO_ROOT, "vitest.config.ts"));
    expect(
      floors,
      "vitest.config.ts's thresholds block no longer parses to global floors; the coverage thresholds ceiling check (issue #8212) cannot run - fix parseGlobalThresholds or the config shape together"
    ).toEqual(CURRENT_FLOORS);
    // and the json-summary reporter entry the check reads is wired
    const configSrc = readFileSync(join(REPO_ROOT, "vitest.config.ts"), "utf8");
    expect(
      configSrc.includes("'json-summary'"),
      "vitest.config.ts's coverage.reporter must keep 'json-summary' - the ceiling check reads coverage/coverage-summary.json (issue #8212)"
    ).toBe(true);
  });

  it("the CLI resolves both default paths on the real tree when a summary exists", () => {
    // The reporter invokes the CLI with the summary path explicitly;
    // the zero-argument form (default paths) is the maintainer's local
    // invocation. Without a coverage/ dir this arm would exercise
    // nothing, so it writes a fixture summary where the CLI looks and
    // cleans up after itself. Skipped when a real coverage run left
    // its own summary on disk (that file is gitignored; do not touch).
    const realSummary = join(REPO_ROOT, "coverage", "coverage-summary.json");
    if (existsSync(realSummary)) {
      // A real run's summary is present: run the CLI against it and
      // assert only the exit contract (its numbers are the tree's).
      const run = runCLI(realSummary, join(REPO_ROOT, "vitest.config.ts"));
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("COVERAGE_RATCHET_CEILING_SUMMARY");
      return;
    }
    const coverageDir = join(REPO_ROOT, "coverage");
    const created = !existsSync(coverageDir);
    try {
      if (created) mkdirSync(coverageDir, { recursive: true });
      // The 2027-01-02 measured baseline (run 53335666501, the #8329
      // branch's numbers): against the re-pinned 77/77/89/78 floors
      // every metric sits inside the 2-point tolerance (0.70 L / 0.63 S
      // / 1.18 F / 1.85 B), so the default-path invocation reads the
      // ratchet healthy - the exact confirmation the re-pin contract
      // asks for.
      writeFileSync(
        realSummary,
        JSON.stringify({
          total: {
            lines: { pct: 77.7 },
            statements: { pct: 77.63 },
            functions: { pct: 90.18 },
            branches: { pct: 79.85 },
          },
        })
      );
      const run = spawnSync(process.execPath, [CLI], {
        encoding: "utf8",
        cwd: REPO_ROOT,
      });
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("COVERAGE_RATCHET_CEILING_SUMMARY");
      expect(run.stdout).toContain('"status":"pass"');
    } finally {
      if (!created) {
        // we overwrote a file that did not exist a moment ago only
        // because existsSync raced; be conservative and remove ours
      }
      rmSync(realSummary, { force: true });
      if (created) rmSync(coverageDir, { recursive: true, force: true });
    }
  });
});
