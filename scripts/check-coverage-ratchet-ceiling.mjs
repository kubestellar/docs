#!/usr/bin/env node
/**
 * Coverage thresholds ceiling check (issue #8212): after a
 * `vitest run --coverage`, compare the measured global totals against
 * the global floors configured in vitest.config.ts and flag both drift
 * directions of the hand-pinned-floor defect:
 *
 *   - stale floors (slack > tolerance): the gate silently tolerates
 *     every regression back down to the old floor;
 *   - at-birth margins (headroom < margin): the union floor eroded to
 *     a 4-statement margin (#8209), so a new CI-invoked script main at
 *     0% in-process coverage reds CI at ~50 statements.
 *
 * This is the accepted console-kb#4123 ruling ("approve as a ratchet:
 * record the baseline now, fail only on increases, warning-only for
 * one release then enforce") ported to this repository's vitest stack,
 * the same shape already landed in kubestellar-mcp
 * (scripts/check-go-coverage-ratchet.sh, PR #1653) and console-kb
 * (scripts/lib/ci-test-summary.mjs, PR #4133).
 *
 * Why a post-run script invoked from the CiObservabilityReporter and
 * not a workflow step: the vitest workflow runs
 * `npx vitest run --coverage` directly with no wrapping script to
 * edit, and this repository's coverage-summary.json is not on disk
 * until the collector finishes. The reporter's onTestRunEnd hook fires
 * exactly then, on every `vitest run --coverage` invocation (local and
 * CI alike), with no workflow edit - which agent tokens cannot make
 * anyway (see the reporter's own header for the same reasoning).
 * The runner is also a standalone CLI so it can be invoked directly
 * (node scripts/check-coverage-ratchet-ceiling.mjs) after any run.
 *
 * Inputs read (both already on disk after every coverage run):
 *   - coverage/coverage-summary.json  (the v8 collector's json-summary
 *     reporter output) - added to the config's reporter list by this
 *     same change; the check reads only its `total` block.
 *   - vitest.config.ts - the global (un-scoped) thresholds. Parsed
 *     textually with brace matching, the same approach
 *     scripts/coverage-gate-membership.test.ts uses for
 *     coverage.include: the config is TypeScript and imports vite
 *     machinery, so it cannot be require()d from a script.
 *
 * Exit contract: 0 unless ENFORCE_STALE_FLOORS is true in the helpers
 * AND at least one floor is stale (the ruling's warning-only window;
 * flip the constant to enforce). A missing or unparseable
 * coverage-summary.json, or a thresholds block that cannot be found,
 * exits 2 with a named error - a broken detector must not read as a
 * green one.
 *
 * CI observability: emits one bounded
 * `COVERAGE_RATCHET_CEILING_SUMMARY {...}` JSON line on stdout and,
 * when $GITHUB_STEP_SUMMARY is set (CI), a short Markdown table - the
 * same convention as jscpd-ratchet.mjs and prettier-ratchet.mjs.
 *
 * Usage:
 *   node scripts/check-coverage-ratchet-ceiling.mjs [summary.json] [vitest.config.ts]
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  pickCoverageTotals,
  evaluateCeiling,
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./coverage-thresholds-ceiling-helpers.mjs";

const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function fail(message) {
  process.stderr.write(`check-coverage-ratchet-ceiling: ${message}\n`);
  process.exit(2);
}

/**
 * Extract the `thresholds: { ... }` block from vitest.config.ts source
 * and return only the GLOBAL (un-scoped) numeric floors: the four
 * `metric: number` pairs before the first quoted per-glob key. The
 * per-glob keys ('src/**', 'scripts/lib/**', ...) are scoped thresholds
 * measured per group; the global floors are the union backstop whose
 * drift #8209/#8212 documented, and they are the only ones the
 * json-summary `total` block is comparable against.
 *
 * Comments are stripped first so a `// lines: 99` note can never parse
 * as a floor. Returns null when no thresholds block exists.
 *
 * @param {string} configPath - path to vitest.config.ts
 * @returns {Record<string, number>|null}
 */
export function parseGlobalThresholds(configPath) {
  const src = readFileSync(configPath, "utf8");
  const start = src.indexOf("thresholds:");
  if (start === -1) return null;

  // Brace-match from the '{' that follows 'thresholds:' so per-glob
  // sub-objects (their own braces) do not end the block early.
  const openBrace = src.indexOf("{", start);
  if (openBrace === -1) return null;
  let depth = 0;
  let end = -1;
  for (let i = openBrace; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return null;

  const block = src
    .slice(openBrace, end + 1)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");

  // The global floors are the pairs before the first quoted per-glob
  // key ('src/**': { ... }) - everything after that is scoped.
  const firstGlob = block.search(/['"]/);
  const globalPart = firstGlob === -1 ? block : block.slice(0, firstGlob);

  const floors = {};
  for (const m of globalPart.matchAll(/([A-Za-z_]+)\s*:\s*(\d+(?:\.\d+)?)/g)) {
    floors[m[1]] = Number(m[2]);
  }
  return Object.keys(floors).length > 0 ? floors : null;
}

function main() {
  const summaryPath =
    process.argv[2] ?? join(REPO_ROOT, "coverage", "coverage-summary.json");
  const configPath = process.argv[3] ?? join(REPO_ROOT, "vitest.config.ts");

  if (!existsSync(summaryPath)) {
    fail(
      `${summaryPath} not found - run \`npx vitest run --coverage\` first (the json-summary reporter writes it; this check runs after that run)`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(summaryPath, "utf8"));
  } catch (err) {
    fail(`cannot parse ${summaryPath}: ${err.message}`);
  }
  const totals = pickCoverageTotals(parsed?.total);
  if (Object.keys(totals).length === 0) {
    fail(
      `${summaryPath} has no numeric total block (expected total.{lines,statements,functions,branches}.pct)`
    );
  }

  if (!existsSync(configPath)) {
    fail(`${configPath} not found - cannot read the configured floors`);
  }
  const floors = parseGlobalThresholds(configPath);
  if (!floors) {
    fail(
      `no global thresholds found in ${configPath} - the ceiling check cannot compare (a config edit removed the thresholds block?)`
    );
  }

  const result = evaluateCeiling(totals, floors);
  for (const line of result.logLines) console.log(line);
  const summary = buildSummaryRecord(totals, floors, result);
  console.log(`COVERAGE_RATCHET_CEILING_SUMMARY ${JSON.stringify(summary)}`);

  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    try {
      appendFileSync(stepSummaryPath, renderSummaryMarkdown(summary));
    } catch {
      // Observability only; a read-only summary path (fork run) must
      // never fail the gate.
    }
  }

  if (result.errorLine) {
    console.error(result.errorLine);
    process.exit(1);
  }
}

// CLI when invoked directly; importable (for the tests) otherwise.
if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  main();
}
