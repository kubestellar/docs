/**
 * Integration tests for the dashboard-lint runner's CI-observability
 * record (issue #8009) - the runner-side side effects the pure helper
 * suite (scripts/lint-dashboard-helpers.test.mjs) cannot pin: the
 * `DASHBOARD_LINT_SUMMARY {...}` stdout line on every exit path, the
 * Markdown append to $GITHUB_STEP_SUMMARY, and the exit codes.
 *
 * Pattern: scripts/jscpd-ratchet.test.mjs - the runner is spawned as a
 * real child against a temp tree (a repo root with its own
 * cluster-objects/ + src/lib/metrics.ts), so no fixture ever touches
 * the real tree, and each tree shape is the exact world the workflow
 * step drives.
 *
 * What a regression here would hide: before issue #8009 the
 * dashboard-lint CI job left no structured record at all (verified on
 * runs 47922531449/47569858844/47374794642: zero CI_OBSERVABILITY /
 * _SUMMARY lines in the job logs, zero bytes in the Summary tab), so a
 * green run and a skipped run were distinguishable only by opening the
 * raw step log. The record is the one grep-able line the job exists to
 * leave behind; the counts it carries (panels/targets/alert rules/
 * declared metrics) are the drift signal that makes a silently-dropped
 * artifact visible before the next #6891-class dashboard drift.
 *
 * The runner is fully top-level side-effecting (it reads the three real
 * files at import time), so like jscpd-ratchet it cannot be imported
 * for its constants; every case drives it through spawnSync with the
 * temp tree as its CWD's repo root.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const RUNNER = fileURLToPath(new URL("./lint-dashboard.mjs", import.meta.url));
const HELPERS = fileURLToPath(
  new URL("./lint-dashboard-helpers.mjs", import.meta.url)
);

// Every case here spawns a real child process
// (`spawnSync(process.execPath, [runnerCopy], ...)`), which can exceed
// vitest's 5000ms default under the full-suite worker contention the
// Prow presubmit runs (~222 isolate-mode workers on a 1 CPU container;
// the same head passes the GitHub Actions 4-core runner). Same remedy
// as scripts/jscpd-ratchet.test.mjs (#8003, the #6923 class): raise
// this file's timeout above the default rather than the global
// vitest.config.ts, so no other test's timeout is softened. Tracked
// in #8007.
vi.setConfig({ testTimeout: 30000 });

/**
 * Build a temp repo root carrying the runner + helpers (the runner
 * resolves repoRoot as scriptDir/.., so the scripts sit one level
 * down) plus the three input files the shapes need. `files` maps
 * repo-relative paths to contents.
 */
function makeTree(files) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "lint-dashboard-record-"));
  mkdirSync(path.join(tmp, "scripts"), { recursive: true });
  // The runner imports js-yaml (a devDependency); symlink the real
  // node_modules so the spawned child resolves exactly the version the
  // workflow's `npm ci` installs.
  symlinkSync(
    path.join(REPO_ROOT, "node_modules"),
    path.join(tmp, "node_modules"),
    "dir"
  );
  writeFileSync(path.join(tmp, "scripts", "lint-dashboard.mjs"), readFileSync(RUNNER, "utf8"));
  writeFileSync(
    path.join(tmp, "scripts", "lint-dashboard-helpers.mjs"),
    readFileSync(HELPERS, "utf8")
  );
  for (const [rel, contents] of Object.entries(files)) {
    const full = path.join(tmp, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  return tmp;
}

/** A well-formed tree: 1 panel, 1 target, 1 alert rule, 1 metric. */
function cleanTreeFiles() {
  return {
    "src/lib/metrics.ts": `export const m = { name: "docs_ok" }\n`,
    "cluster-objects/dashboard.json": JSON.stringify({
      panels: [{ title: "P", targets: [{ expr: "sum(docs_ok)" }] }],
    }),
    "cluster-objects/alerts.yaml": [
      "spec:",
      "  groups:",
      "    - name: g",
      "      rules:",
      "        - alert: A1",
      "          expr: sum(docs_ok)",
      "          annotations:",
      "            summary: s",
      "",
    ].join("\n"),
  };
}

function runRunner(tree, env = {}) {
  return spawnSync(process.execPath, [path.join(tree, "scripts", "lint-dashboard.mjs")], {
    env: { ...process.env, ...env },
    encoding: "utf8",
  });
}

/** Extract and parse the DASHBOARD_LINT_SUMMARY JSON line from stdout. */
function parseSummaryLine(stdout) {
  const line = stdout.split("\n").find((l) => l.startsWith("DASHBOARD_LINT_SUMMARY "));
  expect(line, "the runner must emit one DASHBOARD_LINT_SUMMARY line").toBeDefined();
  return JSON.parse(line.replace(/^DASHBOARD_LINT_SUMMARY /, ""));
}

describe("scripts/lint-dashboard.mjs CI-observability record (issue #8009)", () => {
  let tree;

  beforeEach(() => {
    tree = makeTree(cleanTreeFiles());
  });
  afterEach(() => {
    rmSync(tree, { recursive: true, force: true });
  });

  it("emits one DASHBOARD_LINT_SUMMARY JSON line with the validated-surface counts for a clean run", () => {
    const result = runRunner(tree, { GITHUB_STEP_SUMMARY: "" });

    expect(result.status).toBe(0);
    expect(parseSummaryLine(result.stdout)).toEqual({
      event: "dashboard_lint_summary",
      success: true,
      status: "pass",
      panels: 1,
      targets: 1,
      alert_rules: 1,
      metrics: 1,
      errors: 0,
    });
    // The pre-existing free-text lines are unchanged.
    expect(result.stdout).toContain("Dashboard/alert lint passed.");
    expect(result.stdout).toContain("✓");
  });

  it("emits the record before exit 1 on a check-failure run, with status=fail and the counts still riding it", () => {
    writeFileSync(
      path.join(tree, "cluster-objects/dashboard.json"),
      JSON.stringify({
        panels: [
          { title: "Bad", targets: [{ expr: "sum(unknown_metric)" }] },
          { title: "Ok", targets: [{ expr: "sum(docs_ok)" }] },
        ],
      })
    );

    const result = runRunner(tree, { GITHUB_STEP_SUMMARY: "" });

    expect(result.status).toBe(1);
    const record = parseSummaryLine(result.stdout);
    expect(record.success).toBe(false);
    expect(record.status).toBe("fail");
    // The record reports the outcome, it does not change it: what was
    // checked still rides the record on a red run.
    expect(record.panels).toBe(2);
    expect(record.targets).toBe(2);
    expect(record.errors).toBe(1);
    // The failure banner goes to stderr (console.error), unchanged.
    expect(result.stderr).toContain("Dashboard/alert lint failed.");
  });

  it("records status=parse_error (disjoint from fail) when an artifact cannot be parsed at all", () => {
    writeFileSync(path.join(tree, "cluster-objects/dashboard.json"), "{ not json");

    const result = runRunner(tree, { GITHUB_STEP_SUMMARY: "" });

    expect(result.status).toBe(1);
    const record = parseSummaryLine(result.stdout);
    expect(record.status).toBe("parse_error");
    expect(record.success).toBe(false);
    // An unparsed artifact counts as zero validated surface, never a
    // phantom clean run.
    expect(record.panels).toBe(0);
    expect(record.targets).toBe(0);
  });

  it("appends a Markdown block to GITHUB_STEP_SUMMARY when it is a real path", () => {
    const stepSummaryPath = path.join(tree, "step-summary.md");
    writeFileSync(stepSummaryPath, "PREEXISTING\n");

    const result = runRunner(tree, { GITHUB_STEP_SUMMARY: stepSummaryPath });

    expect(result.status).toBe(0);
    const written = readFileSync(stepSummaryPath, "utf8");
    // An append, not a rewrite: the runner shares the file with every
    // other step on the same job.
    expect(written.startsWith("PREEXISTING\n")).toBe(true);
    expect(written).toContain("### Dashboard / Alert-Rule Lint");
    expect(written).toContain("✅ pass");
    expect(written).toMatch(/\| 1 \| 1 \| 1 \| 1 \| 0 \|/);
  });

  it("still writes the step summary (with the fail marker) on a red run", () => {
    const stepSummaryPath = path.join(tree, "step-summary.md");
    writeFileSync(
      path.join(tree, "cluster-objects/dashboard.json"),
      JSON.stringify({ panels: [{ title: "Bad", targets: [{ expr: "sum(no)" }] }] })
    );

    const result = runRunner(tree, { GITHUB_STEP_SUMMARY: stepSummaryPath });

    expect(result.status).toBe(1);
    const written = readFileSync(stepSummaryPath, "utf8");
    expect(written).toContain("❌ fail");
  });

  it("does not create a step-summary file when GITHUB_STEP_SUMMARY is unset", () => {
    const stepSummaryPath = path.join(tree, "step-summary.md");
    const env = { ...process.env };
    delete env.GITHUB_STEP_SUMMARY;

    const result = spawnSync(
      process.execPath,
      [path.join(tree, "scripts", "lint-dashboard.mjs")],
      { env, encoding: "utf8" }
    );

    expect(result.status).toBe(0);
    expect(existsSync(stepSummaryPath)).toBe(false);
    // The stdout JSON line is still emitted (log-based observability
    // works without CI).
    expect(result.stdout).toContain("DASHBOARD_LINT_SUMMARY ");
  });

  it("survives an unwritable GITHUB_STEP_SUMMARY path: the stdout line is still the record", () => {
    // A directory as the summary path: appendFileSync throws, the
    // catch must swallow it, and the lint must still pass (the
    // summary is observability, never a gate).
    const dirAsPath = path.join(tree, "unwritable-dir");
    mkdirSync(dirAsPath);

    const result = runRunner(tree, { GITHUB_STEP_SUMMARY: dirAsPath });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("DASHBOARD_LINT_SUMMARY ");
    expect(result.stderr).not.toContain("appendFileSync");
  });

  it("counts the declared-metric allow-list the checks ran against", () => {
    writeFileSync(
      path.join(tree, "src/lib/metrics.ts"),
      `export const a = { name: "a_total" }\nexport const b = { name: "b_seconds" }\n`
    );

    const result = runRunner(tree, { GITHUB_STEP_SUMMARY: "" });

    expect(result.status).toBe(1); // neither a_total nor b_seconds is referenced
    expect(parseSummaryLine(result.stdout).metrics).toBe(2);
  });
});
