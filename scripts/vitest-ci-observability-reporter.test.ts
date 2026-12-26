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

// The exit-code propagation arm (PR #8213 review finding) needs the
// ceiling CLI's spawn to report a non-zero status without flipping
// ENFORCE_STALE_FLOORS (which stays false on this branch per the
// ruling). vi.spyOn cannot touch node:child_process's ESM namespace
// ("Cannot redefine property: spawnSync"), so the spawn is stubbed
// through vi.mock with a mutable status the zero-exit arm can flip.
// Default 0: every other test in this file either never spawns (no
// summary on disk) or expects the warning-only exit, so the default
// keeps their real-CLI behavior via the mock delegating to the
// original spawnSync.
let mockSpawnStatus = 0;
// Every spawn that reaches the mock, delegate or stub (issue #8233):
// the no-spawn arms count this instead of spying on a throwaway object
// literal, which cannot observe the reporter's own module import.
let mockSpawnCalls = 0;
vi.mock("node:child_process", async importOriginal => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawnSync: ((
      ...args: Parameters<typeof spawnSync>
    ): ReturnType<typeof spawnSync> => {
      mockSpawnCalls += 1;
      return mockSpawnStatus === 0
        ? (actual.spawnSync as typeof spawnSync)(...args)
        : ({
            status: mockSpawnStatus,
            stdout: "::error::enforced (stubbed ceiling exit)",
            stderr: "",
            error: undefined,
          } as ReturnType<typeof spawnSync>);
    }) as typeof spawnSync,
  };
});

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
    // The no-spawn half is asserted through the module mock above, the
    // same shape the exit-code propagation arm uses: vi.spyOn cannot
    // touch node:child_process's ESM namespace, and a spy on a fresh
    // object literal ({ spawnSync }) observes nothing the reporter does
    // (issue #8233: the old arm passed unconditionally). mockSpawnCalls
    // counts every call that reaches the mock, delegate or stub, so a
    // future edit that makes the skip path spawn fails here.
    const before = mockSpawnCalls;
    // an empty temp dir has no coverage/coverage-summary.json
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-"));
    try {
      const code = runCeilingCheck(tmp);
      expect(code).toBe(0);
      expect(mockSpawnCalls).toBe(before);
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
    // The no-spawn half counts calls through the module mock (the
    // vi.spyOn({ spawnSync }) shape this arm used before was vacuous -
    // issue #8233: the reporter imports spawnSync through its own
    // module binding, so a spy on a throwaway object literal never saw
    // it and the assertion passed unconditionally).
    const before = mockSpawnCalls;
    const reporter = new CiObservabilityReporter();

    reporter.onFinishedReportCoverage();

    expect(
      existsSpy.mock.calls.some(([p]) =>
        String(p).endsWith(path.join("coverage", "coverage-summary.json"))
      ),
      "onFinishedReportCoverage must probe coverage/coverage-summary.json (the issue #8212 ceiling wiring)"
    ).toBe(true);
    expect(mockSpawnCalls).toBe(before);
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

  it("runCeilingCheck folds a non-zero ceiling exit into process.exitCode (PR #8213 review finding)", () => {
    // The enforcement arm's flip moment: ENFORCE_STALE_FLOORS=true makes
    // the CLI exit 1, but the vitest workflow invokes only
    // `npx vitest run --coverage` - the hook is the only automated path
    // that runs the check - so unless the code is folded into
    // process.exitCode the job stays green while printing ::error::.
    // The spawn is stubbed through the module mock above (the ESM
    // namespace of node:child_process cannot be vi.spyOn'd); the
    // stubbed status plays the enforced CLI's exit 1 without flipping
    // ENFORCE_STALE_FLOORS, which stays false on this branch per the
    // ruling.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-"));
    const before = process.exitCode;
    try {
      fs.mkdirSync(path.join(tmp, "coverage"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "coverage", "coverage-summary.json"),
        JSON.stringify({ total: { lines: { pct: 78.06 } } })
      );
      vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      mockSpawnStatus = 1;
      const code = runCeilingCheck(tmp);
      expect(code).toBe(1);
      expect(process.exitCode).toBe(1);
      // and Math.max never downgrades a failure vitest already recorded
      process.exitCode = 2;
      runCeilingCheck(tmp);
      expect(process.exitCode).toBe(2);
    } finally {
      mockSpawnStatus = 0;
      // restore the pre-test exitCode (undefined on a green test run)
      process.exitCode = before;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("runCeilingCheck leaves process.exitCode untouched on a zero ceiling exit", () => {
    // The default mock delegates to the real spawnSync (mockSpawnStatus
    // stays 0 outside the fold arm's body), so this arm runs the real
    // CLI on an in-band fixture (76.5 over a floor of 75 = 1.5pp, under
    // the tolerance) and pins the zero-exit side of the contract: the
    // fold is conditional on code !== 0, so a green ceiling check never
    // touches process.exitCode.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rpt-"));
    const before = process.exitCode;
    try {
      fs.mkdirSync(path.join(tmp, "coverage"), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, "coverage", "coverage-summary.json"),
        JSON.stringify({ total: { lines: { pct: 76.5 } } })
      );
      vi.spyOn(process.stdout, "write").mockImplementation(() => true);
      vi.spyOn(process.stderr, "write").mockImplementation(() => true);
      const code = runCeilingCheck(tmp);
      expect(code).toBe(0);
      expect(process.exitCode).toBe(before);
    } finally {
      process.exitCode = before;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
