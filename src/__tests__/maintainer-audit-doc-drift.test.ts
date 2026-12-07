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
 *      (`GH_AW_FAILURE_REPORT_AS_ISSUE: "true"`), and the `conclusion`
 *      job's `if` condition does NOT reference `needs.fetch-data.result`:
 *      a failed `fetch-data` therefore skips `agent` (which needs
 *      `fetch-data`) and with it `conclusion`, so no issue is ever filed
 *      for that failure class. That is the still-open gap the runbook
 *      documents. If the lock's `if` ever gains a `fetch-data` failure
 *      arm, the runbook's "Known gap" framing must be flipped in the
 *      same change.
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
const RUNBOOK = join(REPO_ROOT, "runbooks", "maintainer-audit-monitoring.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

describe("maintainer-audit-monitoring runbook drift", () => {
  const orchestrator = read(ORCHESTRATOR);
  const lock = read(CHILD_LOCK);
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
    // And the runbook must still be the one saying so.
    expect(runbook).toContain("## Alerting that has landed");
    expect(runbook).toContain("#6913");
  });

  it("runbook's 'conclusion skipped on fetch-data failure' claim matches the child lock", () => {
    // Claim 2: the child's failure-issue machinery lives in the
    // conclusion job, and the conclusion job's `if` has no fetch-data
    // failure arm, so a fetch-data failure skips it. If the first two
    // assertions fail, the machinery moved; if the third fails, the gap
    // was closed: flip the runbook's "Known gap" section in the same
    // change.
    expect(lock).toContain('GH_AW_FAILURE_REPORT_AS_ISSUE: "true"');
    const conclusionBlock = extractJob(lock, "conclusion");
    expect(conclusionBlock).toBeTruthy();
    expect(conclusionBlock).toContain("Report failed jobs");
    expect(conclusionBlock).not.toMatch(
      /needs\.fetch-data\.result\s*==\s*'failure'/
    );
    // And the runbook must still name the gap.
    expect(runbook).toContain(
      "Known gap: the dispatch alert cannot see child-run failures"
    );
    expect(runbook).toContain("`conclusion` job is **skipped**");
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

  it("runbook names #7749 as the workflow-half tracker and does not call a closed tracker live", () => {
    // Claim 5: the workflow-half specs (conclusion if-arm + orchestrator
    // child-conclusion polling) must point at a named, linkable tracker,
    // never an anonymous "the tracking issue" that a close can orphan.
    // #7749 was auto-closed three times while the workflow half was
    // unlanded (closing-reference linkage on the #7750 merge, then
    // PR-claim metadata twice), so the runbook must also tell a reader
    // how to treat that tracker's closed state. If the workflow half
    // lands, this block flips with the Known-gap section (claim 2).
    expect(runbook).toContain(
      "#7749](https://github.com/kubestellar/docs/issues/7749)"
    );
    expect(runbook).not.toMatch(
      /Both specs live in the tracking issue for that work\.$/
    );
    // The runbook must carry the do-not-trust-closed-state guidance,
    // naming the landing check rather than the issue's state.
    expect(runbook).toContain("Do not\ntreat its closed state");
    expect(runbook).toContain("tracker of\nrecord");
    // The README index row must name the same tracker with the same
    // caveat, so the index reader is not sent to a closed tracker
    // without warning either.
    expect(index).toMatch(
      /maintainer-audit-monitoring\.md.*#7749.*not the landing check/s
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
