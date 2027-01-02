/**
 * Subprocess-style tests for scripts/generate-acmm-history.mjs — the
 * scheduled main() the generate-acmm-history.yml workflow step runs
 * (`node scripts/generate-acmm-history.mjs`, Mon/Wed/Fri/Sun 02:00 UTC).
 *
 * The main was extracted around deliberately: every pure decision
 * (rolling window, idempotency, legacy migration, carry-forward) lives
 * in scripts/lib/acmm-history.mjs and scripts/lib/acmm-history-summary.mjs,
 * both unit-tested beside their source. But the main() wiring itself —
 * which reads public/data/acmm-history.json, decides cold start vs noop
 * vs backfill vs scan, drives the scan loop against the console scan
 * API, emits the ACMM_HISTORY_SUMMARY record, and writes the history
 * file back — ran in zero tests: v8 coverage attributes nothing to a
 * process CI spawns outside vitest, so the whole file reads 0% while
 * the scheduled workflow executes it four times a week (measured
 * 2026-12-25 at main edc8025 (measured before the rebased base) with the acmm-history lib suite green:
 * scripts/generate-acmm-history.mjs lines 45-266, 0/181 statements).
 * The vitest.config.ts comment already names this attribution gap for
 * three other mains that DO have spawning suites (update-version.js,
 * check-leaderboard-regression.mjs, jscpd-ratchet.mjs); this file is
 * the missing fourth.
 *
 * Why subprocess instead of importing main(): the runner calls main()
 * unconditionally at module top level, so an import would execute the
 * scan loop against the real network from inside the vitest worker.
 * The harness instead copies the real script plus its three lib
 * dependencies into a temp fixture tree (the update-version.test.ts
 * pattern), stubs global fetch through a NODE_OPTIONS preload so the
 * scan API answers from a scripted queue, and rewrites the fixture's
 * tracked-repo list to three repos so the loop stays bounded — the
 * real 289-repo list's drift contract is pinned separately by
 * scripts/lib/acmm-tracked-repos.test.mjs and
 * src/__tests__/acmm-leaderboard-data.test.ts, which is why replacing
 * it in the fixture adds no blind spot.
 *
 * The motivating class is the 2026-06-03 → 2026-12-06 incident the
 * ACMM_HISTORY_SUMMARY record exists for (runbooks/
 * acmm-history-failure-monitoring.md): 287 of 289 repos carried
 * forward failed scans for six months while every run stayed green.
 * The record builders are unit-tested; these tests pin that the main
 * actually emits the record on every path the workflow can take —
 * scanned, degraded, and noop — plus the $GITHUB_STEP_SUMMARY table.
 *
 * Two fixture facts worth knowing before editing:
 *
 *  - The cold-start seed point's per-repo score is SEED_SCORES[repo] ?? 0
 *    (seedColdStart's contract): the fixture repos appear in no SEED
 *    entry, so a cold start always seeds them at 0. Assertions read
 *    [0, <live>] for that reason, not as a claim about the seed table.
 *  - fetchWithRetry retries a failed request twice (1s + 2s backoff)
 *    before carrying forward, so a script entry of `null` (the network
 *    failure arm) costs ~3s of real sleep inside the child. The file
 *    timeout below covers it; the HTTP-403 arm costs the same.
 */
// Same module set every sibling spawn-harness suite imports
// (scripts/lib/generate-leaderboard-main.test.mjs,
// scripts/update-version.test.ts); the per-suite constants below are
// what differ.
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  mkdtempSync as makeTempDir,
  mkdirSync as makeDir,
  copyFileSync as copyFile,
  writeFileSync as writeFile,
  readFileSync as readFile,
  rmSync as removeDir,
  existsSync as pathExists,
} from "node:fs";
import { spawnSync as spawnNode } from "node:child_process";
import { tmpdir as osTmpDir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The temp-fixture root for THIS suite's tree (the leaderboard harness
// has its own); resolved from the test file, not the cwd.
const fixtureRepoRoot = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
const RUNNER_SRC = join(
  fixtureRepoRoot,
  "scripts",
  "generate-acmm-history.mjs"
);
const LIB_SRC = {
  "acmm-history.mjs": join(
    fixtureRepoRoot,
    "scripts",
    "lib",
    "acmm-history.mjs"
  ),
  "acmm-history-summary.mjs": join(
    fixtureRepoRoot,
    "scripts",
    "lib",
    "acmm-history-summary.mjs"
  ),
};

// The fixture's tracked-repo list: three repos keep the scan loop
// bounded (the real list is 289 with a 250ms inter-request delay).
const FIXTURE_REPOS = ["fixture/alpha", "fixture/beta", "fixture/gamma"];

// The scan API URL the runner hits (asserted by the preload stub).
const SCAN_API = "https://console.kubestellar.io/api/acmm/scan";

// The seed point generate-acmm-history.mjs cold-starts from. Asserted
// in the cold-start arm; must stay in sync with the script's constant.
const SEED_DATE = "2026-04-22";

// The subprocess spawns here are cheap on an idle box, but a scripted
// failure arm makes the child sleep through fetchWithRetry's two
// 1s/2s retries plus the inter-request delay, which can exceed
// vitest's 5000ms default under the full-suite worker contention CI
// runs — the same #6923/#8000 class the sibling spawn suites
// (update-version.test.ts, assemble-changelog.test.mjs) document.
// File-local, per the same ruling: no other test's timeout is
// softened.
vi.setConfig({ testTimeout: 45000 });

/**
 * Build the temp fixture tree: scripts/generate-acmm-history.mjs (the
 * real file, copied verbatim), scripts/lib/{acmm-history,
 * acmm-history-summary}.mjs (real), a three-repo
 * scripts/lib/acmm-tracked-repos.mjs (fixture), and public/data/.
 *
 * @returns {string} the fixture root
 */
function makeFixture() {
  const dir = makeTempDir(join(osTmpDir(), "acmm-history-main-"));
  makeDir(join(dir, "scripts", "lib"), { recursive: true });
  makeDir(join(dir, "public", "data"), { recursive: true });
  copyFile(RUNNER_SRC, join(dir, "scripts", "generate-acmm-history.mjs"));
  for (const [name, src] of Object.entries(LIB_SRC)) {
    copyFile(src, join(dir, "scripts", "lib", name));
  }
  // Fixture tracked-repo list: the runner imports
  // ./lib/acmm-tracked-repos.mjs, so the harness swaps the 289-repo
  // production list for three fixture repos. The real list's
  // leaderboard drift contract is pinned by its own suites; this
  // fixture list is test scaffolding, not a claim about production.
  writeFile(
    join(dir, "scripts", "lib", "acmm-tracked-repos.mjs"),
    `export const TRACKED_REPOS = ${JSON.stringify(FIXTURE_REPOS)}\n`
  );
  return dir;
}

/** Read the ACMM_HISTORY_SUMMARY JSON record out of a run's stdout. */
function readSummaryRecord(stdout) {
  const line = stdout
    .split("\n")
    .find(l => l.startsWith("ACMM_HISTORY_SUMMARY "));
  expect(line, "run printed no ACMM_HISTORY_SUMMARY line").toBeTruthy();
  return JSON.parse(line.slice("ACMM_HISTORY_SUMMARY ".length));
}

/**
 * The fetch stub: a require-time preload (NODE_OPTIONS --require) that
 * replaces globalThis.fetch before the runner's module body runs.
 *
 * The queue is a per-repo script: { "<repo>": { status, body } | null }.
 * `null` answers a network-shaped rejection (fetchWithRetry's failure
 * arm — a dead connection, not an HTTP error); an HTTP error status is
 * the 403 allowlist shape. Every stubbed call is appended to
 * <logPath> so tests can assert the query shape (the repo param,
 * force=true) the runner actually sent.
 */
function preloadSource(logPath, queue) {
  return [
    "const fs = require('node:fs')",
    "const queue = " + JSON.stringify(queue),
    "const logPath = " + JSON.stringify(logPath),
    "const calls = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : []",
    "globalThis.fetch = async (url) => {",
    "  const u = new URL(url)",
    "  const repo = u.searchParams.get('repo')",
    "  calls.push({ url: String(url), repo, force: u.searchParams.get('force') })",
    "  fs.writeFileSync(logPath, JSON.stringify(calls))",
    `  if (!String(url).startsWith(${JSON.stringify(SCAN_API)})) {`,
    "    throw new Error('unexpected fetch: ' + url)",
    "  }",
    "  const script = queue[repo]",
    "  if (script === null) throw new Error('socket hang up')",
    "  if (script.status) return { ok: false, status: script.status, json: async () => ({}), text: async () => '' }",
    "  return { ok: true, status: 200, json: async () => script.body }",
    "}",
  ].join("\n");
}

/** Run the fixture's runner with the fetch-stub preload active. */
function runRunner(dir, env = {}) {
  return spawnNode(
    process.execPath,
    [join(dir, "scripts", "generate-acmm-history.mjs")],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        ...env,
        NODE_OPTIONS: `--require ${join(dir, "fixture-preload.cjs")}`,
      },
      // A scripted failure arm sleeps through fetchWithRetry's backoff
      // (1s + 2s per failed repo; the degraded arms script two, so the
      // child runs ~24s) plus the inter-request delay; 45s covers the
      // slowest arm under CI worker contention while still failing
      // fast on a hang.
      timeout: 45000,
    }
  );
}

let fixtureDirs = [];
afterEach(() => {
  for (const d of fixtureDirs) removeDir(d, { recursive: true, force: true });
  fixtureDirs = [];
});

function newFixture(queue) {
  const dir = makeFixture();
  writeFile(
    join(dir, "fixture-preload.cjs"),
    preloadSource(join(dir, "fetch-log.json"), queue)
  );
  fixtureDirs.push(dir);
  return dir;
}

describe("generate-acmm-history.mjs main() — cold start", () => {
  it("seeds the snapshot date, scans every tracked repo, emits status=scanned, and writes the history file", () => {
    const dir = newFixture({
      "fixture/alpha": { body: { detectedIds: ["a1", "a2"] } },
      "fixture/beta": { body: { detectedIds: ["b1"] } },
      "fixture/gamma": { body: { detectedIds: [] } },
    });

    const res = runRunner(dir);

    expect(res.status, `stderr: ${res.stderr}`).toBe(0);
    const record = readSummaryRecord(res.stdout);
    expect(record).toMatchObject({
      success: true,
      status: "scanned",
      tracked: 3,
      scanned: 3,
      failed: 0,
      carried_pct: 0,
    });

    // The history file: seed point + today, per-repo scores from
    // detectedIds.length, detectedIds stored for the idempotency check.
    // The seed point's per-repo score is SEED_SCORES[repo] ?? 0, and no
    // fixture repo appears in the seed table, so the seed point is 0.
    const historyPath = join(dir, "public", "data", "acmm-history.json");
    expect(pathExists(historyPath)).toBe(true);
    const history = JSON.parse(readFile(historyPath, "utf8"));
    expect(history.dates[0]).toBe(SEED_DATE);
    expect(history.dates).toHaveLength(2);
    expect(history.scores["fixture/alpha"]).toEqual([0, 2]);
    expect(history.scores["fixture/beta"]).toEqual([0, 1]);
    expect(history.scores["fixture/gamma"]).toEqual([0, 0]);
    expect(history.detectedIds["fixture/alpha"]).toEqual(["a1", "a2"]);
    expect(history.generated_at).toBeTruthy();
  });

  it("queries the scan API with the repo param and force=true, once per repo", () => {
    const dir = newFixture({
      "fixture/alpha": { body: { detectedIds: [] } },
      "fixture/beta": { body: { detectedIds: [] } },
      "fixture/gamma": { body: { detectedIds: [] } },
    });

    const res = runRunner(dir);
    expect(res.status).toBe(0);

    const calls = JSON.parse(readFile(join(dir, "fetch-log.json"), "utf8"));
    expect(calls).toHaveLength(3);
    for (const call of calls) {
      expect(call.repo).toBeTruthy();
      expect(call.force).toBe("true");
      expect(call.url).toContain(SCAN_API);
    }
    expect(new Set(calls.map(c => c.repo))).toEqual(new Set(FIXTURE_REPOS));
  });
});

describe("generate-acmm-history.mjs main() — the degraded (green-but-disarmed) world", () => {
  it("carries failed scans forward as the last-known score and records status=degraded", () => {
    // The 2026-06-03 → 2026-12-06 incident shape, scaled to three
    // repos: two of three fail (66.7% carried, over the 50% threshold),
    // one succeeds. A failed scan must NOT zero the repo's history —
    // it carries the previous data point forward so the trend survives
    // a transient outage, and the record must say degraded so the
    // green-but-disarmed world is greppable.
    const dir = newFixture({
      "fixture/alpha": { body: { detectedIds: ["a1", "a2", "a3"] } },
      "fixture/beta": null, // network-shaped failure
      "fixture/gamma": { status: 403 }, // the allowlist rejection shape
    });
    // Pre-existing history: one data point with a known beta score.
    writeFile(
      join(dir, "public", "data", "acmm-history.json"),
      JSON.stringify({
        dates: ["2026-06-01"],
        scores: {
          "fixture/alpha": [1],
          "fixture/beta": [7],
          "fixture/gamma": [4],
        },
      })
    );

    const res = runRunner(dir);

    expect(
      res.status,
      `the carry-forward design keeps a degraded run green (stderr: ${res.stderr}; stdout: ${res.stdout})`
    ).toBe(0);
    const record = readSummaryRecord(res.stdout);
    expect(record.status).toBe("degraded");
    expect(record.tracked).toBe(3);
    expect(record.scanned).toBe(3);
    expect(record.failed).toBe(2);
    expect(record.carried_pct).toBe(66.7);
    expect(record.success).toBe(true);

    // alpha's new point is the live scan (3); beta carries its 7
    // forward (network failure); gamma carries its 4 forward (403).
    const history = JSON.parse(
      readFile(join(dir, "public", "data", "acmm-history.json"), "utf8")
    );
    expect(history.dates).toEqual(["2026-06-01", history.dates[1]]);
    expect(history.scores["fixture/alpha"]).toEqual([1, 3]);
    expect(history.scores["fixture/beta"]).toEqual([7, 7]);
    expect(history.scores["fixture/gamma"]).toEqual([4, 4]);
  });

  it("publishes the record legs to $GITHUB_OUTPUT for the degraded-tracker step (issue #8330)", () => {
    // The workflow half of #8330 (generate-acmm-history.yml's "File or
    // close the degraded tracker" step) reads acmm_history_status and
    // siblings from the generate step's outputs; a0ff10ff added the
    // reportObservability arm that writes them. Without this case that
    // arm's branches run only in the scheduled workflow, and the union
    // branches floor erodes under the coverage ratchet ceiling (main
    // a0ff10ff measured 79.98 against the 80 floor).
    const dir = newFixture({
      "fixture/alpha": { body: { detectedIds: [] } },
      "fixture/beta": null,
      "fixture/gamma": { body: { detectedIds: [] } },
    });
    const outputPath = join(dir, "github-output.txt");
    writeFile(outputPath, "");

    const res = runRunner(dir, { GITHUB_OUTPUT: outputPath });
    expect(res.status).toBe(0);

    const output = readFile(outputPath, "utf8");
    // One of three repos failed: under MAX_CARRY_FORWARD_FRAC (0.5), so
    // the run records status=scanned, not degraded.
    expect(output).toContain("acmm_history_status=scanned");
    expect(output).toMatch(/acmm_history_carried_pct=33\.3/);
    expect(output).toContain("acmm_history_failed=1");
    expect(output).toContain("acmm_history_tracked=3");
  });

  it("appends the step-summary Markdown table when $GITHUB_STEP_SUMMARY is set", () => {
    const dir = newFixture({
      "fixture/alpha": { body: { detectedIds: [] } },
      "fixture/beta": null,
      "fixture/gamma": { body: { detectedIds: [] } },
    });
    const summaryPath = join(dir, "step-summary.md");
    writeFile(summaryPath, "");

    const res = runRunner(dir, { GITHUB_STEP_SUMMARY: summaryPath });
    expect(res.status).toBe(0);

    const summary = readFile(summaryPath, "utf8");
    // renderSummaryMarkdown's table: the same content the wiring drift
    // test pins textually, here verified executed by the real main.
    expect(summary).toContain("### ACMM History Generation");
    expect(summary).toMatch(/\| 3 \| 3 \| 1 \| 33\.3% \|/);
  });
});

describe("generate-acmm-history.mjs main() — idempotency and migration", () => {
  it("exits as a noop (status=noop, zero scanned) when today is already recorded with detectedIds", () => {
    const dir = newFixture({
      "fixture/alpha": null, // any fetch here means the noop was skipped
      "fixture/beta": null,
      "fixture/gamma": null,
    });
    const today = new Date().toISOString().slice(0, 10);
    writeFile(
      join(dir, "public", "data", "acmm-history.json"),
      JSON.stringify({
        dates: [SEED_DATE, today],
        scores: { "fixture/alpha": [2, 5] },
        detectedIds: { "fixture/alpha": ["x"] },
      })
    );

    const res = runRunner(dir);

    expect(res.status).toBe(0);
    expect(res.stdout).toContain("already recorded");
    const record = readSummaryRecord(res.stdout);
    expect(record).toMatchObject({ status: "noop", scanned: 0, failed: 0 });
    // The noop path must not have queried the scan API at all.
    expect(pathExists(join(dir, "fetch-log.json"))).toBe(false);
  });

  it("migrates a legacy weeks-keyed history file before scanning", () => {
    const dir = newFixture({
      "fixture/alpha": { body: { detectedIds: ["a1"] } },
      "fixture/beta": { body: { detectedIds: ["b1"] } },
      "fixture/gamma": { body: { detectedIds: ["g1"] } },
    });
    // The pre-#7196 history shape: "weeks" instead of "dates".
    writeFile(
      join(dir, "public", "data", "acmm-history.json"),
      JSON.stringify({
        weeks: ["2026-05-01"],
        scores: { "fixture/alpha": [1] },
      })
    );

    const res = runRunner(dir);

    expect(res.status).toBe(0);
    const history = JSON.parse(
      readFile(join(dir, "public", "data", "acmm-history.json"), "utf8")
    );
    expect(history.dates[0]).toBe("2026-05-01");
    expect(history).not.toHaveProperty("weeks");
    expect(history.dates).toHaveLength(2);
  });
});
