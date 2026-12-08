/**
 * Documentation-drift invariants for
 * runbooks/contributor-profiles-failure-monitoring.md and the
 * runbooks/README.md index row pointing at it, covering the alert-token
 * decoupling landed for #7818.
 *
 * The runbook's "Failure signal" section promises that the workflow
 * opens or comments on a `[contributor-profiles-failure]` issue when the
 * step fails. Run 47838227061 (2026-12-07) proved that promise had a
 * hole: both `if:`-gated alert steps in generate-leaderboard.yml
 * authenticated with the same `LEADERBOARD_GITHUB_TOKEN` PAT the data
 * walk exhausts, so a quota-exhausted run 403s the alert step's first
 * API call and filed nothing. The #7818 fix re-pointed both alert steps
 * at the run-scoped `github.token` (independent quota pool, job-level
 * `issues: write`) while the data-fetch and push steps keep the PAT for
 * its higher quota. Without a guard, either surface can rot back into
 * the coupling, or the docs can keep describing a gap that is closed:
 *
 *   1. The decoupling is real on disk: both alert steps pass
 *      `github.token` as their `github-token`, the workflow grants the
 *      job `issues: write` (the top level stays `permissions: {}`), and
 *      the PAT-wired data-fetch steps are untouched. If these
 *      assertions fail, someone re-coupled the alert steps to the fetch
 *      PAT: flip the runbook's "Failure signal" note and the README row
 *      back to known-gap wording in the same change.
 *   2. The measured-instance claims (run 47838227061, user ID 407614,
 *      page 107 of the kubestellar/console walk) stay anchored to the
 *      run id and the #7818 tracker, so a future edit cannot soften the
 *      evidence without also removing its citations.
 *   3. The runbook keeps naming the residual behavior for the quota
 *      class: the alert step survives it (so the issue now gets
 *      filed), while the data walk itself still dies and the next
 *      scheduled run remains the usual recovery.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern this
 * repository already uses (link-checker-failure-doc-drift.test.ts).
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
  "generate-leaderboard.yml"
);
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "contributor-profiles-failure-monitoring.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("contributor-profiles alert-token runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("workflow decouples both alert steps from the fetch PAT (the #7818 fix holds)", () => {
    // Claim 1: the decoupling is real on disk. Both alert steps use the
    // run-scoped github.token (independent quota pool), the job grants
    // issues: write for it, and the top level stays permissions: {}.
    const alertTokenLines = workflow
      .split("\n")
      .filter((line) => line.includes("github-token:"));
    expect(alertTokenLines.length).toBeGreaterThanOrEqual(2);
    for (const line of alertTokenLines) {
      expect(line).toContain("${{ github.token }}");
    }
    expect(workflow).not.toMatch(
      /github-token:\s*\$\{\{\s*secrets\.LEADERBOARD_GITHUB_TOKEN\s*\}\}/
    );
    // The job-level grant the run token needs: alert steps call
    // issues.listForRepo/create/createComment/getLabel/createLabel.
    expect(workflow).toMatch(
      /\n\s+permissions:\s*\n\s+issues:\s*write\s*\n/
    );
    // The top-level deny-all must stay: the grant is job-scoped only.
    expect(workflow).toMatch(/^permissions:\s*\{\}/m);
    // The data-fetch and push steps keep the PAT for its higher quota;
    // the decoupling must not silently remove it from them.
    const patEnvUses = workflow
      .split("\n")
      .filter((line) =>
        line.includes("${{ secrets.LEADERBOARD_GITHUB_TOKEN }}")
      );
    expect(patEnvUses.length).toBeGreaterThanOrEqual(3);
  });

  it("runbook's failure-signal section records the decoupling, the mechanism, and the tracker", () => {
    // Claim 1b: the runbook is the surface that says the alert now uses
    // the run token, with the tracker, the run id, and the mechanism
    // named, and no known-gap framing left.
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7818"
    );
    expect(runbook).toContain("47838227061");
    expect(runbook).toContain("run-scoped `github.token`");
    expect(runbook).not.toContain("Known gap");
  });

  it("runbook's known failure classes keep the quota-exhaustion class with its landed fix", () => {
    // Claim 2: the class stays enumerable from a step log (the walk
    // itself still dies on the exhausted PAT), now with the landed
    // outcome stated: the alert step survives and files the issue.
    expect(runbook).toMatch(
      /quota exhaustion/
    );
    expect(runbook).toMatch(
      /API rate limit\s+exceeded for user ID 407614/
    );
    expect(runbook).toMatch(
      /files the issue even though the walk died/
    );
  });

  it("runbook keeps the run-history-first nuance for the quota class", () => {
    // Claim 3: before the fix, a quota-exhausted run left no issue at
    // all, so the runbook taught the reader to check the run history.
    // The alert now files for that class, but runs before the fix
    // (run 47838227061) still left no record, and an on-call reader
    // correlating an old outage must not read the tracker's silence as
    // evidence.
    expect(runbook).toMatch(/check\s+the\s+run\s+history/);
  });

  it("README index row states the decoupled-alert fact and cites the tracker", () => {
    // Claim 3b: the index row cannot drift back into advertising a
    // known gap, nor into re-advertising an alert path that dies with
    // the fetch PAT. It must keep the headline fact (the alert uses the
    // run token, so it survives quota exhaustion) and the #7818
    // citation.
    expect(index).toContain(
      "](contributor-profiles-failure-monitoring.md)"
    );
    expect(index).toMatch(
      /contributor-profiles-failure-monitoring\.md\)[^|]*\|[^|]*github\.token/
    );
    expect(index).toMatch(
      /contributor-profiles-failure-monitoring\.md\)[^|]*\|[^|]*7818/
    );
  });
});
