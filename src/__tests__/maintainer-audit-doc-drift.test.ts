/**
 * Documentation-drift invariants for
 * runbooks/maintainer-audit-monitoring.md and the runbooks/README.md
 * index row pointing at it.
 *
 * That runbook's rewrite (which this test pins) makes four verifiable
 * claims about files in this repository. Without a guard, any of them can
 * rot silently and the runbook goes back to misleading an on-call reader
 * the way it did before: from 2026-09-13 (when #6913 merged the
 * `Create issue on failure` step) until the rewrite, the runbook and the
 * README index row both claimed the step did not exist yet, and pointed
 * at a closed tracker (#6896) as the live one.
 *
 *   1. `run-all-maintainer-audits.yml` HAS a step with `if: failure()`
 *      (the `Create issue on failure` step, #6913) and the `issues: write`
 *      permission that step needs. If the step is removed, the runbook's
 *      "Alerting that has landed" section must be reverted in the same
 *      change; this test forces that pairing.
 *   2. The compiled child lock `maintainer-metrics.lock.yml` carries its
 *      failure-issue machinery in the `conclusion` job
 *      (`GH_AW_FAILURE_REPORT_AS_ISSUE: "true"`), AND the former gap is
 *      closed: a `fetch-failure-alert` sibling job exists in both the
 *      `.md` source and the compiled lock, gated on
 *      `needs.fetch-data.result == 'failure'`, so a failed `fetch-data`
 *      no longer dies silently behind the skipped `conclusion` job
 *      (#7749). If the sibling is ever removed, the runbook's
 *      "Known gap" section must be flipped back to gap-open wording in
 *      the same change.
 *   3. The child lock's `agent` job needs `fetch-data`, which is the
 *      mechanism behind claim 2's skip chain (fetch-data failure ->
 *      agent skipped -> conclusion skipped because its `if` gates on
 *      `needs.agent.result != 'skipped'`).
 *   4. The runbook and the README index row both cite #6913 as the PR
 *      that landed the dispatch alert, and neither describes the
 *      pre-#6913 world ("no `if: failure()` step") as current. If either
 *      close ever gets reverted or a tracker is re-pointed, the runbook,
 *      the README row, and this file move together.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern of
 * src/__tests__/netlify-freshness-doc-drift.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const ORCHESTRATOR = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "run-all-maintainer-audits.yml"
);
const CHILD_LOCK = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "maintainer-metrics.lock.yml"
);
const CHILD_SOURCE = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "maintainer-metrics.md"
);
const RUNBOOK = join(REPO_ROOT, "runbooks", "maintainer-audit-monitoring.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

describe("maintainer-audit-monitoring runbook drift", () => {
  const orchestrator = read(ORCHESTRATOR);
  const lock = read(CHILD_LOCK);
  const md = read(CHILD_SOURCE);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("exists alongside the workflows it documents", () => {
    expect(orchestrator).toContain("run-all-maintainer-audits");
    expect(orchestrator).toContain("maintainer-metrics.lock.yml");
    expect(lock).toContain("Maintainer Metrics Tracker");
  });

  it("runbook's 'alert has landed' claim matches the orchestrator (if: failure() step present)", () => {
    // Claim 1: the dispatch alert is closed on disk. If this assertion
    // fails, the step was removed: revert the runbook's "Alerting that
    // has landed" section and the README row's landed framing in the
    // same change.
    expect(orchestrator).toMatch(/if:\s*failure\(\)/);
    expect(orchestrator).toContain("Create issue on failure");
    expect(orchestrator).toContain("[maintainer-audit-failure]");
    // And the permission the step needs must still be granted.
    expect(orchestrator).toMatch(/issues:\s*write/);
    // And the orchestrator's child-conclusion verification (#7749's
    // second half): the dispatch loop must capture run URLs and a
    // verification step must poll child conclusions, so the
    // `if: failure()` step covers the green-dispatch/red-children class.
    expect(orchestrator).toContain("Verify dispatched audits completed successfully");
    expect(orchestrator).toContain("run_urls");
    // And the runbook must still be the one saying so.
    expect(runbook).toContain("## Alerting that has landed");
    expect(runbook).toContain("#6913");
  });

  it("orchestrator's failure issue names the failure class instead of always describing the dispatch loop", () => {
    // Claim 1b (#7791): the verification step exports the failed-child
    // count and per-child conclusions, and the `Create issue on
    // failure` script renders them, so a green-dispatch/red-children
    // week is not filed as "check the run log for the maintainer it
    // stopped at" (the dispatch-loop class the fixed body text
    // described). The first firing of the verification step (2026-12-07)
    // filed exactly that misleading body while all 7 dispatches had
    // succeeded. If the export or the conditional rendering is removed,
    // this test fails and the runbook's step 4 note about issue bodies
    // naming the class must be reverted in the same change.
    expect(orchestrator).toContain("FAILED_CHILD_COUNT=");
    expect(orchestrator).toContain("CHILD_SUMMARIES<<");
    const createIssueStep = orchestrator.slice(
      orchestrator.indexOf("Create issue on failure")
    );
    expect(createIssueStep).toContain("FAILED_CHILD_COUNT");
    expect(createIssueStep).toContain("CHILD_SUMMARIES");
    expect(createIssueStep).toContain("Dispatched child runs");
    // The dispatch-loop class text stays for the class it describes.
    expect(createIssueStep).toContain(
      "check the run log for the maintainer it stopped at"
    );
    // And the runbook records the landed state of the issue-body fix.
    expect(runbook).toContain("names which class the");
    expect(runbook).toContain("lists each dispatched child run");
  });

  it("runbook's 'fetch-failure-alert landed' claim matches the child lock", () => {
    // Claim 2 (landed state, #7749): the child's failure-issue machinery
    // lives in the conclusion job, AND the fetch-data failure class now
    // has its own alerting surface: a `fetch-failure-alert` sibling job
    // gated on `needs.fetch-data.result == 'failure'` exists in both the
    // compiled lock and the `.md` source. If the sibling is removed, the
    // runbook's "Known gap" section must be flipped back to gap-open
    // wording in the same change.
    expect(lock).toContain('GH_AW_FAILURE_REPORT_AS_ISSUE: "true"');
    const conclusionBlock = extractJob(lock, "conclusion");
    expect(conclusionBlock).toBeTruthy();
    expect(conclusionBlock).toContain("Report failed jobs");
    // The sibling job exists in the compiled lock and sees exactly the
    // failure class that skips `conclusion`.
    const fetchAlertBlock = extractJob(lock, "fetch-failure-alert");
    expect(fetchAlertBlock).toBeTruthy();
    expect(fetchAlertBlock).toMatch(
      /needs\.fetch-data\.result\s*==\s*'failure'/
    );
    expect(fetchAlertBlock).toContain("Create issue on fetch failure");
    expect(fetchAlertBlock).toMatch(/issues:\s*write/);
    // And in the .md source (the sibling is a plain job the gh-aw
    // compiler passes through, so it must be carried there too or the
    // next recompile drops it from the lock).
    const fetchAlertSourceBlock = extractJob(md, "fetch-failure-alert");
    expect(fetchAlertSourceBlock).toBeTruthy();
    expect(fetchAlertSourceBlock).toMatch(
      /needs\.fetch-data\.result\s*==\s*'failure'/
    );
    // The sibling's conditional lives at the STEP level, not the job
    // level: the compiled `agent` job needs `fetch-failure-alert`, and
    // a job-level failure-only `if:` skips the sibling on every
    // successful fetch, which transitively skips `agent` (and with it
    // detection, safe_outputs, send_email and conclusion) while the
    // run still reads green — the success-path skip chain #8037
    // closed. The job must carry `if: always()` so the needs edge is
    // always satisfied, and the condition belongs to the step.
    expect(fetchAlertBlock).toMatch(/^ {4}if: always\(\)\s*$/m);
    const fetchAlertStep = fetchAlertBlock.match(
      /- name: Create issue on fetch failure\n[^]*?(?=\n {6}- name:|\n {4}[a-z0-9_-]+:|$)/
    );
    expect(fetchAlertStep).toBeTruthy();
    expect(fetchAlertStep?.[0]).toMatch(
      /^ {8}if: needs\.fetch-data\.result == 'failure'\s*$/m
    );
    expect(fetchAlertBlock).not.toMatch(
      /if: always\(\) && needs\.fetch-data\.result == 'failure'/
    );
    // And in the .md source the same always-conclude shape must hold,
    // or the next recompile reintroduces the regression.
    expect(fetchAlertSourceBlock).toMatch(/^ {4}if: always\(\)\s*$/m);
    const fetchAlertSourceStep = fetchAlertSourceBlock.match(
      /- name: Create issue on fetch failure\n[^]*?(?=\n {4}[a-z0-9_-]+:|$)/
    );
    expect(fetchAlertSourceStep?.[0]).toMatch(
      /^ {8}if: needs\.fetch-data\.result == 'failure'\s*$/m
    );
    expect(fetchAlertSourceBlock).not.toMatch(
      /if: always\(\) && needs\.fetch-data\.result == 'failure'/
    );
    // And the runbook's manual-detection step 2 must teach the green
    // child is not healthy on its conclusion alone (#8037).
    expect(runbook).toContain(
      "runs must show `agent` and `send_email` as `success`"
    );
    expect(runbook).toContain("success-path skip chain");
    expect(runbook).toMatch(/#8037/);
    // And the runbook must record the fix as landed, not still-open.
    expect(runbook).toContain(
      "Known gap: the dispatch alert cannot see child-run failures"
    );
    expect(runbook).toContain("This gap is fixed as of 2026-12-07");
    expect(runbook).toContain("`fetch-failure-alert` sibling job");
  });

  it("runbook's skip-chain mechanism matches the child lock's dependency graph", () => {
    // Claim 3: agent needs fetch-data, and conclusion's if gates on
    // agent's result — together these produce the documented
    // fetch-data failure -> agent skipped -> conclusion skipped chain.
    const agentBlock = extractJob(lock, "agent");
    expect(agentBlock).toMatch(/-\s*fetch-data/);
    const conclusionBlock = extractJob(lock, "conclusion");
    expect(conclusionBlock).toMatch(/needs\.agent\.result\s*!=\s*'skipped'/);
    // And the runbook must still explain the chain in those terms.
    expect(runbook).toContain("`agent` needs `fetch-data`");
  });

  it("runbook and README index row cite #6913, not the pre-fix world, as current", () => {
    // Claim 4: both surfaces name #6913 as the landed alert and no
    // longer describe the pre-#6913 world as current.
    expect(runbook).toContain("stopped being true when #6913 merged");
    expect(runbook).not.toContain("has no `if: failure()` step");
    expect(index).toContain("maintainer-audit-monitoring.md");
    expect(index).toMatch(/maintainer-audit-monitoring\.md.*#6913/s);
    expect(index).not.toMatch(
      /maintainer-audit-monitoring\.md.*added in \[#6759\]/s
    );
  });

  it("runbook and README index row record the #7749 fix as landed", () => {
    // Claim 5 (post-landing state of #7749, flipped from #7783's
    // unlanded-state block the way that block's own comment prescribes
    // for this landing): both surfaces say the gap is closed and name
    // the two landed surfaces and the tracker they came from, instead
    // of telling a reader to distrust the orchestrator's checkmark
    // because the gap is still open. #7749 was auto-closed three times
    // while the workflow half was unlanded, so the runbook keeps the
    // do-not-trust-a-closed-tracker guidance (below) even now that the
    // tracker is legitimately landed. If the sibling job or the
    // verification step is ever removed, flip both back in the same
    // change (with claims 1 and 2).
    expect(runbook).toContain("This gap is fixed as of 2026-12-07");
    expect(runbook).toContain(
      "#7749](https://github.com/kubestellar/docs/issues/7749)"
    );
    expect(runbook).not.toMatch(
      /Both specs live in the tracking issue for that work\.$/
    );
    // The runbook must keep the do-not-trust-closed-state guidance
    // (from #7783, carried into landed state): a closed tracker is
    // never the landing check, the runbook flip is.
    expect(runbook).toContain("Do not treat a tracker's closed state");
    expect(runbook).toContain("History worth keeping for the next auto-close");
    // The README index row names the landed surfaces and the new issue
    // class they file.
    expect(index).toMatch(
      /maintainer-audit-monitoring\.md.*#7749.*\[maintainer-metrics-failure\]/s
    );
    expect(index).toMatch(
      /\[maintainer-metrics-failure\][^|]*ci-failure[^|]*issue/s
    );
  });
});

/**
 * Extracts a top-level job block (`  <name>:` through the next top-level
 * job key) from a workflow YAML file read as text. The compiled gh-aw
 * lock indents job keys with exactly two spaces; nothing deeper matches.
 */
function extractJob(workflow: string, job: string): string {
  const start = workflow.indexOf(`\n  ${job}:\n`);
  if (start < 0) return "";
  const rest = workflow.slice(start + 1);
  const next = rest.match(/\n {2}[a-z0-9_-]+:\n/);
  const end = next && next.index ? next.index : rest.length;
  return rest.slice(0, end);
}
