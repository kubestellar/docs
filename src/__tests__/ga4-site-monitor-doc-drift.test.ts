/**
 * Documentation-drift invariants for
 * runbooks/ga4-site-monitor.md, the runbooks/README.md index row and
 * the root README.md "Operational Readiness" row pointing at it, and
 * the two script docstrings that state where the monitor's remaining
 * owner step is tracked.
 *
 * The monitor's owner-only remainder (setting the
 * GA4_SERVICE_ACCOUNT_KEY repository secret; no agent lane can create
 * the Google service account or add repository secrets) lost its open
 * tracker when #8226 closed via PR #8229's closing keyword while that
 * step was still pending - the third false-close instance of the
 * class (kubestellar-mcp #1840, console #26561, docs #8226). Issue
 * #8258 is the re-filed tracker. Every surface that tells a reader
 * where the expected interim-red credentials runs are tracked must
 * name #8258, not the closed #8226; and every docstring that still
 * describes the workflow half as "waiting for a workflows-capable
 * lane" is stale the same way (the workflow landed as part of #8229).
 *
 * Without a guard, the next tracker move (the owner doing the step,
 * or the issue being re-filed again) can leave any one of these
 * surfaces pointing at a closed issue while the rest move - exactly
 * the half-moved state the netlify-freshness suite's claim 4 exists
 * to refuse (the #7377/#7699 over-match close).
 *
 * All claims are about files on disk; pure filesystem reads, no
 * network and no GitHub API calls. Mirrors the doc-drift test pattern
 * this repo already uses (src/__tests__/netlify-freshness-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const RUNBOOK = join(REPO_ROOT, "runbooks", "ga4-site-monitor.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const ROOT_README = join(REPO_ROOT, "README.md");
const CLI = join(REPO_ROOT, "scripts", "ga4-site-monitor.mjs");
const LIB = join(REPO_ROOT, "scripts", "lib", "ga4-site-monitor.mjs");

const TRACKER = "https://github.com/kubestellar/docs/issues/8258";
const CLOSED_ISSUE_URL = "https://github.com/kubestellar/docs/issues/8226";

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

describe("ga4-site-monitor runbook drift", () => {
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);
  const readme = read(ROOT_README);
  const cli = read(CLI);
  const lib = read(LIB);

  it("runbook's Current Status and status-vocabulary sections name the open tracker #8258 for the owner-secrets step", () => {
    // Claim 1: the owner step's tracker is #8258 in both sections that
    // tell a reader why every scheduled run is red. If this fails, the
    // tracker moved again: re-point these two sections, the runbooks
    // index row and the root README row in the same change.
    expect(runbook).toContain(TRACKER);
    // Both carrier sentences (Current Status and the status leg).
    expect(runbook).toMatch(/remaining owner step, now tracked on/);
    expect(runbook).toMatch(
      /owner's secrets step on \[#8258\]\(https:\/\/github\.com\/kubestellar\/docs\/issues\/8258\) lands/
    );
    // And the runbook must not present the closed #8226 as the live
    // tracker for the pending step: its mentions are provenance (the
    // script half, the closing history), never the pending pointer.
    expect(runbook).not.toMatch(
      /secrets step on (issue )?\[#8226\]|owner's secrets step on #8226/
    );
    expect(runbook).not.toMatch(/owner step on that issue/);
    // The closing history stays told (the false-close class this
    // tracker-move guards against): the runbook names the closing PR.
    expect(runbook).toContain("PR #8229");
  });

  it("the runbooks index row and the root README's Operational Readiness row track the owner step on #8258", () => {
    // Claim 2: the two index-level readers are routed at the same open
    // tracker. If this fails, one row moved without the other: move
    // them together (the #7811 class the operational-readiness drift
    // gate itself was filed for).
    expect(index).toContain(TRACKER);
    expect(readme).toContain(TRACKER);
    // Neither surface may present the closed #8226 as where the
    // pending step is tracked.
    expect(index).not.toMatch(/secrets step on issue \[#8226\]/);
    expect(readme).not.toMatch(/secrets step on \[#8226\]/);
  });

  it("the CLI and lib docstrings describe the landed state, not the pre-#8229 waiting state", () => {
    // Claim 3: both docstrings opened life as "issue #8226, the script
    // half; the workflow half is the folded spec on that issue,
    // waiting for a workflows-capable lane plus the owner's
    // service-account step". The workflow half LANDED (PR #8229), and
    // the owner step moved to #8258; a docstring still saying
    // "waiting for a workflows-capable lane" sends a reader to look
    // for work that is done. The provenance citation (#8226, the
    // script half) stays; the waiting framing does not.
    // The phrase wraps across docstring lines in both files, so the
    // matcher tolerates the wrap (a newline plus comment padding
    // between "a" and "workflows-capable"), not just the one-line
    // form.
    const waitingFraming = /waiting for a\s+workflows-capable lane/;
    expect(waitingFraming.test(cli)).toBe(false);
    expect(waitingFraming.test(lib)).toBe(false);
    // And the CLI's credentials-arm comment (the emit-before-exit
    // contract) names the live tracker, not the closed one.
    expect(cli).not.toMatch(/owner's secrets step on #8226 lands/);
    expect(cli).toMatch(/#8258/);
    // The docstrings still cite the script-half provenance.
    expect(cli).toContain("#8226");
    expect(lib).toContain("#8226");
  });

  it("the exit-2 credentials contract the interim reds ride is stated in the runbook and pinned by the CLI", () => {
    // Claim 4: the expected interim red is distinguishable from any
    // other failure by the record alone, and the runbook says so in
    // terms of the tracker it names. The CLI's exit-2 arm is the
    // thing the runbook describes; the pin keeps the pairing honest
    // (if the CLI's refusal arm changes, the runbook's status
    // vocabulary moves in the same change).
    expect(cli).toContain(
      "exiting 2 so a credentials outage fails the run visibly"
    );
    expect(cli).toMatch(/statusOverride: "credentials_missing"/);
    expect(runbook).toContain("credentials_missing");
    expect(runbook).toMatch(
      /the first green run\s+is the signal the owner step is done/
    );
  });

  it("the drift guard sees a drifted tree (red-first): a simulated stale tracker pointer fails the tracker check", () => {
    // The guard must actually be able to fail. Simulate the #8226
    // shape directly: a runbook body naming the closed issue as the
    // pending pointer must fail the negative-match the first arm
    // enforces, by checking the comparison logic rather than mutating
    // the tree.
    const drifted = "the owner's secrets step on #8226 lands";
    const stalePointer = /owner's secrets step on #8226/;
    expect(stalePointer.test(drifted)).toBe(true);
    const current =
      "the owner's secrets step on [#8258](https://github.com/kubestellar/docs/issues/8258) lands";
    expect(stalePointer.test(current)).toBe(false);
    // And the tracker URL extraction the arms rely on.
    expect(current).toContain(TRACKER);
    expect(drifted).not.toContain(TRACKER);
  });
});
