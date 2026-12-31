/**
 * Drift invariants for the diverged-console-version-branch prune
 * (docs#8314): the seven `docs/console/*` branches that diverged from
 * `main` (permanently, by the never-rewrite decision in #7730) must
 * stay OUT of the version picker's config, and the surfaces that
 * document the prune must keep recording it.
 *
 * The prune (option A of #8314) dropped the seven entries from
 * `src/config/versions/data/console.ts` so the picker stops offering
 * versions whose docs are a year stale and whose deploys serve
 * wrong-content banners (0.3.19/0.3.20 served "Current Console
 * Release: v0.3.17"; 0.1.0's deploy served a 404 on
 * /docs/console/console-overview and pre-rebrand pages elsewhere).
 * The branches and their Netlify deploys stay for anyone with a
 * direct URL; no git history is touched, and re-adding a picker
 * entry is a one-line config change - which is exactly why this
 * guard exists: nothing else fails when a stale entry returns.
 *
 * The sync workflow (`sync-console-release-versions.yml`) re-adds a
 * `docs/console/<version>` entry for every release its
 * `historical` enumeration finds, so a release that was ever
 * published keeps its entry alive through the daily sync - but the
 * enumeration reads console RELEASES, and the seven pruned versions
 * remain released. This test therefore pins the PRUNED set as a
 * blocklist: any of the seven reappearing in the picker config
 * fails CI, forcing the re-adding change to also state why the
 * diverged branch is now safe to serve (rebased, or content
 * verified) - the decision the runbook's "Repairing a frozen
 * version branch" section routes to a maintainer.
 *
 * All claims are about files on disk; pure filesystem reads, no
 * network and no GitHub API calls. Mirrors the doc-drift pattern of
 * src/__tests__/version-branch-freeze-doc-drift.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const CONSOLE_VERSIONS = join(
  REPO_ROOT,
  "src",
  "config",
  "versions",
  "data",
  "console.ts"
);
const SHARED_JSON = join(REPO_ROOT, "public", "config", "shared.json");
const RUNBOOK = join(REPO_ROOT, "runbooks", "version-branch-rollback.md");

/**
 * The pruned set (docs#8314): the seven docs/console/* branches that
 * diverged from main and can never fast-forward (measured 2026-12-31:
 * behind_by 12,853-13,710 with branch-local commits). A member may only
 * leave this list in a change that also states why the branch is safe
 * to serve again.
 */
const PRUNED_DIVERGED_VERSIONS = [
  "0.1.0",
  "0.3.6",
  "0.3.19",
  "0.3.20",
  "0.3.23",
  "0.3.24",
  "0.3.25",
] as const;

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

describe("version picker diverged-branch prune (docs#8314)", () => {
  const consoleVersions = read(CONSOLE_VERSIONS);
  const sharedJson = JSON.parse(read(SHARED_JSON));
  const runbook = read(RUNBOOK);

  it("no pruned diverged version re-enters the picker config", () => {
    const offenders = PRUNED_DIVERGED_VERSIONS.filter(v =>
      new RegExp(`"${v}"\\s*:`).test(consoleVersions)
    );
    expect(
      offenders,
      `pruned diverged versions back in src/config/versions/data/console.ts: ${offenders.join(", ")}. These branches diverged from main and can never fast-forward (#8314); the picker must not offer them until a maintainer rules the branch safe to serve again (rebase or content verification), per runbooks/version-branch-rollback.md "Repairing a frozen version branch"`
    ).toEqual([]);
  });

  it("no pruned diverged version re-enters the generated shared.json", () => {
    const offenders = PRUNED_DIVERGED_VERSIONS.filter(
      v =>
        sharedJson.versions?.console &&
        Object.prototype.hasOwnProperty.call(sharedJson.versions.console, v)
    );
    expect(
      offenders,
      `pruned diverged versions back in public/config/shared.json: ${offenders.join(", ")}. shared.json is generated from the picker config (scripts/generate-shared-config.ts) - regenerate it in the same change that touches the config, or fix the config this drift came from`
    ).toEqual([]);
  });

  it("the picker still serves every fast-forwardable released version (the prune removed only the diverged set)", () => {
    // The prune must not over-delete: the still-ancestor releases
    // around the pruned gap stay (0.3.26 above the 0.3.23-0.3.25
    // cluster, 0.3.22 below it, 0.3.5 below 0.3.6, 0.2.x entries,
    // and the current latest).
    for (const kept of [
      "0.4.2",
      "0.3.43",
      "0.3.26",
      "0.3.22",
      "0.3.5",
      "0.3.0",
    ]) {
      expect(
        consoleVersions,
        `the prune (docs#8314) removed more than the seven diverged entries: ${kept} is gone from the picker config but its branch fast-forwards (or is historical ancestor state). Re-add it and prune only the PRUNED_DIVERGED_VERSIONS set`
      ).toMatch(new RegExp(`"${kept}"\\s*:`));
    }
    expect(consoleVersions).toMatch(
      /label:\s*"v0\.4\.3 \(Latest\)"[\s\S]*?branch:\s*"docs\/console\/0\.4\.3"[\s\S]*?isDefault:\s*true/
    );
  });

  it("the runbook records the prune and the diverged-branch detection arm", () => {
    // The runbook's detection section must tell on-call to check the
    // NON-latest picker entries too (the #8314 finding: step 1 read
    // only the latest entry while seven non-latest entries were
    // permanently diverged), and the runbook must record that the
    // seven pruned branches and their deploys still exist off-picker.
    expect(runbook).toContain("pruned from the picker");
    expect(runbook).toContain("non-latest");
    expect(runbook).toContain("docs/console/0.1.0");
    expect(runbook).toContain("#8314");
  });
});
