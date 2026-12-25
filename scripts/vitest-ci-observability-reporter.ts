/**
 * vitest-ci-observability-reporter.ts — a custom Vitest reporter that emits a
 * single bounded, grep-friendly `CI_OBSERVABILITY` line (and a short
 * $GITHUB_STEP_SUMMARY table) summarizing a `vitest run` invocation.
 *
 * The exit-code propagation test arm stubs spawnSync through
 * vi.mock("node:child_process") on the test side (the ESM namespace
 * cannot be redefined by vi.spyOn), so nothing here is re-exported for
 * the tests.
 *
 * Why a reporter and not a wrapping script: `.github/workflows/vitest.yml`
 * invokes `npx vitest run --coverage` directly, with no wrapping script to
 * edit the way `check-internal-links.ts` / `fuzz-mdx-sanitizer.ts` do, and
 * agent tokens cannot write to `.github/workflows/*`. Registering this as a
 * Vitest reporter (via `vitest.config.ts`'s `test.reporters`) runs it as part
 * of every `vitest run` invocation regardless of how it's invoked, so no
 * workflow edit is required.
 *
 * Only aggregate counts are emitted — no test names, file paths, or error
 * text (those remain in the existing default reporter's output, unbounded
 * and unchanged).
 *
 * Coverage-run extension (issue #8212): when the coverage provider
 * wrote its reports (every `vitest run --coverage`), the reporter runs
 * the coverage thresholds ceiling check
 * (scripts/check-coverage-ratchet-ceiling.mjs) through vitest's
 * onFinishedReportCoverage hook, which fires after
 * coverageProvider.reportCoverage() has written every reporter file -
 * onTestRunEnd fires BEFORE the reports are written (vitest 5's
 * TestRun.end reports onCoverage then onTestRunEnd, and only then does
 * the runner call reportCoverage), so a ceiling check hung off
 * onTestRunEnd always finds no coverage-summary.json and silently
 * skips: the green-reads-nothing shape this issue exists to close. The
 * check compares the measured global totals against
 * vitest.config.ts's global floors and flags both drift directions of
 * the hand-pinned-floor defect (stale floors; at-birth margins - the
 * #8209 failure mode). It is warning-only until ENFORCE_STALE_FLOORS
 * flips in its helpers, at which point the check's non-zero exit is
 * folded into process.exitCode (Math.max, never downgrading a failure
 * vitest already recorded) so the vitest process itself ends non-zero
 * - the vitest workflow invokes only `npx vitest run --coverage`, so
 * this hook is the only automated path that runs the check and an
 * unpropagated exit code would leave the CI job green while printing
 * ::error:: (PR #8213 review finding). The hook itself never fires
 * without a coverage provider, so a plain `vitest run` without
 * --coverage grows no new output and no exit change.
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import type {
  Reporter,
  TestModule,
  SerializedError,
  TestRunEndReason,
} from "vitest/node";

export interface VitestRunCounts {
  suites: number;
  tests: number;
  passed: number;
  failed: number;
  skipped: number;
  status: "pass" | "fail";
}

/** Pure counting logic, extracted so it can be unit tested without a real Vitest run. */
export function summarizeTestModules(
  testModules: ReadonlyArray<TestModule>,
  unhandledErrors: ReadonlyArray<SerializedError>
): VitestRunCounts {
  let passed = 0;
  let failed = 0;
  let skipped = 0;

  for (const testModule of testModules) {
    for (const test of testModule.children.allTests()) {
      const state = test.result().state;
      if (state === "passed") passed++;
      else if (state === "failed") failed++;
      else if (state === "skipped") skipped++;
    }
  }

  const tests = passed + failed + skipped;
  const status: VitestRunCounts["status"] =
    failed > 0 || unhandledErrors.length > 0 ? "fail" : "pass";

  return { suites: testModules.length, tests, passed, failed, skipped, status };
}

export function formatObservabilityLine(counts: VitestRunCounts): string {
  return (
    `CI_OBSERVABILITY check=vitest tests=${counts.tests} passed=${counts.passed} ` +
    `failed=${counts.failed} skipped=${counts.skipped} suites=${counts.suites} status=${counts.status}`
  );
}

export function formatStepSummaryTable(counts: VitestRunCounts): string {
  return (
    "## Vitest\n\n" +
    "| Metric | Value |\n" +
    "| --- | --- |\n" +
    `| Test files | ${counts.suites} |\n` +
    `| Tests | ${counts.tests} |\n` +
    `| Passed | ${counts.passed} |\n` +
    `| Failed | ${counts.failed} |\n` +
    `| Skipped | ${counts.skipped} |\n` +
    `| Status | ${counts.status} |\n`
  );
}

/**
 * Resolve the coverage summary path the ceiling check reads: the
 * collector writes it under the config's coverage.reportsDirectory
 * (default `coverage/`) relative to the process working directory.
 * Exported so the tests can pin the resolution rule.
 */
export function coverageSummaryPath(cwd: string = process.cwd()): string {
  return path.join(cwd, "coverage", "coverage-summary.json");
}

/**
 * Run the coverage thresholds ceiling check (issue #8212) when the
 * coverage run produced its json-summary. Returns the check's exit
 * code (0/1) or 0 when skipped, never throws: the reporter must not
 * turn an observability append or a check failure into a reporter
 * crash. When the check exits non-zero (the ENFORCE_STALE_FLOORS
 * window), the exit code is folded into process.exitCode with
 * Math.max, so the vitest process itself ends non-zero too - without
 * this the enforcement arm printed its ::error:: line but left the CI
 * job green, because nothing invokes the standalone CLI in the
 * workflow and the onFinishedReportCoverage hook was the only path
 * that ran the check (finding from PR #8213 review). Math.max keeps
 * a failure already recorded by vitest (failing tests, a thresholds
 * breach) from being downgraded to 0.
 */
export function runCeilingCheck(cwd: string = process.cwd()): number {
  const summaryPath = coverageSummaryPath(cwd);
  if (!fs.existsSync(summaryPath)) {
    return 0;
  }
  // Resolve the CLI from this reporter's own module location, not the
  // run cwd: the reporter runs from the repo root in CI, but a vitest
  // invocation from a subdirectory (or a unit test passing a tempdir)
  // still finds the repo's script, which in turn resolves
  // vitest.config.ts the same way.
  const cli = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "check-coverage-ratchet-ceiling.mjs"
  );
  const run = spawnSync(process.execPath, [cli, summaryPath], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    cwd,
  });
  if (run.stdout) process.stdout.write(run.stdout);
  if (run.stderr) process.stderr.write(run.stderr);
  if (run.error) {
    // spawn failure (missing node, unreadable script): observability
    // only, same rule as the step-summary append.
    process.stderr.write(
      `vitest-ci-observability-reporter: ceiling check did not run: ${run.error.message}\n`
    );
    return 0;
  }
  const code = run.status ?? 0;
  if (code !== 0) {
    const prior = process.exitCode;
    process.exitCode = typeof prior === "number" ? Math.max(prior, code) : code;
  }
  return code;
}

export class CiObservabilityReporter implements Reporter {
  onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
    _reason: TestRunEndReason
  ): void {
    const counts = summarizeTestModules(testModules, unhandledErrors);

    // eslint-disable-next-line no-console
    console.log(formatObservabilityLine(counts));

    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      fs.appendFileSync(summaryPath, formatStepSummaryTable(counts));
    }
  }

  /**
   * Post-coverage-report hook (issue #8212): vitest calls this on every
   * reporter that defines it, after coverageProvider.reportCoverage()
   * has written every reporter file (json-summary included) and before
   * the process exits. Not part of the public Reporter type in vitest
   * 5.1.2 (the runner duck-types it: "onFinishedReportCoverage" in
   * reporter), so it is declared as a plain method - which also means
   * a vitest version that stops calling it fails the wiring test in
   * vitest-ci-observability-reporter.test.ts rather than silently
   * disarming the check. A run without a coverage provider never
   * reaches reportCoverage(), so this never fires on a plain
   * `vitest run`.
   */
  onFinishedReportCoverage(): void {
    runCeilingCheck();
  }
}
