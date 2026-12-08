/**
 * Documentation-drift invariants for
 * runbooks/contributor-profiles-failure-monitoring.md and the
 * runbooks/README.md index row pointing at it, covering the alert-token
 * coupling recorded in #7818.
 *
 * The runbook's "Failure signal" section promises that the workflow
 * opens or comments on a `[contributor-profiles-failure]` issue when the
 * step fails. Run 47838227061 (2026-12-07) proved that promise has a
 * hole: both `if:`-gated alert steps in generate-leaderboard.yml
 * authenticate with the same `LEADERBOARD_GITHUB_TOKEN` PAT the data
 * walk exhausts, so a quota-exhausted run 403s the alert step's first
 * API call and files nothing. Without a guard, either surface can rot
 * back into advertising an alert path that cannot fire for exactly the
 * failure class an on-call reader needs it for:
 *
 *   1. The coupling is real on disk: both alert steps still pass
 *      `LEADERBOARD_GITHUB_TOKEN` as their `github-token` and the
 *      workflow has no run-token fallback. When the #7818 fix lands
 *      (alert steps re-pointed at `github.token`), this test forces the
 *      runbook's "Known gap" section and the README row to flip to
 *      gap-closed wording in the same change; the runbook must not keep
 *      describing a gap that is closed.
 *   2. The measured-instance claims (run 47838227061, user ID 407614,
 *      page 107 of the kubestellar/console walk) stay anchored to the
 *      run id and the #7818 tracker, so a future edit cannot soften the
 *      evidence without also removing its citations.
 *   3. The investigating guidance keeps the "check the run history, not
 *      the issue tracker" instruction for the quota class, so the
 *      runbook keeps telling the reader what to do while the gap is
 *      open.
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

  it("workflow still couples both alert steps to the fetch PAT (the gap the runbook records)", () => {
    // Claim 1: the gap is real on disk. Both alert steps use the
    // LEADERBOARD_GITHUB_TOKEN as their github-token and neither falls
    // back to the run-scoped token. If this assertion fails, the #7818
    // fix landed: flip the runbook's "Known gap" section and the README
    // row to gap-closed wording in the same change.
    const alertTokenLines = workflow
      .split("\n")
      .filter((line) => line.includes("github-token:"));
    expect(alertTokenLines.length).toBeGreaterThanOrEqual(2);
    for (const line of alertTokenLines) {
      expect(line).toContain("LEADERBOARD_GITHUB_TOKEN");
    }
    expect(workflow).not.toMatch(
      /github-token:\s*\$\{\{\s*(secrets\.)?GITHUB_TOKEN\s*\}\}/
    );
    expect(workflow).not.toMatch(
      /LEADERBOARD_GITHUB_TOKEN \|\| (secrets\.)?github\.token/
    );
  });

  it("runbook's known-gap section records the coupling, the mechanism, and the tracker", () => {
    // Claim 1b: the runbook is the surface that says so, with the
    // tracker, the run id, and the shared-PAT mechanism named.
    expect(runbook).toContain("Known gap");
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7818"
    );
    expect(runbook).toContain("47838227061");
    expect(runbook).toContain("LEADERBOARD_GITHUB_TOKEN");
    expect(runbook).toContain("page 107");
    expect(runbook).toContain("user ID 407614");
  });

  it("runbook's known failure classes include the quota-exhaustion class that disarms the alert", () => {
    // Claim 2: the class is enumerable from a step log the way the 5xx
    // and timeout classes are, and it names what does NOT happen (this
    // issue does not get filed) so a reader is not sent hunting for an
    // issue that cannot exist for that run.
    expect(runbook).toMatch(
      /quota exhaustion disarms the alert step/
    );
    expect(runbook).toMatch(
      /API rate limit\s+exceeded for user ID 407614/
    );
    expect(runbook).toMatch(
      /does not get filed for that run/
    );
  });

  it("runbook keeps the run-history-first instruction while the gap is open", () => {
    // Claim 3: the investigating guidance tells the reader not to treat
    // the issue tracker's silence as evidence for the quota class. If
    // the gap closes, this instruction should be revisited alongside
    // the workflow fix.
    expect(runbook).toContain("check the run history");
    expect(runbook).toMatch(
      /do not treat the absence of a[\s\S]{0,80}`\[contributor-profiles-failure\]` issue as the absence of a failure/
    );
  });

  it("README index row states the gap headline and cites the tracker", () => {
    // Claim 3b: the index row cannot drift into advertising an alert
    // path that cannot fire for the quota class. It must keep the
    // headline fact (files no issue) and the #7818 citation.
    expect(index).toContain(
      "](contributor-profiles-failure-monitoring.md)"
    );
    expect(index).toMatch(
      /contributor-profiles-failure-monitoring\.md\)[^|]*\|[^|]*files no issue/
    );
    expect(index).toMatch(
      /contributor-profiles-failure-monitoring\.md\)[^|]*\|[^|]*7818/
    );
  });
});
