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
 * The blocklist alone only catches the re-add AFTER it lands; the
 * review on the prune PR (#8315) required the automation itself to
 * stop undoing the prune, so the two surfaces that re-add entries
 * carry their own refusal, pinned here (the pattern
 * version-branch-freeze-doc-drift.test.ts uses for the workflow it
 * documents):
 *
 *   1. `scripts/update-version.js` holds the same seven in
 *      `PRUNED_DIVERGED_CONSOLE_VERSIONS` and both of its
 *      entry-addition arms (the TS table and the shared.json write)
 *      route pruned versions to a warn-and-continue no-op instead of
 *      adding the entry. Without this, the first daily sync after the
 *      prune re-adds all seven and this suite goes red on the
 *      automation's own PR.
 *   2. The workflow's `Ensure console version branches exist` step
 *      skips the seven in its branch-creation loop (a deleted pruned
 *      branch must not be resurrected), while its diverged-branch arm
 *      keeps leaving the existing seven branches untouched.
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
const SYNC_WORKFLOW = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "sync-console-release-versions.yml"
);
const UPDATE_VERSION = join(REPO_ROOT, "scripts", "update-version.js");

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
  const syncWorkflow = read(SYNC_WORKFLOW);
  const updateVersion = read(UPDATE_VERSION);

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

  it("the sync runner refuses to re-add a pruned entry (both write surfaces)", () => {
    // The review finding on the prune PR (#8315): the blocklist above
    // only fires AFTER a re-add lands, and the daily sync re-adds on
    // its very next run because the seven remain released. The runner
    // must therefore carry its own copy of the list and route pruned
    // versions to a warn-and-continue no-op at BOTH entry-addition
    // arms - the TS table write and the shared.json write. The list
    // and both guards move together with the picker-side list above.
    expect(
      updateVersion,
      "scripts/update-version.js must hold PRUNED_DIVERGED_CONSOLE_VERSIONS - the daily sync's historical loop calls this script for every still-released console version, so without the in-script refusal the first run after the prune (docs#8314) re-adds all seven entries and this suite goes red on the automation's own PR"
    ).toContain("PRUNED_DIVERGED_CONSOLE_VERSIONS");
    for (const v of PRUNED_DIVERGED_VERSIONS) {
      expect(
        updateVersion,
        `scripts/update-version.js's PRUNED_DIVERGED_CONSOLE_VERSIONS is missing "${v}" - the script-side list must match the picker-side list exactly (a mismatch means one surface re-adds what the other prunes)`
      ).toContain(`'${v}'`);
    }
    // The refusal helper exists and both write arms consult it.
    expect(updateVersion).toContain(
      "function isPrunedDivergedConsoleEntry(project, version)"
    );
    const guardUses = updateVersion.match(
      /isPrunedDivergedConsoleEntry\(project,\s*(?:version|previousLatestVersion|sharedPrevVersion)\)/g
    );
    expect(
      guardUses?.length ?? 0,
      `scripts/update-version.js must consult isPrunedDivergedConsoleEntry at every entry-addition arm (found ${guardUses?.length ?? 0} of 4: the --set-latest version, the previous-latest preservation, and the same pair on the shared.json write). Dropping one arm re-adds the entry on that surface alone`
    ).toBeGreaterThanOrEqual(4);
    // Refusal is warn-and-continue, not a failed sync: the run must
    // keep updating every other version in the same run.
    expect(updateVersion).toMatch(
      /is one of the pruned diverged console branches \(docs#8314\)/
    );
  });

  it("the sync workflow does not create or resurrect a pruned version's branch", () => {
    // The workflow's branch-creation loop iterates console RELEASES
    // (which still list the seven), so without the skip a deleted
    // pruned branch is resurrected on the next daily run. The skip
    // list must match the picker-side list exactly; the diverged-
    // branch arm must keep leaving the existing seven as-is.
    const stepStart = syncWorkflow.indexOf(
      "Ensure console version branches exist"
    );
    expect(stepStart).toBeGreaterThan(-1);
    const step = syncWorkflow.slice(stepStart);
    const stepBody = step.slice(
      0,
      step.indexOf("\n      - name:") === -1
        ? undefined
        : step.indexOf("\n      - name:")
    );
    expect(
      stepBody,
      "the 'Ensure console version branches exist' step must hold PRUNED_DIVERGED so its branch-creation loop skips the seven pruned versions (docs#8314) - otherwise a deleted pruned branch is resurrected by the next daily run"
    ).toContain("PRUNED_DIVERGED=");
    for (const v of PRUNED_DIVERGED_VERSIONS) {
      expect(
        stepBody,
        `the workflow's PRUNED_DIVERGED list is missing "${v}" - it must match the picker-side list exactly`
      ).toMatch(new RegExp(`PRUNED_DIVERGED="[^"]*\\b${v}\\b`));
    }
    expect(stepBody).toContain("Skipping $version: pruned from the picker");
    // The never-rewrite arm stays: existing diverged branches are left
    // untouched with a warning, not force-updated.
    expect(stepBody).toContain("merge-base --is-ancestor");
    expect(stepBody).toContain("::warning::");
  });
});
