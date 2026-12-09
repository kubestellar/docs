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
 *      fact).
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
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .filter((f) => {
      const text = read(join(WORKFLOWS_DIR, f));
      return /^on:.*pull_request_target/m.test(text) || /^\s+pull_request_target:/m.test(text);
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
    expect(covered.length, "the repository declares pull_request_target workflows").toBeGreaterThan(0);
    for (const wf of covered) {
      expect(runbook, `${wf} triggers on pull_request_target and needs the runbook's Applies-to`).toContain(wf);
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
    expect(runbook).toContain("573 of 573");
    expect(runbook).toContain("48195513475");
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
    expect(runbook).toMatch(/green \(pull_request\)|`pull_request`-triggered workflows concluding\s*\n?\s*`success`/);
    expect(runbook).toMatch(/Do not edit any workflow file in response to the burst/);
  });

  it("names the patrol script, its test suite and its issue", () => {
    expect(runbook).toContain("scripts/startup-failure-patrol.mjs");
    expect(runbook).toContain("scripts/lib/startup-failure-patrol.test.mjs");
    expect(runbook).toContain("#7846");
  });

  it("workflow-half state pin: the caveat and the workflow agree", () => {
    if (!patrolLanded) {
      // While the workflow is absent, the runbook must keep saying the
      // patrol is not wired and where the spec lives. If this fails
      // because the workflow landed, flip the runbook's Detection
      // section to the landed state in the same change.
      expect(runbook).toMatch(/not yet wired/i);
      expect(runbook).toMatch(/folded spec/i);
      expect(runbook).not.toMatch(/startup-failure-patrol\.yml (runs|is scheduled)/i);
    } else {
      // Landed: the caveat must be gone and the Detection section must
      // describe the workflow's real wiring (cron, dedup title, modes).
      const wf = read(PATROL_WORKFLOW);
      expect(runbook).not.toMatch(/not yet wired/i);
      expect(wf).toMatch(/startup-failure-patrol\.mjs list-runs/);
      expect(wf).toMatch(/startup-failure-patrol\.mjs patrol-summary/);
      expect(wf).toMatch(/Workflow failure: pull_request_target startup_failure burst/);
      expect(runbook).toMatch(/startup-failure-patrol\.yml/);
    }
  });

  it("the runbooks/README.md index carries a row for this runbook", () => {
    expect(index).toContain("pr-target-startup-failure.md");
    expect(index).toMatch(/pull_request_target startup_failure/);
  });

  it("the root README's Operational Readiness section carries the entry", () => {
    const section = rootReadme.match(/^## Operational Readiness$/m);
    expect(section, "the root README keeps the Operational Readiness section").not.toBeNull();
    const body = rootReadme.slice(section!.index!);
    const next = body.slice(1).match(/^## /m);
    const sectionText = next ? body.slice(0, next.index! + 1) : body;
    expect(sectionText).toContain("pr-target-startup-failure.md");
  });
});
