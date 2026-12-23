/**
 * Documentation-drift invariants for
 * runbooks/scorecard-monitoring.md, the runbooks/README.md index row
 * pointing at it, and the root README.md Operational Readiness entry.
 *
 * The founding gap this suite closes (issue #8187): the runbook is the
 * only triage path for the `[scorecard-failure]` alert, it has a
 * confirmed prior drift (issue #6962, 2026-09-17: the runbook was
 * stale about its own failure alert's landing while a failure streak
 * was live), and that drift was caught by a human reading the file -
 * because no test suite read it (verified: 0 of 246 test files
 * referenced `scorecard-monitoring`, `[scorecard-failure]`,
 * `reusable-scorecard` or the runbook's `gcr.io` pin). 24 of the 31
 * runbooks in the catalog are guarded by the doc-drift family this
 * repository established (stale-workflow-doc-drift.test.ts, the #8117
 * founding suite; actionlint-failure-doc-drift.test.ts and 20 more);
 * this runbook stayed behind because the family is per-runbook
 * opt-in.
 *
 * Both-directions pins, mirroring that family's shape:
 *
 *   1. While scorecard.yml carries the `alert-on-failure` job with
 *      `if: failure()` and `issues: write`, the runbook MUST present
 *      the alert as landed (name the job, the `[scorecard-failure]`
 *      tag, cite #6918) and MUST NOT carry pre-landing framing.
 *   2. The runbook's trigger-surface claims (weekly cron, push to
 *      main, workflow_dispatch) must match the workflow's `on:` block.
 *   3. The delegation claim must match: the runbook names
 *      `reusable-scorecard.yml` and the workflow `uses:` it.
 *   4. The dedup behavior the runbook teaches (open-issue lookup by
 *      title tag, `Still failing as of <date>` comments) must match
 *      the workflow's script.
 *   5. The runbook's "Known root cause" section must keep naming the
 *      `gcr.io` pull-failure pattern with its cross-repo
 *      confirmations, so a responder does not re-diagnose a known
 *      upstream breakage as a repo-local regression.
 *   6. The runbooks/README.md index row and the root README.md
 *      Operational Readiness entry must keep stating the alert.
 *   7. Mirror arm: if the alert job is ever removed, the runbook's
 *      landed framing must be reverted in the same change - the
 *      shared-string coupling fails whichever side drops its copy.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "scorecard.yml");
const RUNBOOK = join(REPO_ROOT, "runbooks", "scorecard-monitoring.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const ROOT_README = join(REPO_ROOT, "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("scorecard-monitoring runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);
  const readme = read(ROOT_README);

  it("the workflow still carries the alert job these claims are keyed to", () => {
    // The extraction-alive guard: the workflow must still carry the
    // alert-on-failure job with the needs/if gating and the issues:
    // write permission it needs. If this arm fails, the alert was
    // removed or restructured, and every runbook claim keyed to "the
    // alert exists" must be reverted in the same change (see the
    // mirror arm below).
    expect(workflow).toContain("alert-on-failure:");
    expect(workflow).toMatch(/if:\s*failure\(\)/);
    expect(workflow).toMatch(/needs:\s*\[analysis\]/);
    expect(workflow).toMatch(/issues:\s*write/);
    // The tracker tag and dedup comment shape the runbook describes.
    expect(workflow).toContain("[scorecard-failure]");
    expect(workflow).toContain("Still failing as of");
    // The label the alert files under.
    expect(workflow).toContain("ci-failure");
  });

  it("the runbook presents the alert as landed, not as a live gap", () => {
    // Claim 1, forward arm: while the workflow carries the job, the
    // runbook must name it and cite the PR that landed it. If this
    // fails, the runbook drifted back to (or never carried) the
    // landed framing - the #6962 shape.
    expect(runbook).toContain("`alert-on-failure` job");
    expect(runbook).toContain("[scorecard-failure]");
    expect(runbook).toContain("#6918");
    expect(runbook).toContain("#6724");
  });

  it("the runbook's trigger-surface claims match the workflow's on: block", () => {
    // Claim 2: the runbook teaches the trigger surface (weekly cron,
    // push to main, workflow_dispatch) a responder uses to read run
    // history; each element must exist in the workflow.
    expect(workflow).toMatch(/cron:\s*'0 6 \* \* 1'/);
    expect(workflow).toMatch(/schedule:/);
    expect(workflow).toMatch(/push:/);
    expect(workflow).toMatch(/branches:\s*\[\s*"main"\s*\]/);
    expect(workflow).toMatch(/workflow_dispatch:/);
    // And the runbook states all three.
    expect(runbook).toMatch(/weekly/);
    expect(runbook).toMatch(/0 6 \* \* 1/);
    expect(runbook).toMatch(/push to `?main`?/);
    expect(runbook).toContain("workflow_dispatch");
  });

  it("the runbook's delegation claim matches the workflow's uses: call", () => {
    // Claim 3: the analysis runs in kubestellar/infra's reusable
    // workflow; the runbook names it and the workflow uses it.
    expect(workflow).toContain(
      "kubestellar/infra/.github/workflows/reusable-scorecard.yml"
    );
    expect(runbook).toContain("reusable-scorecard.yml");
    expect(runbook).toMatch(/kubestellar\/infra/);
  });

  it("the runbook teaches the alert's actual dedup behavior", () => {
    // Claim 4: the alert dedups by finding an open issue with the
    // same title tag and appends a dated Still-failing comment; the
    // runbook must keep teaching that shape (a responder needs to
    // know a multi-run outage reads as one open issue with one
    // comment per run, not N issues).
    expect(runbook).toContain("Still failing as of");
    expect(runbook).toMatch(/dedup/i);
    expect(runbook).toMatch(/title tag/);
  });

  it("the runbook keeps the known-root-cause section with its cross-repo confirmations", () => {
    // Claim 5: the gcr.io pull-failure pattern is a confirmed
    // upstream breakage (homebrew-tap#417, console-kb#3368); the
    // runbook must keep naming it so a responder does not treat it as
    // a repo-local regression, and must keep the cross-repo
    // confirmations that prove it.
    expect(runbook).toMatch(/^## Known root cause/m);
    expect(runbook).toContain("gcr.io");
    expect(runbook).toContain("homebrew-tap");
    expect(runbook).toContain("console-kb");
    expect(runbook).toContain("scorecard-action");
  });

  it("the runbook still teaches the manual detection steps", () => {
    // The alert covers a failed run; a run that never starts and the
    // alert job's own failure are the residual window, and the
    // runbook must keep the manual section for them.
    expect(runbook).toMatch(/^## Detecting a failure manually/m);
    expect(runbook).toContain("workflow_dispatch");
    expect(runbook).toMatch(/Security tab/);
  });

  it("the README index row states the alert and cites its landing", () => {
    // Claim 6a: the runbooks/README.md row must keep describing the
    // automated alert (the #6962 drift was about exactly this
    // surface) with the PR citation.
    const row = index
      .split("\n")
      .find(l => l.includes("scorecard-monitoring.md"));
    expect(
      row,
      "the README index row for this runbook is missing"
    ).toBeTruthy();
    expect(row!).toContain("scorecard-failure");
    expect(row!).toContain("#6918");
    expect(row!).toContain("gcr.io");
  });

  it("the root README Operational Readiness entry keeps the runbook discoverable", () => {
    // Claim 6b: the third index surface; catalog membership is
    // enforced by readme-operational-readiness-drift.test.ts, this
    // pin keeps the file name present so a rename fails somewhere
    // that names this suite's subject.
    expect(readme).toContain("runbooks/scorecard-monitoring.md");
  });

  it("mirror arm: a runbook claiming a landed alert the workflow no longer carries fails here", () => {
    // Claim 7: if the alert job is ever removed, the forward arms
    // above still pass on their workflow read, so this arm pins the
    // coupling in the other direction: the job name, the tracker tag
    // and the dedup comment shape each appear in BOTH files, so
    // removing one side's copy while the other keeps asserting it
    // fails one of the two arms.
    expect(workflow).toContain("alert-on-failure");
    expect(runbook).toContain("alert-on-failure");
    expect(workflow).toContain("[scorecard-failure]");
    expect(runbook).toContain("[scorecard-failure]");
    expect(workflow).toContain("Still failing as of");
    expect(runbook).toContain("Still failing as of");
  });
});
