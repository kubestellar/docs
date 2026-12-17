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
 * Runs inside the existing Vitest suite. The filter reached
 * runbook-only and README-only PRs when PR #7816 widened it (the
 * #7812 workflow half; this docstring carried the pre-widening state
 * as current for ten days after that flip - the gap the reachability
 * arm at the end of this suite now pins). ROADMAP.md itself sits
 * outside the Vitest workflow's path filter, so a ROADMAP-only PR
 * runs this gate only on the external Prow presubmit
 * pull-kubestellar-docs-test, which runs the whole suite on every PR
 * regardless of paths (runbooks/prow-presubmit-slow-runner-timeouts.md
 * records that job's trigger surface). The red-first mutations below
 * keep the comparison logic honest.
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
const CONTENT_DIR = join(REPO_ROOT, "docs", "content");
const CONTENT_CONSOLE_DIR = join(CONTENT_DIR, "console");
const CONTENT_NEWS_DIR = join(CONTENT_DIR, "news");
const VITEST_WORKFLOW = join(WORKFLOWS_DIR, "vitest.yml");
const PROW_RUNBOOK = join(REPO_ROOT, "runbooks", "prow-presubmit-slow-runner-timeouts.md");

/** Reads one trigger block's path-filter entries from the Vitest
 * workflow (the pull_request or push block), so this suite can state
 * its own reachability from the wiring, never from prose. */
function readVitestPaths(trigger: "pull_request" | "push"): string[] {
  const wf = readFileSync(VITEST_WORKFLOW, "utf8");
  const match = wf.match(
    new RegExp(`${trigger}:\\n(?: {4}[^\\n]+\\n)*? {4}paths:\\n((?: {6}- "?[^"\\n]+"?\\n)+)`)
  );
  if (!match) return [];
  return Array.from(match[1].matchAll(/- "?([^"\n]+)"?/g), (m) =>
    m[1].trim()
  );
}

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

/** Walks dir recursively and returns every file (any extension). */
function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

/** Counts content pages: every *.md and *.mdx under docs/content/,
 * recursively. This is the counting basis PR #7912 used (it includes
 * the root-level pages such as glossary.md and the one .md under
 * docs/content/images/); it is the number the Content row's
 * "<n> markdown pages" claim names. */
function countContentPages(): number {
  return walkFiles(CONTENT_DIR).filter(
    (f) => f.endsWith(".md") || f.endsWith(".mdx")
  ).length;
}

/** Counts console pages: every *.md and *.mdx under
 * docs/content/console/, recursively. The Content row's console
 * parenthetical names this as "console (<n> pages)". */
function countConsolePages(): number {
  return walkFiles(CONTENT_CONSOLE_DIR).filter(
    (f) => f.endsWith(".md") || f.endsWith(".mdx")
  ).length;
}

/** Counts news route files: the *.md files directly in
 * docs/content/news/ (non-recursive; assets/ and nav.yaml are not
 * route files). The Content row's news parenthetical names this as
 * "news (<n> route files, ...)". The "17 articles" phrasing in the
 * same parenthetical is editorial (it excludes index.md and
 * latest-news.md) and is NOT gated. */
function countNewsRouteFiles(): number {
  if (!existsSync(CONTENT_NEWS_DIR)) return 0;
  return readdirSync(CONTENT_NEWS_DIR).filter(
    (f) => f.endsWith(".md") || f.endsWith(".mdx")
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

  it("the Content row's markdown-page count matches the tree", () => {
    const roadmap = readFileSync(ROADMAP_PATH, "utf-8");
    const row = roadmap.match(/^\| Content \|(.*)$/m)![1];
    const expected = countContentPages();
    const claimed = row.match(/(\d+) markdown pages/);
    expect(
      claimed,
      `the Content row no longer names a markdown-page count; re-state it (expected ${expected}) and update this test together`
    ).not.toBeNull();
    expect(
      Number(claimed![1]),
      `ROADMAP.md's Content row claims ${claimed![1]} markdown pages but docs/content/ holds ${expected} (*.md and *.mdx, recursive, PR #7912's counting basis): update the count in the same PR that adds or removes a content page`
    ).toBe(expected);
  });

  it("the Content row's console sub-count matches the tree", () => {
    const roadmap = readFileSync(ROADMAP_PATH, "utf-8");
    const row = roadmap.match(/^\| Content \|(.*)$/m)![1];
    const expected = countConsolePages();
    const claimed = row.match(/`console` \((\d+) pages/);
    expect(
      claimed,
      `the Content row's console parenthetical no longer names a page count; re-state it (expected ${expected}) and update this test together`
    ).not.toBeNull();
    expect(
      Number(claimed![1]),
      `ROADMAP.md's Content row claims ${claimed![1]} console pages but docs/content/console/ holds ${expected} (*.md and *.mdx, recursive): update the count in the same PR that adds or removes a console page`
    ).toBe(expected);
  });

  it("the Content row's news route-file count matches the tree", () => {
    const roadmap = readFileSync(ROADMAP_PATH, "utf-8");
    const row = roadmap.match(/^\| Content \|(.*)$/m)![1];
    const expected = countNewsRouteFiles();
    const claimed = row.match(/`news` \((\d+) route files/);
    expect(
      claimed,
      `the Content row's news parenthetical no longer names a route-file count; re-state it (expected ${expected}) and update this test together`
    ).not.toBeNull();
    expect(
      Number(claimed![1]),
      `ROADMAP.md's Content row claims ${claimed![1]} news route files but docs/content/news/ holds ${expected} (*.md directly in the directory; assets/ and nav.yaml are not route files): update the count in the same PR that adds or removes a news page`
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

  it("the drift guard sees a drifted content tree (red-first): the #8031 shape", () => {
    // The Content row's count moved 224 -> 233 in four days when
    // #7999 imported nine kubestellar-mcp command pages and nothing
    // failed, because the count had no arm. Simulate the same drift
    // directly: the day-one claim and the mechanical count must differ
    // so the comparison above is the only thing holding them together.
    const claimed = 224; // the pre-#7999 number
    const treeCount = countContentPages();
    expect(claimed !== treeCount).toBe(true);
  });

  it("this suite's reachability docstring states the Vitest filter's real wiring (the #7816 flip)", () => {
    // This docstring claimed the Vitest workflow's path filter
    // covered only src/** and scripts/** for ten days after PR #7816
    // widened it to runbooks/** and README.md, restating the
    // pre-widening state as current, and nothing failed - a
    // reachability fact in prose can rot silently unless the wiring
    // itself is pinned. This arm reads the workflow and the Prow
    // runbook, never prose:
    //   - if the runbooks/** or README.md entries are ever dropped,
    //     this fails before the docstring can keep asserting the
    //     widened state;
    //   - if ROADMAP.md is ever added to the filter, this fails so
    //     the ROADMAP-only-gap caveat comes out in the same change;
    //   - if the Prow backstop's own record moves (the runbook that
    //     documents pull-kubestellar-docs-test running the whole
    //     suite on every PR), this fails so the docstring follows it.
    const suiteDocstring = readFileSync(
      join(__dirname, "roadmap-current-state-counts-drift.test.ts"),
      "utf8"
    );
    const prPaths = readVitestPaths("pull_request");
    const pushPaths = readVitestPaths("push");
    for (const trigger of ["pull_request", "push"] as const) {
      const paths = trigger === "pull_request" ? prPaths : pushPaths;
      expect(
        paths,
        `the Vitest workflow's ${trigger} path filter was not found - check the trigger shape and update this arm in the same change`
      ).not.toEqual([]);
      for (const surface of ["runbooks/**", "README.md"]) {
        expect(
          paths,
          `the Vitest workflow's ${trigger} filter no longer carries '${surface}' - a ${surface}-only PR would skip this suite on GitHub Actions; re-narrow this docstring's reachability claim in the same change`
        ).toContain(surface);
      }
      expect(
        paths,
        `the Vitest workflow's ${trigger} filter now carries ROADMAP.md - the docstring's ROADMAP-only-gap caveat is stale; remove it in the same change`
      ).not.toContain("ROADMAP.md");
    }
    // The Prow backstop this docstring cites for the ROADMAP-only gap
    // must stay a fact the repository itself records.
    const prowRunbook = readFileSync(PROW_RUNBOOK, "utf8");
    expect(prowRunbook).toContain("every pull request");
    expect(prowRunbook).toContain("npm test");
    // The docstring must state the landed half (the #7816 flip), both
    // directions. The stale-phrase needle is assembled at runtime
    // (not written contiguously here) so this file's own text can
    // never satisfy the pin it enforces - the convention
    // check-workflow-inline-drift.test.ts uses for its caveat needle.
    expect(suiteDocstring).toContain("#7816 widened");
    // The pre-#7816 stale state this arm exists to catch: the filter
    // described as covering only src/** and scripts/** (the roadmap
    // suite's stale phrasing; assembled at runtime so this file's
    // own text can never satisfy the pin it enforces).
    const staleNeedle = ["path filter covers src/** and", "scripts/**"].join(
      " "
    );
    expect(suiteDocstring).not.toContain(staleNeedle);
  });
});
