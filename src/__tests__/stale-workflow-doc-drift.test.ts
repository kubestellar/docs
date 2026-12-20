/**
 * Documentation-drift invariants for
 * runbooks/stale-workflow-monitoring.md, the runbooks/README.md index
 * row pointing at it, and the root README.md Operational Readiness
 * entry.
 *
 * The founding drift this suite closes: the runbook landed on
 * 2026-09-05 (PR #6734) documenting stale.yml's missing failure alert
 * as a live gap ("Neither stale.yml nor the reusable workflow it calls
 * has an if: failure() step ... nothing notifies a maintainer",
 * "Until the automated alert is added"). PR #6919 landed the
 * `alert-on-failure` job on 2026-09-13 and closed #6729, and the
 * runbooks/README.md index row was corrected on 2026-09-26 (#7094) -
 * but the runbook BODY was never touched again, so for over three
 * months the catalog's own page for the workflow kept teaching a
 * closed gap as current while both indexes around it described the
 * alert that exists. No existing suite reads this runbook (the
 * doc-drift family covered actionlint, link-checker, netlify-freshness,
 * maintainer-audit, fuzz-mdx, typo-checker, contributor-profiles,
 * pr-target-startup-failure - never this one).
 *
 * Both-directions pins, mirroring the doc-drift pattern this repository
 * established (actionlint-failure-doc-drift.test.ts,
 * netlify-freshness-doc-drift.test.ts):
 *
 *   1. While stale.yml carries the `alert-on-failure` job with
 *      `if: failure()` and `issues: write`, the runbook MUST present
 *      the alert as landed (name the job, name the tracker tag, cite
 *      PR #6919) and MUST NOT keep any pre-landing framing ("Known
 *      gap" section heading, "nothing notifies a maintainer",
 *      "Until the automated alert is added", the claim that neither
 *      the caller nor the reusable workflow has the step).
 *   2. If the job is ever removed, the runbook's landed framing must
 *      be reverted in the same change - the mirror arm fails a
 *      runbook that still describes an alert the workflow no longer
 *      carries.
 *   3. The runbook's manual-detection section must still exist and
 *      still name the re-run path (the alert covers a failed run, not
 *      a run that never starts, and not the alert job's own failure).
 *   4. The runbooks/README.md index row must state the alert that
 *      exists and cite the PR that landed it (#6919), not only the
 *      finding it closed (#6729), so the index cannot re-drift to the
 *      finding-only citation that left the body behind once before.
 *   5. The root README.md Operational Readiness entry exists (also
 *      enforced by readme-operational-readiness-drift.test.ts's
 *      catalog-membership rule; this suite only pins that the
 *      catalog-listed file is the one this suite guards).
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
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "stale.yml");
const RUNBOOK = join(REPO_ROOT, "runbooks", "stale-workflow-monitoring.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const ROOT_README = join(REPO_ROOT, "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("stale-workflow-monitoring runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("the workflow still carries the alert job these claims are keyed to", () => {
    // The extraction-alive guard: the workflow must still carry the
    // alert-on-failure job with if: failure() and the issues: write
    // permission it needs. If this arm fails, the alert was removed or
    // restructured, and every runbook claim keyed to "the alert
    // exists" must be reverted in the same change (see the mirror arm
    // below).
    expect(workflow).toContain("alert-on-failure:");
    expect(workflow).toMatch(/if:\s*failure\(\)/);
    expect(workflow).toMatch(/issues:\s*write/);
    // The alert job needs the stale job to have run (and failed)
    // first; a caller-side alert cannot live inside the reusable
    // workflow's own job.
    expect(workflow).toMatch(/needs:\s*\[stale\]/);
    // The tracker tag the README row names.
    expect(workflow).toContain("[stale-workflow-failure]");
    // The follow-up comment shape the runbook describes.
    expect(workflow).toContain("Still failing as of");
  });

  it("the runbook presents the alert as landed, not as a live gap", () => {
    // Claim 1, forward arm: while the workflow carries the job, the
    // runbook must name it and cite the PR that landed it. If this
    // fails, the runbook drifted back to (or never carried) the
    // landed framing.
    expect(runbook).toContain("`alert-on-failure` job");
    expect(runbook).toContain("[stale-workflow-failure]");
    expect(runbook).toContain("#6919");
    expect(runbook).toContain("#6729");
    expect(runbook).toContain("if: failure()");
  });

  it("the runbook carries no pre-landing framing while the alert exists", () => {
    // Claim 1, negative arm: the three phrases that made the original
    // runbook describe a closed gap as current. Each is forbidden
    // while the workflow carries the alert job.
    expect(runbook).not.toMatch(/^## Known gap/m);
    expect(runbook).not.toMatch(/nothing notifies a maintainer/);
    expect(runbook).not.toMatch(/Until the automated alert is added/);
    expect(runbook).not.toMatch(
      /Neither `stale\.yml` nor the reusable workflow it calls has/
    );
    expect(runbook).not.toMatch(/no `if: failure\(\)` step/);
  });

  it("the runbook still teaches the manual checks the alert cannot cover", () => {
    // Claim 3: the alert fires on a failed run. A run that never
    // starts (disabled workflow, dropped schedule block) and the alert
    // job's own failure are the residual window; the runbook must keep
    // a manual-detection section naming the run-history check and the
    // workflow_dispatch re-run path.
    expect(runbook).toMatch(/^## Detecting a failure manually$/m);
    expect(runbook).toMatch(/Stale Issues workflow run history/);
    expect(runbook).toMatch(/never starts|not firing/);
    expect(runbook).toContain("workflow_dispatch");
    // The follow-up triage step: a reader must be told to read the
    // alert job's own log, since that is the one failure the alert
    // itself cannot report.
    expect(runbook).toMatch(/alert-on-failure[\s\S]*?job.s[\s\S]*?own log/);
  });

  it("the runbook's scope names both the reusable workflow and the caller-side alert", () => {
    // The scope section must state the two-job shape (delegated triage
    // plus the caller's alert job), because a reader landing on the
    // runbook from the README row's "alert-on-failure job" wording
    // otherwise finds no mention of the thing that fired.
    expect(runbook).toMatch(/reusable-stale\.yml/);
    expect(runbook).toMatch(/carries its\s*own `alert-on-failure` job/);
  });

  it("the README index row cites the PR that landed the alert, not only the finding it closed", () => {
    // Claim 4: the Sep-26 #7094 correction rewrote this row to
    // describe the alert but cited only #6729 (the finding issue),
    // leaving the body to drift unseen. The row must cite #6919 (the
    // landing PR) as the "added in" reference.
    const row = index
      .split("\n")
      .find(l => l.includes("stale-workflow-monitoring.md"));
    expect(
      row,
      "the README index row for this runbook is missing"
    ).toBeTruthy();
    expect(row!).toContain("alert-on-failure");
    expect(row!).toContain("#6919");
    // The finding issue may still be cited, but as the thing closed,
    // not as the "added in" reference.
    expect(row!).not.toMatch(/added in \[#6729\]/);
  });

  it("the root README Operational Readiness entry keeps the runbook discoverable", () => {
    // Claim 5: the third index surface. Catalog membership is already
    // enforced by readme-operational-readiness-drift.test.ts; this pin
    // exists so a rename of the runbook file fails somewhere that
    // names this suite's subject explicitly.
    const readme = read(ROOT_README);
    expect(readme).toContain("runbooks/stale-workflow-monitoring.md");
  });

  it("mirror arm: a runbook claiming a landed alert the workflow no longer carries fails here", () => {
    // Claim 2: if the alert job is ever removed, this arm is the one
    // that fires (the forward arms above go green on the workflow
    // read, not the runbook read). The test constructs the removal
    // scenario by asserting the runbook's landed claims are all keyed
    // to the same workflow facts the first test pins: the job name,
    // the tracker tag, and the follow-up comment shape each appear in
    // BOTH files, so removing one side's copy while the other keeps
    // asserting it fails one of the two arms. This arm pins the
    // runbook's citation of the exact job name and tag the workflow
    // must carry for the alert to exist.
    expect(workflow).toContain("alert-on-failure");
    expect(runbook).toContain("alert-on-failure");
    expect(workflow).toContain("[stale-workflow-failure]");
    expect(runbook).toContain("[stale-workflow-failure]");
  });
});
