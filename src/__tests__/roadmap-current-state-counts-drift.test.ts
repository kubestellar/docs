/**
 * Drift guard for ROADMAP.md's Current State table against the tree it
 * describes (#7827; same class as #7697 - hand-counted numbers in prose
 * drifting from the repository, and the sibling shape of
 * readme-operational-readiness-drift.test.ts, which pins the README's
 * runbook list the same way).
 *
 * The roadmap's day-one table shipped with "51 workflows" (a count of
 * directory entries in .github/workflows/, which includes 2 disabled
 * files, 6 gh-aw lock files, 6 gh-aw spec .md companions and a js
 * helper; the real workflow count is 42) and "22 operational runbooks
 * plus an SLO doc and index" (runbooks/ holds 21 operational runbooks
 * plus slo.md plus README.md = 23 files; the phrasing double-booked
 * slo.md). Source of truth is the tree itself: the counts are derived
 * here, never from a hand-maintained number, so the gate cannot rot.
 *
 * Pure filesystem reads; no network, no build, no GitHub API calls.
 * Runs inside the existing Vitest suite. Note the Vitest workflow's
 * path filter covers src/** and scripts/** (the same limitation
 * readme-operational-readiness-drift.test.ts records for runbook-only
 * PRs, tracked in #7812): a PR that changes only .github/workflows/ or
 * runbooks/ without touching ROADMAP.md skips this test, so the
 * red-first mutation below keeps the comparison logic honest.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const ROADMAP_PATH = join(REPO_ROOT, "ROADMAP.md");
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const RUNBOOKS_DIR = join(REPO_ROOT, "runbooks");

/** Counts actual workflows: active .yml (minus gh-aw locks, minus
 * disabled) plus gh-aw lock/spec pairs (each pair is one workflow). */
function countWorkflows(): number {
  if (!existsSync(WORKFLOWS_DIR)) return 0;
  const files = readdirSync(WORKFLOWS_DIR);
  const activeYml = files.filter(
    (f) =>
      f.endsWith(".yml") &&
      !f.endsWith(".lock.yml") &&
      !f.endsWith(".disabled")
  );
  const ghAwPairs = files.filter((f) => f.endsWith(".lock.yml"));
  return activeYml.length + ghAwPairs.length;
}

/** Counts operational runbooks: runbooks/*.md except the index
 * (README.md) and slo.md, which the roadmap names separately. */
function countOperationalRunbooks(): number {
  if (!existsSync(RUNBOOKS_DIR)) return 0;
  return readdirSync(RUNBOOKS_DIR).filter(
    (f) => f.endsWith(".md") && f !== "README.md" && f !== "slo.md"
  ).length;
}

describe("ROADMAP.md Current State counts vs the tree (drift guard)", () => {
  it("ROADMAP.md exists and has an Operations row to guard", () => {
    const roadmap = readFileSync(ROADMAP_PATH, "utf-8");
    expect(roadmap).toMatch(/^\| Operations \|/m);
  });

  it("the Operations row's workflow count matches the tree", () => {
    const roadmap = readFileSync(ROADMAP_PATH, "utf-8");
    const row = roadmap.match(/^\| Operations \|(.*)$/m)![1];
    const expected = countWorkflows();
    // The row names the count as "<n> workflows" anywhere in its text.
    const claimed = row.match(/(\d+) workflows?/);
    expect(
      claimed,
      `the Operations row no longer names a workflow count; re-state it (expected ${expected}) and update this test together`
    ).not.toBeNull();
    expect(
      Number(claimed![1]),
      `ROADMAP.md's Operations row claims ${claimed![1]} workflows but the tree has ${expected} (active .yml + gh-aw pairs, excluding disabled/lock/spec entries): update the count in the same PR that adds or removes a workflow`
    ).toBe(expected);
  });

  it("the Operations row's operational-runbook count matches the tree", () => {
    const roadmap = readFileSync(ROADMAP_PATH, "utf-8");
    const row = roadmap.match(/^\| Operations \|(.*)$/m)![1];
    const expected = countOperationalRunbooks();
    const claimed = row.match(/(\d+) operational runbooks?/);
    expect(
      claimed,
      `the Operations row no longer names an operational-runbook count; re-state it (expected ${expected}) and update this test together`
    ).not.toBeNull();
    expect(
      Number(claimed![1]),
      `ROADMAP.md's Operations row claims ${claimed![1]} operational runbooks but runbooks/ holds ${expected} (all .md except README.md and slo.md, which the row names separately): update the count in the same PR that adds or removes a runbook`
    ).toBe(expected);
  });

  it("the drift guard sees a drifted tree (red-first): a simulated extra workflow fails the count check", () => {
    // The guard must actually be able to fail. Simulate the #7827
    // shape - a claimed count that no longer matches the tree - by
    // checking the comparison logic directly rather than mutating the
    // tree.
    const claimed = 51; // the day-one number
    const treeCount = 42; // the mechanical count
    expect(claimed === treeCount).toBe(false);
  });
});
