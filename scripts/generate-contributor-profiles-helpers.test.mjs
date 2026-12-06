/**
 * Unit tests for scripts/generate-contributor-profiles-helpers.mjs — the
 * per-item normalization, per-contributor pairing, clustering-pool
 * selection, topic-entry reduction, and profile-construction seams
 * extracted from scripts/generate-contributor-profiles.mjs so they can be
 * unit-tested without the network fetches and wink-nlp model loading made
 * by the runner (docs#7720's follow-up list: the entry main sat at 0%
 * coverage).
 *
 * Every fixture here mirrors the raw GitHub REST issue/PR item shape the
 * runner fetches via fetchLinkedPages, so the contract being pinned is the
 * one the live API actually exercises.
 */
import { describe, it, expect } from "vitest";
import {
  BODY_CHAR_LIMIT,
  MIN_ISSUES_FOR_CLUSTERING,
  MAX_ISSUES_FOR_CLUSTERING,
  EXCLUDED_LOGINS,
  normalizeRawItem,
  normalizeRepoItems,
  selectContributorItems,
  selectClusteringPool,
  buildTopicEntry,
  buildContributorProfile,
} from "./generate-contributor-profiles-helpers.mjs";

/** One raw REST issue item in the shape fetchLinkedPages returns. */
function rawItem(overrides = {}) {
  return {
    user: { type: "User", login: "alice" },
    title: "Fix the widget",
    body: "The widget breaks under load",
    labels: [{ name: "kind/bug" }, { name: "prio" }],
    created_at: "2026-01-02T00:00:00Z",
    state: "open",
    number: 1,
    html_url: "https://example.com/1",
    comments: 2,
    reactions: { total_count: 3 },
    ...overrides,
  };
}

describe("constants", () => {
  it("pins the body truncation, clustering gate, and clustering cap", () => {
    // These values are load-bearing against the generate-leaderboard.yml
    // step budget: the cap keeps O(n^3) clustering inside the 18m timeout.
    expect(BODY_CHAR_LIMIT).toBe(500);
    expect(MIN_ISSUES_FOR_CLUSTERING).toBe(3);
    expect(MAX_ISSUES_FOR_CLUSTERING).toBe(300);
  });

  it("excludes exactly the bot/service accounts the pipeline drops", () => {
    expect([...EXCLUDED_LOGINS].sort()).toEqual([
      "dependabot[bot]",
      "github-actions[bot]",
      "netlify[bot]",
      "web-flow",
    ]);
  });
});

describe("normalizeRawItem", () => {
  it("maps a REST issue item to the pipeline shape with the repo short name", () => {
    const out = normalizeRawItem(rawItem(), "kubestellar/console");

    expect(out).toEqual({
      login: "alice",
      title: "Fix the widget",
      body: "The widget breaks under load",
      labels: ["kind/bug", "prio"],
      repo: "console",
      state: "open",
      created_at: "2026-01-02T00:00:00Z",
      number: 1,
      url: "https://example.com/1",
      comments: 2,
      reactions: 3,
      is_pr: false,
      merged_at: null,
      issue_type: "bug",
    });
  });

  it("truncates the body to BODY_CHAR_LIMIT characters", () => {
    const out = normalizeRawItem(
      rawItem({ body: "x".repeat(BODY_CHAR_LIMIT + 50) }),
      "o/r"
    );
    expect(out.body).toHaveLength(BODY_CHAR_LIMIT);
  });

  it("treats a missing body as an empty string, not undefined", () => {
    const out = normalizeRawItem(rawItem({ body: undefined }), "o/r");
    expect(out.body).toBe("");
  });

  it("classifies a PR item with issue_type null and carries merged_at", () => {
    const out = normalizeRawItem(
      rawItem({
        pull_request: { merged_at: "2026-01-06T00:00:00Z" },
        labels: [{ name: "kind/bug" }],
      }),
      "o/r"
    );
    expect(out.is_pr).toBe(true);
    expect(out.merged_at).toBe("2026-01-06T00:00:00Z");
    // PRs never get an issue_type even when labeled like issues.
    expect(out.issue_type).toBeNull();
  });

  it("defaults zero comments/reactions and null merged_at for bare PRs", () => {
    const out = normalizeRawItem(
      rawItem({ comments: undefined, reactions: undefined, pull_request: {} }),
      "o/r"
    );
    expect(out.comments).toBe(0);
    expect(out.reactions).toBe(0);
    expect(out.merged_at).toBeNull();
  });

  it("returns null for a Bot-typed author", () => {
    expect(
      normalizeRawItem(rawItem({ user: { type: "Bot", login: "b" } }), "o/r")
    ).toBeNull();
  });

  it("returns null for a missing user", () => {
    expect(normalizeRawItem(rawItem({ user: undefined }), "o/r")).toBeNull();
  });

  it("returns null for every excluded bot/service login", () => {
    for (const login of EXCLUDED_LOGINS) {
      expect(
        normalizeRawItem(rawItem({ user: { type: "User", login } }), "o/r")
      ).toBeNull();
    }
  });

  it("returns null for an item with no labels array", () => {
    // labels: [] and labels: undefined must both normalize, not throw.
    const out = normalizeRawItem(rawItem({ labels: undefined }), "o/r");
    expect(out.labels).toEqual([]);
  });
});

describe("normalizeRepoItems", () => {
  it("drops bots and non-users while preserving user-item order", () => {
    const { processed } = normalizeRepoItems(
      [
        rawItem({ user: { type: "User", login: "alice" } }),
        rawItem({ user: { type: "User", login: "dependabot[bot]" } }),
        rawItem({ user: { type: "Bot", login: "ci-bot" } }),
        rawItem({ user: { type: "User", login: "bob" } }),
      ],
      "kubestellar/docs"
    );
    expect(processed.map(p => p.login)).toEqual(["alice", "bob"]);
    expect(processed.map(p => p.repo)).toEqual(["docs", "docs"]);
  });

  it("counts issues and PRs for the runner's per-repo log line", () => {
    const { issuesCount, prsCount } = normalizeRepoItems(
      [
        rawItem(),
        rawItem({ pull_request: {} }),
        rawItem({ user: { type: "User", login: "carol" } }),
      ],
      "o/r"
    );
    expect(issuesCount).toBe(2);
    expect(prsCount).toBe(1);
  });

  it("returns empty results for an empty fetch (a repo with no issues)", () => {
    expect(normalizeRepoItems([], "o/r")).toEqual({
      processed: [],
      issuesCount: 0,
      prsCount: 0,
    });
  });
});

describe("selectContributorItems", () => {
  const items = [
    { login: "alice", n: 1 },
    { login: "bob", n: 2 },
    { login: "alice", n: 3 },
    { login: "carol", n: 4 },
  ];
  const vectors = [["a1"], ["b2"], ["a3"], ["c4"]];

  it("pairs a contributor's items with their TF-IDF vectors by index", () => {
    const { myIssues, myVectors } = selectContributorItems(
      items,
      vectors,
      "alice"
    );
    expect(myIssues).toEqual([
      { login: "alice", n: 1 },
      { login: "alice", n: 3 },
    ]);
    expect(myVectors).toEqual([["a1"], ["a3"]]);
  });

  it("returns empty arrays for a contributor with no items", () => {
    const { myIssues, myVectors } = selectContributorItems(
      items,
      vectors,
      "nobody"
    );
    expect(myIssues).toEqual([]);
    expect(myVectors).toEqual([]);
  });
});

describe("selectClusteringPool", () => {
  function issueAt(daysAgo, id) {
    return {
      id,
      created_at: new Date(
        Date.UTC(2026, 0, 1) - daysAgo * 86400000
      ).toISOString(),
    };
  }

  it("orders indices most-recent-first", () => {
    const myIssues = [issueAt(10, "old"), issueAt(0, "new"), issueAt(5, "mid")];
    expect(selectClusteringPool(myIssues)).toEqual([1, 2, 0]);
  });

  it("caps the pool at MAX_ISSUES_FOR_CLUSTERING entries", () => {
    const myIssues = Array.from(
      { length: MAX_ISSUES_FOR_CLUSTERING + 50 },
      (_, i) => issueAt(i, i)
    );
    const pool = selectClusteringPool(myIssues);
    expect(pool).toHaveLength(MAX_ISSUES_FOR_CLUSTERING);
    // The kept entries must be the most recent ones (smallest daysAgo).
    expect(pool[0]).toBe(0);
    expect(pool.at(-1)).toBe(MAX_ISSUES_FOR_CLUSTERING - 1);
  });

  it("keeps every index when under the cap", () => {
    const myIssues = [issueAt(2, 0), issueAt(1, 1)];
    expect(selectClusteringPool(myIssues)).toHaveLength(2);
  });
});

describe("buildTopicEntry", () => {
  it("reduces one clustering result to the topics[] entry shape", () => {
    const clusterIssuePool = [
      {
        state: "open",
        repo: "console",
        title: "a",
        url: "ua",
        created_at: "2026-01-01T00:00:00Z",
      },
      {
        state: "closed",
        repo: "docs",
        title: "b",
        url: "ub",
        created_at: "2026-03-01T00:00:00Z",
      },
      {
        state: "open",
        repo: "console",
        title: "c",
        url: "uc",
        created_at: "2026-02-01T00:00:00Z",
      },
    ];
    const entry = buildTopicEntry(
      [0, 1, 2],
      [[], [], []],
      clusterIssuePool,
      [0.5],
      "topic name"
    );

    expect(entry.name).toBe("topic name");
    expect(entry.issue_count).toBe(3);
    expect(entry.open_count).toBe(2);
    expect(entry.closed_count).toBe(1);
    expect(entry.repos).toEqual(["console", "docs"]);
    // The most recent issue in the cluster wins, regardless of pool order.
    expect(entry.recent_issue).toEqual({
      title: "b",
      url: "ub",
      created_at: "2026-03-01T00:00:00Z",
    });
    expect(entry.pool_size).toBe(3);
  });

  it("does not repeat a repo in the repos list", () => {
    const pool = [
      {
        state: "open",
        repo: "docs",
        title: "x",
        url: "u",
        created_at: "2026-01-01T00:00:00Z",
      },
      {
        state: "open",
        repo: "docs",
        title: "y",
        url: "u",
        created_at: "2026-01-02T00:00:00Z",
      },
    ];
    const entry = buildTopicEntry([0, 1], [[], []], pool, [], "name");
    expect(entry.repos).toEqual(["docs"]);
  });
});

describe("buildContributorProfile", () => {
  const base = {
    login: "alice",
    generatedAt: "2026-12-05T00:00:00.000Z",
    cadence: { trend: "steady" },
    myIssues: [{ is_pr: false }, { is_pr: true }, { is_pr: false }],
    topics: [
      {
        name: "t",
        issue_count: 1,
        recent_issue: {},
        repos: [],
        open_count: 1,
        closed_count: 0,
      },
    ],
    suggestions: { deepen: [], stretch: [] },
    activityTimeline: { months: [] },
    repoBreakdown: [{ repo: "docs", total: 3 }],
  };

  it("assembles the full profile with issue/PR counts and leaderboard fields", () => {
    const profile = buildContributorProfile({
      ...base,
      leaderboardEntry: {
        avatar_url: "https://avatar",
        total_points: 42,
        level: "Contributor",
        level_rank: 3,
        rank: 7,
      },
    });

    expect(profile).toEqual({
      login: "alice",
      generated_at: "2026-12-05T00:00:00.000Z",
      total_issues_opened: 2,
      total_prs_opened: 1,
      avatar_url: "https://avatar",
      total_points: 42,
      level: "Contributor",
      level_rank: 3,
      rank: 7,
      cadence: { trend: "steady" },
      topics: base.topics,
      suggestions: base.suggestions,
      activity_timeline: base.activityTimeline,
      repo_breakdown: base.repoBreakdown,
    });
  });

  it("falls back to the documented defaults when the leaderboard entry is missing", () => {
    const profile = buildContributorProfile({
      ...base,
      leaderboardEntry: undefined,
    });

    expect(profile.avatar_url).toBe("");
    expect(profile.total_points).toBe(0);
    expect(profile.level).toBe("Observer");
    expect(profile.level_rank).toBe(1);
    expect(profile.rank).toBe(0);
    // The locally computed cadence survives the missing entry.
    expect(profile.cadence).toEqual({ trend: "steady" });
  });

  it("falls back per-field when the leaderboard entry is partial", () => {
    const profile = buildContributorProfile({
      ...base,
      leaderboardEntry: { total_points: 10 },
    });
    expect(profile.total_points).toBe(10);
    expect(profile.level).toBe("Observer");
  });
});
