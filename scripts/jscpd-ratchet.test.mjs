/**
 * Integration tests for scripts/jscpd-ratchet.mjs — the thin I/O runner
 * around jscpd-ratchet-helpers.mjs.
 *
 * The helpers have their own unit tests (see
 * jscpd-ratchet-helpers.test.mjs); these tests exercise the runner's
 * observable CI-observability side effects that the helpers cannot pin:
 * the `JSCPD_RATCHET_SUMMARY {...}` stdout line, the Markdown append to
 * $GITHUB_STEP_SUMMARY, and the exit code, following the same
 * subprocess pattern as the sibling runner suites.
 *
 * jscpd itself is NOT run here: it scans src/** + scripts/** and takes
 * minutes. Instead the runner is driven against a stubbed `npx` on PATH
 * that writes a fixed jscpd-report.json (the only jscpd artifact the
 * runner reads), so every test is deterministic and fast.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";

const RUNNER = fileURLToPath(new URL("./jscpd-ratchet.mjs", import.meta.url));
// The runner is fully top-level side-effecting (baseline read, mkdtemp,
// jscpd spawn), so it cannot be imported for its constants; the pin is
// read from the source text instead, which is exactly what the spawn
// template interpolates.
const RUNNER_SOURCE = readFileSync(
  fileURLToPath(new URL("./jscpd-ratchet.mjs", import.meta.url)),
  "utf8"
);
const JSCPD_VERSION = RUNNER_SOURCE.match(
  /export const JSCPD_VERSION = "(\d+\.\d+\.\d+)";/
)?.[1];

// Every runner test here spawns a real child process
// (`runRunner`/`spawnSync(process.execPath, [RUNNER], ...)`), which is
// cheap on an idle box but can exceed vitest's 5000ms default under the
// full-suite worker contention the Prow presubmit runs (isolate mode
// spawns ~222 workers on the `pull-kubestellar-docs-test` container's
// 1 CPU; the same head passes the GitHub Actions 4-core runner). Same
// remedy as scripts/update-version.test.ts (#8003, the #6923 class):
// raise this file's timeout above the default rather than the global
// vitest.config.ts, so no other test's timeout is softened.
// Tracked in #8007.
vi.setConfig({ testTimeout: 30000 });

/** jscpd JSON-report shape the runner reads (report.statistics.total.clones). */
function makeReport(clones) {
  return { statistics: { total: { clones } } };
}

/**
 * Stub `npx` so no real jscpd scan runs. Writes the requested clone
 * count as jscpd-report.json into the --output dir (the last argv
 * token) and exits 0, exactly like the jscpd invocation the runner
 * makes.
 */
function makeNpxStub(binDir, clones) {
  const stub = path.join(binDir, "npx");
  const script = [
    "#!/usr/bin/env node",
    `const fs = require('node:fs');`,
    // The runner passes --output <dir> last; jscpd writes
    // jscpd-report.json there.
    `const outDir = process.argv[process.argv.length - 1];`,
    `const path = require('node:path');`,
    `fs.writeFileSync(path.join(outDir, 'jscpd-report.json'),`,
    `  JSON.stringify(${JSON.stringify(makeReport(clones))}));`,
  ].join("\n");
  writeFileSync(stub, script);
  chmodSync(stub, 0o755);
  return stub;
}

describe("scripts/jscpd-ratchet.mjs runner", () => {
  let tmp;
  let binDir;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), "jscpd-ratchet-runner-"));
    binDir = path.join(tmp, "bin");
    mkdirSync(binDir);
    // The runner reads jscpd-baseline.json from its CWD.
    writeFileSync(
      path.join(tmp, "jscpd-baseline.json"),
      JSON.stringify({ clones: 14 })
    );
  });
  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function runRunner({ clones, env = {} }) {
    makeNpxStub(binDir, clones);
    return spawnSync(process.execPath, [RUNNER], {
      cwd: tmp,
      env: {
        ...process.env,
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
        ...env,
      },
      encoding: "utf8",
    });
  }

  it("emits one JSCPD_RATCHET_SUMMARY JSON line on stdout for a pass at baseline", () => {
    const result = runRunner({ clones: 14, env: { GITHUB_STEP_SUMMARY: "" } });

    expect(result.status).toBe(0);
    const line = result.stdout
      .split("\n")
      .find(l => l.startsWith("JSCPD_RATCHET_SUMMARY "));
    expect(line).toBeDefined();
    const parsed = JSON.parse(line.replace(/^JSCPD_RATCHET_SUMMARY /, ""));
    expect(parsed).toEqual({
      event: "jscpd_ratchet_summary",
      success: true,
      clones: 14,
      baseline: 14,
      status: "pass",
    });
  });

  it("exits 1 with success=false and status=regression when clones grow past the baseline", () => {
    const result = runRunner({ clones: 16, env: { GITHUB_STEP_SUMMARY: "" } });

    expect(result.status).toBe(1);
    const line = result.stdout
      .split("\n")
      .find(l => l.startsWith("JSCPD_RATCHET_SUMMARY "));
    const parsed = JSON.parse(line.replace(/^JSCPD_RATCHET_SUMMARY /, ""));
    expect(parsed.success).toBe(false);
    expect(parsed.status).toBe("regression");
    expect(parsed.clones).toBe(16);
    // The ::error:: annotation still reaches stderr (unchanged behavior).
    expect(result.stderr).toContain("::error::Duplication increased");
  });

  it("reports status=ratchet_down (still success) when clones drop below the baseline", () => {
    const result = runRunner({ clones: 10, env: { GITHUB_STEP_SUMMARY: "" } });

    expect(result.status).toBe(0);
    const line = result.stdout
      .split("\n")
      .find(l => l.startsWith("JSCPD_RATCHET_SUMMARY "));
    const parsed = JSON.parse(line.replace(/^JSCPD_RATCHET_SUMMARY /, ""));
    expect(parsed.success).toBe(true);
    expect(parsed.status).toBe("ratchet_down");
    // The ratchet-down ::notice:: still reaches stdout (unchanged behavior).
    expect(result.stdout).toContain("::notice::Duplication decreased");
  });

  it("appends a Markdown block to GITHUB_STEP_SUMMARY when it is a real path", () => {
    const stepSummaryPath = path.join(tmp, "step-summary.md");
    writeFileSync(stepSummaryPath, "PREEXISTING\n");

    const result = runRunner({
      clones: 16,
      env: { GITHUB_STEP_SUMMARY: stepSummaryPath },
    });

    // Regression exits 1, but the summary is still written (if: always()
    // semantics for the record, matching how the CI job surfaces it).
    expect(result.status).toBe(1);
    const written = readFileSync(stepSummaryPath, "utf8");
    expect(written.startsWith("PREEXISTING\n")).toBe(true);
    expect(written).toContain("### JSCPD Duplication Ratchet");
    expect(written).toContain("❌ regression");
    expect(written).toMatch(/\| 16 \| 14 \| regression \|/);
  });

  it("does not create a step-summary file when GITHUB_STEP_SUMMARY is unset", () => {
    const stepSummaryPath = path.join(tmp, "step-summary.md");
    const env = { ...process.env };
    delete env.GITHUB_STEP_SUMMARY;

    makeNpxStub(binDir, 14);
    const result = spawnSync(process.execPath, [RUNNER], {
      cwd: tmp,
      env: { ...env, PATH: `${binDir}${path.delimiter}${env.PATH}` },
      encoding: "utf8",
    });

    expect(result.status).toBe(0);
    expect(existsSync(stepSummaryPath)).toBe(false);
    // The stdout JSON line is still emitted (log-based observability
    // works without CI).
    expect(result.stdout).toContain("JSCPD_RATCHET_SUMMARY ");
  });

  it("fetches jscpd at an exact pinned version, never a mutable package name", () => {
    // kubestellar/console#25319 ruling (the docs instance): the runner's
    // npx fetch must name an exact version, because `--yes jscpd`
    // resolves registry `latest` at run time inside the PR
    // duplication-check gate and jscpd is absent from package-lock.json.
    // This test fails if the version suffix is dropped or the constant
    // stops matching an exact x.y.z. The stub records the argv it was
    // handed, so the assertion pins the real spawn spec.
    expect(JSCPD_VERSION, "JSCPD_VERSION must be an exact x.y.z pin").toMatch(
      /^\d+\.\d+\.\d+$/
    );
    const stub = path.join(binDir, "npx");
    writeFileSync(stub, [
      "#!/usr/bin/env node",
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      "fs.appendFileSync(process.env.PIN_TEST_ARGV, JSON.stringify(process.argv.slice(2)) + '\\n');",
      "const outDir = process.argv[process.argv.length - 1];",
      `fs.writeFileSync(path.join(outDir, 'jscpd-report.json'),`,
      `  JSON.stringify({ statistics: { total: { clones: 14 } } }));`,
    ].join("\n"));
    chmodSync(stub, 0o755);
    const argvLog = path.join(tmp, "npx-argv.log");
    writeFileSync(argvLog, "");

    const result = spawnSync(process.execPath, [RUNNER], {
      cwd: tmp,
      env: {
        ...process.env,
        PATH: `${binDir}${path.delimiter}${process.env.PATH}`,
        GITHUB_STEP_SUMMARY: "",
        PIN_TEST_ARGV: argvLog,
      },
      encoding: "utf8",
    });

    expect(result.status).toBe(0);
    const callsMade = readFileSync(argvLog, "utf8")
      .split("\n")
      .filter(Boolean)
      .map(l => JSON.parse(l));
    expect(callsMade.length).toBe(1);
    expect(callsMade[0][1]).toBe(`jscpd@${JSCPD_VERSION}`);
    expect(callsMade[0][1]).toMatch(/^jscpd@\d+\.\d+\.\d+$/);
  });
});
