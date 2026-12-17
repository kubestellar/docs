#!/usr/bin/env node
// Prettier ratchet (issue #8039): runs `npx prettier --check .` with the
// repository's committed .prettierrc.json and fails only when the set of
// unformatted files GROWS past the committed baseline
// (prettier-baseline.json). Existing debt never fails the gate; a PR
// that formats files should regenerate the baseline in the same PR.
//
// Why a ratchet and not a plain check: the last workflow that ran
// format:check was deleted with the Netlify migration (Jan 2026,
// ci-with-preview.yml.disabled, commit 3ee727243) and no replacement
// landed, so 339 non-vendor files are unformatted on main. A plain
// `prettier --check .` gate would demand a 339-file reformat PR before
// it could ever go green; the ratchet holds the line at the current
// count so the backlog burns down in batches at will - the accepted
// kubestellar/console #25922 ruling's shape for the same class.
//
// CI observability: emits one bounded `PRETTIER_RATCHET_SUMMARY {...}`
// JSON line on stdout and, when $GITHUB_STEP_SUMMARY is set (CI), a
// short Markdown table - the same convention as jscpd-ratchet.mjs and
// the CI_OBSERVABILITY lines in vitest.yml/typecheck.yml.
//
// Usage:
//   node scripts/prettier-ratchet.mjs
//   node scripts/prettier-ratchet.mjs --regenerate   # rewrite the
//     baseline from the current tree (use in a PR that formats files)
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluateRatchet,
  buildSummaryRecord,
  renderSummaryMarkdown,
  parseUnformattedFiles,
} from "./prettier-ratchet-helpers.mjs";

// Resolve the repo root from this file's location so the ratchet works
// from any cwd (CI job steps and the vitest-spawned runner tests
// alike), and run prettier with the same root as its working directory
// so .prettierignore resolves against it.
const REPO_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const baselinePath = join(REPO_ROOT, "prettier-baseline.json");

function readBaseline() {
  const raw = JSON.parse(readFileSync(baselinePath, "utf8"));
  if (!Array.isArray(raw.files)) {
    process.stderr.write(
      `prettier-ratchet: ${baselinePath} has no "files" array\n`
    );
    process.exit(2);
  }
  return [...raw.files].sort();
}

function writeBaseline(files) {
  const record = {
    // What this file is, stated where a burner of the backlog reads it.
    _comment:
      "Unformatted files the prettier ratchet tolerates (issue #8039). Regenerate with 'node scripts/prettier-ratchet.mjs --regenerate' in a PR that formats files; never hand-edit.",
    files: [...files].sort(),
  };
  writeFileSync(baselinePath, JSON.stringify(record, null, 2) + "\n");
}

function runPrettierCheck() {
  // --no-color / NO_COLOR: prettier 3.x force-enables ANSI color when
  // the CI env var is truthy (isStderrColorSupported includes
  // Boolean(env.CI)), and GitHub Actions sets CI=true on every runner,
  // so without this flag every [warn] line arrives as
  // "\x1b[33mwarn\x1b[39m <path>" - a shape parseUnformattedFiles
  // could not read, making the ratchet report ZERO unformatted files
  // and exit 0 on every CI run regardless of regressions (failing
  // open, the issue #8039 class). The flag pins the output to the
  // plain "[warn] <path>" shape; parseUnformattedFiles additionally
  // strips a colored prefix defensively (see the helpers).
  const run = spawnSync("npx", ["prettier", "--check", ".", "--no-color"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: "1" },
  });
  // Exit 1 means "unformatted files found" (expected on this repo);
  // exit 2 or a spawn error is a real failure.
  if (run.error || run.status === null || run.status > 1) {
    process.stderr.write(
      `prettier-ratchet: prettier --check failed (status ${run.status})\n`
    );
    process.stderr.write(run.stderr || String(run.error) || "");
    process.exit(2);
  }
  return parseUnformattedFiles(run.stdout + "\n" + run.stderr);
}

function reportObservability(summary) {
  console.log(`PRETTIER_RATCHET_SUMMARY ${JSON.stringify(summary)}`);
  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    appendFileSync(stepSummaryPath, renderSummaryMarkdown(summary));
  }
}

const regenerate = process.argv.includes("--regenerate");
const unformatted = runPrettierCheck();

if (regenerate) {
  writeBaseline(unformatted);
  console.log(
    `prettier ratchet: baseline regenerated with ${unformatted.length} file(s)`
  );
  process.exit(0);
}

const baseline = readBaseline();
const result = evaluateRatchet(unformatted, baseline);

for (const line of result.logLines) console.log(line);
if (result.errorLine) process.stderr.write(result.errorLine + "\n");

reportObservability(
  buildSummaryRecord(unformatted.length, baseline.length, result)
);

process.exit(result.ok ? 0 : 1);
