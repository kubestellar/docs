/**
 * Documentation-drift invariants for
 * runbooks/fuzz-mdx-failure-detection.md and the runbooks/README.md index
 * row pointing at it — the doc half of the fuzz-runbook drift finding
 * (issue #7958).
 *
 * The runbook was written 2026-09-08 (PR #6808) describing a gap —
 * "fuzz-mdx.yml has no step that notifies a human" — that PR #6917
 * closed five days later (2026-09-13) by landing the `Create issue on
 * failure` step. Nothing forced the runbook to flip with the landing,
 * and it carried the stale gap for three months while the README index
 * row documented the landed state, so the catalog contradicted the
 * runbook it pointed at. Without a guard, either side can rot silently
 * again, in either direction:
 *
 *   1. The workflow really does carry the alert step today
 *      (`if: failure() && github.event_name == 'schedule'` in
 *      fuzz-mdx.yml, opening/commenting the `[fuzz-mdx-failure]`
 *      ci-failure issue). If that step is removed or its trigger
 *      narrows, this test forces the runbook's "The alert (landed)"
 *      framing to flip in the same change; the runbook must not keep
 *      advertising an alert the workflow no longer ships.
 *   2. The runbook describes the landed state — the alert step exists,
 *      fires only on scheduled failures, and the first-firing caveat is
 *      recorded — and no longer carries the pre-#6917 gap claims
 *      ("has no step that notifies a human", "needs a maintainer with
 *      workflows permission to add", "Until the automated alert is
 *      added"). If someone re-opens the gap (removes the step), the
 *      same assertions fail until the runbook is re-flipped, so the
 *      runbook cannot describe a closed gap as open or an open one as
 *      closed.
 *   3. The README index row agrees with the runbook on the landed
 *      state (the alert fires, files a `[fuzz-mdx-failure]`
 *      `ci-failure` issue), so the index cannot drift into
 *      advertising a runbook whose subject changed.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern this
 * repository already uses
 * (link-checker-failure-doc-drift.test.ts, netlify-freshness-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "fuzz-mdx.yml");
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "fuzz-mdx-failure-detection.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("fuzz-mdx-failure-detection runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("exists alongside the workflow it documents", () => {
    expect(workflow).toContain("Fuzz MDX Sanitizer");
    expect(workflow).toContain("sanitizeHtmlForMdx");
  });

  it("the workflow really ships the failure alert the runbook advertises (the #6917 landed state)", () => {
    // Claim 1: the alert step exists with the trigger the runbook
    // describes - scheduled failures only. If this assertion fails, the
    // step was removed or narrowed: flip the runbook's "The alert
    // (landed)" section back to a gap record in the same change.
    expect(workflow).toMatch(
      /if: failure\(\) && github\.event_name == 'schedule'/
    );
    // The dedupe shape: search open ci-failure issues for the tag,
    // comment on the open one, otherwise create it.
    expect(workflow).toContain("'[fuzz-mdx-failure]'");
    expect(workflow).toContain("labels: 'ci-failure'");
    expect(workflow).toContain("Still failing as of");
    // It authenticates as the run token, not a PAT.
    expect(workflow).toContain("github-token: ${{ github.token }}");
  });

  it("runbook describes the landed state, not the pre-#6917 gap it carried for three months", () => {
    // Claim 2: the runbook's framing matches the workflow. The landed
    // state is named, the landing PR is cited, and the stale gap claims
    // are gone. If someone removes the alert step from the workflow,
    // claim 1 above fails first; this assertion then forces this
    // runbook to be re-flipped rather than kept half-true.
    expect(runbook).toContain("## The alert (landed");
    expect(runbook).toContain("#6917");
    expect(runbook).toContain("[fuzz-mdx-failure]");
    // The pre-#6917 gap claims must stay out: no "no step that notifies
    // a human", no "needs a maintainer ... to add" (the fix landed),
    // no "Until the automated alert is added" framing.
    expect(runbook).not.toMatch(/has no step that notifies a human/);
    expect(runbook).not.toMatch(/needs a maintainer[^.]*to add/s);
    expect(runbook).not.toMatch(/Until the automated alert is added/);
  });

  it("runbook records the alert's scope and its untested-first-firing caveat", () => {
    // Claim 2b: the runbook's honest edges stay recorded. The alert
    // fires only on schedule-event failures (the pull_request class is
    // the documented residual gap), and no live firing has happened
    // yet - so a red scheduled run with no issue is a NEW finding, not
    // the recorded state. Dropping either note would send an operator
    // chasing a step failure as expected behavior.
    expect(runbook).toMatch(/github\.event_name == 'schedule'/);
    expect(runbook).toContain("Residual gap");
    expect(runbook).toContain("pull_request");
    expect(runbook).toMatch(/has not yet had a live firing/);
    expect(runbook).toContain("NO `[fuzz-mdx-failure]` issue");
  });

  it("runbook's manual-detection steps lead with the alert, not the artifact download", () => {
    // Claim 2c: the triage order reflects the landed state - the
    // ci-failure tracker is the first signal, the Actions-tab run
    // history second, the artifact third. The pre-#6917 ordering
    // (artifact first, "until the automated alert is added") is what
    // the drift finding replaced.
    const alertStep = runbook.indexOf(
      "Check the open `ci-failure`-labeled issues"
    );
    const historyStep = runbook.indexOf("workflow run history");
    const artifactStep = runbook.indexOf("download the `fuzz-failure-log`");
    expect(alertStep).toBeGreaterThan(-1);
    expect(historyStep).toBeGreaterThan(alertStep);
    expect(artifactStep).toBeGreaterThan(historyStep);
  });

  it("README index row agrees with the runbook's landed-state headline", () => {
    // Claim 3: the index row cannot drift into contradicting the
    // runbook it points at (the state this finding was filed on). It
    // must state the alert fires and files the tagged ci-failure
    // issue, and cite the landed state's PR.
    expect(index).toContain("](fuzz-mdx-failure-detection.md)");
    expect(index).toMatch(
      /fuzz-mdx-failure-detection\.md\)[^|]*\|[^|]*Create issue on failure/
    );
    expect(index).toMatch(
      /fuzz-mdx-failure-detection\.md\)[^|]*\|[^|]*\[fuzz-mdx-failure\]/
    );
    // And the runbook must keep presenting the same landed headline.
    expect(runbook).toMatch(
      /opens or comments on a `\[fuzz-mdx-failure\]`/
    );
  });
});
