/**
 * Drift guard for the root README.md's "## Operational Readiness"
 * section against the runbooks/ catalog (#7812; instance of the class
 * ruled on by the accepted proposal kubestellar/kubestellar-mcp#1400,
 * source-driven inventory gates).
 *
 * The root README's Operational Readiness list is the primary
 * discovery surface for the runbooks/ catalog, but nothing in CI
 * compared it to the catalog itself. A PR that adds a runbook updates
 * runbooks/README.md (the file the runbook PR itself edits) and often
 * lands a doc-drift test, but nothing forced the third copy - the
 * root README's list - to move. It drifted twice, each caught by hand:
 * #6794 (2026-09, netlify-build-failure.md missing) and #7811
 * (2026-12, 8 of 22 missing, including the runbook for the failure
 * mode of the job that implements the SLI the section's first bullet
 * describes). The sibling repos carry the same gate: console-kb's
 * scripts/__tests__/readme-runbook-table-drift.test.mjs (PR #4012).
 *
 * Source of truth is the runbooks/ directory itself (the ruling shape:
 * read the catalog straight from the tree, never from a
 * hand-maintained list, so the gate cannot itself rot).
 *
 * Pure filesystem reads; no network, no build, no GitHub API calls.
 * Runs inside the existing Vitest suite ("Run unit tests"). The
 * workflow half of #7812 landed in PR #7816: the Vitest workflow's
 * pull_request and push path filters carry runbooks/** and README.md,
 * so a PR adding only runbooks/<file>.md plus a runbooks/README.md
 * row - the exact #7811 drift shape - runs this gate on GitHub
 * Actions too, and the external Prow presubmit
 * pull-kubestellar-docs-test runs the whole suite on every PR
 * regardless of paths (runbooks/prow-presubmit-slow-runner-timeouts.md
 * records that job's trigger surface).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const README_PATH = join(REPO_ROOT, "README.md");
const RUNBOOKS_DIR = join(REPO_ROOT, "runbooks");

/** Extracts the "## Operational Readiness" section body from README.md. */
function readOperationalReadinessSection(
  readme: string = readFileSync(README_PATH, "utf-8")
): string | null {
  const match = readme.match(/^## Operational Readiness$/m);
  if (!match) return null;
  const start = match.index! + match[0].length;
  const nextHeading = readme.slice(start).match(/^## /m);
  return nextHeading
    ? readme.slice(start, start + nextHeading.index!)
    : readme.slice(start);
}

/** Collects every `runbooks/<file>` link target in the section. */
function readSectionTargets(section: string): string[] {
  const targets: string[] = [];
  for (const m of section.matchAll(/\]\((?:\.\/)?(runbooks\/[^)#\s]+)\)/g)) {
    targets.push(m[1]);
  }
  return targets;
}

/** Lists every catalog member (runbooks/ other than README.md). */
function listCatalogMembers(): string[] {
  if (!existsSync(RUNBOOKS_DIR)) return [];
  return readdirSync(RUNBOOKS_DIR)
    .filter(f => f !== "README.md")
    .map(f => `runbooks/${f}`)
    .sort();
}

describe('README "## Operational Readiness" list vs runbooks/ catalog (drift guard)', () => {
  it('README has an "## Operational Readiness" section to guard', () => {
    expect(readOperationalReadinessSection()).not.toBeNull();
  });

  it("every runbook other than the catalog README has a row in the root README's Operational Readiness list", () => {
    const section = readOperationalReadinessSection();
    expect(section).toBeTruthy();
    const rows = readSectionTargets(section!);
    const catalog = listCatalogMembers();
    const missing = catalog.filter(f => !rows.includes(f));
    expect(
      missing,
      `runbooks/ catalog members with no row in the root README's "## Operational Readiness" list (add the row to README.md in the same PR that adds the runbook): ${missing.join(", ")}`
    ).toEqual([]);
  });

  it("every README row names a file that exists in runbooks/ (no dead rows)", () => {
    const section = readOperationalReadinessSection();
    expect(section).toBeTruthy();
    const rows = readSectionTargets(section!);
    const catalog = listCatalogMembers();
    const dead = rows.filter(r => !catalog.includes(r));
    expect(
      dead,
      `README Operational Readiness rows naming files absent from runbooks/ (remove the row or restore the file): ${dead.join(", ")}`
    ).toEqual([]);
  });

  it("the drift guard sees a drifted tree (red-first): a simulated new runbook file fails the catalog check", () => {
    // The guard must actually be able to fail. Simulate the #7811
    // shape - a catalog member with no README row - by checking the
    // comparison logic directly rather than mutating the tree.
    const rows = ["runbooks/existing.md"];
    const catalog = ["runbooks/existing.md", "runbooks/new-unindexed.md"];
    const missing = catalog.filter(f => !rows.includes(f));
    expect(missing).toEqual(["runbooks/new-unindexed.md"]);
  });
});
