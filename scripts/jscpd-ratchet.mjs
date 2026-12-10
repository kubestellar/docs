#!/usr/bin/env node
// Duplication ratchet: runs jscpd with .jscpd.json and fails only when the
// clone count grows past the committed baseline (jscpd-baseline.json).
// Existing debt never fails the gate; a PR that lowers duplication should
// lower the baseline in the same PR.
//
// CI observability: emits one bounded `JSCPD_RATCHET_SUMMARY {...}` JSON
// line on stdout and, when $GITHUB_STEP_SUMMARY is set (CI), a short
// Markdown table — the same convention as generate-acmm-history.mjs
// and the CI_OBSERVABILITY lines in vitest.yml/typecheck.yml/fuzz-mdx.yml.
// The duplication-check CI job previously had no structured record: a
// green run was distinguishable from a skipped one only by opening the
// raw step log.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  evaluateRatchet,
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./jscpd-ratchet-helpers.mjs";

// Exact-version pin (kubestellar/console#25319 ruling, the docs instance):
// `npx --yes jscpd` resolves whatever the registry serves as `latest` at run
// time and executes it inside the PR duplication-check gate, and jscpd is
// absent from package-lock.json, so nothing else constrains the version.
// Pinning keeps both the supply chain and the clone-count verdict
// reproducible against the committed jscpd-baseline.json (14 clones). The
// same pin already landed on the siblings: console Makefile
// JSCPD_VERSION := 5.4.3 (#25375), console-marketplace 5.4.3 (#1085),
// homebrew-tap 5.4.2. Bump deliberately, re-checking the baseline in the
// same PR. The pin test in scripts/jscpd-ratchet.test.mjs holds this form.
export const JSCPD_VERSION = "5.4.3";

const baselinePath = "jscpd-baseline.json";
const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
const outDir = mkdtempSync(join(tmpdir(), "jscpd-"));

function reportObservability(summary) {
  // Single bounded JSON line for log-based observability tooling; the
  // record shape is pinned by scripts/jscpd-ratchet-helpers.test.mjs.
  console.log(`JSCPD_RATCHET_SUMMARY ${JSON.stringify(summary)}`);

  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    appendFileSync(stepSummaryPath, renderSummaryMarkdown(summary));
  }
}

try {
  const run = spawnSync(
    "npx",
    [
      "--yes",
      `jscpd@${JSCPD_VERSION}`,
      "--config",
      ".jscpd.json",
      "--reporters",
      "console,json",
      "--output",
      outDir,
    ],
    { stdio: "inherit" }
  );
  if (run.error) throw run.error;

  const report = JSON.parse(
    readFileSync(join(outDir, "jscpd-report.json"), "utf8")
  );
  const clones = report.statistics.total.clones;

  const result = evaluateRatchet(clones, baseline.clones);
  for (const line of result.logLines) console.log(line);
  const summary = buildSummaryRecord(clones, baseline.clones, result);
  reportObservability(summary);
  if (!result.ok) {
    console.error(result.errorLine);
    process.exit(1);
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
