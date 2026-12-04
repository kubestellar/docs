/**
 * Documentation-drift invariants for
 * runbooks/netlify-freshness-check-failure-monitoring.md and the
 * runbooks/README.md index row pointing at it.
 *
 * That runbook's status note (added with this test) makes four verifiable
 * claims about files in this repository. Without a guard, any of them can
 * rot silently and the runbook goes back to misleading an on-call reader:
 *
 *   1. `netlify-error-reporter.yml` still has NO step with `if: failure()`
 *      — the gap #7377/#7699 track. If the step lands, the runbook's
 *      "still unfixed" framing (and both issue trackers) must be updated
 *      in the same change; this test forces that pairing.
 *   2. The `check-deploy-freshness` probe's deploys fetch carries the
 *      literal masked-secret header `Authorization: ******` instead of
 *      `Bearer ${NETLIFY_API_TOKEN}` (the unauthenticated-probe finding in
 *      #7699). If the one-line fix lands, the runbook's "currently
 *      unauthenticated" note and the manual-check caveat in its step 3
 *      must be updated too.
 *   3. The workflow's issue searches still use `in:title` for the
 *      `[netlify-deploy-failure]` / `[netlify-deploy-stale]` tags — the
 *      tokenized over-match that closed #7377 while its fix was pending.
 *      If the searches move to a label filter, the runbook's account of
 *      the over-match is historical, not current, and the successor
 *      tracker's remaining scope shrinks: update the runbook alongside.
 *   4. The runbook and the README index row both reference the successor
 *      tracker #7699, and the README no longer describes #7377 as an open
 *      tracker (it was closed by the collateral auto-close documented in
 *      the runbook).
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern already used
 * by this repo's sibling repos (console-kb's
 * pr-target-startup-failure-doc-drift.test.mjs).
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
  "netlify-error-reporter.yml"
);
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "netlify-freshness-check-failure-monitoring.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

describe("netlify-freshness-check-failure-monitoring runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("exists alongside the workflow it documents", () => {
    expect(workflow).toContain("check-deploy-freshness");
    expect(workflow).toContain("netlify-error-reporter");
  });

  it("runbook's 'no self-failure alert' claim matches the workflow (no if: failure() step)", () => {
    // Claim 1: the gap is real on disk. `if: failure()` appears nowhere in
    // the workflow. If this assertion fails, the self-alert step landed:
    // update the runbook's status note, its "Known gap" section framing,
    // and close out the tracker (#7699) in the same change.
    expect(workflow).not.toMatch(/if:\s*failure\(\)/);
    // And the runbook must still be the one saying so.
    expect(runbook).toContain('grep -c "if: failure()"');
  });

  it("runbook's unauthenticated-probe claim matches the workflow's masked header", () => {
    // Claim 2: the deploys fetch in the freshness job still sends the
    // literal six-star masked header. If this fails, the one-line fix from
    // #7699 landed: update the runbook's status note and the caveat in its
    // manual-verification step 3 in the same change.
    expect(workflow).toContain('-H "Authorization: ******"');
    // The same file must also contain the correct form elsewhere (the
    // close step's /sites fetch), proving the masked literal is the
    // outlier, not the convention.
    expect(
      workflow.match(/Authorization: Bearer \$\{NETLIFY_API_TOKEN\}/g)
        ?.length ?? 0
    ).toBeGreaterThanOrEqual(3);
    // And the runbook must still carry the finding.
    expect(runbook).toContain("unauthenticated");
  });

  it("runbook's search-over-match claim matches the workflow's in:title searches", () => {
    // Claim 3: every tag search in the workflow is still a title search.
    // If this fails, the searches moved to a label filter per #7699:
    // update the runbook's status note (and #7699) in the same change.
    const titleSearches = workflow.match(/in:title \\"/g)?.length ?? 0;
    expect(titleSearches).toBeGreaterThan(0);
    // The close/dedup searches for the two tags specifically.
    expect(workflow).toContain('TAG="[netlify-deploy-failure]"');
    expect(workflow).toContain('TAG="[netlify-deploy-stale]"');
    // And the runbook documents the over-match that closed #7377.
    expect(runbook).toContain("tokenized");
    expect(runbook).toContain("#7377");
  });

  it("runbook's status note and the README index both point at the successor tracker #7699", () => {
    // Claim 4: the successor tracker is referenced from both places, and
    // neither still presents #7377 as the live tracker.
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7699"
    );
    expect(index).toContain("https://github.com/kubestellar/docs/issues/7699");
    // The README row must acknowledge #7377 was closed by the collateral
    // auto-close rather than by a fix (the exact drift this test guards).
    expect(index).toMatch(/#7377[^|]*closed by the workflow/);
    expect(index).not.toMatch(
      /tracked in \[#7377\]\(https:\/\/github\.com\/kubestellar\/docs\/issues\/7377\),\s*so use/
    );
  });

  it("runbook preserves the exact self-alert step text for the workflows lane", () => {
    // The runbook is the spec the workflows lane applies (#7699). The
    // step's load-bearing lines must survive any future edit verbatim.
    expect(runbook).toContain(
      "- name: Create issue on freshness-check failure"
    );
    expect(runbook).toContain("if: failure()");
    // ...but as the quoted spec block, not as an applied step in the
    // workflow itself (covered by the first test).
    expect(workflow).not.toContain("Create issue on freshness-check failure");
  });
});
