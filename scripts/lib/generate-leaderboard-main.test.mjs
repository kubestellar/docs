/**
 * Subprocess-style tests for scripts/generate-leaderboard.mjs — the
 * scheduled main() the generate-leaderboard.yml workflow runs six
 * times a day (`node scripts/generate-leaderboard.mjs`, every 4
 * hours).
 *
 * Same gap class as scripts/lib/generate-acmm-history-main.test.mjs:
 * every pure decision the main makes (snapshot restore, advance
 * decision, freeze filter, cutoff resolution, merge, ranking, bonus
 * application) is extracted into scripts/lib/* and unit-tested beside
 * its source — but the main() wiring that drives them ran in zero
 * tests, because the runner calls main() at module top level (an
 * in-process import would execute the GitHub walk from inside the
 * vitest worker) and CI spawns it outside vitest, where the v8
 * provider attributes nothing. Measured 2026-12-25 at main edc8025 (before the rebased base)
 * with the leaderboard lib suite green:
 * scripts/generate-leaderboard.mjs lines 50-255, 0/169 statements.
 * The vitest.config.ts comment names three sibling mains that DO have
 * spawning suites (update-version.js, check-leaderboard-regression.mjs,
 * jscpd-ratchet.mjs); this file and the acmm-history harness close the
 * remaining two.
 *
 * The harness copies the real runner plus its seven lib dependencies
 * into a temp fixture tree (the update-version.test.ts pattern) and
 * stubs global fetch through a NODE_OPTIONS preload. The stub answers
 * per-repo, per-window GitHub REST item lists, so these tests pin the
 * end-to-end behaviors the unit tests cannot reach:
 *
 *  - the missing-GITHUB_TOKEN guard (exit 1, the usage error);
 *  - the full build (no snapshot): fetch from YEAR_START, freeze,
 *    live-window re-fetch, merge, bonus application, ranking, and the
 *    written leaderboard.json + snapshot pair;
 *  - the incremental advance: an existing snapshot advances its cutoff
 *    to the live-window boundary;
 *  - the #7475/#7476 data-loss guard EXECUTED: when a freeze-window
 *    fetch fails, the saved snapshot keeps the PREVIOUS cutoff (the
 *    resolveSnapshotCutoff unit test pins the function; this arm pins
 *    that the main wires it to saveSnapshot on the real path);
 *  - a failed live-window fetch is warn-and-continue (the run stays
 *    green, live items are simply absent).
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
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const RUNNER_SRC = join(REPO_ROOT, "scripts", "generate-leaderboard.mjs");
const SCRIPTS_LIB = join(REPO_ROOT, "scripts", "lib");

// The runner's own imports (scripts/generate-leaderboard.mjs top):
// everything it resolves from ./lib/ must be present in the fixture.
const LIB_FILES = [
  "github-fetch.mjs",
  "leaderboard-fetch.mjs",
  "scoring.mjs",
  "snapshot.mjs",
  "leaderboard-merge.mjs",
  "bonus-points.mjs",
  "dates.mjs",
];

// The fixture's tracked-repo list: two repos keep every walk bounded
// (each fetch is per repo per window). The production list's four
// kubestellar repos are pinned by scripts/lib/github-fetch.test.mjs;
// the fixture list is scaffolding, not a claim about production.
const FIXTURE_REPOS = ["fixture/alpha", "fixture/beta"];

const API_BASE = "https://api.github.com";
const BONUS_REPO = "kubestellar/console";

// Subprocess runs plus the multi-second GitHub walk they drive can
// exceed vitest's 5000ms default under full-suite worker contention —
// the #6923/#8000 class the sibling spawn suites document. File-local
// per the same ruling.
vi.setConfig({ testTimeout: 45000 });

/**
 * @typedef {{ repo: string, since: string, page: string|null }} FetchCall
 * @typedef {{ items: Array<any> }} OkScript
 */

/**
 * The fetch stub: answers GitHub REST calls from a per-repo script.
 *
 * A repo script is an object with any of:
 *   ok:       items for the freeze-window walk (since before the live
 *             boundary);
 *   live:     items for the live-window walk (since at/after the
 *             boundary);
 *   error:    reject EVERY call for the repo (the failed-freeze arm);
 *   liveError: reject only the live-window call (the failed-live arm).
 * The stub distinguishes windows by comparing the request's `since`
 * param against script.liveSince (the boundary the test computes the
 * same way the runner does: today 00:00 UTC minus 7 days). The
 * comparison is EQUALITY, not >= : the runner's live walk passes the
 * boundary ISO string verbatim as the walk's since, while the freeze
 * walk chunks forward in 30-day steps from YEAR_START or the snapshot
 * cutoff, so a freeze chunk's since only ever COINCIDES with the
 * boundary, never follows it. A >= comparison misroutes the freeze
 * walk's final chunk down the live branch whenever that chunk starts
 * inside the live window (from 2026-12-27, the 2026 chunk grid's last
 * boundary Dec-27 sits inside every Dec-27..Jan-3 live window), which
 * made the failed-live arm also fail the repo's FREEZE fetch on those
 * dates - a date-dependent red the code under test never caused.
 *
 * Bonus-point issues (repos/kubestellar/console/issues?labels=...)
 * answer a shared list (bonusIssues, default empty).
 * Every call is logged to logPath for shape assertions.
 */
function preloadSource(logPath, repoScripts, bonusIssues = []) {
  return [
    "const fs = require('node:fs')",
    "const scripts = " + JSON.stringify(repoScripts),
    "const bonusIssues = " + JSON.stringify(bonusIssues),
    "const logPath = " + JSON.stringify(logPath),
    "const calls = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : []",
    "globalThis.fetch = async (url) => {",
    "  const u = new URL(url)",
    "  const path = u.pathname",
    "  const since = u.searchParams.get('since')",
    "  const page = u.searchParams.get('page')",
    "  const repo = path.startsWith('/repos/') ? path.split('/')[2] + '/' + path.split('/')[3] : null",
    "  calls.push({ url: String(url), path, repo, since, page })",
    "  fs.writeFileSync(logPath, JSON.stringify(calls))",
    "  if (path === '/repos/" + BONUS_REPO + "/issues') {",
    "    return { ok: true, status: 200, json: async () => bonusIssues, headers: { get: () => null } }",
    "  }",
    "  const script = repo ? scripts[repo] : null",
    "  if (!script) throw new Error('unexpected fetch: ' + url)",
    "  const isLive = script.liveSince && since && since === script.liveSince",
    "  if (isLive && script.liveError) throw new Error(script.liveError)",
    "  if (!isLive && script.error) throw new Error(script.error)",
    "  const items = isLive ? script.live ?? [] : script.ok ?? []",
    "  return { ok: true, status: 200, json: async () => items, headers: { get: () => null } }",
    "}",
  ].join("\n");
}

/**
 * Script helper: a repo whose freeze-window and live-window walks both
 * succeed (or fail per the error keys).
 */
function repoScript({
  frozen = [],
  live = [],
  error = null,
  liveError = null,
  liveSince = null,
}) {
  return { ok: frozen, live, error, liveError, liveSince };
}

/** Run the fixture's runner with the fetch-stub preload active. */
function runRunner(dir, env = {}) {
  return spawnSync(
    process.execPath,
    [join(dir, "scripts", "generate-leaderboard.mjs")],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        NOW: NOW_ISO,
        ...env,
        NODE_OPTIONS: `--require ${join(dir, "fixture-preload.cjs")}`,
      },
      timeout: 40000,
    }
  );
}

/**
 * The frozen wall clock every fixture date and every runner boundary is
 * derived from. The runner reads NOW (a test override the workflow never
 * sets; see scripts/generate-leaderboard.mjs's envNow) so YEAR_START,
 * the live window, the freeze walk's chunk grid and generated_at all sit
 * on one clock. Without it the suite reds on every Jan 1 UTC rollover:
 * the fixtures below pin 2026 created_at dates, so once the real clock
 * passes into the next year, YEAR_START becomes 2027-01-01, the scoring
 * guards (`created_at < sinceDate`) drop every item, and the freeze walk
 * starts at a YEAR_START the fixtures never saw — exactly the
 * aging-out class the patrol's own NOW override documents
 * (scripts/startup-failure-patrol.mjs). The instant is mid-June 2026:
 * after the chunk grid's last 2026 boundary (Dec 27) and inside no
 * live window the fixtures care about.
 */
const NOW = new Date("2026-06-15T12:00:00.000Z");
const NOW_ISO = NOW.toISOString();
const YEAR_START = `${NOW.getFullYear()}-01-01T00:00:00Z`;

/**
 * The live-window boundary the runner computes from the fixture clock
 * (startOfDayUTC(now) minus LIVE_WINDOW_DAYS=7, serialized by
 * toISOString as ...T00:00:00.000Z).
 */
function liveWindowStartISO() {
  const d = new Date(NOW);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - 7);
  return d.toISOString();
}

/** A minimal GitHub item. */
function item({
  id,
  login = "alice",
  createdAt,
  isPr = false,
  merged = false,
  labels = [],
}) {
  return {
    id,
    number: id,
    user: {
      login,
      type: "User",
      avatar_url: `https://github.com/${login}.png`,
    },
    created_at: createdAt,
    labels,
    ...(isPr
      ? { pull_request: merged ? { merged_at: "2026-06-02T00:00:00Z" } : {} }
      : {}),
  };
}

let fixtureDirs = [];
afterEach(() => {
  for (const d of fixtureDirs) rmSync(d, { recursive: true, force: true });
  fixtureDirs = [];
});

function newFixture(repoScripts, bonusIssues) {
  const dir = mkdtempSync(join(tmpdir(), "leaderboard-main-"));
  mkdirSync(join(dir, "scripts", "lib"), { recursive: true });
  mkdirSync(join(dir, "public", "data"), { recursive: true });
  copyFileSync(RUNNER_SRC, join(dir, "scripts", "generate-leaderboard.mjs"));
  for (const name of LIB_FILES) {
    copyFileSync(join(SCRIPTS_LIB, name), join(dir, "scripts", "lib", name));
  }
  const githubFetchSrc = readFileSync(
    join(dir, "scripts", "lib", "github-fetch.mjs"),
    "utf8"
  );
  const swapped = githubFetchSrc.replace(
    /^export const TRACKED_REPOS = \[[^\]]*\];?$/m,
    `export const TRACKED_REPOS = ${JSON.stringify(FIXTURE_REPOS)};`
  );
  if (swapped === githubFetchSrc) {
    throw new Error(
      "fixture build failed: TRACKED_REPOS swap matched nothing in github-fetch.mjs"
    );
  }
  writeFileSync(join(dir, "scripts", "lib", "github-fetch.mjs"), swapped);
  writeFileSync(
    join(dir, "fixture-preload.cjs"),
    preloadSource(join(dir, "fetch-log.json"), repoScripts, bonusIssues)
  );
  fixtureDirs.push(dir);
  return dir;
}

/**
 * Write a pre-existing leaderboard-snapshot.json into a fixture. The
 * arms that start from a snapshot each need one whose cutoff lags the
 * live boundary; only the contributor/item payloads differ.
 */
function writeExistingSnapshot(dir, { snapshotDate, contributors, itemIds }) {
  writeFileSync(
    join(dir, "public", "data", "leaderboard-snapshot.json"),
    JSON.stringify({
      snapshot_date: snapshotDate,
      year_start: YEAR_START,
      contributors,
      item_ids: itemIds,
      weekly_activity: {},
    })
  );
}

/** A minimal frozen-contributor record for a snapshot fixture. */
function frozenContributor(login, totalPoints) {
  return {
    avatar_url: `https://github.com/${login}.png`,
    total_points: totalPoints,
    breakdown: {
      bug_issues: 0,
      feature_issues: 0,
      other_issues: 1,
      prs_opened: 0,
      prs_merged: 0,
    },
  };
}

describe("generate-leaderboard.mjs main() — the token guard", () => {
  it("exits 1 with the usage error when GITHUB_TOKEN is missing", () => {
    const dir = newFixture({});
    const res = runRunner(dir, { GITHUB_TOKEN: "" });

    expect(res.status).toBe(1);
    expect(res.stderr).toContain(
      "GITHUB_TOKEN environment variable is required"
    );
    // No leaderboard.json and no snapshot: the guard fires before any
    // fetch or write.
    expect(existsSync(join(dir, "public", "data", "leaderboard.json"))).toBe(
      false
    );
    expect(
      existsSync(join(dir, "public", "data", "leaderboard-snapshot.json"))
    ).toBe(false);
  });
});

describe("generate-leaderboard.mjs main() — the full build", () => {
  it("fetches from YEAR_START, freezes, merges the live window, applies bonus points, ranks, and writes both outputs", () => {
    const liveSince = liveWindowStartISO();
    const dir = newFixture(
      {
        // alpha: one frozen bug issue (300 pts) + one live merged PR
        // (200 opened + 500 merged = 700 pts) for alice.
        "fixture/alpha": repoScript({
          liveSince,
          frozen: [
            item({
              id: 1,
              login: "alice",
              createdAt: "2026-06-01T00:00:00Z",
              labels: [{ name: "bug" }],
            }),
          ],
          live: [
            item({
              id: 2,
              login: "alice",
              createdAt: NOW_ISO,
              isPr: true,
              merged: true,
            }),
          ],
        }),
        // beta: one frozen feature issue (100 pts) for bob.
        "fixture/beta": repoScript({
          liveSince,
          frozen: [
            item({
              id: 3,
              login: "bob",
              createdAt: "2026-05-01T00:00:00Z",
              labels: [{ name: "enhancement" }],
            }),
          ],
          live: [],
        }),
      },
      // A bonus award for alice: +50.
      [
        {
          number: 900,
          title: "[bonus] @alice +50 founding contributor",
          user: { login: "clubanderson" },
        },
      ]
    );

    const res = runRunner(dir, { GITHUB_TOKEN: "test-token" });

    expect(res.status, `stderr: ${res.stderr}\nstdout: ${res.stdout}`).toBe(0);

    // leaderboard.json: alice 300 + 700 + 50 = 1050 (rank 1), bob 100.
    const out = JSON.parse(
      readFileSync(join(dir, "public", "data", "leaderboard.json"), "utf8")
    );
    expect(out.year_start).toBe(YEAR_START);
    expect(out.entries).toHaveLength(2);
    const [first, second] = out.entries;
    expect(first.login).toBe("alice");
    expect(first.total_points).toBe(1050);
    expect(first.bonus_points).toBe(50);
    expect(first.rank).toBe(1);
    expect(second.login).toBe("bob");
    expect(second.total_points).toBe(100);
    expect(second.rank).toBe(2);
    expect(out.activity_weeks.length).toBeGreaterThan(0);

    // The snapshot: frozen through the live-window boundary, alice's
    // frozen item recorded, the live PR NOT frozen (it re-merges from
    // the live walk every run).
    const snapshot = JSON.parse(
      readFileSync(
        join(dir, "public", "data", "leaderboard-snapshot.json"),
        "utf8"
      )
    );
    expect(snapshot.snapshot_date).toBe(liveSince);
    expect(snapshot.item_ids).toEqual([1, 3]);
    expect(snapshot.contributors.alice.total_points).toBe(300);
    expect(snapshot.contributors.bob.total_points).toBe(100);
  });

  it("queries each repo from YEAR_START with per_page=100 pages", () => {
    const liveSince = liveWindowStartISO();
    const dir = newFixture({
      "fixture/alpha": repoScript({ liveSince, frozen: [], live: [] }),
      "fixture/beta": repoScript({ liveSince, frozen: [], live: [] }),
    });

    const res = runRunner(dir, { GITHUB_TOKEN: "test-token" });
    expect(res.status).toBe(0);

    const calls = JSON.parse(readFileSync(join(dir, "fetch-log.json"), "utf8"));
    // Two walks (freeze + live) × two repos, at least the first page
    // of each, all against api.github.com with per_page=100. The bonus
    // query hits kubestellar/console too; filter to the item walks.
    const walkCalls = calls.filter(c => c.repo !== BONUS_REPO);
    const repoPaths = new Set(walkCalls.map(c => c.repo));
    expect(repoPaths).toEqual(new Set(FIXTURE_REPOS));
    for (const call of walkCalls) {
      expect(call.url).toContain(`${API_BASE}/repos/${call.repo}/issues`);
      expect(call.url).toContain("per_page=100");
      expect(call.url).toContain("state=all");
    }
    // The freeze walk starts at YEAR_START and chunks forward in
    // 30-day windows (fetchItemsSince's CHUNK_DAYS); the live walk
    // starts at the 7-day boundary. Assert the walk's first chunk and
    // the live boundary are both present with the walk's exact shapes.
    const sinces = new Set(walkCalls.map(c => c.since));
    expect(
      sinces.has(`${NOW.getFullYear()}-01-01T00:00:00.000Z`),
      `the freeze walk must start at YEAR_START; saw ${[...sinces].sort().join(", ")}`
    ).toBe(true);
    expect(sinces.has(liveSince)).toBe(true);
  });
});

describe("generate-leaderboard.mjs main() — the incremental snapshot", () => {
  it("advances the snapshot cutoff to the live-window boundary on a clean run", () => {
    const liveSince = liveWindowStartISO();
    const dir = newFixture({
      "fixture/alpha": repoScript({
        liveSince,
        frozen: [
          item({ id: 10, login: "carol", createdAt: "2026-06-05T00:00:00Z" }),
        ],
        live: [],
      }),
      "fixture/beta": repoScript({ liveSince, frozen: [], live: [] }),
    });
    // A pre-existing snapshot whose cutoff lags the boundary.
    writeExistingSnapshot(dir, {
      snapshotDate: "2026-06-01T00:00:00Z",
      contributors: { dave: frozenContributor("dave", 50) },
      itemIds: [99],
    });

    const res = runRunner(dir, { GITHUB_TOKEN: "test-token" });

    expect(res.status, `stderr: ${res.stderr}\nstdout: ${res.stdout}`).toBe(0);
    expect(res.stdout).toContain("Advancing snapshot");

    const snapshot = JSON.parse(
      readFileSync(
        join(dir, "public", "data", "leaderboard-snapshot.json"),
        "utf8"
      )
    );
    // The advance froze carol's item and moved the cutoff forward;
    // dave's frozen total survives.
    expect(snapshot.snapshot_date).toBe(liveSince);
    expect(snapshot.item_ids.sort()).toEqual([10, 99]);
    expect(snapshot.contributors.carol.total_points).toBe(50);
    expect(snapshot.contributors.dave.total_points).toBe(50);
  });

  it("keeps the PREVIOUS snapshot cutoff when a freeze-window fetch fails (the #7475 data-loss guard, executed)", () => {
    // resolveSnapshotCutoff (scripts/lib/leaderboard-merge.mjs) pins
    // the decision; this arm pins that the main actually wires it into
    // saveSnapshot on the real path. Advancing past a failed freeze
    // fetch would permanently drop the unfetched window's items — the
    // #7475 data loss fixed by #7476.
    const liveSince = liveWindowStartISO();
    const dir = newFixture({
      "fixture/alpha": { error: "GitHub API 500: boom", liveSince },
      "fixture/beta": repoScript({ liveSince, frozen: [], live: [] }),
    });
    writeExistingSnapshot(dir, {
      snapshotDate: "2026-06-01T00:00:00Z",
      contributors: {},
      itemIds: [],
    });

    const res = runRunner(dir, { GITHUB_TOKEN: "test-token" });

    // Warn-and-continue: the run stays green (the workflow's alert
    // step is failure()-gated, so a data-loss exit would page on every
    // transient fetch error), but the cutoff must not advance. The
    // warning itself rides console.warn, i.e. stderr.
    expect(res.status, `stderr: ${res.stderr}`).toBe(0);
    expect(res.stderr).toContain("keeping previous snapshot cutoff");

    const snapshot = JSON.parse(
      readFileSync(
        join(dir, "public", "data", "leaderboard-snapshot.json"),
        "utf8"
      )
    );
    expect(snapshot.snapshot_date).toBe("2026-06-01T00:00:00Z");
  });

  it("warns and continues when a live-window fetch fails (the run stays green)", () => {
    const liveSince = liveWindowStartISO();
    const dir = newFixture({
      "fixture/alpha": repoScript({
        liveSince,
        frozen: [
          item({ id: 20, login: "erin", createdAt: "2026-06-01T00:00:00Z" }),
        ],
        live: [],
        liveError: "GitHub API 503: unavailable",
      }),
      "fixture/beta": repoScript({ liveSince, frozen: [], live: [] }),
    });

    const res = runRunner(dir, { GITHUB_TOKEN: "test-token" });

    expect(res.status, `stderr: ${res.stderr}`).toBe(0);
    expect(res.stderr).toContain("Warning: failed to fetch fixture/alpha");
    // erin's frozen item still lands in the snapshot and the
    // leaderboard: a dead live window removes freshness, not history.
    const out = JSON.parse(
      readFileSync(join(dir, "public", "data", "leaderboard.json"), "utf8")
    );
    expect(
      out.entries.some(e => e.login === "erin" && e.total_points === 50)
    ).toBe(true);
  });
});
