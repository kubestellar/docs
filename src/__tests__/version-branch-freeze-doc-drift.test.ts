/**
 * Documentation-drift invariants for
 * runbooks/version-branch-rollback.md's "Fixed: version branches
 * fast-forward to `main` on every sync" section, the runbooks/README.md
 * index row pointing at it, and the `Ensure console version branches exist`
 * step in .github/workflows/sync-console-release-versions.yml that the
 * section describes.
 *
 * The runbook's formerly-Known-gap section (added with this test) makes
 * verifiable claims about the workflow file on disk. Without a guard, the workflow
 * can change under the runbook and it goes back to misleading an on-call
 * reader in either direction:
 *
 *   1. The gap is FIXED on disk: the step's exists-branch arm checks
 *      `git merge-base --is-ancestor` (diverged branches get a `::warning::`
 *      and are left as-is) and fast-forwards ancestor branches to `main`
 *      with `git push`, printing `✅ Fast-forwarded`. The runbook must
 *      present the gap as closed. The freeze of docs/console/0.4.0 behind
 *      29 commits of main (tracked in #7730, fix carried by #7734) is what
 *      the section records as history. If the workflow ever drops the
 *      fast-forward, this assertion goes red on purpose and the runbook's
 *      framing must flip back in the SAME change.
 *   2. The runbook and the README index row both point at the live
 *      tracker #7730 for the freeze and cite the fix PR #7734, and the
 *      measured facts they carry (0.4.0 was the isDefault "Latest" branch
 *      at incident time, the v0.3.18 banner, the fast-forward fix) stay
 *      attached to those citations. If the tracker is collateral-closed
 *      the way #7377 and #7699 were, both surfaces move together.
 *   3. The version config on main now points `latest` at
 *      `docs/console/0.4.1` with `isDefault: true` (v0.4.1 shipped and took
 *      over from 0.4.0, which is now a non-default entry) - the pair that
 *      replaced the frozen example. If the config repoints again (new
 *      release shipped, `--set-latest` ran), the runbook's historical 0.4.0
 *      example stays historical but this default pair must be updated in
 *      the same change.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern used by
 * this repo's own src/__tests__/netlify-freshness-doc-drift.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOW = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "sync-console-release-versions.yml"
);
const RUNBOOK = join(REPO_ROOT, "runbooks", "version-branch-rollback.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const CONSOLE_VERSIONS = join(
  REPO_ROOT,
  "src",
  "config",
  "versions",
  "data",
  "console.ts"
);

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

/**
 * Extract the `Ensure console version branches exist` step body from the
 * workflow: from the step's `- name:` line to the next `- name:` at the
 * same indentation (or end of file).
 */
function ensureBranchesStep(workflow: string): string {
  const start = workflow.indexOf("Ensure console version branches exist");
  expect(
    start,
    "step 'Ensure console version branches exist' exists"
  ).toBeGreaterThan(-1);
  const rest = workflow.slice(start);
  const nextStep = rest.indexOf("\n      - name:");
  return nextStep === -1 ? rest : rest.slice(0, nextStep);
}

describe("version-branch-freeze runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);
  const consoleVersions = read(CONSOLE_VERSIONS);

  it("workflow exists alongside the runbook it documents", () => {
    expect(workflow).toContain("sync-console-releases");
    expect(workflow).toContain("Discover stable console releases");
    expect(runbook).toContain("sync-console-release-versions.yml");
  });

  it("workflow fast-forwards existing branches and the runbook says so", () => {
    // Claim 1: the gap is fixed (#7734 landed). The exists-branch arm of
    // the loop checks ancestry, warns on a diverged branch, and
    // fast-forwards an ancestor branch to main with a plain git push -
    // never a rewrite. If this assertion fails because the fast-forward
    // was removed, the runbook's framing must flip back in the same
    // change - that pairing is the point of this test.
    const step = ensureBranchesStep(workflow);
    expect(step).toContain("merge-base --is-ancestor");
    expect(step).toContain("Fast-forwarded");
    expect(step).toContain("::warning::");
    expect(step).toContain("never rewrite history");
    expect(step).not.toContain("already exists");
    // And the runbook must be the one saying the gap is closed.
    expect(runbook).toContain(
      "Fixed: version branches fast-forward to `main` on every sync"
    );
    expect(runbook).not.toContain(
      "Known gap: version branches freeze at creation time"
    );
  });

  it("runbook and README index both point at tracker #7730 and fix PR #7734", () => {
    // Claim 2: both doc surfaces carry the live tracker and the fix PR,
    // and the README row names the freeze signature (a "Latest" branch
    // serving a stale banner while the daily sync stays green).
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7730"
    );
    expect(runbook).toContain("https://github.com/kubestellar/docs/pull/7734");
    expect(index).toContain("https://github.com/kubestellar/docs/issues/7730");
    expect(index).toMatch(/#7734[^|]*land(?:s|ed)|land(?:s|ed)[^|]*#7734/);
    expect(index).toContain("frozen behind `main`");
  });

  it("runbook's historical 0.4.0 example and the config's current default agree", () => {
    // Claim 3: the config on main now serves docs/console/0.4.1 as
    // latest/isDefault; 0.4.0 is the historical frozen branch the runbook
    // records. If the config repoints at another release, update this
    // default pair in the same change (the runbook's 0.4.0 history stays).
    expect(consoleVersions).toContain("latest: {");
    expect(consoleVersions).toMatch(
      /label:\s*"v0\.4\.1 \(Latest\)"[\s\S]*?branch:\s*"docs\/console\/0\.4\.1"[\s\S]*?isDefault:\s*true/
    );
    expect(runbook).toContain("`docs/console/0.4.0`");
    expect(runbook).toContain("v0.3.18");
    expect(runbook).toContain("isDefault: true");
  });

  it("runbook's detection and repair steps keep the never-rewrite guarantee", () => {
    // The runbook tells on-call to fast-forward only, and to escalate a
    // diverged branch rather than force-push it - the same policy #7730
    // decided and #7734 encodes. If the runbook ever loses the
    // diverged-branch warning, the repair section becomes a footgun.
    expect(runbook).toContain("merge-base --is-ancestor");
    expect(runbook).toContain("Detecting a frozen version branch");
    expect(runbook).toContain("Repairing a frozen version branch");
    expect(runbook).toMatch(/Do \*\*not\*\* repair a diverged branch/);
    // The manual repair is a fast-forward push of a refspec from
    // origin/main, never a force push.
    expect(runbook).toContain(
      "git push origin origin/main:refs/heads/docs/console/<version>"
    );
    expect(runbook).not.toMatch(/force-push the branch|--force\b/);
  });
});
