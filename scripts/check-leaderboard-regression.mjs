#!/usr/bin/env node

/**
 * Regression guard for leaderboard.json.
 *
 * Takes the top 3 contributors from the NEW leaderboard and checks that
 * none of them lost more than REGRESSION_THRESHOLD_PCT of their points
 * compared to the previously committed snapshot. Checking the top 3 is
 * sufficient — a scoring bug severe enough to matter will always affect
 * high-volume contributors most.
 *
 * Year-boundary handling: if the scoring window changed (e.g. the previous
 * snapshot was generated in 2026 and the new one uses 2027-01-01 as YEAR_START)
 * the check is automatically skipped so the first run of the new year does not
 * need a manual LEADERBOARD_FORCE override.
 *
 * Set LEADERBOARD_FORCE=1 to bypass — use when an intentional scope change
 * (e.g. switching scoring repos) is expected to lower scores.
 *
 * Usage (called by generate-leaderboard.yml after generation):
 *   node scripts/check-leaderboard-regression.mjs
 *
 * CI observability: emits one bounded `LEADERBOARD_REGRESSION_SUMMARY
 * {...}` JSON line on stdout and, when $GITHUB_STEP_SUMMARY is set (CI),
 * a short Markdown table — the same convention as
 * scripts/jscpd-ratchet.mjs and generate-acmm-history.mjs. The guard exits 0
 * in four different worlds (pass, forced, no previous snapshot, year
 * rollover); three of them mean nothing was compared, and before this
 * record they were distinguishable only by grepping free text in the
 * step log (see the issue that added this).
 */

import { execSync } from "node:child_process";
import { readFileSync, appendFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildSummaryRecord,
  renderSummaryMarkdown,
} from "./check-leaderboard-regression-helpers.mjs";

/** Maximum allowed point drop as a fraction (0.10 = 10%) */
const REGRESSION_THRESHOLD_PCT = 0.10;

/** Number of top contributors to check */
const TOP_N = 3;

const __dirname = dirname(fileURLToPath(import.meta.url));
const LEADERBOARD_PATH = join(__dirname, "..", "public", "data", "leaderboard.json");

function reportObservability(summary) {
  // Single bounded JSON line for log-based observability tooling; the
  // record shape is pinned by
  // scripts/check-leaderboard-regression-helpers.test.mjs.
  console.log(`LEADERBOARD_REGRESSION_SUMMARY ${JSON.stringify(summary)}`);

  const stepSummaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (stepSummaryPath) {
    appendFileSync(stepSummaryPath, renderSummaryMarkdown(summary));
  }
}

function loadNew() {
  try {
    return JSON.parse(readFileSync(LEADERBOARD_PATH, "utf-8"));
  } catch (err) {
    console.error("Failed to read new leaderboard.json:", err.message);
    process.exit(1);
  }
}

function loadPrevious() {
  try {
    const raw = execSync("git show HEAD:public/data/leaderboard.json", {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function main() {
  if (process.env.LEADERBOARD_FORCE === "1") {
    console.log("LEADERBOARD_FORCE=1 — skipping regression check.");
    reportObservability(buildSummaryRecord("forced"));
    process.exit(0);
  }

  const newData = loadNew();
  const prevData = loadPrevious();

  if (!prevData) {
    console.log("No previous leaderboard snapshot — skipping regression check.");
    reportObservability(buildSummaryRecord("no_previous"));
    process.exit(0);
  }

  // Auto-skip when the scoring year flipped (e.g. Jan 1 rollover).
  // YEAR_START comes from the generate script; both snapshots embed it so we
  // can detect the transition without requiring a manual force override.
  if (prevData.year_start && newData.year_start && prevData.year_start !== newData.year_start) {
    console.log(
      `Scoring year changed (${prevData.year_start} → ${newData.year_start}) — skipping regression check.`
    );
    reportObservability(buildSummaryRecord("year_rollover"));
    process.exit(0);
  }

  const prevMap = new Map(prevData.entries.map((e) => [e.login, e.total_points]));

  // Check the current top N from the newly generated data
  const sentinels = newData.entries.slice(0, TOP_N);
  console.log(`Checking top ${TOP_N} contributors for regressions:\n`);

  const regressions = [];

  for (const entry of sentinels) {
    const { login, total_points: newPts } = entry;
    const prevPts = prevMap.get(login);

    if (!prevPts) {
      console.log(`  ✓  ${login}: new to top ${TOP_N} — skipping`);
      continue;
    }

    const drop = prevPts - newPts;
    const dropPct = drop / prevPts;
    const status = dropPct > REGRESSION_THRESHOLD_PCT ? "❌" : drop > 0 ? "⚠️ " : "✓ ";

    console.log(
      `  ${status} ${login}: ${prevPts.toLocaleString()} → ${newPts.toLocaleString()} pts` +
        (drop !== 0 ? ` (${drop > 0 ? "−" : "+"}${Math.abs(drop).toLocaleString()}, ${(dropPct * 100).toFixed(1)}%)` : "")
    );

    if (dropPct > REGRESSION_THRESHOLD_PCT) {
      regressions.push({ login, prevPts, newPts, drop, dropPct });
    }
  }

  // Every sentinel that had a previous score was compared; a sentinel new
  // to the top N has nothing to compare against.
  let compared = 0;
  for (const entry of sentinels) {
    if (prevMap.has(entry.login)) compared++;
  }

  if (regressions.length === 0) {
    console.log("\nRegression check passed.");
    reportObservability(
      buildSummaryRecord("pass", { checked: compared, regressions: 0 })
    );
    process.exit(0);
  }

  reportObservability(
    buildSummaryRecord("regression", {
      checked: compared,
      regressions: regressions.length,
    })
  );
  console.error("\n❌ LEADERBOARD REGRESSION DETECTED\n");
  for (const r of regressions) {
    console.error(
      `  ${r.login}: ${r.prevPts.toLocaleString()} → ${r.newPts.toLocaleString()} pts` +
        ` (−${r.drop.toLocaleString()}, −${(r.dropPct * 100).toFixed(1)}%)`
    );
  }
  console.error("\nThis usually means a scoring bug (e.g. a filter change dropping contributions).");
  console.error("If this drop is intentional (e.g. scope change), trigger the workflow manually");
  console.error("via Actions → Generate Leaderboard Data → Run workflow, with 'Skip regression check' checked.");
  console.error("\nLeaderboard data has NOT been committed.");
  process.exit(1);
}

main();
