/**
 * Unit tests for scripts/vitest-ci-observability-reporter.ts — the pure
 * counting/formatting logic behind the CI_OBSERVABILITY line and
 * $GITHUB_STEP_SUMMARY table emitted on every `vitest run`, plus the
 * `CiObservabilityReporter.onTestRunEnd` hook that wires them together.
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import * as reporterModule from "./vitest-ci-observability-reporter";
import type {
  VitestRunCounts,
  CiObservabilityReporter as CiObservabilityReporterType,
} from "./vitest-ci-observability-reporter";
import type { TestModule, SerializedError } from "vitest/node";
const {
  summarizeTestModules,
  formatObservabilityLine,
  formatStepSummaryTable,
  CiObservabilityReporter,
  coverageSummaryPath,
  runCeilingCheck,
} = reporterModule;
type ReporterClass = CiObservabilityReporterType;

function makeTest(state: "passed" | "failed" | "skipped") {
  return { result: () => ({ state }) };
}

function makeTestModule(
  states: Array<"passed" | "failed" | "skipped">
): TestModule {
  const tests = states.map(makeTest);
  return {
    children: {
      allTests: () => tests,
    },
  } as unknown as TestModule;
}

describe("summarizeTestModules", () => {
  it("counts passed/failed/skipped across all modules and reports pass status", () => {
    const modules = [
      makeTestModule(["passed", "passed"]),
      makeTestModule(["skipped"]),
    ];

    const counts = summarizeTestModules(modules, []);

    expect(counts).toEqual({
      suites: 2,
      tests: 3,
      passed: 2,
      failed: 0,
      skipped: 1,
      status: "pass",
    });
  });

  it("reports fail status when any test failed", () => {
    const modules = [makeTestModule(["passed", "failed"])];

    const counts = summarizeTestModules(modules, []);

    expect(counts.failed).toBe(1);
    expect(counts.status).toBe("fail");
  });

  it("reports fail status on unhandled errors even with zero failed tests", () => {
    const modules = [makeTestModule(["passed"])];
    const unhandledErrors = [
      { message: "boom" },
    ] as unknown as ReadonlyArray<SerializedError>;

    const counts = summarizeTestModules(modules, unhandledErrors);

    expect(counts.failed).toBe(0);
    expect(counts.status).toBe("fail");
  });

  it("handles zero modules", () => {
    expect(summarizeTestModules([], [])).toEqual({
      suites: 0,
      tests: 0,
      passed: 0,
      failed: 0,
      skipped: 0,
      status: "pass",
    });
  });
});

describe("formatObservabilityLine", () => {
  it("emits a single grep-friendly CI_OBSERVABILITY line", () => {
    const counts: VitestRunCounts = {
      suites: 4,
      tests: 10,
      passed: 8,
      failed: 1,
      skipped: 1,
      status: "fail",
    };

    expect(formatObservabilityLine(counts)).toBe(
      "CI_OBSERVABILITY check=vitest tests=10 passed=8 failed=1 skipped=1 suites=4 status=fail"
    );
  });
});

describe("formatStepSummaryTable", () => {
  it("renders a markdown table with every metric", () => {
    const counts: VitestRunCounts = {
      suites: 2,
      tests: 5,
      passed: 5,
      failed: 0,
      skipped: 0,
      status: "pass",
    };

    const table = formatStepSummaryTable(counts);

    expect(table).toContain("## Vitest");
    expect(table).toContain("| Test files | 2 |");
    expect(table).toContain("| Tests | 5 |");
    expect(table).toContain("| Passed | 5 |");
    expect(table).toContain("| Failed | 0 |");
    expect(table).toContain("| Skipped | 0 |");
    expect(table).toContain("| Status | pass |");
  });
});

describe("CiObservabilityReporter.onTestRunEnd", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GITHUB_STEP_SUMMARY;
  });

  it("logs the observability line and skips the step-summary write when unset", () => {
    delete process.env.GITHUB_STEP_SUMMARY;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const appendSpy = vi
      .spyOn(fs, "appendFileSync")
      .mockImplementation(() => {});
    const reporter = new CiObservabilityReporter();

    reporter.onTestRunEnd(
      [makeTestModule(["passed"])],
      [],
      "passed" as unknown as Parameters<ReporterClass["onTestRunEnd"]>[2]
    );

    expect(logSpy).toHaveBeenCalledWith(
      "CI_OBSERVABILITY check=vitest tests=1 passed=1 failed=0 skipped=0 suites=1 status=pass"
    );
    expect(appendSpy).not.toHaveBeenCalled();
  });

  it("appends the step-summary table when GITHUB_STEP_SUMMARY is set", () => {
    process.env.GITHUB_STEP_SUMMARY = "/tmp/step-summary.md";
    vi.spyOn(console, "log").mockImplementation(() => {});
    const appendSpy = vi
      .spyOn(fs, "appendFileSync")
      .mockImplementation(() => {});
    const reporter = new CiObservabilityReporter();

    reporter.onTestRunEnd(
      [makeTestModule(["failed"])],
      [],
      "failed" as unknown as Parameters<ReporterClass["onTestRunEnd"]>[2]
    );

    expect(appendSpy).toHaveBeenCalledWith(
      "/tmp/step-summary.md",
      expect.stringContaining("## Vitest")
    );
  });
});

describe("coverageSummaryPath (issue #8212 wiring)", () => {
  it("resolves coverage/coverage-summary.json under the given cwd", () => {
    expect(coverageSummaryPath("/repo")).toBe(
      path.join("/repo", "coverage", "coverage-summary.json")
    );
  });
});

describe("runCeilingCheck (issue #8212 wiring)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GITHUB_STEP_SUMMARY;
  });

  it("skips (exit 0, no spawn) when no coverage summary exists", () => {
    const spawnSpy = vi.spyOn({ spawnSync }, "spawnSync");
    // an empty temp dir has no coverage/coverage-summary.json
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-"));
    try {
      const code = runCeilingCheck(tmp);
      expect(code).toBe(0);
      expect(spawnSpy).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("runs the ceiling CLI and returns its exit code when a summary exists", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-"));
    try {
      fs.mkdirSync(path.join(tmp, "coverage"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "coverage", "coverage-summary.json"),
        JSON.stringify({
          total: { lines: { pct: 76.5 }, statements: { pct: 76.5 } },
        })
      );
      // The CLI resolves vitest.config.ts from its own module location
      // (the real config), so only the summary is the fixture. The exit
      // is 0 in the warning-only window.
      const writeSpy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation(() => true);
      const errSpy = vi
        .spyOn(process.stderr, "write")
        .mockImplementation(() => true);
      const code = runCeilingCheck(tmp);
      expect(code).toBe(0);
      expect(writeSpy).toHaveBeenCalledWith(
        expect.stringContaining("COVERAGE_RATCHET_CEILING_SUMMARY")
      );
      writeSpy.mockRestore();
      errSpy.mockRestore();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("CiObservabilityReporter.onFinishedReportCoverage ceiling wiring", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.GITHUB_STEP_SUMMARY;
  });

  it("onTestRunEnd emits the counts and does NOT run the ceiling check", () => {
    // The ordering contract (issue #8212's first CI run proved it):
    // onTestRunEnd fires before coverageProvider.reportCoverage()
    // writes the json-summary, so a ceiling check hung there always
    // skipped. The counts line must stay, and no summary probe may
    // happen yet.
    delete process.env.GITHUB_STEP_SUMMARY;
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(fs, "appendFileSync").mockImplementation(() => {});
    const existsSpy = vi
      .spyOn(fs, "existsSync")
      .mockImplementation(p => !String(p).includes("coverage-summary.json"));
    const reporter = new CiObservabilityReporter();

    reporter.onTestRunEnd(
      [makeTestModule(["passed"])],
      [],
      "passed" as unknown as Parameters<ReporterClass["onTestRunEnd"]>[2]
    );

    expect(logSpy).toHaveBeenCalledWith(
      "CI_OBSERVABILITY check=vitest tests=1 passed=1 failed=0 skipped=0 suites=1 status=pass"
    );
    expect(
      existsSpy.mock.calls.some(([p]) =>
        String(p).endsWith(path.join("coverage", "coverage-summary.json"))
      ),
      "onTestRunEnd must not probe coverage-summary.json: the reports are not written yet at that point (the reporter would silently skip)"
    ).toBe(false);
  });

  it("onFinishedReportCoverage probes the summary and skips the spawn when it is absent", () => {
    const existsSpy = vi
      .spyOn(fs, "existsSync")
      .mockImplementation(p => !String(p).includes("coverage-summary.json"));
    const spawnSpy = vi.spyOn({ spawnSync }, "spawnSync");
    const reporter = new CiObservabilityReporter();

    reporter.onFinishedReportCoverage();

    expect(
      existsSpy.mock.calls.some(([p]) =>
        String(p).endsWith(path.join("coverage", "coverage-summary.json"))
      ),
      "onFinishedReportCoverage must probe coverage/coverage-summary.json (the issue #8212 ceiling wiring)"
    ).toBe(true);
    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it("onFinishedReportCoverage runs the ceiling CLI when a summary exists", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-"));
    try {
      fs.mkdirSync(path.join(tmp, "coverage"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "coverage", "coverage-summary.json"),
        JSON.stringify({
          total: { lines: { pct: 76.5 }, statements: { pct: 76.5 } },
        })
      );
      const writeSpy = vi
        .spyOn(process.stdout, "write")
        .mockImplementation(() => true);
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      const reporter = new CiObservabilityReporter();

      // The hook resolves the summary under process.cwd(); write one
      // where it looks, run the hook, then restore. The tempdir copy
      // proves the CLI side (runCeilingCheck(tmp) returns 0 and writes
      // the summary line); the hook side proves the invocation path.
      const repoSummary = path.join(
        process.cwd(),
        "coverage",
        "coverage-summary.json"
      );
      const existed = fs.existsSync(repoSummary);
      fs.mkdirSync(path.dirname(repoSummary), { recursive: true });
      fs.writeFileSync(
        repoSummary,
        JSON.stringify({
          total: { lines: { pct: 76.5 }, statements: { pct: 76.5 } },
        })
      );
      try {
        reporter.onFinishedReportCoverage();
        expect(
          writeSpy.mock.calls.some(args =>
            String(args[0]).includes("COVERAGE_RATCHET_CEILING_SUMMARY")
          ),
          "onFinishedReportCoverage must run the ceiling CLI and surface its summary line"
        ).toBe(true);
      } finally {
        // Remove only the file we wrote - never the coverage/ directory:
        // under `vitest run --coverage` the v8 provider keeps its
        // coverage/.tmp/*.json temp files there until it generates the
        // report AFTER the tests finish, so deleting the directory makes
        // the provider's own read fail with ENOENT (an unhandled error
        // that reds the whole run - the exact finding shape this suite
        // must not introduce).
        if (!existed) fs.rmSync(repoSummary, { force: true });
      }
      // and the CLI itself exits 0 on the tempdir fixture
      expect(runCeilingCheck(tmp)).toBe(0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
