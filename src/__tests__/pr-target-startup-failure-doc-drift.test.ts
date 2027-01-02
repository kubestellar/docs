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
 *  11. The first scheduled run's filing (2026-12-10 08:26Z, run
 *      48504599102, 26 in-class runs across three branches) and the
 *      owner's same-day detector-replay close of the filed tracker
 *      (14:34:58Z, not_planned, ahead of any clean window) stay
 *      recorded with their anchors, the audit's VIOLATION line for
 *      that close stays taught as the expected human-close reading
 *      (not a reopen trigger), and the expected shape of the next
 *      slot (clean pass, no action) stays stated - so the settled
 *      first-run outcome cannot drift back into an open prediction
 *      and an owner disposition cannot be mistaken for a contract
 *      breach.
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

  it("records the policy-activation cutoff with its resolution order and the shared activation instant", () => {
    // list-runs drops runs created before the repository policy
    // allowing pull_request_target existed (#7894, the console #25668
    // canonical fix ported), so a resolved burst's pre-fix history
    // cannot count as current evidence and re-file a settled issue -
    // the exact shape of the 2026-12-10 re-filing. Without these pins
    // the cutoff's resolution order, its shared activation instant and
    // its loud-fallback contract can rot silently, and a future edit
    // can soften the re-filing record into a one-off.
    expect(runbook).toMatch(/burst cutoff/);
    expect(runbook).toContain("#7894");
    expect(runbook).toContain("#25668");
    // the resolution order, in the runbook's own words
    expect(runbook).toMatch(/earliest\s+active\s+enabling\s+policy/);
    expect(runbook).toMatch(/POLICY_CUTOFF/);
    expect(runbook).toContain("2026-12-09T15:27:20Z");
    expect(runbook).toContain("28095");
    // the fallback is loud (a silent one would hide a token change),
    // and a malformed override fails rather than widening
    expect(runbook).toMatch(/loud\s+on\s+stderr,\s+never\s+silent/);
    expect(runbook).toMatch(
      /a\s+malformed\s+`POLICY_CUTOFF`\s+fails\s+the\s+patrol/
    );
    // the re-filing the cutoff removes stays named with its window
    expect(runbook).toMatch(/2026-12-10\s+08:13\s+UTC\s+slot's\s+re-filing/);
    expect(runbook).toContain("15:01-15:14Z");
    // the 403 shape is the expected live lookup result, not an error
    expect(runbook).toMatch(/a\s+403\s+is\s+the\s+expected\s+live\s+shape/);
    // the workflow half (the repository-variable override wiring) is
    // landed: the runbook records the wired handle, and the workflow
    // itself passes the variable through, so the caveat cannot come
    // back silently while the wiring exists
    expect(runbook).not.toMatch(/needs a\s+workflows-capable\s+lane/);
    expect(runbook).toMatch(/The workflow\s+half is wired/);
    expect(runbook).toMatch(/STARTUP_PATROL_POLICY_CUTOFF/);
    const patrolWf = read(PATROL_WORKFLOW);
    expect(patrolWf).toMatch(/POLICY_CUTOFF:\s+\$\{\{\s*vars\.STARTUP_PATROL_POLICY_CUTOFF\s*\}\}/);
  });

  it("records the first run's filing with its run, summary and boundary anchors", () => {
    // The patrol's first scheduled run fired 2026-12-10 08:26Z and
    // filed the burst tracker exactly as the Detection section's
    // first-run expectation said it would: 26 in-class runs, three
    // branches, the last row the recorded recovery boundary. Without
    // these pins the filing can rot into "the patrol ran clean" or
    // lose its anchors to the boundary it held.
    expect(runbook).toMatch(
      /### The first run's filing and the owner's replay close/
    );
    expect(runbook).toContain("48504599102");
    expect(runbook).toContain("2026-12-10T08:26:18Z");
    expect(runbook).toContain('"run_count":"26","action":"issue"');
    expect(runbook).toContain("08:26:31Z");
    expect(runbook).toContain("ops/7856-patrol-workflow-half-record");
    expect(runbook).toContain("outreach/gh-aw-runbook-option-b-record");
    expect(runbook).toContain("guide/docs-pr-testing-7851");
    // the last row of the filed window is the recorded recovery
    // boundary run, so the filing anchors to it rather than an
    // unrelated count
    expect(runbook).toContain("48330232642");
    // the run's own audit step printed a zero-readers checkout race,
    // recorded as such so it cannot be misread as a script regression
    expect(runbook).toContain("ea683ff6");
  });

  it("records the owner's replay close with its timestamp, ruling and state reason", () => {
    // The tracker the first run filed was shut at 2026-12-10T14:34:58Z
    // by the owner with a detector-replay evidence comment, ahead of
    // any clean window (the earliest possible all-clear was the
    // 2026-12-11 08:13 UTC slot). Without these pins the close can be
    // silently softened into the clean-window path the runbook
    // predicts, or the owner's disposition read as a contract breach.
    expect(runbook).toContain("2026-12-10T14:34:58Z");
    expect(runbook).toContain("14:34:57Z");
    expect(runbook).toContain("not_planned");
    expect(runbook).toContain("**detector replay**");
    expect(runbook).toContain("28095");
    // the close arrived before the earliest possible all-clear, and
    // the record says so relative to the 2026-12-11 slot
    expect(runbook).toContain("2026-12-11 08:13 UTC");
    // the detector gap the owner names is tracked owner-side; the
    // record must keep saying no repository-side issue re-files it
    expect(runbook).toMatch(/no repository-side issue should re-file that gap/);
  });

  it("records how to read the audit's VIOLATION line for the owner close", () => {
    // The close audit reports the owner's evidence-backed close as a
    // VIOLATION (its only evidence vocabulary is the clean-window
    // all-clear), and the runbook must teach the reading: expected
    // under the human-close ruling class, recorded fact, not a reopen
    // trigger. Without the pin, a future responder treats the audit
    // line as the collateral-close class and re-opens an owner
    // disposition.
    expect(runbook).toMatch(/a \*\*human close on remedy evidence\*\*/);
    expect(runbook).toContain("detector replay");
    expect(runbook).toMatch(
      /recorded fact \(the audit\s+exits 0 on it\), not as a reopen trigger/
    );
    // the expected next-slot shape stays stated so a clean pass is
    // read as the expected outcome, not a dead patrol
    expect(runbook).toContain('"run_count":"0","action":"none"');
    expect(runbook).toContain("2026-12-10T06:13:00Z");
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
    expect(
      section,
      "the root README keeps the Operational Readiness section"
    ).not.toBeNull();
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
    // the row carries the settled state of the first run and the
    // owner's close, so an index-only reader does not believe the
    // tracker is still waiting on a clean-window comment
    expect(index).toMatch(
      /first run's 2026-12-10 filing and the owner's same-day replay close/
    );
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
    // the entry carries the settled first-run state too: the filing
    // happened as predicted and the owner closed the tracker on a
    // detector-replay ruling ahead of any clean window
    expect(sectionText).toMatch(/filed the burst tracker as predicted/);
    expect(sectionText).toMatch(/detector-replay/);
  });

  // 12. The event-caller class section (issue #8062, widened by
  // #8092 and #8319): the eight event-triggered reusable-caller
  // workflows sit
  // outside every startup-failure detector (list-runs is
  // pull_request_target-only by design, the liveness windows watch
  // the patrol itself, the stuck window holds runs that never
  // concluded, and no workflow_run arm can observe a
  // startup_failure source). The #8092 widening added the two
  // dual-trigger members (ai-fix, greetings) whose issues-event runs
  // the burst projection's event-scoped select drops; the #8319
  // dispatch member added copilot-automation, whose dispatched runs
  // carry the workflow_dispatch event the same select drops. The
  // section recording the class, its two never-filed instances and
  // the by-hand backstop must stay; while no workflow invokes the
  // mode, the manual-only caveat must stay too.
  it("records the event-caller class section, its mode and its watch table (issues #8062, #8092, #8319)", () => {
    expect(runbook).toContain(
      "Event-triggered reusable callers (the eight-file class)"
    );
    expect(runbook).toContain("event-caller-failure-count");
    expect(runbook).toContain("EVENT_CALLER_WATCH_TABLE");
    // the eight files are named so an index-only reader can see the
    // class membership without opening the lib
    for (const file of [
      "add-help-wanted.yml",
      "ai-fix.yml",
      "assignment-helper.yml",
      "copilot-automation.yml",
      "copilot-dco.yml",
      "feedback.yml",
      "greetings.yml",
      "label-helper.yml",
    ]) {
      expect(runbook).toContain(file);
    }
    // the #8092 widening: the runbook must teach the event-scoped
    // cover gap that put the dual-trigger members in the table
    expect(runbook).toContain("#8092");
    expect(runbook).toMatch(/151\.9 hours/);
    // the #8319 dispatch-member widening: the runbook must teach the
    // dispatch-event cover gap that put copilot-automation in the
    // table
    expect(runbook).toContain("#8319");
  });

  it("anchors the event-caller class's two recorded instances (issue #8062)", () => {
    // The June window: 28 label-helper + 3 feedback runs over 41.8
    // hours on the stale 1a04a3fd infra pin, never filed at the time
    // (#6171 named only greetings.yml)
    expect(runbook).toContain("2026-06-26T07:30:11Z");
    expect(runbook).toContain("2026-06-28T01:16:10Z");
    expect(runbook).toContain("41.8 hours");
    expect(runbook).toContain("1a04a3fd");
    // the Dec 7 tail: 2 assignment-helper runs inside the org-wide
    // burst window, beside the #7904 zombie (whose id is the
    // live-verified queued run, not the issue's draft guess)
    expect(runbook).toContain("2026-12-07T19:31:39Z");
    expect(runbook).toContain("47900981729");
    expect(runbook).toContain("47900676838");
  });

  it("the event-caller by-hand backstop command stays runnable verbatim from any checkout (issue #8062)", () => {
    expect(runbook).toMatch(
      /REPOSITORY=kubestellar\/docs node scripts\/startup-failure-patrol\.mjs event-caller-failure-count/
    );
  });

  it("event-caller workflow-half state pin: the caveat and the workflow agree (issue #8062)", () => {
    // The both-direction pin the stuck-queued and unvalidated
    // sections carry, applied to the event-caller leg: while no
    // workflow invokes the mode the runbook must keep its manual-only
    // caveat; the moment a canary step lands, the caveat must flip in
    // the same PR.
    const invokees = readdirSync(WORKFLOWS_DIR)
      .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter((f) =>
        /event-caller-failure-count/.test(readFileSync(join(WORKFLOWS_DIR, f), "utf8"))
      );
    if (invokees.length === 0) {
      // the same caveat sentence the main suite's event-caller wiring
      // drift pins key on, so the two suites cannot disagree about
      // which sentence is the flip marker
      expect(runbook).toMatch(/waits on a\s+workflows-capable lane/);
    } else {
      expect(runbook).not.toMatch(/waits on a\s+workflows-capable lane/);
      for (const wf of invokees) {
        const text = readFileSync(join(WORKFLOWS_DIR, wf), "utf8");
        expect(text).toMatch(/event-caller-failure-count/);
        // the alarm branch: a detected count must red the canary job
        expect(text).toMatch(/exit 1/);
      }
    }
  });

  it("the burst-effect prose counts the conveniences that were actually dark (four, with the issues-side evidence beside them)", () => {
    // The Applies-to list names five pull_request_target workflows, but
    // only four conveniences were dark for PR authors over the
    // 2026-12-04 to 2026-12-09 window: the fifth workflow, ai-fix.yml,
    // lost only its pull_request_target dispatch while its
    // issues-labeled dispatch path stayed healthy. The prose said
    // "the five privileged-trigger conveniences were dark" while its
    // own parentheticals named four (the folded second half of #8102,
    // unlanded on main until this suite's PR). A reader auditing the
    // next occurrence against the runbook would count five dark
    // conveniences and go looking for a fifth dark one the evidence
    // never shows - so the count must stay four AND the
    // issues-side-stayed-healthy evidence must stay recorded beside
    // it, at all three sites that carry the claim.
    expect(runbook).not.toContain("five privileged-trigger conveniences");
    expect(runbook).not.toContain("five conveniences dark");
    expect(runbook).toContain("four privileged-trigger conveniences");
    expect(runbook).toContain("four conveniences dark");
    // the measured issues-side evidence: Greetings' success runs and
    // AI Fix's started-and-skipped dispatches, both named with their
    // counts at the Current Status site
    expect(runbook).toMatch(/Greetings' 67 `issues`-event runs/);
    expect(runbook).toMatch(/AI Fix's 307 `issues`-event runs/);
    // the burst-narrative site carries the fifth workflow's
    // stayed-healthy parenthetical, so the four-count is explained
    // where a reader meets it, not only in the status record
    expect(runbook).toMatch(
      /fifth `pull_request_target` workflow,\s*\n`ai-fix\.yml`, lost only its PR-side dispatch/
    );
    // the Recovery audit item's ai-fix question is answered in place
    // for the recorded window, so the postmortem checklist cannot
    // re-open it as an open question
    expect(runbook).toMatch(/that third item is empty by measurement/);
  });
});

// ── The alarm-filing decision section (the tap #1084 class, this
// repository's instance: eleven inline filing sites across three alarm
// workflows plus the patrol's split steps and its two liveness
// alarms, five drifted inline-copy pairs reported warning-only by
// check_workflow_inline_drift.py) ──
//
// The runbook's "The alarm-filing decision" section carries the
// file-alarm mode's contract and its workflow-half state. Both
// directions are pinned: while no workflow invokes the mode, the
// section must keep the unlanded caveat (the eleven inline sites stay
// the live filing path); the moment a site is rewired, the caveat
// must flip in the same PR. The mode must also stay defined in the
// CLI the section cites - a deleted case arm would leave the
// runbook teaching a mode that no longer exists.
describe("pr-target-startup-failure runbook drift (file-alarm)", () => {
  const runbook = read(RUNBOOK);
  const CLI = join(REPO_ROOT, "scripts", "startup-failure-patrol.mjs");

  function fileAlarmInvokees(): string[] {
    return readdirSync(WORKFLOWS_DIR)
      .filter(f => f.endsWith(".yml") || f.endsWith(".yaml"))
      .filter(f => !f.endsWith(".lock.yml"))
      .filter(f =>
        /startup-failure-patrol\.mjs file-alarm/.test(
          read(join(WORKFLOWS_DIR, f))
        )
      );
  }

  it("the section names the class, the mode, the eleven-site census and the drifted pairs", () => {
    expect(runbook).toMatch(
      /The alarm-filing decision \(the eleven inline copies\)/
    );
    expect(runbook).toMatch(/file-alarm/);
    // the census: the four workflows whose filing sites the section counts
    for (const wf of [
      "netlify-error-reporter.yml",
      "healthz-monitor.yml",
      "alert-canary.yml",
      "startup-failure-patrol.yml",
    ]) {
      expect(runbook).toContain(wf);
    }
    // the drifted pairs the inline-drift gate reports are this
    // surface's live drift, and the closed tracker the gate's own
    // remedy line points at
    expect(runbook).toMatch(/five\s+drifted inline-copy pairs/);
    expect(runbook).toMatch(/#7860/);
    // the tap ruling this port applies
    expect(runbook).toMatch(/kubestellar\/homebrew-tap\/issues\/1084/);
    // the write-ahead rule and the per-branch override shape
    expect(runbook).toMatch(/action=comment/);
    expect(runbook).toMatch(/action=issue/);
    expect(runbook).toMatch(/COMMENT_BODY/);
    expect(runbook).toMatch(/ISSUE_BODY/);
  });

  it("the mode stays defined in the CLI the section cites", () => {
    expect(existsSync(CLI)).toBe(true);
    const cli = read(CLI);
    expect(cli).toMatch(/case 'file-alarm':/);
    // and the unknown-mode registry names it
    expect(cli).toMatch(/\|file-alarm\)/);
  });

  it("file-alarm workflow-half state pin: the caveat and the workflows agree", () => {
    // The both-direction pin every wiring half in this runbook
    // carries: while no workflow invokes the mode, the section must
    // keep its unlanded caveat naming the workflows-capable lane;
    // the moment a site is rewired, the caveat must flip in the
    // same PR.
    const invokees = fileAlarmInvokees();
    if (invokees.length === 0) {
      expect(runbook).toMatch(
        /carried\s+here for a workflows-capable lane to apply/
      );
      // and the eleven-site census stays present so a reader can see
      // what is still inline
      expect(runbook).toMatch(/eleven sites/);
    } else {
      expect(runbook).not.toMatch(
        /carried\s+here for a workflows-capable lane to apply/
      );
      for (const wf of invokees) {
        expect(read(join(WORKFLOWS_DIR, wf))).toMatch(
          /startup-failure-patrol\.mjs file-alarm/
        );
      }
    }
  });
});
