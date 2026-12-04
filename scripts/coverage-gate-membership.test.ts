/**
 * Coverage-gate membership test (docs#7720, porting the accepted
 * homebrew-tap#816 ruling: coverage-gate membership is mandatory-by-default
 * for every script CI invokes, with an explicit, named exclusion allowlist
 * as the only escape hatch).
 *
 * vitest's coverage.include used to be src/**-only, so every file under
 * scripts/ was invisible to the coverage thresholds (#7586 and #7543 were
 * both caught only after the module shipped). include now covers
 * scripts/**; this test keeps that from regressing and keeps the exclusion
 * list honest:
 *
 *  1. vitest.config.ts's coverage.include must list scripts/** (the gate
 *     must not silently shrink back to src-only);
 *  2. every non-test module under scripts/ (top level and scripts/lib/)
 *     that a workflow invokes must be matched by coverage.include — a new
 *     CI-invoked script cannot start life unguarded unless it is named in
 *     the exclusion allowlist below with a reason.
 *
 * The exclusion mechanism is a literal allowlist (module + reason), not a
 * filename convention, per the maintainer ruling on homebrew-tap#816: an
 * exclusion must show up as a diff line a reviewer can question.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const vitestConfigPath = join(repoRoot, "vitest.config.ts");
const workflowsDir = join(repoRoot, ".github/workflows");

/**
 * Named exclusion allowlist: modules that coverage.include deliberately
 * does not match, each with the reason. Keep this list short; an entry
 * must carry a reason a reviewer can evaluate.
 */
const COVERAGE_EXCLUSIONS: Readonly<Record<string, string>> = {
  // require-time polyfill preloaded via NODE_OPTIONS for every vitest
  // worker (jsdom >= 26 needs the ES2025 Iterator global on Node 20).
  // Runs before any test code, so the v8 provider cannot observe it
  // (issue 7354). The config excludes it by name too.
  "scripts/node-iterator-polyfill.cjs":
    "require-time polyfill executed by the runner itself before tests; not observable by the v8 coverage provider",
};

/** Extract the coverage.include array from vitest.config.ts source. */
function readCoverageInclude(): string[] {
  const src = readFileSync(vitestConfigPath, "utf8");
  const m = src.match(/include:\s*\[([^\]]*)\]/);
  if (!m) {
    throw new Error(
      "could not find coverage.include in vitest.config.ts — the scripts/** membership gate (docs#7720) cannot run"
    );
  }
  return Array.from(m[1].matchAll(/'([^']+)'/g), (x) => x[1]);
}

/** True when a repo-relative path is matched by one of the include globs.

 * Implements just the subset of glob semantics the config uses: a leading
 * directory prefix plus /** plus an extension brace list. */
function matchesInclude(path: string, globs: string[]): boolean {
  for (const glob of globs) {
    // Strip the brace list: 'scripts/**/*.{mjs,ts,js,cjs}' has prefix
    // 'scripts' and extensions mjs/ts/js/cjs.
    const m = glob.match(/^(.+?)\/\*\*\/\*\.{([^}]+)}$/);
    if (!m) continue;
    const [, prefix, extList] = m;
    const exts = extList.split(",").map((e) => e.trim());
    if (!path.startsWith(prefix + "/")) continue;
    const ext = path.slice(path.lastIndexOf(".") + 1);
    if (exts.includes(ext)) return true;
  }
  return false;
}

/** Every non-test script module under scripts/ and scripts/lib/. */
function listScriptModules(): string[] {
  const out: string[] = [];
  for (const dir of ["scripts", "scripts/lib"]) {
    for (const name of readdirSync(join(repoRoot, dir))) {
      const full = join(repoRoot, dir, name);
      if (!statSync(full).isFile()) continue;
      if (!/\.(mjs|ts|js|cjs)$/.test(name)) continue;
      if (name.includes("test") || name.startsWith("test_")) continue;
      out.push(`${dir}/${name}`);
    }
  }
  return out.sort();
}

describe("coverage gate membership (docs#7720, homebrew-tap#816 ruling)", () => {
  it("coverage.include covers scripts/**, not just src/**", () => {
    const include = readCoverageInclude();
    expect(
      include,
      "coverage.include must keep scripts/** in scope (docs#7720); shrinking back to src-only puts every CI-invoked script outside the thresholds"
    ).toContain("scripts/**/*.{mjs,ts,js,cjs}");
  });

  it("every non-test script module is matched by coverage.include or named in the exclusion allowlist", () => {
    const include = readCoverageInclude();
    const modules = listScriptModules();
    expect(modules.length).toBeGreaterThan(0);

    const unguarded: string[] = [];
    for (const mod of modules) {
      if (matchesInclude(mod, include)) continue;
      if (COVERAGE_EXCLUSIONS[mod]) continue;
      unguarded.push(mod);
    }
    expect(
      unguarded,
      "these script modules are outside the coverage gate and not in the named exclusion allowlist; either add them to coverage.include or name them in COVERAGE_EXCLUSIONS with a reason (homebrew-tap#816 ruling: membership is mandatory-by-default)"
    ).toEqual([]);
  });

  it("every exclusion allowlist entry names a module that exists and is genuinely excluded", () => {
    for (const [mod, reason] of Object.entries(COVERAGE_EXCLUSIONS)) {
      expect(reason.length, `${mod} must carry a non-empty reason`).toBeGreaterThan(
        10
      );
      // The excluded module must exist (a stale entry would hide a real gap).
      expect(
        () => statSync(join(repoRoot, mod)),
        `${mod} is in the exclusion allowlist but does not exist; remove the stale entry`
      ).not.toThrow();
      // And the config's coverage.exclude must name it too, so the
      // allowlist entry and the vitest exclusion cannot drift apart
      // (coverage.include matches it by glob; exclude carves it out).
      const configSrc = readFileSync(vitestConfigPath, "utf8");
      expect(
        configSrc.includes(mod),
        `${mod} is in this test's exclusion allowlist but vitest.config.ts does not exclude it by name; keep the two lists in sync`
      ).toBe(true);
    }
  });

  it("every CI-invoked script (any script referenced by a workflow run: step) is inside the gate", () => {
    // The workflow sweep is the ruling's core: a NEW CI-invoked script
    // cannot land unguarded. A script is "CI-invoked" when a workflow
    // step's run/shell text references scripts/<name>.
    const include = readCoverageInclude();
    const referenced = new Set<string>();
    for (const wf of readdirSync(workflowsDir)) {
      if (!/\.(yml|yaml)$/.test(wf)) continue;
      const doc = loadYaml(readFileSync(join(workflowsDir, wf), "utf8")) as {
        jobs?: Record<string, { steps?: Array<Record<string, unknown>> }>;
      };
      const jobs = doc?.jobs ?? {};
      for (const job of Object.values(jobs)) {
        for (const step of job?.steps ?? []) {
          const text = [step?.run, step?.working_directory, JSON.stringify(step?.uses)]
            .filter(Boolean)
            .join("\n");
          for (const m of text.matchAll(/scripts\/[\w./-]+\.(?:mjs|ts|js|cjs)/g)) {
            referenced.add(m[0].replace(/^\.\//, ""));
          }
        }
      }
    }
    expect(referenced.size, "expected to find at least one CI-invoked script").toBeGreaterThan(0);

    const unguarded: string[] = [];
    for (const mod of referenced) {
      if (matchesInclude(mod, include)) continue;
      if (COVERAGE_EXCLUSIONS[mod]) continue;
      unguarded.push(mod);
    }
    expect(
      unguarded,
      "these CI-invoked scripts are outside the coverage gate and not in the named exclusion allowlist (homebrew-tap#816 ruling: membership is mandatory-by-default)"
    ).toEqual([]);
  });
});
