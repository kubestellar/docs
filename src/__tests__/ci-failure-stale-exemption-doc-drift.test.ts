/**
 * Documentation-drift invariants for
 * runbooks/ci-failure-label-stale-exemption.md.
 *
 * The founding drift this suite closes (issue #8188, the #8117 class
 * again): PR #7073 added the `exempt_labels` override to
 * .github/workflows/stale.yml on 2026-09-24, and the runbooks/README.md
 * index row was corrected for it on 2026-09-26 (#7094) - but the
 * runbook BODY kept teaching the gap as open for three months ("does
 * not override this input", "Until the automated exemption is added",
 * "Once a maintainer adds ... exempt_labels"), so the catalog's index
 * and its own page disagreed, and a reader following the index landed
 * on a page that denied what the index just told them. No test suite
 * read this runbook (verified: 0 of 246 test files reference it), which
 * is why the drift survived every CI run since September.
 *
 * Both-directions pins, mirroring the doc-drift pattern this repository
 * established (stale-workflow-doc-drift.test.ts, the #8117 founding
 * suite; maintainer-audit-doc-drift.test.ts):
 *
 *   1. While stale.yml carries `ci-failure` in its `exempt_labels`
 *      override, the runbook MUST present the exemption as landed
 *      (name the override, the three exempt alert labels, cite PR
 *      #7073 / issue #6773) and MUST NOT carry the pre-fix framing
 *      ("Known gap" heading, "does not override this input",
 *      "Until the automated exemption is added").
 *   2. If the override is ever removed, the runbook must be reverted
 *      to open-gap wording in the same change - the mirror arm fails a
 *      runbook that still describes an exemption the workflow no
 *      longer carries.
 *   3. The runbook's regression-detection section must exist and name
 *      the by-hand check (reading stale.yml's exempt_labels line), so
 *      a stale-closed ci-failure issue is diagnosed as a REGRESSION,
 *      not as the never-exempt state.
 *   4. The runbooks/README.md index row must keep stating the
 *      exemption (the #7094 correction), so the index cannot re-drift
 *      to the finding-only framing.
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
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "ci-failure-label-stale-exemption.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

/** The exempt_labels line of stale.yml's uses: call, or null if absent. */
function exemptLabelsLine(workflow: string): string | null {
  const m = workflow.match(/^\s*exempt_labels:\s*(.+)$/m);
  return m ? m[1] : null;
}

describe("ci-failure stale-exemption runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);
  const exempt = exemptLabelsLine(workflow);

  it("the workflow still carries the exempt_labels override these claims are keyed to", () => {
    // The extraction-alive guard: stale.yml must still override the
    // reusable workflow's exempt_labels input and include ci-failure
    // in it. If this arm fails, the exemption was removed, and every
    // runbook claim keyed to "the exemption exists" must be reverted
    // in the same change (see the mirror arm below).
    expect(exempt, "stale.yml carries no exempt_labels override").toBeTruthy();
    expect(exempt!).toContain("ci-failure");
    // The other two alert labels #7073 exempted alongside it.
    expect(exempt!).toContain("site-outage");
    expect(exempt!).toContain("kind/incident");
    // The delegation shape the runbook's Scope names.
    expect(workflow).toContain("reusable-stale.yml");
  });

  it("the runbook presents the exemption as landed, not as a live gap", () => {
    // Claim 1, forward arm: while the workflow carries the override,
    // the runbook must name it, list the three exempt alert labels,
    // and cite the PR that landed it and the finding it closed.
    expect(runbook).toContain("exempt_labels");
    expect(runbook).toContain("ci-failure");
    expect(runbook).toContain("site-outage");
    expect(runbook).toContain("kind/incident");
    expect(runbook).toContain("#7073");
    expect(runbook).toContain("#6773");
  });

  it("the runbook carries no pre-fix framing while the exemption exists", () => {
    // Claim 1, negative arm: the phrases that made the original
    // runbook describe a closed gap as open for three months. Each is
    // forbidden while the workflow carries the override.
    expect(runbook).not.toMatch(/^## Known gap/m);
    expect(runbook).not.toMatch(/does not override this input/);
    expect(runbook).not.toMatch(/Until the automated exemption is added/);
    expect(runbook).not.toMatch(/not in\s+that default list/);
    expect(runbook).not.toMatch(
      /Once a maintainer adds .+ exempt_labels .+ this manual check is no longer necessary/
    );
  });

  it("the runbook teaches the regression-detection reading the landed state needs", () => {
    // Claim 3: with the exemption landed, a stale-closed ci-failure
    // issue means the override REGRESSED. The runbook must carry the
    // by-hand check (reading stale.yml's exempt_labels line) and the
    // regression diagnosis, plus the reopen-with-comment remedy.
    expect(runbook).toMatch(/^## Detecting a regression/m);
    expect(runbook).toMatch(/exempt_labels/);
    expect(runbook).toMatch(/regress/i);
    expect(runbook).toMatch(
      /gh issue list --repo kubestellar\/docs --label ci-failure/
    );
    expect(runbook).toMatch(/reopen/i);
  });

  it("the runbook's recovery section names the workflow-side restore step", () => {
    // The recovery path: restore the override in stale.yml's uses:
    // call, naming that it needs a maintainer with workflows
    // permission - the constraint the original gap section carried
    // and the landed-state recovery still needs.
    expect(runbook).toMatch(/^## Recovery/m);
    expect(runbook).toMatch(/exempt_labels/);
    expect(runbook).toContain("stale.yml");
  });

  it("the README index row keeps stating the landed exemption", () => {
    // Claim 4: the #7094 correction. The row must keep the
    // exemption-is-landed framing (so the index and the body agree,
    // the exact disagreement this suite exists to prevent), citing
    // the fix.
    const row = index
      .split("\n")
      .find(l => l.includes("ci-failure-label-stale-exemption.md"));
    expect(
      row,
      "the README index row for this runbook is missing"
    ).toBeTruthy();
    expect(row!).toContain("exempt_labels");
    expect(row!).toContain("ci-failure");
    expect(row!).toMatch(/#6773|#7073/);
    // The row must not claim the gap is open.
    expect(row!).not.toMatch(/needs manual stale-bot protection/);
  });

  it("mirror arm: a runbook claiming a landed exemption the workflow no longer carries fails here", () => {
    // Claim 2: if the override is ever removed from stale.yml, the
    // forward arms above still pass on their workflow read, so this
    // arm pins the coupling in the other direction: the runbook's
    // landed framing is only valid while the workflow fact holds.
    // The three exempt labels the runbook names must each appear in
    // BOTH files, so removing one side's copy while the other keeps
    // asserting it fails one of the two arms.
    expect(exempt).toBeTruthy();
    for (const label of ["ci-failure", "site-outage", "kind/incident"]) {
      expect(exempt!).toContain(label);
      expect(runbook).toContain(label);
    }
  });
});
