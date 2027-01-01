#!/usr/bin/env node

/**
 * Generates leaderboard data using an incremental snapshot strategy.
 *
 * Architecture:
 *   SNAPSHOT (frozen) — historical record from Jan 1 to `snapshot_date`.
 *     Grows by 1 day each run. Items in the snapshot are permanent scores.
 *   DELTA (live) — last 7 days, always re-fetched fresh from GitHub API.
 *     This lets corrections (relabels, scam removal, closed issues) take
 *     effect within 7 days without a full rebuild.
 *   LEADERBOARD = snapshot + delta merged.
 *
 * First run: fetches everything from Jan 1 and creates the snapshot.
 * Subsequent runs: advance snapshot by 1 day, re-fetch last 7 days live.
 *
 * Force a full rebuild: LEADERBOARD_FULL=1
 *
 * Optional:
 *   NOW             - override the clock every boundary is derived from
 *                     (YEAR_START, the live window, generated_at). A test
 *                     override only; the workflow never sets it.
 *
 * Output:
 *   public/data/leaderboard.json           — the rendered leaderboard
 *   public/data/leaderboard-snapshot.json   — incremental snapshot (committed)
 */

import { writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDefaultHeaders, TRACKED_REPOS } from "./lib/github-fetch.mjs";
import { fetchItemsSince } from "./lib/leaderboard-fetch.mjs";
import {
  ACTIVITY_WEEKS,
  getLevelForPoints,
  getRecentWeekKeys,
  computeRecentScore,
} from "./lib/scoring.mjs";
import { loadSnapshot, saveSnapshot } from "./lib/snapshot.mjs";
import {
  restoreSnapshot,
  shouldAdvanceSnapshot,
  filterFrozenItems,
  freezeItemsIntoSnapshot,
  mergeSnapshotWithLive,
  buildLeaderboardEntries,
  applyBonusPoints,
  resolveSnapshotCutoff,
  shouldWriteLeaderboard,
} from "./lib/leaderboard-merge.mjs";
import { fetchBonusPoints } from "./lib/bonus-points.mjs";
import { startOfDayUTC, addDays } from "./lib/dates.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(__dirname, "..", "public", "data");

// ── Repos to scan ─────────────────────────────────────────────────────
const REPOS = TRACKED_REPOS;

// ── GitHub API constants ──────────────────────────────────────────────

/**
 * The clock every wall-clock boundary is derived from: YEAR_START, the
 * live window, generated_at, and (through fetchItemsSince) the freeze
 * walk's chunk grid. NOW is a test override only (the workflow never
 * sets it); absent it, the real clock. Reading it here — once, before
 * YEAR_START — keeps every boundary on one clock and stops the
 * spawning suite's fixtures aging out of the year they were written
 * for: with the real clock, the 2026 fixture dates red on every Jan 1
 * rollover (YEAR_START becomes the next year, scoreItemsIntoMap's
 * `created_at < sinceDate` guard drops every item, and the freeze walk
 * starts at a YEAR_START the fixtures never saw) — exactly the
 * aging-out class the patrol's own NOW override documents
 * (scripts/startup-failure-patrol.mjs). Same contract as the patrol's
 * envNow: a malformed override fails loudly rather than silently
 * falling back to the real clock (which would move every boundary
 * unnoticed).
 */
function envNow() {
  const raw = process.env.NOW;
  if (raw === undefined || raw === "") return new Date();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    console.error(`generate-leaderboard.mjs: invalid NOW '${raw}' (expected an ISO-8601 instant)`);
    process.exit(1);
  }
  return parsed;
}

const NOW = envNow();
const YEAR_START = `${NOW.getFullYear()}-01-01T00:00:00Z`;

// ── Snapshot constants ────────────────────────────────────────────────
/** Live window: last 7 days are always re-fetched fresh from the API.
 *  Corrections (relabels, scam removal) within this window take effect
 *  on the next run without needing a full rebuild. */
const LIVE_WINDOW_DAYS = 7;
const SNAPSHOT_PATH = join(DATA_DIR, "leaderboard-snapshot.json");

const TOKEN = process.env.GITHUB_TOKEN;
if (!TOKEN) {
  console.error("Error: GITHUB_TOKEN environment variable is required");
  process.exit(1);
}

const FORCE_FULL = process.env.LEADERBOARD_FULL === "1";
const defaultHeaders = buildDefaultHeaders(TOKEN);

// ── Main ──────────────────────────────────────────────────────────────

async function main() {
  const snapshot = loadSnapshot(SNAPSHOT_PATH, YEAR_START, FORCE_FULL);

  const now = NOW;
  const todayStart = startOfDayUTC(now);
  const liveWindowStart = addDays(todayStart, -LIVE_WINDOW_DAYS);
  const liveWindowISO = liveWindowStart.toISOString();

  // The snapshot stores frozen data up to snapshot_date.
  // The live window (last 7 days) is always re-fetched fresh.
  // On each run we advance the snapshot by 1 day — adding items from
  // (old snapshot_date) to (liveWindowStart) into the frozen record.

  const state = restoreSnapshot(snapshot, YEAR_START);
  const snapshotContributors = state.contributors;
  const snapshotItemIds = state.itemIds;
  const snapshotWeekly = state.weekly;
  const snapshotDate = state.snapshotDate;

  // Set when any frozen-window fetch fails; the snapshot cutoff must not advance
  // past data we failed to freeze, or those items are lost permanently.
  let freezeFetchFailed = false;

  if (snapshot) {
    // Advance snapshot: fetch items from snapshot_date to liveWindowStart
    // and add them permanently to the frozen record.
    const advanceFrom = snapshotDate;
    const advanceTo = liveWindowISO;

    if (shouldAdvanceSnapshot(advanceFrom, advanceTo)) {
      console.log(`Advancing snapshot: ${advanceFrom.slice(0, 10)} → ${advanceTo.slice(0, 10)}`);
      console.log("Fetching items to freeze into snapshot...\n");

      let advanceItems = [];
      for (const repo of REPOS) {
        try {
          const items = await fetchItemsSince(repo, advanceFrom, defaultHeaders, NOW);
          // Only keep items created before the live window
          const frozen = filterFrozenItems(items, YEAR_START, advanceTo);
          advanceItems.push(...frozen);
          console.log(`  ${repo}: ${frozen.length} items to freeze (${items.length} fetched)`);
        } catch (err) {
          freezeFetchFailed = true;
          console.warn(`  Warning: failed to fetch ${repo}: ${err.message}`);
        }
      }

      const newFrozen = freezeItemsIntoSnapshot(advanceItems, YEAR_START, state);
      console.log(`\n  Froze ${newFrozen} new items into snapshot.\n`);
    } else {
      console.log(`Snapshot is current (${snapshotDate.slice(0, 10)}). No advancement needed.\n`);
    }
  } else {
    // Full build: fetch everything from YEAR_START to liveWindowStart
    console.log("No snapshot found — doing full build from YEAR_START...\n");

    let allItems = [];
    for (const repo of REPOS) {
      try {
        const items = await fetchItemsSince(repo, YEAR_START, defaultHeaders, NOW);
        allItems.push(...items);
        const issueCount = items.filter((i) => !i.pull_request).length;
        const prCount = items.filter((i) => i.pull_request).length;
        console.log(
          `  ${repo}: ${items.length} items (${issueCount} issues, ${prCount} PRs)`
        );
      } catch (err) {
        freezeFetchFailed = true;
        console.warn(`  Warning: failed to fetch ${repo}: ${err.message}`);
      }
    }

    console.log(`\nTotal items fetched: ${allItems.length}`);

    // Split into frozen (before live window) and live (within live window)
    const frozenItems = allItems.filter((i) => i.created_at < liveWindowISO);
    freezeItemsIntoSnapshot(frozenItems, YEAR_START, state);
    console.log(`Frozen into snapshot: ${snapshotItemIds.size} items\n`);
  }

  // Save updated snapshot (frozen through liveWindowStart, or through the
  // previous cutoff when a freeze fetch failed — see resolveSnapshotCutoff,
  // the #7476/#7475 data-loss guard, now unit-tested in
  // scripts/lib/leaderboard-merge.test.mjs).
  const savedSnapshotDate = resolveSnapshotCutoff({
    freezeFetchFailed,
    previousSnapshotDate: snapshotDate,
    liveWindowStart: liveWindowISO,
  });
  if (freezeFetchFailed) {
    console.warn("Warning: a fetch failed while freezing items — keeping previous snapshot cutoff so the next run retries.");
  }
  saveSnapshot(SNAPSHOT_PATH, savedSnapshotDate, YEAR_START, snapshotContributors, snapshotItemIds, snapshotWeekly);
  console.log(`Snapshot saved (${snapshotItemIds.size} frozen items, cutoff ${savedSnapshotDate.slice(0, 10)}).`);

  // ── Live window: re-fetch last 7 days fresh ─────────────────────
  console.log(`\nFetching live window (last ${LIVE_WINDOW_DAYS} days) from API...\n`);

  // Set when a live-window fetch fails; the write guard below refuses to
  // publish a window EVERY repo failed to measure (the live complement of
  // freezeFetchFailed's snapshot-cutoff guard).
  let liveFetchFailures = 0;

  let liveItems = [];
  for (const repo of REPOS) {
    try {
      const items = await fetchItemsSince(repo, liveWindowISO, defaultHeaders, NOW);
      liveItems.push(...items);
      const issueCount = items.filter((i) => !i.pull_request).length;
      const prCount = items.filter((i) => i.pull_request).length;
      console.log(
        `  ${repo}: ${items.length} live items (${issueCount} issues, ${prCount} PRs)`
      );
    } catch (err) {
      liveFetchFailures += 1;
      console.warn(`  Warning: failed to fetch ${repo}: ${err.message}`);
    }
  }

  console.log(`\nLive items fetched: ${liveItems.length}`);

  // The all-repos-failed shape is a spent quota or a total outage, not a
  // measured empty window: writing would commit a leaderboard whose delta
  // scored zero items as if it were authoritative (run 50429648274's shape).
  // A single failed repo still writes - its data self-heals on the next
  // run, unlike the frozen half's permanent-loss rule.
  if (!shouldWriteLeaderboard({ liveFetchFailures, trackedRepoCount: REPOS.length })) {
    console.error(
      "generate-leaderboard: every tracked repo's live-window fetch failed " +
        `(failed ${liveFetchFailures} of ${REPOS.length}); refusing to write ` +
        "leaderboard.json - an unmeasured window must not be published as a " +
        "measured one (the live complement of the #7476 snapshot-cutoff guard)"
    );
    process.exit(1);
  }

  // ── Merge: snapshot (frozen) + live (fresh) ─────────────────────
  const merged = mergeSnapshotWithLive(state, liveItems, YEAR_START);
  const mergedContributors = merged.contributors;
  const mergedWeekly = merged.weekly;
  console.log(`Live items scored: ${merged.liveScored}\n`);

  // ── Bonus points (always fetched fresh — small query) ───────────
  console.log("Fetching bonus point awards...");
  const bonusMap = await fetchBonusPoints(defaultHeaders);
  applyBonusPoints(mergedContributors, bonusMap);
  for (const [login, bonus] of bonusMap) {
    for (const reason of bonus.reasons) {
      console.log(`  ${login}: ${reason}`);
    }
  }
  if (bonusMap.size === 0) console.log("  No bonus awards found.");
  console.log("");

  // ── Weekly activity sparkline ───────────────────────────────────
  console.log("Computing weekly activity trends...");
  const recentWeeks = getRecentWeekKeys(ACTIVITY_WEEKS, NOW);
  console.log(`  Tracking ${recentWeeks.length} weeks: ${recentWeeks[0]} → ${recentWeeks[recentWeeks.length - 1]}\n`);

  // ── Build sorted entries ────────────────────────────────────────
  const entries = buildLeaderboardEntries(
    mergedContributors,
    mergedWeekly,
    bonusMap,
    recentWeeks,
    getLevelForPoints,
    computeRecentScore
  );

  // ── Write leaderboard.json ──────────────────────────────────────
  let gitHash = "";
  try {
    gitHash = execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    // Not in a git repo — ignore
  }

  const output = {
    generated_at: NOW.toISOString(),
    git_hash: gitHash,
    year_start: YEAR_START,
    activity_weeks: recentWeeks,
    entries,
  };

  const outPath = join(DATA_DIR, "leaderboard.json");
  writeFileSync(outPath, JSON.stringify(output, null, 2) + "\n");

  console.log(`Done! Wrote ${entries.length} contributors to ${outPath}`);
  console.log(`\nTop 10:`);
  for (const e of entries.slice(0, 10)) {
    console.log(
      `  #${e.rank} ${e.login}: ${e.total_points} pts (${e.level})`
    );
  }
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
