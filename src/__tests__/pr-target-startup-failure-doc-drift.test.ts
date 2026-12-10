/**
 * Documentation-drift invariants for
 * runbooks/pr-target-startup-failure.md, the runbooks/README.md index
 * row pointing at it, and the root README.md Operational Readiness
 * entry — the runbook half of the startup-failure patrol finding
 * (issue #7846; the workflow half is the folded spec on that issue).
 *
 * The runbook records the `pull_request_target` `startup_failure`
 * burst class's zero-detection surface in this repository: no
 * workflow_run-based monitor can observe the class (GitHub never
 * starts the downstream run for a startup_failure source, proven in
 * kubestellar/console-kb#3980), and before this runbook nothing in
 * the runbooks/ catalog mentioned the class at all — while the burst
 * it describes has been live here since 2026-12-04 with every
 * merge-gate green. Without a guard, any of these claims can rot
 * silently:
 *
 *   1. The runbook's Applies-to covers every workflow file that
 *      triggers on `pull_request_target` (a new one without runbook
 *      coverage fails here, the same source-driven rule
 *      readme-operational-readiness-drift.test.ts applies to the
 *      catalog itself).
 *   2. The measured-window claims (last success 2026-12-01T23:07:23Z,
 *      573/573 since the 2026-12-04T03:30:02Z onset, the five affected
 *      workflows) stay anchored to the run IDs and dates that document
 *      them, so a future edit cannot soften the numbers without also
 *      removing their citations.
 *   3. The two provably-dead remedies (the workflow_run arm and
 *      watching the pull_request checks) stay recorded with the
 *      console-kb#3980 citation, so the class cannot be re-approached
 *      with a shape that is already disproven.
 *   4. The do-not-edit-workflows triage rule and the zero-jobs/404/
 *      green-pull_request signature stay present.
 *   5. The workflow half's state is pinned in BOTH directions: while
 *      .github/workflows/startup-failure-patrol.yml is absent, the
 *      runbook must keep its "not yet wired" caveat naming the folded
 *      spec on #7846; the moment the workflow lands, the same pin
 *      forces the runbook's Detection section to stop describing the
 *      patrol as unlanded — the caveat cannot survive the landing (the
 *      doc-drift pattern actionlint-failure-doc-drift.test.ts
 *      established in this repository).
 *   6. The runbooks/README.md index row and the root README.md
 *      Operational Readiness entry exist, so the runbook is
 *      discoverable from both indexes (the root README entry is also
 *      enforced by readme-operational-readiness-drift.test.ts's
 *      catalog-membership rule; this suite pins the entry's headline
 *      fact), and both name the workflow half's tracker of record
 *      (#7856) as where the folded spec lives after the original
 *      finding (#7846) was collateral-closed one second after its
 *      script-half PR merged.
 *   7. The 2026-12-09 collateral close stays recorded with its
 *      timestamp, its vector (the relay's closing-keyword rewrite of a
 *      body whose own line said no closing keyword), the merged PR's
 *      number, and the successor issue, so the incident's history
 *      cannot be silently softened.
 *   8. The collateral-close guard sentence stays present: the workflow
 *      half's tracker ends only when the workflow lands and its first
 *      run reports, never on a merged PR that merely touches this
 *      runbook's text - the discipline that would have kept the
 *      original open.
 *   9. The burst's recovery stays recorded with its boundary runs and
 *      totals (the 2026-12-09T15:33:26Z first-success timestamp, the
 *      boundary run ids, the 637 outage-window total, the
 *      2026-12-01T23:07:23Z last-success-before), so the outage window
 *      cannot be silently rewidened or renarrowed, and the Current
 *      Status section cannot drift back to describing the burst as
 *      ongoing.
 *  10. The fold-carrier close of the successor tracker (#7856, closed
 *      2026-12-09T19:14:27Z by the fold-and-sweep while the patrol had
 *      zero runs) stays recorded with its timestamp, its vector, and
 *      the audit issue (#7869) that observes the class, so the second
 *      collateral close of the chain cannot be silently softened.
 *
 * All claims are about files on disk; pure filesystem reads, no
 * network and no GitHub API calls.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const PATROL_WORKFLOW = join(WORKFLOWS_DIR, "startup-failure-patrol.yml");
const RUNBOOK = join(REPO_ROOT, "runbooks", "pr-target-startup-failure.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const ROOT_README = join(REPO_ROOT, "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

/** Every workflow file that declares a pull_request_target trigger. */
function listPullRequestTargetWorkflows(): string[] {
  return readdirSync(WORKFLOWS_DIR)
    .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
    .filter(f => {
      const text = read(join(WORKFLOWS_DIR, f));
      return (
        /^on:.*pull_request_target/m.test(text) ||
        /^\s+pull_request_target:/m.test(text)
      );
    })
    .sort();
}

describe("pr-target-startup-failure runbook drift", () => {
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);
  const rootReadme = read(ROOT_README);
  const patrolLanded = existsSync(PATROL_WORKFLOW);

  it("runbook's Applies-to covers every pull_request_target workflow file", () => {
    const covered = listPullRequestTargetWorkflows();
    expect(
      covered.length,
      "the repository declares pull_request_target workflows"
    ).toBeGreaterThan(0);
    for (const wf of covered) {
      expect(
        runbook,
        `${wf} triggers on pull_request_target and needs the runbook's Applies-to`
      ).toContain(wf);
    }
    // the five known workflows are the current set (a new one fails the
    // loop above; this pin keeps the count honest in the prose too)
    expect(covered).toEqual([
      "ai-fix.yml",
      "copilot-automation.yml",
      "greetings.yml",
      "label.yml",
      "pr-verifier.yml",
    ]);
  });

  it("anchors the measured window to the runs and dates that document it", () => {
    expect(runbook).toContain("2026-12-01T23:07:23Z");
    expect(runbook).toContain("46766683791");
    expect(runbook).toContain("2026-12-04T03:30:02Z");
    // the 08:20 UTC Dec-9 check's 612-of-612 anchor is carried into the
    // recovery record as the mid-incident measurement it was
    expect(runbook).toContain("612-of-612");
    expect(runbook).toContain("48248784074");
  });

  it("records the 2026-12-09 recovery with its boundary runs and totals", () => {
    // The outage window is a bounded fact: onset 2026-12-04T03:30:02Z,
    // last startup_failure 14:57:30Z Dec 9 (run 48330232642, zero
    // jobs), first successes 15:33:26Z Dec 9 (run 48337810085 with
    // jobs). Without these pins a future edit could re-present the
    // recovered burst as ongoing, or soften the totals.
    expect(runbook).toContain("**Recovered");
    expect(runbook).toContain("2026-12-09T15:33:26Z");
    expect(runbook).toContain("48337810085");
    expect(runbook).toContain("48330232642");
    expect(runbook).toContain("14:57:30Z");
    expect(runbook).toContain("637");
    expect(runbook).not.toContain("**Ongoing incident");
  });

  it("records the two provably-dead remedies with the console-kb citation", () => {
    expect(runbook).toMatch(/`workflow_run`-triggered `startup_failure` arm/);
    expect(runbook).toMatch(/Watching the `pull_request`-triggered checks/);
    expect(runbook).toContain("console-kb#3980");
    expect(runbook).toContain("98 of 98");
  });

  it("keeps the signature and the do-not-edit triage rule", () => {
    expect(runbook).toMatch(/total_count: 0/);
    expect(runbook).toMatch(/returns 404/);
    expect(runbook).toMatch(
      /green \(pull_request\)|`pull_request`-triggered workflows concluding\s*\n?\s*`success`/
    );
    expect(runbook).toMatch(
      /Do not edit any workflow file in response to the burst/
    );
  });

  it("names the patrol script, its test suite and the issue that landed it", () => {
    expect(runbook).toContain("scripts/startup-failure-patrol.mjs");
    expect(runbook).toContain("scripts/lib/startup-failure-patrol.test.mjs");
    expect(runbook).toContain("#7846");
  });

  it("records the 2026-12-09 collateral close with its timestamp, vector and successor", () => {
    // The half-done close is part of the incident record: the original
    // finding was shut one second after its script-half PR merged, via
    // the relay's closing-keyword rewrite of a body whose own line said
    // no closing keyword, while the class was live. A future edit must
    // not soften the vector or lose the successor tracker.
    expect(runbook).toContain("2026-12-09T06:18:13Z");
    expect(runbook).toContain("06:18:12Z");
    expect(runbook).toContain("closing-keyword rewrite");
    expect(runbook).toContain("#7847");
    expect(runbook).toContain("#7856");
  });

  it("the collateral-close guard states the tracker's real close condition", () => {
    // The successor tracker ends only when the workflow lands and its
    // first run reports - never on a merged PR that merely touches this
    // runbook's text. Without the pin, a runbook-only record PR whose
    // body carries a closing keyword can shut the tracker the way the
    // original was shut.
    expect(runbook).toMatch(
      /tracker ends only when the workflow\s*\nlands and its first run reports/
    );
    expect(runbook).toMatch(
      /never on a merged PR that merely\s*\ntouches this runbook/
    );
  });

  it("the close audit's Closing-the-loop section names the observer, its contract and the by-hand command", () => {
    // The audit is the only observer of the collateral-close class
    // that shut #7846; if this section or its command silently
    // disappeared, the by-hand path would be untaught and the
    // workflow half unlandable (the console-kb doc-drift shape
    // applied to this repository's own audit port, #7869).
    expect(runbook).toMatch(/### Closing the loop: the close audit/);
    expect(runbook).toContain("scripts/check-burst-tracker-closes.mjs");
    expect(runbook).toContain("#7869");
    expect(runbook).toContain(
      "node scripts/check-burst-tracker-closes.mjs --audit kubestellar/docs"
    );
    // the per-close-event contract, stated
    expect(runbook).toContain("one verdict per\nclose event");
    // the search-based discovery and why, stated - with the wall's
    // real mechanism: the 422 fires at the API's 10,000-item
    // dataset-size threshold, not at a page mark, and below that
    // threshold the oversize listing serves empty pages, so a
    // listing walk stops short without ever seeing an error
    expect(runbook).toContain("~79 pages");
    expect(runbook).toContain("10,000-item threshold");
    expect(runbook).toMatch(
      /Pagination with the page parameter is\s+not supported for large datasets/
    );
    expect(runbook).toContain("return empty arrays, not errors");
    expect(runbook).toContain("incomplete_results");
    // the truncation refusals and the dead-query polarity, stated
    expect(runbook).toContain("refused loudly rather than judged");
    expect(runbook).toMatch(/a dead query\s+exits 1/);
  });

  it("the close-audit mode stays defined in the script the runbook cites", () => {
    // The citation cannot rot: the script the runbook names must
    // exist and carry the mode and the all-clear heading the
    // classification keys on (the same existence pin the patrol's
    // own doc-drift cases hold for its modes).
    const script = read(
      join(REPO_ROOT, "scripts", "check-burst-tracker-closes.mjs")
    );
    expect(script).toContain("--audit");
    expect(script).toContain("--selftest");
    const lib = read(
      join(REPO_ROOT, "scripts", "lib", "burst-tracker-close-audit.mjs")
    );
    // The heading literal (not the assignment's formatting): the
    // cross-mode pin holds whatever prettier does to the line breaks.
    expect(lib).toContain(
      "## Clean window: pull_request_target startup_failure burst"
    );
  });

  it("records the fold-carrier close of the successor tracker with its vector and the audit", () => {
    // The successor tracker itself was closed 2026-12-09T19:14:27Z by
    // the fold-and-sweep (telemetry's #7869 folded in at 19:06:01Z,
    // carrier closed eight minutes later) while the patrol still had
    // zero runs - the same collateral-close class in its fold-carrier
    // shape. The record names the audit issue that observes the class,
    // so the second close of the chain cannot be silently softened.
    expect(runbook).toContain("2026-12-09T19:14:27Z");
    expect(runbook).toContain("19:06:01Z");
    expect(runbook).toContain("fold-and-sweep");
    expect(runbook).toContain("#7857");
    expect(runbook).toContain("15:47:39Z");
    expect(runbook).toContain("#7869");
    expect(runbook).toContain("zero runs");
  });

  it("the index and root README carry the recovered state, not the live-burst framing", () => {
    // Both index surfaces described the burst as "live org-wide since
    // 2026-12-04" with the 612/612 in-window count; after the
    // 2026-12-09 recovery they must state the bounded window and both
    // collateral closes, so a reader scanning either index sees the
    // recovered state.
    expect(index).toContain("2026-12-04 to 2026-12-09");
    expect(index).toContain("637");
    expect(index).toContain("2026-12-09T15:33:26Z");
    expect(index).toContain("fold-and-sweep");
    expect(index).not.toContain("live org-wide since 2026-12-04");
    const section = rootReadme.match(/^## Operational Readiness$/m);
    expect(section, "the root README keeps the Operational Readiness section").not.toBeNull();
    const body = rootReadme.slice(section!.index!);
    const next = body.slice(1).match(/^## /m);
    const readmeSection = next ? body.slice(0, next.index! + 1) : body;
    expect(readmeSection).toContain("2026-12-09T15:33:26Z");
    expect(readmeSection).toContain("#7856");
  });

  it("workflow-half state pin: the caveat and the workflow agree", () => {
    if (!patrolLanded) {
      // While the workflow is absent, the runbook must keep saying the
      // patrol is not wired and where the spec lives. If this fails
      // because the workflow landed, flip the runbook's Detection
      // section to the landed state in the same change.
      expect(runbook).toMatch(/not yet wired/i);
      expect(runbook).toMatch(/folded spec/i);
      expect(runbook).not.toMatch(
        /startup-failure-patrol\.yml (runs|is scheduled)/i
      );
    } else {
      // Landed: the caveat must be gone and the Detection section must
      // describe the workflow's real wiring (cron, dedup title, modes).
      const wf = read(PATROL_WORKFLOW);
      expect(runbook).not.toMatch(/not yet wired/i);
      expect(wf).toMatch(/startup-failure-patrol\.mjs list-runs/);
      expect(wf).toMatch(/startup-failure-patrol\.mjs patrol-summary/);
      expect(wf).toMatch(
        /Workflow failure: pull_request_target startup_failure burst/
      );
      expect(runbook).toMatch(/startup-failure-patrol\.yml/);
    }
  });

  it("the runbooks/README.md index carries a row for this runbook", () => {
    expect(index).toContain("pr-target-startup-failure.md");
    expect(index).toMatch(/pull_request_target startup_failure/);
    // the row must name the workflow half's tracker of record, not the
    // collateral-closed original, as where the folded spec lives now
    expect(index).toMatch(/folded spec on #7856/);
  });

  it("the root README's Operational Readiness section carries the entry", () => {
    const section = rootReadme.match(/^## Operational Readiness$/m);
    expect(
      section,
      "the root README keeps the Operational Readiness section"
    ).not.toBeNull();
    const body = rootReadme.slice(section!.index!);
    const next = body.slice(1).match(/^## /m);
    const sectionText = next ? body.slice(0, next.index! + 1) : body;
    expect(sectionText).toContain("pr-target-startup-failure.md");
    // the entry names the workflow half's live tracker of record, not
    // only the collateral-closed original
    expect(sectionText).toContain("#7856");
  });
});
