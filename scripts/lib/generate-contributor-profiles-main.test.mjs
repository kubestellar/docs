/**
 * Subprocess-style tests for scripts/generate-contributor-profiles.mjs —
 * the `Generate contributor profiles` step of generate-leaderboard.yml
 * (six times a day, `timeout 18m`, continue-on-error).
 *
 * Same gap class as scripts/lib/generate-acmm-history-main.test.mjs and
 * scripts/lib/generate-leaderboard-main.test.mjs (issue #8230, PR #8231):
 * every pure decision the main composes is extracted into
 * scripts/generate-contributor-profiles-helpers.mjs,
 * scripts/lib/contributor-metrics.mjs, scripts/lib/text-clustering.mjs
 * and scripts/lib/github-fetch.mjs, all unit-tested beside their source —
 * but the main() wiring that drives them ran in zero tests, because the
 * runner calls main() at module top level (an in-process import would
 * execute the GitHub walk from inside the vitest worker) and CI spawns
 * it outside vitest, where the v8 provider attributes nothing. Measured
 * 2026-12-29 at main 0a9c3a07 with the helper suites green (68 tests):
 * scripts/generate-contributor-profiles.mjs 0/80 statements, 0/71 lines,
 * 0/15 functions, 0/8 branches (coverage/coverage-summary.json). With
 * this file, every CI-invoked generator main in scripts/ has a spawning
 * suite (update-version.js, check-leaderboard-regression.mjs,
 * jscpd-ratchet.mjs, and the two #8231 harnesses).
 *
 * The harness copies the real runner plus its lib/helper dependencies
 * into a temp fixture tree (the update-version.test.ts pattern) and
 * stubs global fetch through a NODE_OPTIONS preload. The stub answers
 * per-repo GitHub REST issue lists, so these tests pin the end-to-end
 * behaviors the unit tests cannot reach:
 *
 *  - the missing-GITHUB_TOKEN guard (exit 1, the usage error, no
 *    profile files written);
 *  - the happy path over two contributors: the leaderboard drives the
 *    contributor set, per-login profile files are written with the
 *    expected shape (repo_breakdown counted from issue_type, topics
 *    non-empty above the clustering gate, leaderboard fields), and the
 *    per-file JSON serialization (2-space indent + trailing newline);
 *  - the MIN_ISSUES_FOR_CLUSTERING gate EXECUTED: a contributor under
 *    the gate gets empty topics and empty suggestions (deepen/stretch),
 *    not a crash — the unit tests pin the helpers; this arm pins that
 *    the main wires the gate to BOTH the topics and the suggestions
 *    branches;
 *  - the fatal fetch-failure polarity: a failed repo fetch aborts with
 *    exit 1, `Failed to fetch <repo>` on stderr with the cause chain,
 *    and no profile files are written (the runbook's "Script bug"
 *    class must fail the step, never degrade the artifacts silently);
 *  - the walk's query shape (one issues-list fetch per tracked repo
 *    with per_page=100 and state=all), and the bot/non-User filter
 *    applied to live-shaped responses on the real path.
 *
 * One porting note over the #8231 harnesses: the clustering half of
 * this runner resolves wink-nlp/wink-eng-lite-web-model (CJS, loaded
 * through createRequire in scripts/lib/text-clustering.mjs) relative
 * to the IMPORTING module's URL — the temp copy, not the repo — so the
 * fixture symlinks the real node_modules into the temp tree. Without
 * the symlink every run dies at ERR_MODULE_NOT_FOUND before main()
 * starts; with it the child runs exactly the production code.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
  symlinkSync,
  readdirSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Fixture-source paths: resolved from this suite's own URL (never the
// cwd), single expressions so the preamble stays distinct from the
// leaderboard harness's line-wrapped constants.
const suiteDir = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(suiteDir, "..", "..");
const RUNNER_SRC = join(
  REPO_ROOT,
  "scripts",
  "generate-contributor-profiles.mjs"
);
const HELPERS_SRC = join(
  REPO_ROOT,
  "scripts",
  "generate-contributor-profiles-helpers.mjs"
);
const SCRIPTS_LIB = join(REPO_ROOT, "scripts", "lib");

// The runner's own imports (scripts/generate-contributor-profiles.mjs
// top): everything it resolves from ./lib/ or ./helpers must be present
// in the fixture.
const LIB_FILES = [
  "github-fetch.mjs",
  "text-clustering.mjs",
  "contributor-metrics.mjs",
];

// The fixture's tracked-repo list: two repos keep the walk bounded
// (each fetch is per repo). The production list's four kubestellar
// repos are pinned by scripts/lib/github-fetch.test.mjs; the fixture
// list is scaffolding, not a claim about production.
const FIXTURE_REPOS = ["fixture/alpha", "fixture/beta"];

const API_BASE = "https://api.github.com";

// Subprocess runs plus the wink-nlp model load (the clustering half's
// CJS dependency) can exceed vitest's 5000ms default under full-suite
// worker contention — the #6923/#8000 class the sibling spawn suites
// document. File-local per the same ruling: no other test's timeout is
// softened.
vi.setConfig({ testTimeout: 60000 });

/**
 * A minimal GitHub REST issue/PR item shaped the way the runner's
 * normalizeRawItem reads it: user.type drives the bot filter, labels
 * drive issue_type classification, pull_request presence drives is_pr.
 */
function ghItem(
  n,
  login,
  title,
  {
    body = "some body text about kubernetes deployment and pipelines",
    state = "open",
    createdAt = `2026-06-0${(n % 9) + 1}T12:00:00Z`,
    labels = ["kind/bug"],
    isPr = false,
    merged = false,
    comments = 0,
    reactions = 0,
  } = {}
) {
  return {
    id: n,
    number: n,
    title,
    body,
    state,
    created_at: createdAt,
    html_url: `https://github.com/fixture/alpha/issues/${n}`,
    comments,
    reactions: { total_count: reactions },
    labels: labels.map(name => ({ name })),
    user: {
      login,
      type: "User",
      avatar_url: `https://github.com/${login}.png`,
    },
    ...(isPr
      ? { pull_request: merged ? { merged_at: "2026-06-05T00:00:00Z" } : {} }
      : {}),
  };
}

/** A bot-shaped item: user.type "Bot" must be dropped by the walk. */
function botItem(n, login) {
  return {
    ...ghItem(n, login, "automated item"),
    user: { login, type: "Bot", avatar_url: `https://github.com/${login}.png` },
  };
}

/**
 * The fetch stub: answers the issues-list walk from a per-repo script.
 *
 * A repo script is `{ items }` for a clean list, or `{ error: "..." }`
 * to reject every call for that repo (the fatal-failure arm). Every
 * call is logged to logPath for shape assertions.
 */
function preloadSource(logPath, repoScripts) {
  return [
    "const scripts = " + JSON.stringify(repoScripts),
    "const logPath = " + JSON.stringify(logPath),
    "const fs = require('node:fs')",
    "const calls = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : []",
    "globalThis.fetch = async (url) => {",
    "  const u = new URL(url)",
    "  const path = u.pathname",
    "  const repo = path.startsWith('/repos/') ? path.split('/')[2] + '/' + path.split('/')[3] : null",
    "  calls.push({ url: String(url), path, repo, perPage: u.searchParams.get('per_page'), state: u.searchParams.get('state') })",
    "  fs.writeFileSync(logPath, JSON.stringify(calls))",
    "  const script = repo ? scripts[repo] : null",
    "  if (!script) throw new Error('unexpected fetch: ' + url)",
    "  if (script.error) throw new Error(script.error)",
    "  return { ok: true, status: 200, json: async () => script.items ?? [], headers: { get: () => null } }",
    "}",
  ].join("\n");
}

let fixtureDirs = [];
afterEach(() => {
  for (const d of fixtureDirs) rmSync(d, { recursive: true, force: true });
  fixtureDirs = [];
});

/**
 * Build the temp fixture tree: the real runner, its helpers file, its
 * three lib dependencies, a narrowed TRACKED_REPOS, a two-contributor
 * leaderboard.json, the fetch-stub preload, and a node_modules symlink
 * (wink-nlp is resolved by createRequire relative to the temp copy —
 * see the file header).
 *
 * @param {Record<string, {items?: any[], error?: string}>} repoScripts
 * @param {{entries: any[]}} [leaderboard]
 */
function newFixture(repoScripts, leaderboard) {
  const dir = mkdtempSync(join(tmpdir(), "profiles-main-"));
  mkdirSync(join(dir, "scripts", "lib"), { recursive: true });
  mkdirSync(join(dir, "public", "data", "contributors"), { recursive: true });
  copyFileSync(
    RUNNER_SRC,
    join(dir, "scripts", "generate-contributor-profiles.mjs")
  );
  copyFileSync(
    HELPERS_SRC,
    join(dir, "scripts", "generate-contributor-profiles-helpers.mjs")
  );
  for (const name of LIB_FILES) {
    copyFileSync(join(SCRIPTS_LIB, name), join(dir, "scripts", "lib", name));
  }
  // Narrow the copied github-fetch.mjs to the fixture repo list. The
  // no-match guard is the swap's own: a reformatted TRACKED_REPOS
  // declaration (the regex missing it) must fail the fixture build
  // loudly rather than run the production four-repo walk.
  const fetchLibPath = join(dir, "scripts", "lib", "github-fetch.mjs");
  const narrowed = readFileSync(fetchLibPath, "utf8").replace(
    /^export const TRACKED_REPOS = \[[^\]]*\];?$/m,
    `export const TRACKED_REPOS = ${JSON.stringify(FIXTURE_REPOS)};`
  );
  if (narrowed === readFileSync(fetchLibPath, "utf8")) {
    throw new Error(
      "fixture build failed: the TRACKED_REPOS swap matched nothing"
    );
  }
  writeFileSync(fetchLibPath, narrowed);
  symlinkSync(
    join(REPO_ROOT, "node_modules"),
    join(dir, "node_modules"),
    "dir"
  );
  writeFileSync(
    join(dir, "public", "data", "leaderboard.json"),
    JSON.stringify(
      leaderboard ?? {
        entries: [
          {
            login: "alice",
            avatar_url: "https://github.com/alice.png",
            total_points: 500,
            level: "Contributor",
            level_rank: 3,
            rank: 2,
          },
          {
            login: "bob",
            avatar_url: "https://github.com/bob.png",
            total_points: 100,
            level: "Observer",
            level_rank: 4,
            rank: 9,
          },
        ],
      }
    )
  );
  writeFileSync(
    join(dir, "fixture-preload.cjs"),
    preloadSource(join(dir, "fetch-log.json"), repoScripts)
  );
  fixtureDirs.push(dir);
  return dir;
}

/** Run the fixture's runner with the fetch-stub preload active. */
function runRunner(dir, env = {}) {
  return spawnSync(
    process.execPath,
    [join(dir, "scripts", "generate-contributor-profiles.mjs")],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        ...env,
        NODE_OPTIONS: `--require ${join(dir, "fixture-preload.cjs")}`,
      },
      timeout: 55000,
    }
  );
}

/**
 * Run the fixture's runner with a token and assert the green exit: the
 * happy-path preamble every arm repeats (status 0 with both streams in
 * the assertion message, so a red run shows its own output).
 */
function runGreen(dir) {
  const res = runRunner(dir, { GITHUB_TOKEN: "ghp_test" });
  expect(res.status, `stdout: ${res.stdout}\nstderr: ${res.stderr}`).toBe(0);
  return res;
}

const emptyRepo = { items: [] };

/**
 * The two-repo, two-contributor corpus the full-build and clustering-gate
 * arms share: alice carries three bug issues in alpha plus one feature
 * issue in beta (>= MIN_ISSUES_FOR_CLUSTERING, so she clusters); bob
 * carries one bug issue in alpha plus one merged PR in beta (under the
 * gate). The full-build arm appends the bot/no-user items the walk must
 * drop; the clustering-gate arm uses the corpus verbatim.
 */
function corpusRepos({ withDroppedItems = false } = {}) {
  const alphaItems = [
    ghItem(1, "alice", "Fix the deployment pipeline"),
    ghItem(2, "alice", "Add retry logic to deploy"),
    ghItem(3, "alice", "Deploy fails on cluster restart"),
    ghItem(4, "bob", "Docs typo in readme"),
  ];
  if (withDroppedItems) {
    // The bot filter runs on the real path: both items below must be
    // dropped before any contributor sees them.
    alphaItems.push(botItem(5, "hivecommons-hive[bot]"));
    alphaItems.push({
      ...ghItem(6, "alice", "ghost item with no user object"),
      user: undefined,
    });
  }
  return {
    "fixture/alpha": { items: alphaItems },
    "fixture/beta": {
      items: [
        ghItem(7, "alice", "Beta repo feature request", {
          labels: ["kind/feature"],
        }),
        ghItem(8, "bob", "Beta repo open PR", { isPr: true, merged: true }),
      ],
    },
  };
}

describe("generate-contributor-profiles.mjs main() — the token guard", () => {
  it("exits 1 with the usage error when GITHUB_TOKEN is missing, before any fetch or write", () => {
    const dir = newFixture({});
    const res = runRunner(dir, { GITHUB_TOKEN: "" });

    expect(res.status, `stdout: ${res.stdout}\nstderr: ${res.stderr}`).toBe(1);
    expect(res.stderr).toContain(
      "GITHUB_TOKEN environment variable is required"
    );
    // No profile files: the guard fires at module top level, before
    // the walk or the per-contributor writes.
    expect(readdirSync(join(dir, "public", "data", "contributors"))).toEqual(
      []
    );
    // And no fetch happened: the stub's log is absent.
    expect(existsSync(join(dir, "fetch-log.json"))).toBe(false);
  });
});

describe("generate-contributor-profiles.mjs main() — the full build", () => {
  it("walks every tracked repo once with per_page=100 and state=all, and writes one profile per leaderboard entry", () => {
    const dir = newFixture(corpusRepos({ withDroppedItems: true }));

    const res = runGreen(dir);

    // The walk: exactly one issues-list fetch per tracked repo, with
    // the pagination and state parameters the runner owns.
    const calls = JSON.parse(readFileSync(join(dir, "fetch-log.json"), "utf8"));
    expect(calls).toHaveLength(2);
    expect(new Set(calls.map(c => c.repo))).toEqual(new Set(FIXTURE_REPOS));
    for (const call of calls) {
      expect(call.perPage).toBe("100");
      expect(call.state).toBe("all");
      expect(call.path).toMatch(/^\/repos\/fixture\/(alpha|beta)\/issues$/);
    }

    // One file per leaderboard contributor, named after the login.
    const outDir = join(dir, "public", "data", "contributors");
    expect(readdirSync(outDir).sort()).toEqual(["alice.json", "bob.json"]);
  });

  it("counts repo_breakdown from issue_type and merges leaderboard fields into the written profile", () => {
    const dir = newFixture(corpusRepos());

    const res = runGreen(dir);

    // Serialization contract: 2-space JSON + trailing newline (the
    // committed public/data/contributors/*.json shape).
    const raw = readFileSync(
      join(dir, "public", "data", "contributors", "alice.json"),
      "utf8"
    );
    expect(raw.endsWith("\n")).toBe(true);
    expect(raw).toContain('\n  "login": "alice"');

    const alice = JSON.parse(raw);
    // Leaderboard fields ride the profile.
    expect(alice.login).toBe("alice");
    expect(alice.total_points).toBe(500);
    expect(alice.level).toBe("Contributor");
    expect(alice.level_rank).toBe(3);
    expect(alice.rank).toBe(2);
    expect(alice.avatar_url).toBe("https://github.com/alice.png");
    // Counts from the normalized items: alice authored 4 issues, 0 PRs.
    expect(alice.total_issues_opened).toBe(4);
    expect(alice.total_prs_opened).toBe(0);
    // The pipeline's own record fields exist and are shaped.
    expect(typeof alice.generated_at).toBe("string");
    expect(alice.generated_at).toBeTruthy();
    expect(Array.isArray(alice.activity_timeline)).toBe(true);

    // repo_breakdown: per-repo aggregates keyed off the pre-computed
    // issue_type (bug in alpha, feature in beta — the classification
    // the main's normalization step owns on this path).
    expect(alice.repo_breakdown).toEqual([
      {
        repo: "alpha",
        bug_issues: 3,
        feature_issues: 0,
        other_issues: 0,
        prs_opened: 0,
        prs_merged: 0,
      },
      {
        repo: "beta",
        bug_issues: 0,
        feature_issues: 1,
        other_issues: 0,
        prs_opened: 0,
        prs_merged: 0,
      },
    ]);

    const bob = JSON.parse(
      readFileSync(
        join(dir, "public", "data", "contributors", "bob.json"),
        "utf8"
      )
    );
    // bob: one bug issue in alpha, one merged PR in beta.
    expect(bob.total_issues_opened).toBe(1);
    expect(bob.total_prs_opened).toBe(1);
    expect(bob.repo_breakdown).toEqual([
      {
        repo: "alpha",
        bug_issues: 1,
        feature_issues: 0,
        other_issues: 0,
        prs_opened: 0,
        prs_merged: 0,
      },
      {
        repo: "beta",
        bug_issues: 0,
        feature_issues: 0,
        other_issues: 0,
        prs_opened: 1,
        prs_merged: 1,
      },
    ]);
  });
});

describe("generate-contributor-profiles.mjs main() — the clustering gate", () => {
  it("a contributor under MIN_ISSUES_FOR_CLUSTERING gets empty topics and empty suggestions, not a crash", () => {
    // alice: 3 items (>= MIN_ISSUES_FOR_CLUSTERING = 3, clustering
    // runs); bob: 1 item in alpha only (under the gate).
    const repos = corpusRepos();
    delete repos["fixture/beta"];
    const dir = newFixture({ ...repos, "fixture/beta": emptyRepo });

    const res = runGreen(dir);
    expect(res.stdout).toContain("Processing bob");

    const bob = JSON.parse(
      readFileSync(
        join(dir, "public", "data", "contributors", "bob.json"),
        "utf8"
      )
    );
    // The gate: below the clustering minimum, both the topics branch
    // and BOTH suggestion branches must short-circuit to empty.
    expect(bob.topics).toEqual([]);
    expect(bob.suggestions).toEqual({ deepen: [], stretch: [] });

    // The control arm: alice, at exactly the gate, has clustered.
    const alice = JSON.parse(
      readFileSync(
        join(dir, "public", "data", "contributors", "alice.json"),
        "utf8"
      )
    );
    expect(alice.topics.length).toBeGreaterThan(0);
    expect(alice.suggestions).toHaveProperty("deepen");
    expect(alice.suggestions).toHaveProperty("stretch");
  });
});

describe("generate-contributor-profiles.mjs main() — the fatal fetch-failure polarity", () => {
  it("a failed repo fetch exits 1 with the Failed-to-fetch cause and writes no profile files", () => {
    const dir = newFixture({
      "fixture/alpha": {
        items: [ghItem(1, "alice", "Fix the deployment pipeline")],
      },
      "fixture/beta": { error: "socket hang up" },
    });

    const res = runRunner(dir, { GITHUB_TOKEN: "ghp_test" });

    // The runbook's "Script bug" class: a failed walk must fail the
    // step loudly. continue-on-error in the workflow files the issue;
    // a silent exit 0 here would degrade the committed artifacts with
    // a green job (the exact silent-degradation class this suite
    // exists to pin).
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("Fatal error:");
    expect(res.stderr).toContain("Failed to fetch fixture/beta");
    expect(res.stderr).toContain("socket hang up");
    // No partial writes: the contributors directory stays empty.
    expect(readdirSync(join(dir, "public", "data", "contributors"))).toEqual(
      []
    );
  });
});
