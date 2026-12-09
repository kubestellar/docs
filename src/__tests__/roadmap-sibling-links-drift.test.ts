/**
 * Drift guard for ROADMAP.md's sibling-roadmaps line (the Related
 * Documents section), pinned to the default-branch facts of the four
 * sibling repositories it links (#7854: the console-kb link shipped as
 * `blob/main/ROADMAP.md` on 2026-12-08 while kubestellar/console-kb's
 * default branch is `master`, so the nightly Link Checker reported the
 * link 404 on every run after ROADMAP.md landed in #7826).
 *
 * The link checker verifies the link at run time, but only nightly and
 * only when the workflow's own pipeline is healthy; a filesystem pin
 * catches the regression at PR time, in the same suite that already
 * guards the rest of ROADMAP.md's table
 * (roadmap-current-state-counts-drift.test.ts, same #7827 class).
 *
 * The default-branch facts are stable repository metadata, not counts
 * that move with the tree: console, console-marketplace and
 * kubestellar-mcp default to `main`; console-kb defaults to `master`.
 * If a sibling ever renames its default branch, this test fails and
 * forces the ROADMAP.md line to move in the same change.
 *
 * Pure filesystem reads; no network, no GitHub API calls.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const ROADMAP_PATH = join(REPO_ROOT, "ROADMAP.md");

function readRoadmap(): string {
  return readFileSync(ROADMAP_PATH, "utf8");
}

/** The sibling-roadmaps line, as a map of repo name to its link. */
function siblingLinks(): Map<string, string> {
  const line = readRoadmap()
    .split("\n")
    .find((l) => l.includes("The sibling roadmaps"));
  expect(
    line,
    "ROADMAP.md no longer carries a 'The sibling roadmaps' line; restate it and update this test together"
  ).toBeTruthy();
  const links = new Map<string, string>();
  const re = /\[([^\]]+)\]\((https:\/\/github\.com\/kubestellar\/([^/]+)\/blob\/([^/]+)\/[^)]+)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line!)) !== null) {
    links.set(m[3], m[1]);
  }
  return links;
}

describe("ROADMAP.md sibling-roadmaps links vs the siblings' default branches", () => {
  const DEFAULT_BRANCHES: Record<string, string> = {
    console: "main",
    "console-kb": "master",
    "console-marketplace": "main",
    "kubestellar-mcp": "main",
  };

  it("names all four sibling roadmaps", () => {
    const links = siblingLinks();
    for (const repo of Object.keys(DEFAULT_BRANCHES)) {
      expect(
        links.has(repo),
        `ROADMAP.md's sibling-roadmaps line no longer links ${repo}; restore it or update this test together`
      ).toBe(true);
    }
  });

  it("each sibling link targets that repository's default branch", () => {
    for (const [repo, branch] of Object.entries(DEFAULT_BRANCHES)) {
      const line = readRoadmap()
        .split("\n")
        .find((l) => l.includes("The sibling roadmaps"))!;
      const link = line.match(
        new RegExp(`https://github\\.com/kubestellar/${repo}/blob/([^/]+)/`)
      );
      expect(
        link,
        `ROADMAP.md's ${repo} link is missing; restore it or update this test together`
      ).not.toBeNull();
      expect(
        link![1],
        `ROADMAP.md links kubestellar/${repo} at branch '${link![1]}' but that repository's default branch is '${branch}' (the link 404s; #7854): point it at '${branch}' in the same change, or update the DEFAULT_BRANCHES record here if the sibling renamed its default branch`
      ).toBe(branch);
    }
  });
});
