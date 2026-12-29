/**
 * Drift test for .github/aw/actions-lock.json, the gh-aw action-pin
 * registry (issue #8148, the security finding the Hive review of
 * dependabot PR #8128 filed).
 *
 * The registry records every action version + SHA the repo has resolved
 * for gh-aw workflows. It is written by `gh aw update`/`gh aw upgrade`/
 * `gh aw compile` (pkg/cli/update_actions_lockfile.go in github/gh-aw;
 * entries sorted by key, `repo@version` shape) and read back as a cache:
 * a known `repo@version` pin skips a live SHA resolution on the next
 * compile, and inputs/description caching is keyed by SHA. Nothing in
 * this repository enforces it against the workflow files - the
 * `gh-aw frontmatter hash matches lock file` check verifies
 * source-to-lock hashes only (the runbook
 * gh-aw-setup-contract-drift.md records exactly this caveat for pins) -
 * so a dependabot bump that moves workflow pins without touching the
 * registry leaves the registry describing a tree that no longer exists.
 *
 * That happened with PR #8128 (gh-aw-actions/setup v1.4.8 -> v1.4.15 in
 * seven workflow files): the registry kept its v1.4.8 entry and gained
 * nothing for v1.4.15. #8148 tracks the gap; this test lands the
 * registry half so the class cannot recur silently:
 *
 *  1. Every `uses:` pin for the gh-aw setup action across the workflow
 *     files (hand-written and compiled) has a registry entry with the
 *     same version and SHA. A bump that moves pins without a registry
 *     entry fails here, in the PR that made the change.
 *  2. The registry's structural invariants hold: keys are `repo@version`,
 *     every entry's repo/version fields match its key, every SHA is a
 *     40-char commit SHA (the same structural checks gh-aw's own
 *     validateUpdateSHAEntriesStructural runs at compile time, so a
 *     hand-edited registry cannot ship a shape the compiler rejects).
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift/gate-membership test
 * pattern this repository already uses
 * (scripts/knip-gate-membership.test.ts,
 * src/__tests__/gh-aw-setup-contract-drift-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const REGISTRY_PATH = join(REPO_ROOT, ".github", "aw", "actions-lock.json");

/**
 * The gh-aw actions this registry serves: the setup runtime and its
 * CLI twin. Both live in the github/gh-aw-actions monorepo and are
 * bumped by sibling dependabot PRs on the same day (the 2026-12-28
 * wave: setup #8268/#8275 and setup-cli #8266, both to v1.5.6), so a
 * coverage arm that checks only one of the two leaves the other's
 * pin-without-registry-entry drift invisible (docs#8276).
 */
const GH_AW_ACTIONS = [
  // Slashes pre-escaped for the RegExp construction below.
  "github\\/gh-aw-actions\\/setup",
  "github\\/gh-aw-actions\\/setup-cli",
];

function readRegistry() {
  return JSON.parse(readFileSync(REGISTRY_PATH, "utf8"));
}

/**
 * Collect every `uses: <repo>@<ref>` pin for the setup action across
 * all workflow yml files. Returns a Map from the ref (tag or SHA) to
 * the list of files carrying it, so a failing assertion can name the
 * files that drifted.
 */
function collectActionPins(action) {
  const pins = new Map();
  // The action's slashes are pre-escaped in the GH_AW_ACTIONS list
  // (static literals), so no runtime string-to-regex escaping runs
  // here: CodeQL flags dynamic escape construction
  // (js/incomplete-string-escaping), and a fixed escaped literal is
  // both simpler and exactly as correct for these two actions.
  const pattern = new RegExp(`uses:\\s*${action}@([^\\s#]+)`, "g");
  for (const file of readdirSync(WORKFLOWS_DIR).sort()) {
    if (!file.endsWith(".yml") && !file.endsWith(".yaml")) continue;
    const content = readFileSync(join(WORKFLOWS_DIR, file), "utf8");
    for (const m of content.matchAll(pattern)) {
      const ref = m[1];
      if (!pins.has(ref)) pins.set(ref, []);
      pins.get(ref).push(file);
    }
  }
  return pins;
}

describe("actions-lock.json registry drift (docs#8148)", () => {
  it("every gh-aw setup pin in the workflows has a matching registry entry", () => {
    const registry = readRegistry();
    const entries = registry.entries ?? {};

    // A live `uses:` pin may be a version tag (v1.4.8) or a bare SHA.
    // For a tag pin, the registry must carry the same repo@version key
    // with the same SHA the pin names. For a bare-SHA pin, some registry
    // entry for the repo must carry that SHA (the registry keys by
    // version, so the SHA is the only join available).
    const problems = [];
    for (const action of GH_AW_ACTIONS) {
      const repo = action.replaceAll("\\/", "/");
      const pins = collectActionPins(action);

      expect(
        pins.size,
        `the workflows must reference the ${repo} action somewhere`
      ).toBeGreaterThan(0);

      for (const [ref, files] of pins) {
        const isSha = /^[0-9a-f]{40}$/.test(ref);
        let covered = false;
        if (isSha) {
          covered = Object.values(entries).some(
            e => e.repo === repo && e.sha === ref
          );
        } else {
          const entry = entries[`${repo}@${ref}`];
          covered = entry != null && entry.repo === repo;
        }
        if (!covered) {
          problems.push(
            `${files.join(", ")} pin ${repo}@${ref} but .github/aw/actions-lock.json has no entry for it (docs#8148, extended to both gh-aw actions by docs#8276): a bumped pin without a registry entry leaves the registry describing a tree that no longer exists. Add the entry (version + 40-char SHA resolved from the tag) in the same PR as the pin bump, or re-run gh aw update.`
          );
        }
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });

  it("the registry keeps gh-aw's structural contract (key/version/SHA shape)", () => {
    const registry = readRegistry();
    const entries = registry.entries ?? {};
    expect(
      Object.keys(entries).length,
      "the registry must not be emptied"
    ).toBeGreaterThan(0);

    const problems = [];
    for (const [key, entry] of Object.entries(entries)) {
      if (!key.includes("@")) {
        problems.push(
          `key ${JSON.stringify(key)} is not in the repo@version shape gh-aw writes`
        );
        continue;
      }
      const [repo, version] = key.split("@");
      if (entry.repo !== repo || entry.version !== version) {
        problems.push(
          `entry ${JSON.stringify(key)} has repo/version fields (${entry.repo}@${entry.version}) that disagree with its key`
        );
      }
      if (!/^[0-9a-f]{40}$/.test(entry.sha ?? "")) {
        problems.push(
          `entry ${JSON.stringify(key)} has sha ${JSON.stringify(entry.sha)} (expected a 40-character commit SHA; gh-aw's compile-time validation rejects anything else)`
        );
      }
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });
});
