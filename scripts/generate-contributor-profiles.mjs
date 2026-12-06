#!/usr/bin/env node

/**
 * Generates per-contributor profile data with topic clustering and cadence metrics.
 *
 * Reads the leaderboard contributor list, fetches all issues (with bodies) each
 * contributor has opened, clusters them into topics using TF-IDF + agglomerative
 * clustering, computes engagement cadence, and generates "deepen" and "stretch"
 * suggestions by matching contributor focus areas against open issues.
 *
 * Usage:
 *   GITHUB_TOKEN=ghp_xxx node scripts/generate-contributor-profiles.mjs
 *
 * Output: public/data/contributors/{username}.json (one file per contributor)
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REST_PER_PAGE,
  API_BASE,
  requireGitHubTokenHeaders,
  fetchLinkedPages,
  TRACKED_REPOS,
} from "./lib/github-fetch.mjs";
import {
  cleanText,
  tokenize,
  computeTfIdf,
  centroid,
  agglomerativeClustering,
  nameCluster,
} from "./lib/text-clustering.mjs";
import {
  computeCadence,
  computeTimeline,
  findDeepenSuggestions,
  findStretchAreas,
  buildRepoBreakdown,
  CONSOLE_CODEBASE_AREAS,
} from "./lib/contributor-metrics.mjs";
import {
  MIN_ISSUES_FOR_CLUSTERING,
  normalizeRepoItems,
  selectContributorItems,
  selectClusteringPool,
  buildTopicEntry,
  buildContributorProfile,
} from "./generate-contributor-profiles-helpers.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Configuration ────────────────────────────────────────────────────
const REPOS = TRACKED_REPOS;

// ── GitHub API helpers ───────────────────────────────────────────────
const defaultHeaders = requireGitHubTokenHeaders();

// ── Data fetching ────────────────────────────────────────────────────

async function fetchAllIssuesWithBodies(repo) {
  return fetchLinkedPages(
    `${API_BASE}/repos/${repo}/issues?state=all&per_page=${REST_PER_PAGE}&sort=created&direction=desc`,
    defaultHeaders
  );
}

// ── Main ─────────────────────────────────────────────────────────────

async function main() {
  // 1. Read leaderboard to get contributor list
  const leaderboardPath = join(
    __dirname,
    "..",
    "public",
    "data",
    "leaderboard.json"
  );
  const leaderboard = JSON.parse(readFileSync(leaderboardPath, "utf-8"));
  const contributorLogins = new Set(leaderboard.entries.map((e) => e.login));

  console.log(`Found ${contributorLogins.size} contributors in leaderboard\n`);

  // 2. Fetch all issues with bodies from all repos
  console.log("Fetching all issues with bodies...\n");
  const allRawItems = [];

  for (const repo of REPOS) {
    try {
      const items = await fetchAllIssuesWithBodies(repo);

      // Normalize/drop bots (see generate-contributor-profiles-helpers.mjs).
      const { processed, issuesCount, prsCount } = normalizeRepoItems(items, repo);

      allRawItems.push(...processed);
      console.log(`  ${repo}: ${processed.length} items (${issuesCount} issues, ${prsCount} PRs)`);
    } catch (err) {
      throw new Error(`Failed to fetch ${repo}: ${err.message}`, { cause: err });
    }
  }

  console.log(`\nTotal issues fetched: ${allRawItems.length}\n`);

  // 3. Tokenize all issues and compute global TF-IDF
  console.log("Computing TF-IDF across all issues...");
  const allTokenized = allRawItems.map((issue) => {
    const text = cleanText(`${issue.title} ${issue.body}`);
    return tokenize(text);
  });

  const { vectors: allVectors } = computeTfIdf(allTokenized);

  // Attach vectors to issues
  for (let i = 0; i < allRawItems.length; i++) {
    allRawItems[i].vector = allVectors[i];
  }

  // Prepare open issues for suggestions (with engagement score)
  const openIssues = allRawItems
    .filter((item) => item.state === "open")
    .map((item) => ({
      ...item,
      engagement: item.comments + item.reactions,
    }));

  console.log(`Open issues for suggestions: ${openIssues.length}\n`);

  // 3b. Compute TF-IDF vectors for console codebase areas
  console.log("Computing codebase area vectors...");
  const areaTexts = CONSOLE_CODEBASE_AREAS.map((area) =>
    `${area.name} ${area.description} ${area.keywords}`
  );
  const areaTokenized = areaTexts.map((text) => tokenize(cleanText(text)));
  const { vectors: areaVectors } = computeTfIdf([...allTokenized, ...areaTokenized]);
  // The area vectors are the last N entries (after all issue vectors)
  const areaVectorSlice = areaVectors.slice(allTokenized.length);
  console.log(`  ${areaVectorSlice.length} codebase areas vectorized\n`);

  // 4. Build per-contributor profiles
  const outDir = join(__dirname, "..", "public", "data", "contributors");
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  // Get leaderboard data for each contributor (points, level, rank)
  const leaderboardMap = new Map(
    leaderboard.entries.map((e) => [e.login, e])
  );

  for (const login of contributorLogins) {
    console.log(`Processing ${login}...`);

    // Get this contributor's issues (paired with their TF-IDF vectors)
    const { myIssues, myVectors } = selectContributorItems(allRawItems, allVectors, login);

    // Cadence
    const dates = myIssues.map((issue) => issue.created_at);
    const cadence = computeCadence(dates);

    // Activity timeline
    const activityTimeline = computeTimeline(dates);

    // Topic clustering
    let topics = [];
    let clusterCentroids = [];
    let clusterNames = [];

    if (myIssues.length >= MIN_ISSUES_FOR_CLUSTERING) {
      // Cap clustering input to the most recent issues: the algorithm is
      // O(n^3), so high-volume contributors would otherwise blow the
      // workflow's timeout (see MAX_ISSUES_FOR_CLUSTERING).
      const recentOrder = selectClusteringPool(myIssues);
      const clusterIssuePool = recentOrder.map((idx) => myIssues[idx]);
      const clusterVectorPool = recentOrder.map((idx) => myVectors[idx]);

      const clusters = agglomerativeClustering(clusterVectorPool);

      for (const cluster of clusters) {
        const clusterVecs = cluster.map((idx) => clusterVectorPool[idx]);
        const clusterCenter = centroid(clusterVecs);
        const name = nameCluster(clusterCenter);

        topics.push(
          buildTopicEntry(cluster, clusterVectorPool, clusterIssuePool, clusterCenter, name)
        );

        clusterCentroids.push(clusterCenter);
        clusterNames.push(name);
      }

      // Sort topics by issue count descending
      topics.sort((a, b) => b.issue_count - a.issue_count);
    }

    // Suggestions
    const suggestions = {
      deepen:
        myIssues.length >= MIN_ISSUES_FOR_CLUSTERING
          ? findDeepenSuggestions(
            clusterCentroids,
            clusterNames,
            openIssues,
            login
          )
          : [],
      stretch:
        myIssues.length >= MIN_ISSUES_FOR_CLUSTERING
          ? findStretchAreas(clusterCentroids, areaVectorSlice)
          : [],
    };

    // Per-repo breakdown
    const repoBreakdown = buildRepoBreakdown(myIssues);

    // Build profile
    const profile = buildContributorProfile({
      login,
      generatedAt: new Date().toISOString(),
      cadence,
      myIssues,
      topics,
      suggestions,
      activityTimeline,
      repoBreakdown,
      leaderboardEntry: leaderboardMap.get(login),
    });

    // Write file
    const outPath = join(outDir, `${login}.json`);
    writeFileSync(outPath, JSON.stringify(profile, null, 2) + "\n");
  }

  console.log(
    `\nDone! Generated profiles for ${contributorLogins.size} contributors in ${outDir}`
  );
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
