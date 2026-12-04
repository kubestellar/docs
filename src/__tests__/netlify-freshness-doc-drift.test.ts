/**
 * Documentation-drift invariants for
 * runbooks/netlify-freshness-check-failure-monitoring.md and the
 * runbooks/README.md index row pointing at it.
 *
 * That runbook's status note (added with this test) makes four verifiable
 * claims about files in this repository. Without a guard, any of them can
 * rot silently and the runbook goes back to misleading an on-call reader:
 *
 *   1. `netlify-error-reporter.yml` HAS a step with `if: failure()` (the
 *      `Create issue on freshness-check failure` step closing the gap
 *      #7377/#7699/#7716 tracked; landed 2026-12-04). If the step is
 *      removed, the runbook's "workflow half has landed" framing must be
 *      reverted in the same change; this test forces that pairing.
 *   2. The `check-deploy-freshness` probe's deploys fetch sends
 *      `Bearer ${NETLIFY_API_TOKEN}` (the masked-secret fix for the
 *      unauthenticated-probe finding in #7699, landed via #7716). If the
 *      literal masked header comes back, the runbook's status note and
 *      the manual-check wording in its step 3 must be reverted too.
 *   3. The workflow's issue searches filter by dedicated labels
 *      (`label:netlify-deploy-failure`, `label:netlify-deploy-stale`,
 *      `label:netlify-freshness-check-failure`) — no `in:title` tag
 *      search remains, so the tokenized over-match that closed #7377
 *      while its fix was pending cannot recur. If a title search
 *      returns, the runbook's account of the fix is stale: update it
 *      alongside.
 *   4. The runbook and the README index row both reference the current
 *      tracker #7716, and neither describes a collateral-closed tracker
 *      (#7377, #7699) as the live one: #7377 was closed by the workflow's
 *      own over-matching auto-close, and #7699 was closed by a
 *      closing-reference minted for the docs-half PR #7700. If either
 *      close ever gets reverted or a tracker is re-pointed, the runbook,
 *      the README row, and this file move together.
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

  it("runbook's 'self-failure alert landed' claim matches the workflow (if: failure() step present)", () => {
    // Claim 1: the gap is closed on disk. The self-alert step fires when
    // any earlier step in check-deploy-freshness failed. If this
    // assertion fails, the step was removed: revert the runbook's status
    // note and its "Historical gap (closed 2026-12-04)" section framing
    // in the same change.
    expect(workflow).toMatch(/if:\s*failure\(\)/);
    expect(workflow).toContain("Create issue on freshness-check failure");
    // And the runbook must still be the one saying so.
    expect(runbook).toContain("workflow half has landed");
  });

  it("runbook's authenticated-probe claim matches the workflow's Bearer header", () => {
    // Claim 2: the deploys fetch in the freshness job sends the token.
    // If this fails, the masked-secret literal came back: revert the
    // runbook's status note and the wording in its manual-verification
    // step 3 in the same change.
    expect(workflow).not.toContain('-H "Authorization: ******"');
    expect(
      workflow.match(/Authorization: Bearer \$\{NETLIFY_API_TOKEN\}/g)
        ?.length ?? 0
    ).toBeGreaterThanOrEqual(4);
    // And the runbook must still say the fix landed.
    expect(runbook).toContain("authenticated with `NETLIFY_API_TOKEN`");
  });

  it("runbook's label-search claim matches the workflow's dedicated-label searches", () => {
    // Claim 3: no tag search in the workflow is a title search anymore.
    // If this fails, a title search returned: update the runbook's status
    // note (and file a tracker) in the same change.
    const titleSearches = workflow.match(/in:title \\"/g)?.length ?? 0;
    expect(titleSearches).toBe(0);
    // The three dedicated labels are created and searched on.
    expect(workflow.match(/label:netlify-deploy-failure/g)?.length ?? 0).toBe(
      4
    );
    expect(workflow).toContain('gh label create "netlify-deploy-failure"');
    expect(workflow).toContain('"ci-failure,kind/bug,netlify-deploy-failure"');
    expect(workflow.match(/label:netlify-deploy-stale/g)?.length ?? 0).toBe(1);
    expect(workflow).toContain('gh label create "netlify-deploy-stale"');
    expect(workflow).toContain('"ci-failure,kind/bug,netlify-deploy-stale"');
    expect(workflow).toContain(
      'gh label create "netlify-freshness-check-failure"'
    );
    expect(workflow).toContain(
      '"ci-failure,kind/bug,netlify-freshness-check-failure"'
    );
    expect(workflow).toContain("label:netlify-freshness-check-failure");
    // And the runbook still documents the over-match that closed #7377.
    expect(runbook).toContain("tokenized");
    expect(runbook).toContain("#7377");
  });

  it("runbook's status note and the README index both point at the current tracker #7716", () => {
    // Claim 4: the current tracker is referenced from both places, and
    // neither still presents a collateral-closed tracker (#7377 closed by
    // the workflow's own search over-match; #7699 closed by a
    // closing-reference minted for the docs-half PR #7700) as the live
    // one.
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7716"
    );
    expect(index).toContain("https://github.com/kubestellar/docs/issues/7716");
    // The README row must acknowledge both collateral closes rather than
    // presenting either as resolved (the exact drift this test guards).
    expect(index).toMatch(/#7377[^|]*collateral-closed/);
    expect(index).toMatch(/#7699[^|]*collateral-closed/);
    expect(index).not.toMatch(
      /tracked in \[#7377\]\(https:\/\/github\.com\/kubestellar\/docs\/issues\/7377\),\s*so use/
    );
    // And the runbook must not present #7699 as the successor anymore:
    // its status note records the closing-reference close explicitly.
    expect(runbook).not.toMatch(
      /successor tracker[^.]*#7699 is open|is \[kubestellar\/docs#7699\]/
    );
    expect(runbook).toContain("closing-reference");
    expect(runbook).toContain("Does not close it");
  });

  it("runbook preserves the #7377 spec block and the workflow carries the applied step", () => {
    // The runbook keeps the historical spec block verbatim, and the
    // workflow now carries the applied step (with the label-search
    // correction) as a sibling of the job's other steps.
    expect(runbook).toContain(
      "- name: Create issue on freshness-check failure"
    );
    expect(runbook).toContain("if: failure()");
    expect(workflow).toContain("Create issue on freshness-check failure");
    // The applied step's dedup search is the label filter, not the
    // spec block's original title search.
    expect(workflow).toContain("label:netlify-freshness-check-failure");
  });
});
