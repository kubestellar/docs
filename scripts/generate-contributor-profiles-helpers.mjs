/**
 * Pure pipeline helpers extracted from
 * scripts/generate-contributor-profiles.mjs so the per-item normalization,
 * per-contributor pairing, and profile-construction seams can be unit-tested
 * independently of the network fetches and wink-nlp model loading made by
 * the runner (see #7720's follow-up list: this entry main sat at 0%
 * coverage).
 *
 * Everything here is a pure function of its inputs. The runner reads the
 * leaderboard, fetches issues, computes TF-IDF vectors, and writes profile
 * JSON files; these helpers own the shape of every transformation in
 * between. See scripts/generate-contributor-profiles-helpers.test.mjs for
 * the contract.
 */

import { classifyIssueLabels } from "./lib/github-fetch.mjs";

/** Max characters of issue body to use for topic extraction */
export const BODY_CHAR_LIMIT = 500;
/** Minimum issues required for topic clustering */
export const MIN_ISSUES_FOR_CLUSTERING = 3;
/**
 * Maximum issues fed into agglomerative clustering. The algorithm is O(n^3),
 * so high-volume contributors (thousands of issues/PRs) can make the step
 * run for many minutes and blow the workflow's 5-minute timeout. Cap the
 * input to the most recent N issues, which is enough to surface current
 * topics of interest.
 */
export const MAX_ISSUES_FOR_CLUSTERING = 300;

// ── Bot/service accounts to exclude ──────────────────────────────────
export const EXCLUDED_LOGINS = new Set([
  "web-flow",
  "dependabot[bot]",
  "github-actions[bot]",
  "netlify[bot]",
]);

/**
 * Normalize one raw GitHub REST issue/PR item into the internal shape the
 * profile pipeline consumes: bounded body, label names, repo short name,
 * and a flag distinguishing PRs from issues.
 *
 * Returns null for items the pipeline must drop: bot/service accounts and
 * anything without a User-typed author.
 */
export function normalizeRawItem(item, repoFullName) {
  if (item.user?.type !== "User") return null;
  if (EXCLUDED_LOGINS.has(item.user?.login)) return null;
  return {
    login: item.user.login,
    title: item.title,
    body: (item.body || "").slice(0, BODY_CHAR_LIMIT),
    labels: (item.labels || []).map(l => l.name),
    repo: repoFullName.split("/")[1],
    state: item.state,
    created_at: item.created_at,
    number: item.number,
    url: item.html_url,
    comments: item.comments || 0,
    reactions: item.reactions?.total_count || 0,
    is_pr: !!item.pull_request,
    merged_at: item.pull_request?.merged_at || null,
    issue_type: item.pull_request
      ? null
      : classifyIssueLabels(item.labels || []),
  };
}

/**
 * Normalize every fetched item for one repo, preserving order and dropping
 * bots/non-users. The runner logs the issue/PR split; the returned counts
 * feed that log line.
 */
export function normalizeRepoItems(rawItems, repoFullName) {
  const processed = rawItems
    .map(item => normalizeRawItem(item, repoFullName))
    .filter(item => item !== null);
  return {
    processed,
    issuesCount: processed.filter(p => !p.is_pr).length,
    prsCount: processed.filter(p => p.is_pr).length,
  };
}

/**
 * Split the global item list into one contributor's items and their TF-IDF
 * vectors, paired by index. Pure pairing logic the runner previously
 * hand-rolled with a push-in-a-for-loop.
 */
export function selectContributorItems(allItems, allVectors, login) {
  const indices = [];
  for (let i = 0; i < allItems.length; i++) {
    if (allItems[i].login === login) indices.push(i);
  }
  return {
    myIssues: indices.map(i => allItems[i]),
    myVectors: indices.map(i => allVectors[i]),
  };
}

/**
 * Order issue indices most-recent-first and cap them at
 * MAX_ISSUES_FOR_CLUSTERING. The clustering input pool is the recency-capped
 * slice; the cap exists because agglomerativeClustering is O(n^3) and
 * high-volume contributors would otherwise blow the workflow's timeout.
 */
export function selectClusteringPool(myIssues) {
  return myIssues
    .map((_, idx) => idx)
    .sort(
      (a, b) =>
        new Date(myIssues[b].created_at) - new Date(myIssues[a].created_at)
    )
    .slice(0, MAX_ISSUES_FOR_CLUSTERING);
}

/**
 * Reduce one clustering result (indices into the pool) to the summary
 * `topics` entry the profile file carries: name, counts, repos, and the
 * most recent issue in the cluster.
 */
export function buildTopicEntry(
  cluster,
  clusterVectorPool,
  clusterIssuePool,
  clusterCenter,
  name
) {
  const clusterIssues = cluster.map(idx => clusterIssuePool[idx]);
  const openCount = clusterIssues.filter(i => i.state === "open").length;
  const closedCount = clusterIssues.filter(i => i.state === "closed").length;
  const repos = [...new Set(clusterIssues.map(i => i.repo))];
  const mostRecent = [...clusterIssues].sort(
    (a, b) => new Date(b.created_at) - new Date(a.created_at)
  )[0];
  return {
    name,
    issue_count: cluster.length,
    recent_issue: {
      title: mostRecent.title,
      url: mostRecent.url,
      created_at: mostRecent.created_at,
    },
    repos,
    open_count: openCount,
    closed_count: closedCount,
    pool_size: clusterVectorPool.length,
  };
}

/**
 * Assemble the full per-contributor profile object the runner writes to
 * public/data/contributors/{login}.json. Leaderboard fields fall back to
 * the documented defaults when the leaderboard entry is missing (a
 * contributor whose issues predate the leaderboard snapshot); the cadence
 * is always the locally computed one, never a leaderboard copy.
 *
 * `generated_at` is injected by the caller (not `new Date()` here) so the
 * function stays deterministic and testable.
 */
export function buildContributorProfile({
  login,
  generatedAt,
  cadence,
  myIssues,
  topics,
  suggestions,
  activityTimeline,
  repoBreakdown,
  leaderboardEntry,
}) {
  return {
    login,
    generated_at: generatedAt,
    total_issues_opened: myIssues.filter(i => !i.is_pr).length,
    total_prs_opened: myIssues.filter(i => i.is_pr).length,
    avatar_url: leaderboardEntry?.avatar_url || "",
    total_points: leaderboardEntry?.total_points || 0,
    level: leaderboardEntry?.level || "Observer",
    level_rank: leaderboardEntry?.level_rank || 1,
    rank: leaderboardEntry?.rank || 0,
    cadence,
    topics,
    suggestions,
    activity_timeline: activityTimeline,
    repo_breakdown: repoBreakdown,
  };
}
