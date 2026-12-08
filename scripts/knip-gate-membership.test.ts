/**
 * Knip dead-code gate membership test (docs#7792, Option A ruling:
 * accept the knip gate, advisory first then blocking).
 *
 * The five dead-code instances that prompted the proposal (Mermaid.tsx,
 * lint-dashboards.py, useSharedConfig dead exports, ThemeToggle, and the
 * vitest-ci-summary family removed by #7793) all shared one shape: a file
 * landed, a better mechanism superseded it, and the original stayed —
 * still type-checked, still lint-clean, still covered by its own passing
 * tests. Nothing consumed it, nothing failed. The only detector was an
 * architect pass reading invocation chains by hand.
 *
 * This suite keeps the gate itself honest, mirroring the shape of
 * scripts/coverage-gate-membership.test.ts (the docs#7720 ruling port):
 *
 *  1. knip must be installed, pinned exact, and runnable (the gate must
 *     not silently disappear with a dependency bump);
 *  2. knip.json must exist, keep the advisory scope (files +
 *     dependencies — export-level findings stay scan-time per the
 *     Option B reasoning folded into the accepted Option A), and ignore
 *     the known-tolerable classes by name;
 *  3. every ignoreDependencies entry names a real dependency that knip
 *     would otherwise flag — a stale entry hides a real gap;
 *  4. the current findings must match the adjudicated baseline exactly:
 *     the gate is advisory while the named findings below stay open, and
 *     any NEW finding fails this suite — the exact moment the 6th
 *     instance would otherwise have landed green.
 *
 * The baseline is a literal allowlist (finding + reason), not a count: a
 * count lets one fix and one new instance cancel out silently.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const knipConfigPath = join(repoRoot, "knip.json");

/**
 * Named baseline: the findings knip reports today, each with the reason
 * it is tolerated rather than fixed in this gate PR. Keep entries only
 * while their reason holds; a removal PR that resolves a finding must
 * delete its entry here in the same change, or this suite fails red.
 */
const BASELINE_UNUSED_FILES: Readonly<Record<string, string>> = {
  "scripts/add-repo-breakdown.mjs":
    "standalone maintainer utility (usage comment in header; manual invocation with GITHUB_TOKEN), superseded in the nightly pipeline by contributor-metrics.mjs's repo_breakdown mirror — removal is a separate decision, tracked on the gate proposal",
  "scripts/generate-contributor-profiles.mjs":
    "false positive: invoked by .github/workflows/generate-leaderboard.yml (knip does not parse workflow run: steps for .mjs entry files); its helpers and lib imports are live",
  "src/components/animations/globe/globe-animation.css":
    "true positive, 6th instance of the class: never imported anywhere since landing in #223 — removal rides this gate's follow-up, not the gate PR itself",
};

/** Named baseline for unused dependencies. */
const BASELINE_UNUSED_DEPENDENCIES: Readonly<Record<string, string>> = {
  "@theguild/remark-mermaid":
    "dead since src/lib/Mermaid.tsx removal (#7064) — the site renders Mermaid via nextra/components; removal decision rides the gate follow-up",
  braces:
    "file:vendor/braces local override (GHSA-vfj7-8cjw-p6xm patch) — knip cannot follow the file: protocol to its consumer, keep while the override stands",
  dotenv: "no importer anywhere in the tree — removal decision rides the gate follow-up",
  mermaid: "dead pair of @theguild/remark-mermaid — removal decision rides the gate follow-up",
};

/**
 * Run knip exactly as the npm script does, capture JSON. knip exits 1 when
 * it has findings (that is its CI gate semantic), so the process is run
 * through spawnSync and only a spawn-level failure (missing binary,
 * timeout, crash) is an error; a findings exit still carries the JSON on
 * stdout and is parsed like a clean run.
 */
function runKnipJson(): { files: string[]; dependencies: string[] } {
  const res = spawnSync("npx", ["knip", "--no-config-hints", "--reporter", "json"], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 240_000,
  });
  if (res.error) {
    throw new Error(`knip did not run: ${res.error.message}`);
  }
  if (!res.stdout?.trim()) {
    throw new Error(`knip produced no JSON on stdout (exit ${res.status})`);
  }
  const parsed = JSON.parse(res.stdout) as {
    issues: Array<{
      file: string;
      files?: Array<{ name: string }>;
      dependencies?: Array<{ name: string }>;
    }>;
  };
  const files: string[] = [];
  const dependencies: string[] = [];
  for (const issue of parsed.issues ?? []) {
    for (const f of issue.files ?? []) files.push(f.name);
    for (const d of issue.dependencies ?? []) dependencies.push(d.name);
  }
  return { files: [...new Set(files)].sort(), dependencies: [...new Set(dependencies)].sort() };
}

describe("knip dead-code gate (docs#7792, Option A: advisory first)", () => {
  it("knip is installed as an exact-pinned devDependency with an npm script", () => {
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    const version = pkg.devDependencies?.knip;
    expect(version, "knip must be a devDependency").toBeDefined();
    expect(
      version.startsWith("^") || version.startsWith("~"),
      "knip must be pinned exact (no ^/~): the gate's findings vocabulary is version-sensitive, so a floating bump can silently change what the gate says"
    ).toBe(false);
    expect(pkg.scripts?.knip, "package.json must keep a knip script").toContain("knip");
  });

  it("knip.json exists and keeps the adjudicated advisory scope (files + dependencies)", () => {
    expect(existsSync(knipConfigPath), "knip.json must exist at the repo root").toBe(true);
    const cfg = JSON.parse(readFileSync(knipConfigPath, "utf8"));
    expect(
      cfg.include,
      "the advisory scope is files + dependencies only (Option A as accepted: export-level findings stay scan-time; widening this list is the blocking-gate decision)"
    ).toEqual(["files", "dependencies"]);
    expect(cfg.project, "project globs must cover src, scripts, and e2e").toEqual([
      "src/**/*.{ts,tsx,js,css}",
      "scripts/**/*.{mjs,ts,js,cjs}",
      "e2e/**/*.ts",
    ]);
    expect(
      cfg.ignore,
      "ignore globs must keep test trees and the vendored braces patch out of scope"
    ).toEqual(["src/__tests__/**", "**/*.test.*", "**/*.pw.ts", "vendor/**"]);
  });

  it("every ignoreDependencies entry names a dependency that exists in package.json", () => {
    const cfg = JSON.parse(readFileSync(knipConfigPath, "utf8"));
    const pkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
    const declared = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ]);
    for (const dep of cfg.ignoreDependencies ?? []) {
      expect(
        declared.has(dep),
        `${dep} is in knip's ignoreDependencies but not declared in package.json; remove the stale entry (it would hide nothing today but drifts the config)`
      ).toBe(true);
    }
  });

  // knip itself walks the whole project graph, so this arm must outlive
  // vitest's 5s default test timeout: the first CI run killed the spawn at
  // ~5.5s and reported a bare "Failed Tests 1" (the Node 20 reporter then
  // crashed on Map.groupBy and hid the reason). The spawn's own timeout is
  // 240s, so give the test the same budget — the assertions below are
  // unchanged.
  it(
    "knip findings match the adjudicated baseline exactly — a new finding fails here, not in production",
    { timeout: 240_000 },
    () => {
      const { files, dependencies } = runKnipJson();

      const newFiles = files.filter((f) => !BASELINE_UNUSED_FILES[f]);
      const staleFiles = Object.keys(BASELINE_UNUSED_FILES).filter((f) => !files.includes(f));
      const newDeps = dependencies.filter((d) => !BASELINE_UNUSED_DEPENDENCIES[d]);
      const staleDeps = Object.keys(BASELINE_UNUSED_DEPENDENCIES).filter(
        (d) => !dependencies.includes(d)
      );

      expect(
        newFiles,
        "knip found unused files outside the named baseline — this is the 6th-instance shape the gate exists to catch (docs#7792): either wire the file to a consumer, remove it, or adjudicate it into BASELINE_UNUSED_FILES with a reason"
      ).toEqual([]);
      expect(
        staleFiles,
        "these baseline entries no longer reproduce — a finding was resolved without deleting its baseline entry; remove the stale entry"
      ).toEqual([]);
      expect(
        newDeps,
        "knip found unused dependencies outside the named baseline (docs#7792): either import it, remove it, or adjudicate it into BASELINE_UNUSED_DEPENDENCIES with a reason"
      ).toEqual([]);
      expect(
        staleDeps,
        "these dependency baseline entries no longer reproduce — remove the stale entry"
      ).toEqual([]);
    }
  );
});
