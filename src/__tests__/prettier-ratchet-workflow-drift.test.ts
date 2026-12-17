/**
 * Wiring-drift guard for the Prettier ratchet's CI surface (issue
 * #8039): the workflow half of the ratchet that the issue's script
 * half (scripts/prettier-ratchet.mjs + prettier-baseline.json + 21
 * red-first tests) needed before the gate was real again.
 *
 * History this guard exists to prevent repeating: the last workflow
 * that ran `format:check` was disabled wholesale on the Netlify
 * migration (a5903b2a6, Jan 2026, "was failing for fork PRs") and
 * then deleted (3ee727243) with no replacement step landing in any
 * surviving workflow - the gate died silently and 339 non-vendor
 * files drifted unformatted while every other check stayed green.
 * Nothing asserted that SOME workflow runs the formatter, so nothing
 * failed when the last one went away.
 *
 * The invariants, both directions:
 *
 *   1. EXISTENCE: a workflow under .github/workflows/ actually runs
 *      `npm run format:ratchet` (the npm script wiring the ratchet
 *      runner). If the dedicated workflow is ever deleted, renamed
 *      away, or its step unwired, this test fails in the same change
 *      - the delete-with-no-replacement motion cannot repeat quietly.
 *   2. SCOPE: that workflow's pull_request path filter covers the
 *      baseline's whole surface, not just src/. The committed
 *      prettier-baseline.json spans eight top-level areas (src,
 *      scripts, runbooks, public, .github, e2e, changelog.d and root
 *      files), so a workflow that only triggers on src/** (the
 *      typecheck.yml filter shape) would fail open for most of the
 *      guarded surface: an unformatted edit under runbooks/ or
 *      .github/ would never reach the ratchet at all.
 *   3. PASS-THROUGH: the workflow step runs the npm script, not a
 *      bare `npx prettier --check .` - the ratchet's baseline logic
 *      (existing debt tolerated, only NEW unformatted files fail) is
 *      the accepted console #25922 ruling's shape, and a workflow
 *      edit that bypasses it would put the 625-file backlog back in
 *      the red path on every run.
 *
 * All claims are about files on disk; pure filesystem reads, no
 * network and no GitHub API calls. Mirrors the doc-drift test
 * pattern this repository already uses
 * (actionlint-failure-doc-drift.test.ts,
 * dashboard-lint-record-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const RATCHET_WORKFLOW = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "prettier-ratchet.yml"
);
const PACKAGE_JSON = join(REPO_ROOT, "package.json");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

// The top-level areas the committed baseline carries entries under.
// Derived from prettier-baseline.json at issue-#8039 landing time:
// src 244, public 233, scripts 71, .github 42, runbooks 20, e2e 2,
// changelog.d 1, plus 12 root files (CHANGELOG.md, tsconfig.json,
// ...). A path filter that misses any of these makes the ratchet
// fail open for that whole area.
//
// The extension entries cover every extension prettier parses, not
// only the ones already in the baseline (the baseline's own files are
// all .ts/.tsx/.js/.mjs/.cjs/.json/.md/.yml/.css/.html). Prettier
// also reads .yaml (cluster-objects/*.yaml,
// .clusterfuzzlite/project.yaml, .markdownlint-cli2.yaml,
// docs/content/**/nav.yaml - the docs/ tree is prettier-ignored so
// only the first three matter), .scss and root-level .html files;
// a filter missing any extension is the same fail-open hole with an
// extension shape: an unformatted new file of that type never
// triggers the workflow, so the ratchet never sees it. The extension
// entries are any-depth globs: GitHub path-filter `*` does not cross
// `/`, so root-anchored `*.yaml` misses cluster-objects/alerts.yaml
// and .clusterfuzzlite/project.yaml while `**/*.yaml` matches both
// (markdownlint-cli2.yml's docs/**/*.md is the repo's own shape).
const BASELINE_SURFACE = [
  "src/**",
  "scripts/**",
  "runbooks/**",
  "public/**",
  ".github/**",
  "e2e/**",
  "changelog.d/**",
  "**/*.ts",
  "**/*.tsx",
  "**/*.js",
  "**/*.mjs",
  "**/*.cjs",
  "**/*.json",
  "**/*.md",
  "**/*.yaml",
  "**/*.yml",
  "**/*.css",
  "**/*.scss",
  "**/*.html",
  "prettier-baseline.json",
];

describe("prettier ratchet workflow wiring drift (issue #8039)", () => {
  it("some workflow under .github/workflows/ runs the prettier ratchet", () => {
    // Claim 1: the gate is wired. The Netlify-migration deletion
    // (3ee727243) removed the last format:check consumer with no
    // failing signal anywhere; this assertion is that signal. If it
    // fails because the workflow moved, update this suite's paths in
    // the same change - do not delete the assertion.
    const workflows = readdirSync(WORKFLOWS_DIR).filter(
      f => f.endsWith(".yml") && !f.endsWith(".lock.yml")
    );
    const runners = workflows.filter(f =>
      read(join(WORKFLOWS_DIR, f)).includes("npm run format:ratchet")
    );
    expect(
      runners,
      "no workflow runs 'npm run format:ratchet' - the Prettier gate is unwired again (the Netlify-migration shape, issue #8039). Wire it back (see .github/workflows/prettier-ratchet.yml) or update this suite in the same change."
    ).toContain("prettier-ratchet.yml");
  });

  it("the ratchet workflow's path filter covers the baseline's whole surface, not just src/", () => {
    // Claim 2: no fail-open hole. The filter is duplicated between
    // the pull_request and push blocks by this repository's workflow
    // convention (duplication-check.yml, vitest.yml), so both blocks
    // are asserted to carry every baseline area.
    const workflow = read(RATCHET_WORKFLOW);
    // Comment lines are allowed inside the block (the pull_request
    // filter carries the fail-open rationale in place), but entries
    // stay quoted strings at one indent level, so a stray unquoted
    // entry or a filter rewrite fails the match itself.
    const block = '((?: {6}(?:#[^\\n]*|- "[^\\n]+")\\n)+)';
    const prPaths = workflow.match(
      new RegExp(
        `pull_request:\\n {4}branches: \\[main\\]\\n {4}paths:\\n${block}`
      )
    );
    const pushPaths = workflow.match(
      new RegExp(`push:\\n {4}branches: \\[main\\]\\n {4}paths:\\n${block}`)
    );
    expect(
      prPaths,
      "the pull_request path-filter block was not found - check the workflow's trigger shape"
    ).toBeTruthy();
    expect(
      pushPaths,
      "the push path-filter block was not found - check the workflow's trigger shape"
    ).toBeTruthy();
    for (const surface of BASELINE_SURFACE) {
      expect(
        prPaths![1],
        `the pull_request filter misses '${surface}' - an unformatted change under it never reaches the ratchet (fail open)`
      ).toContain(`"${surface}"`);
      expect(
        pushPaths![1],
        `the push filter misses '${surface}' - a main-branch change under it never re-checks the ratchet`
      ).toContain(`"${surface}"`);
    }
  });

  it("the npm script the workflow runs is the ratchet runner, not a bare prettier check", () => {
    // Claim 3: the pass-through is the ratchet. `npm run
    // format:ratchet` must stay bound to scripts/prettier-ratchet.mjs
    // in package.json; a rebind to a plain `prettier --check .` would
    // fail every run on the 625-file baseline backlog (the reason
    // the ratchet shape was chosen), and a workflow edit to a bare
    // npx call would bypass the baseline logic entirely.
    const pkg = JSON.parse(read(PACKAGE_JSON));
    expect(pkg.scripts["format:ratchet"]).toBe(
      "node scripts/prettier-ratchet.mjs"
    );
    const workflow = read(RATCHET_WORKFLOW);
    expect(workflow).toContain("run: npm run format:ratchet");
    expect(workflow).not.toContain("prettier --check");
  });
});

// The machine-generated contributor tree is excluded from the
// ratchet's surface via .prettierignore (issue #8055): the leaderboard
// workflow's generator (scripts/generate-contributor-profiles.mjs)
// writes each profile with JSON.stringify(profile, null, 2), which
// prettier reads as unformatted, so every leaderboard run that adds a
// new contributor reddened main's push check through no human edit
// (first hit: 9d8c44f7c, Abhinash-Singh.json at 626/625). The ignore
// entry is the fix; these assertions keep it (and the baseline's
// freedom from generated files) from drifting back.
const PRETTIER_IGNORE = join(REPO_ROOT, ".prettierignore");

describe("generated contributor profiles stay outside the ratchet (issue #8055)", () => {
  it(".prettierignore carries the generated-tree entry", () => {
    // Same shape as the vendor/ and .claude/ entries: a bare
    // directory line. If this is removed, the next leaderboard run
    // that adds a contributor re-reds main (the 9d8c44f7c shape).
    const ignore = read(PRETTIER_IGNORE);
    expect(
      ignore
        .split("\n")
        .map(l => l.trim())
        .filter(l => l.length > 0 && !l.startsWith("#")),
      "expected a 'public/data/contributors/' entry in .prettierignore - without it every generated contributor profile counts as unformatted and the next new-contributor leaderboard run reds main (issue #8055)"
    ).toContain("public/data/contributors/");
  });

  it("the committed baseline carries no generated contributor profile", () => {
    // The ignore ratchets the baseline DOWN (625 -> 397 at landing);
    // a hand-regeneration that re-admits generated files would grow
    // the baseline with machine output, the opposite direction.
    const baseline = JSON.parse(
      read(join(REPO_ROOT, "prettier-baseline.json"))
    );
    expect(
      baseline.files.filter((f: string) =>
        f.startsWith("public/data/contributors/")
      ),
      "prettier-baseline.json lists generated contributor profiles - regenerate it (node scripts/prettier-ratchet.mjs --regenerate) with the .prettierignore entry present (issue #8055)"
    ).toEqual([]);
  });
});
