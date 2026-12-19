/**
 * Documentation-drift invariants for
 * runbooks/link-checker-failure-monitoring.md and the runbooks/README.md
 * index row pointing at it.
 *
 * The runbook records the nightly Link Checker's silent-failure surface:
 * `report-failure-as-issue: false` means a red run files no issue, and
 * the workflow has no `if: failure()` step of its own. Without a guard,
 * any of these claims can rot silently and the runbook goes back to
 * understating a signal blackout:
 *
 *   1. The workflow sources really do disable failure-as-issue today
 *      (`report-failure-as-issue: false` in link-checker.md and
 *      typo-checker.md, and no `if: failure()` step in the compiled
 *      lock). If someone lands the spec in the runbook's closing
 *      section, this test forces the runbook's "Known gap" framing to
 *      flip in the same change; the runbook must not keep describing
 *      a gap that is closed.
 *   2. The measured failure claims (November 2026: 29 of 30 runs
 *      failed; the 2026-07-30..2026-09-14 unregistered window opened by
 *      PR #6468 and closed by PR #6956) stay anchored to the issues and
 *      PRs that document them, so a future edit cannot soften the
 *      numbers without also removing their citations.
 *   3. The runbook's guidance names the two file-level triage entry
 *      points a reader needs (the offline lock-drift script and the
 *      agent artifact's failureCause field), and the README index row
 *      exists and states the same headline fact (failures file no
 *      issue), so the index cannot drift into advertising a runbook
 *      whose subject changed.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern this
 * repository already uses (netlify-freshness-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const LINK_MD = join(REPO_ROOT, ".github", "workflows", "link-checker.md");
const TYPO_MD = join(REPO_ROOT, ".github", "workflows", "typo-checker.md");
const LOCK = join(REPO_ROOT, ".github", "workflows", "link-checker.lock.yml");
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "link-checker-failure-monitoring.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("link-checker-failure-monitoring runbook drift", () => {
  const linkMd = read(LINK_MD);
  const typoMd = read(TYPO_MD);
  const lock = read(LOCK);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("exists alongside the workflows it documents", () => {
    expect(linkMd).toContain("Link Checker");
    expect(lock).toContain('name: "Link Checker"');
  });

  it("runbook's 'failures file no issue' claim matches the workflow sources (report-failure-as-issue still false)", () => {
    // Claim 1: the gap is real on disk. Both gh-aw sources disable the
    // failure issue, and the compiled lock has no if: failure() step.
    // If this assertion fails, the spec landed: flip the runbook's
    // "Known gap" section to record the landed state in the same change.
    expect(linkMd).toContain("report-failure-as-issue: false");
    expect(typoMd).toContain("report-failure-as-issue: false");
    expect(lock).not.toMatch(/if:\s*failure\(\)/);
    // And the runbook must still be the one saying so.
    expect(runbook).toContain("report-failure-as-issue: false");
    expect(runbook).toContain("skipping failure issue creation");
  });

  it("runbook's measured-failure claims keep their issue/PR citations and numbers", () => {
    // Claim 2: the blackout record stays anchored. November 2026 is
    // 29 failed runs of 30; the unregistered window is PR #6468
    // (deletion) through PR #6956 (recompile). If any number is
    // re-measured, the citation moves with it.
    expect(runbook).toContain("29 failures out of 30");
    expect(runbook).toContain("#6468");
    expect(runbook).toContain("#6956");
    expect(runbook).toContain("2026-07-30");
    expect(runbook).toContain("2026-09-14");
    // The single November success is named by its run id.
    expect(runbook).toContain("43166733363");
    // The Dec 5 report_incomplete instance cites its tracker.
    expect(runbook).toContain("#7728");
    expect(runbook).toContain("#7729");
    // The gap itself has its own tracker, cited from both the runbook
    // and the README row.
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7738"
    );
  });

  it("runbook's December record carries the post-#7867 calendar, not the frozen Dec-5 writing", () => {
    // Claim 2c: the record section's closing summary is a measured
    // calendar claim, and it froze once already - "The December 1-4
    // successes are the only consecutive green streak since
    // mid-October" stayed current in this file for fourteen days
    // after #7867 (Dec 9) opened a ten-night streak, because nothing
    // pinned the summary to the events it summarizes. The summary now
    // dates its own writing and names the three post-writing windows
    // (the Dec 5-8 permission-denial nights, the Dec 9-18 green
    // streak, the Dec 19 quota failure); these anchors fire in the
    // same change as the next calendar update instead of a fortnight
    // later.
    expect(runbook).toContain("at the 2026-12-05 writing");
    expect(runbook).toContain("3 failures in 4 nights");
    expect(runbook).toContain("47487765157");
    expect(runbook).toContain("47616815045");
    expect(runbook).toContain("48000496706");
    expect(runbook).toContain("ten consecutive green nights");
    expect(runbook).toContain("48242435579");
    expect(runbook).toContain("50238081377");
    expect(runbook).toContain("#7867");
    expect(runbook).toContain("50452808923");
    expect(runbook).toContain("You have exceeded your monthly quota");
    // The frozen pre-update sentence must not come back.
    expect(runbook).not.toMatch(
      /December 1-4 successes are the only consecutive green streak/
    );
  });

  it("runbook's spec does not claim gh-aw dedupes failure issues (the July record proves it does not)", () => {
    // Claim 2b: the closing-the-gap spec must stay honest about what
    // enabling report-failure-as-issue would do. Before PR #6430
    // suppressed it, every failing nightly run opened its own issue
    // (one per night: #6374 through #6429), and #6435 was created
    // while byte-identical #6433 was still open - so the failure-issue
    // path is per-run, not deduped. A spec that promises "comments on
    // one issue" from that flag alone would reintroduce exactly the
    // noise #6430 stopped; the dedupe belongs to the label-scoped
    // search in the self-alert step, which is why the runbook must say
    // so. This assertion pins the corrected framing: the runbook names
    // the per-run evidence and attributes the dedupe to the step, and
    // it no longer contains the disproven claim.
    expect(runbook).toContain("#6430");
    expect(runbook).toContain("**not deduped**");
    expect(runbook).toContain("one issue per failing nightly run");
    // The dedupe is attributed to the self-alert step's search, not to
    // gh-aw's failure-issue path.
    expect(runbook).toContain("this step, not");
    // And the disproven sentence shape is gone: no claim that gh-aw
    // dedupes the failure issue or that failures comment on one issue
    // via the flag.
    expect(runbook).not.toMatch(
      /failure issue is deduped by\s+gh-aw|comments on one issue rather than opening/
    );
  });

  it("runbook's spec does not claim a conclusion-job step covers activation failures (the conclusion job is skipped there)", () => {
    // Claim 2c: on runs 41279909119 and 44029738139 the activation job
    // failed on ordinary steps, no activation-failure flag tripped, and
    // the compiled conclusion job - whose `if` requires the agent to
    // have run - was skipped entirely. No step inside a skipped job can
    // fire, so the spec must require widening the job condition, not
    // merely adding a step. This assertion pins that requirement.
    expect(runbook).toContain("needs.activation.result == 'failure'");
    expect(runbook).toContain("the conclusion job was **skipped**");
    expect(runbook).toContain("41279909119");
    expect(runbook).toContain("44029738139");
    // The disproven placement claim is gone.
    expect(runbook).not.toMatch(
      /before the safe-outputs handling so it also fires/
    );
  });

  it("runbook's triage guidance names the offline lock-drift script and the artifact field", () => {
    // Claim 3a: the manual steps point at the two file-level entry
    // points a reader needs when a run is red. If the drift script is
    // renamed or the artifact shape changes, this runbook's step 2
    // must be updated alongside.
    expect(runbook).toContain("scripts/check-aw-lock-drift.mjs");
    expect(runbook).toContain("agent_output.json");
    expect(runbook).toContain("failureCause");
    expect(runbook).toContain("request_rejection");
    expect(runbook).toContain("driver_crash");
  });

  it("README index row exists and states the no-issue failure headline", () => {
    // Claim 3b: the index row cannot drift into advertising a runbook
    // whose subject changed. It must keep the two facts an operator
    // skims for: failures file no issue, and the signal is the repo's
    // only external-link check.
    expect(index).toContain("](link-checker-failure-monitoring.md)");
    expect(index).toMatch(
      /link-checker-failure-monitoring\.md\)[^|]*\|[^|]*without filing any issue/
    );
    expect(index).toMatch(
      /link-checker-failure-monitoring\.md\)[^|]*\|[^|]*external-link signal/
    );
    // And the runbook itself must still present the same headline.
    expect(runbook).toContain("only automated external-link quality signal");
  });
});
