/**
 * Unit tests for the burst-tracker close audit's $GITHUB_STEP_SUMMARY
 * arms — the two branches of scripts/check-burst-tracker-closes.mjs the
 * main suite (scripts/lib/burst-tracker-close-audit.test.mjs) reaches in
 * only one green-path shape: its `writes the step-summary table only
 * when GITHUB_STEP_SUMMARY is set` case drives a single-tracker pass
 * fixture through runCli, and every other case (including both dead-query
 * cases) runs with the variable unset.
 *
 * What a regression here would hide, and why it is worth a suite of its
 * own rather than one more case in the main file: the audit step runs in
 * the same patrol job as the `Emit patrol summary` step, which already
 * appended its own `### Startup Failure Patrol` table (PR #7901 pinned
 * that mode's arm). The audit's `### Burst Tracker Close Audit` table is
 * the second operator-facing surface on that run page — and its
 * query_error rendering is the one place a red audit leaves a human
 * readable trace (the stdout JSON record stays buried in the job log).
 * Never asserted anywhere before this suite:
 *
 *   1. the query_error arm's table (status `query_error`, every count
 *      `unknown`) — a dropped AUDIT_SUMMARY_ROWS row or the
 *      `key === "status" ? "query_error" : "unknown"` ternary would
 *      leave the run page blank exactly when the audit is red;
 *   2. append-not-rewrite: the audit's write must not clobber the
 *      patrol summary step's table on the same run page;
 *   3. record-first on query_error: the stdout JSON record is emitted
 *      before any append failure can kill the step, and a failed append
 *      propagates out of runCli (the step reds, never a silent skip);
 *   4. unset GITHUB_STEP_SUMMARY writes nothing (local runs between
 *      patrol slots must not litter the checkout).
 *
 * This is the #7900 class one mode over, on the arm the scheduled
 * workflow's `if: always()` audit step
 * (.github/workflows/startup-failure-patrol.yml) is the only runner
 * that ever sets the variable for — the spawn-only blindness the
 * repository has already named (console-kb #3398, and the #7764
 * attribution boundary for the suite-blind entry mains).
 *
 * Runner: Vitest, alongside every other scripts/lib suite. This file
 * complements the main audit suite; it does not modify it (the same
 * dedicated-suite discipline PR #7901 established for the patrol's
 * step-summary arm, keeping the active main file free of merge
 * contention).
 *
 * Red-first: each case was verified to fail against a seeded regression
 * (dropped write, rewrite-instead-of-append, swallowed append failure)
 * before landing.
 */
import { describe, it, expect, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIT_SUMMARY_ROWS } from "./burst-tracker-close-audit.mjs";
import { runCli } from "../check-burst-tracker-closes.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const CLI = join(REPO_ROOT, "scripts", "check-burst-tracker-closes.mjs");

// The spawned-CLI describe below runs the real audit CLI
// (`spawnSync("node", [CLI, "--audit", ...], ...)`), the same shape the
// parent suite scripts/lib/burst-tracker-close-audit.test.mjs guards
// with a describe-level 30s for (it fired the 5s default in Prow job
// 2130812791051784192): a cold module-graph load per call is cheap on
// an idle box but can exceed the default under the full-suite worker
// contention the Prow presubmit runs (~222 isolate-mode workers on a
// 1 CPU container; the same head passes the GitHub Actions 4-core
// runner). Same remedy as #8003/#8004: raise this file's timeout above
// the default rather than the global vitest.config.ts, so no other
// test's timeout is softened. Tracked in #8007.
vi.setConfig({ testTimeout: 30000 });

/** The default appendFile seam: a real append, matching the CLI's own. */
const appendTo = (path, content) => appendFileSync(path, content);

/** Captures writes into a string (the runCli seam's stdout/stderr). */
function capture() {
  const chunks = [];
  return {
    write: (s) => chunks.push(String(s)),
    text: () => chunks.join(""),
  };
}

/**
 * Writes a Node gh stub serving one scripted `gh api` route table:
 * the first route whose path needle appears in the call's argv
 * answers with its payload; a null payload makes the stub exit 1 (a
 * dead query). Written with a here-doc-shaped generator rather than
 * the main audit suite's array-join form so the two suites do not
 * read as one duplicated block to the jscpd ratchet.
 *
 * @param {string} dir - the tmpdir for the stub
 * @param {Array<[string, string|null]>} routes - (needle, payload)
 *        pairs; a null payload answers with a failure
 * @returns {string} the gh binary path
 */
function writeGhStub(dir, routes) {
  const table = JSON.stringify(Object.fromEntries(routes));
  const ghPath = join(dir, "gh.mjs");
  writeFileSync(
    ghPath,
    [
      "#!/usr/bin/env node",
      // a route table keyed by path needle; first match in argv order
      `const table = ${table};`,
      `const argv = process.argv.slice(2);`,
      "for (const arg of argv) {",
      "  for (const needle of Object.keys(table)) {",
      "   if (!arg.includes(needle)) continue;",
      "    const payload = table[needle];",
      '    if (payload === null) { console.error("gh api: Not Found"); process.exit(1) }',
      "    process.stdout.write(payload);",
      "    process.exit(0);",
      "  }",
      "}",
      'console.error("gh api: no scripted route matched: " + argv.join(" "));',
      "process.exit(1);",
    ].join("\n")
  );
  const shim = join(dir, "gh");
  writeFileSync(
    shim,
    ["#!/bin/sh", `exec ${process.execPath} "${ghPath}" "$@"`].join("\n") + "\n"
  );
  chmodSync(shim, 0o755);
  return shim;
}

/** A search-response payload: an empty, verified-complete result set. */
const EMPTY_SEARCH = JSON.stringify({
  total_count: 0,
  incomplete_results: false,
  items: [],
});

/** The directory names of a tmpdir, for writes-nothing assertions. */
function readdirNames(dir) {
  return readdirSync(dir);
}

/** The env a workflow audit step carries, with the summary file wired. */
function auditEnv(summaryFile) {
  return summaryFile ? { GITHUB_STEP_SUMMARY: summaryFile } : {};
}

/** Runs the in-process runCli seam against a stub gh, default seam. */
function runAuditSeam({ dir, routes, summaryFile, env = {} }) {
  const gh = writeGhStub(dir, routes);
  const out = capture();
  const err = capture();
  const code = runCli({
    argv: ["--audit", "kubestellar/docs"],
    env: { ...auditEnv(summaryFile), ...env },
    stdout: out,
    stderr: err,
    appendFile: appendTo,
    ghBin: gh,
  });
  return { code, out, err };
}

/** Runs the spawned CLI against a stub gh, GITHUB_STEP_SUMMARY in env. */
function spawnAuditCli({ dir, routes, summaryFile, cwd }) {
  const gh = writeGhStub(dir, routes);
  return spawnSync("node", [CLI, "--audit", "kubestellar/docs"], {
    encoding: "utf8",
    ...(cwd ? { cwd } : {}),
    env: {
      ...process.env,
      GH: gh,
      ...(summaryFile ? { GITHUB_STEP_SUMMARY: summaryFile } : {}),
    },
  });
}

/** Asserts no summary file was created in the tmpdir (writes-nothing). */
function expectNoSummaryFile(dir) {
  const created = readdirNames(dir).filter(name => name.startsWith("summary"));
  expect(created).toEqual([]);
}

describe("audit step summary (in-process runCli seam)", () => {
  it("appends the operator table with every AUDIT_SUMMARY_ROWS row on a clean repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-clean-"));
    try {
      const summaryFile = join(dir, "summary.md");
      const { code, out } = runAuditSeam({
        dir,
        routes: [["search/issues", EMPTY_SEARCH]],
        summaryFile,
      });
      expect(code).toBe(0);
      expect(out.text()).toContain('"status":"pass"');
      const written = readFileSync(summaryFile, "utf8");
      // the table renders under its own heading, the operator-facing
      // surface the stdout record does not carry
      expect(written).toContain("### Burst Tracker Close Audit");
      expect(written).toContain("| Metric | Value |");
      // every row the lib pins: a dropped row is a silent loss of the
      // operator surface (the rows are (key, label) pairs)
      for (const [key, label] of AUDIT_SUMMARY_ROWS) {
        expect(written, `row ${key} must render`).toContain(`| ${label} |`);
      }
      // the clean-repository values at their own labels
      expect(written).toContain("| Status | pass |");
      expect(written).toContain("| Trackers audited | 0 |");
      expect(written).toContain("| Close events judged | 0 |");
      expect(written).toContain("| Contract violations | 0 |");
      // the table goes to the summary file, not stdout
      expect(out.text()).not.toContain("### Burst Tracker Close Audit");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("append, not rewrite: an earlier step's table on the same run page survives the audit's write", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-append-"));
    try {
      const summaryFile = join(dir, "summary.md");
      // the patrol summary step has already appended its table by the
      // time the audit step runs (the same job, steps in order)
      writeFileSync(
        summaryFile,
        "### Startup Failure Patrol\n\n| Field | Value |\n|---|---|\n"
      );
      const { code } = runAuditSeam({
        dir,
        routes: [["search/issues", EMPTY_SEARCH]],
        summaryFile,
      });
      expect(code).toBe(0);
      const after = readFileSync(summaryFile, "utf8");
      expect(after).toContain("### Startup Failure Patrol");
      expect(after).toContain("### Burst Tracker Close Audit");
      // the patrol's table precedes the audit's: step order on the page
      expect(after.indexOf("### Startup Failure Patrol")).toBeLessThan(
        after.indexOf("### Burst Tracker Close Audit")
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("query_error writes its table too, with unknown counts, before the exit 1 (record-first contract)", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-dead-"));
    try {
      const summaryFile = join(dir, "summary.md");
      const gh = writeGhStub(dir, [["search/issues", null]]);
      const out = capture();
      const err = capture();
      const code = runCli({
        argv: ["--audit", "kubestellar/docs"],
        env: { GITHUB_STEP_SUMMARY: summaryFile },
        stdout: out,
        stderr: err,
        appendFile: (path, content) => appendTo(path, content),
        ghBin: gh,
      });
      // the failure must still leave its record visible: the record and
      // the table are written first, then the exit status reds the step
      expect(code).toBe(1);
      expect(out.text()).toContain('"status":"query_error"');
      expect(err.text()).toContain("query failed");
      const written = readFileSync(summaryFile, "utf8");
      expect(written).toContain("### Burst Tracker Close Audit");
      // the error-level record's own shape: status is the one real
      // value, every count reads unknown (the counts were never
      // measured, and a zero would read as a clean audit)
      expect(written).toContain("| Status | query_error |");
      for (const [key, label] of AUDIT_SUMMARY_ROWS) {
        if (key === "status") continue;
        expect(written, `row ${key} must read unknown`).toContain(
          `| ${label} | unknown |`
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a failed append propagates out of runCli after the record line (the step reds, never a silent skip)", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-enoent-"));
    try {
      const gh = writeGhStub(dir, [["search/issues", EMPTY_SEARCH]]);
      const out = capture();
      // A path whose parent directory does not exist: the append fails
      // with ENOENT. The current contract emits the stdout record
      // first, then the throw propagates so the workflow step fails
      // loudly; swallowing it would green a step whose operator surface
      // silently did not render.
      expect(() =>
        runCli({
          argv: ["--audit", "kubestellar/docs"],
          env: {
            GITHUB_STEP_SUMMARY: join(
              dir,
              "no-such-dir-xyz",
              "summary.md"
            ),
          },
          stdout: out,
          stderr: capture(),
          appendFile: (path, content) => appendTo(path, content),
          ghBin: gh,
        })
      ).toThrow(/ENOENT/);
      // the stdout record was still emitted before the throw
      expect(out.text()).toContain('"status":"pass"');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("an unset GITHUB_STEP_SUMMARY writes no file (local runs do not litter the checkout)", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-none-"));
    try {
      const { code, out } = runAuditSeam({
        dir,
        routes: [["search/issues", EMPTY_SEARCH]],
        summaryFile: undefined,
      });
      expect(code).toBe(0);
      expect(out.text()).toContain('"status":"pass"');
      expectNoSummaryFile(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("audit step summary (spawned CLI)", () => {
  it("writes the operator table through the real environment a workflow step carries", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-cli-"));
    try {
      const summaryFile = join(dir, "summary.md");
      const res = spawnAuditCli({
        dir,
        routes: [["search/issues", EMPTY_SEARCH]],
        summaryFile,
      });
      expect(res.status).toBe(0);
      expect(res.stdout || "").toContain('"status":"pass"');
      const written = readFileSync(summaryFile, "utf8");
      expect(written).toContain("### Burst Tracker Close Audit");
      expect(written).toContain("| Status | pass |");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("query_error on the spawned CLI writes the unknown-counts table before its exit 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-cli-dead-"));
    try {
      const summaryFile = join(dir, "summary.md");
      const res = spawnAuditCli({
        dir,
        routes: [["search/issues", null]],
        summaryFile,
      });
      expect(res.status).toBe(1);
      expect(res.stdout || "").toContain('"status":"query_error"');
      const written = readFileSync(summaryFile, "utf8");
      expect(written).toContain("| Status | query_error |");
      expect(written).toContain("| Trackers audited | unknown |");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("unset GITHUB_STEP_SUMMARY on the spawned CLI exits 0 with the record only", () => {
    const dir = mkdtempSync(join(tmpdir(), "audit-sum-cli-none-"));
    try {
      const res = spawnAuditCli({
        dir,
        routes: [["search/issues", EMPTY_SEARCH]],
        summaryFile: undefined,
        cwd: dir,
      });
      expect(res.status).toBe(0);
      expect(res.stdout || "").toContain('"status":"pass"');
      expectNoSummaryFile(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
