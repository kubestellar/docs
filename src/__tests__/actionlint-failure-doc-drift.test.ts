/**
 * Documentation-drift invariants for
 * runbooks/actionlint-failure-monitoring.md and the runbooks/README.md
 * index row pointing at it, plus the two stale-claim corrections this
 * runbook's finding forced in other runbooks.
 *
 * The runbook records the weekly actionlint/shellcheck catch-all's
 * silent-failure surface: no `if: failure()` step, no `issues: write`
 * permission, and the measured first-run-on-main failure (2026-12-04,
 * red for 2h30m until #7707). Without a guard, any of these claims can
 * rot silently and the runbook goes back to understating a signal gap:
 *
 *   1. The workflow really does lack failure machinery today (no
 *      `if: failure()` anywhere, no `issues: write` permission, no
 *      issue-creation step). If someone lands the spec in the runbook's
 *      closing section, this test forces the runbook's "Known gap"
 *      framing to flip in the same change; the runbook must not keep
 *      describing a gap that is closed.
 *   2. The measured incident claims (run 47285318608 failing the
 *      `Run actionlint` step, the 2h30m window closed by #7707, the
 *      #7612 origin) stay anchored to the runs and PRs that document
 *      them, so a future edit cannot soften the numbers without also
 *      removing their citations.
 *   3. The runbook's guidance names the triage entry points a reader
 *      needs (the `gh run list` detection command, the two-job
 *      breakdown, the `workflow_dispatch` re-run), and the README
 *      index row exists and states the same headline fact (no
 *      `if: failure()` step), so the index cannot drift into
 *      advertising a runbook whose subject changed. The job
 *      inventory and the trigger path filters are pinned both
 *      directions: #8016 added the `shell-suites` job and the
 *      `scripts/lib/**` filter entry without touching this runbook,
 *      leaving its "two jobs" triage step stale on main with this
 *      suite green - so the job set the workflow carries and the
 *      paths that reach it are now asserted against the runbook's
 *      own claims, and a fourth job (or a removed filter entry)
 *      fails here in the same change.
 *   4. The "every other scheduled workflow" claims the finding
 *      falsified stay corrected: `healthz-monitor-failure-monitoring.md`
 *      and `slo.md` no longer assert an unqualified pattern, and
 *      `link-checker-failure-monitoring.md` no longer presents the
 *      link checker as the only workflow without the step.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern this
 * repository already uses (link-checker-failure-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "actionlint.yml");
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "actionlint-failure-monitoring.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const HEALTHZ_RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "healthz-monitor-failure-monitoring.md"
);
const SLO = join(REPO_ROOT, "runbooks", "slo.md");
const LINK_RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "link-checker-failure-monitoring.md"
);

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("actionlint-failure-monitoring runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("keeps the known-gap framing while the workflow lacks failure machinery", () => {
    expect(workflow).not.toMatch(/if:\s*failure\(\)/);
    expect(workflow).not.toMatch(/issues:\s*write/);
    expect(workflow).not.toMatch(/issues\/create|createIssue/);
    expect(runbook).toMatch(/## Known gap/);
    expect(runbook).toMatch(/no `if: failure\(\)` step/);
  });

  it("anchors the measured incident to the runs and PRs that document it", () => {
    expect(runbook).toContain("47285318608");
    expect(runbook).toContain("2h30m");
    expect(runbook).toContain("#7707");
    expect(runbook).toContain("#7612");
    expect(runbook).toContain("SC2129");
  });

  it("records the scheduled leg's cron and the environmental-drift scope", () => {
    expect(runbook).toContain("'0 13 * * 1'");
    expect(runbook).toMatch(/Monday 13:00/);
    expect(runbook).toMatch(/environmental/);
  });

  it("names the manual detection command and the re-run path", () => {
    expect(runbook).toMatch(/gh run list --repo kubestellar\/docs --workflow actionlint\.yml/);
    expect(runbook).toContain("gh workflow run actionlint.yml");
    expect(runbook).toMatch(/lint workflows/);
    expect(runbook).toMatch(/lint shell scripts/);
    expect(runbook).toMatch(/run scripts\/test_\*\.sh suites/);
  });

  it("pins the workflow's job inventory to the runbook's triage step (a fourth job must update both)", () => {
    // The runbook's step 2 walks the failing job by name, so the job
    // count it states and the jobs the workflow carries must agree.
    // #8016 added `shell-suites` without touching this runbook: the
    // triage step said "two jobs" for a three-job workflow, and no
    // assertion here caught it (the suite stayed green while the
    // runbook went stale). This pin fires in the same PR as the next
    // job addition instead.
    const jobsBlock = workflow.split(/^jobs:\n/m).pop()!;
    const jobIds = [...jobsBlock.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map(
      (m) => m[1]
    );
    expect(jobIds, "the job-id scan matched nothing - check the workflow's job indentation").toEqual(
      ["actionlint", "shellcheck", "shell-suites"]
    );
    expect(runbook).toMatch(/three jobs/);
    expect(runbook).not.toMatch(/two jobs/);
  });

  it("pins the workflow's path filters to the runbook's scope (scripts/lib/** reaches the suites job)", () => {
    // The Scope section states which diffs trigger the workflow. The
    // `scripts/lib/**` entry is load-bearing for the #8010 class: a
    // lib change that breaks a shell suite's fixture reaches the
    // suites job only through this filter line.
    const pushPaths = workflow.match(/push:\n {4}branches: \[main\]\n {4}paths:\n((?: {6}- '[^\n]+'\n)+)/);
    expect(pushPaths, "the push path-filter block was not found - check the workflow's trigger shape").toBeTruthy();
    expect(pushPaths![1]).toContain("'.github/workflows/**'");
    expect(pushPaths![1]).toContain("'scripts/**.sh'");
    expect(pushPaths![1]).toContain("'scripts/lib/**'");
    expect(runbook).toMatch(/scripts\/lib\/\*\*/);
  });

  it("points the spec at the folded finding and names the push constraint", () => {
    expect(runbook).toContain("#7760");
    expect(runbook).toContain("ISSUES_PRS_MERGE");
    expect(runbook).toMatch(/cannot push/);
  });

  it("has a README index row stating the headline fact", () => {
    expect(index).toMatch(
      /\[`actionlint-failure-monitoring\.md`\]\(actionlint-failure-monitoring\.md\)/
    );
    const row = index
      .split("\n")
      .find((l) => l.includes("actionlint-failure-monitoring.md"));
    expect(row).toBeTruthy();
    expect(row!).toContain("no `if: failure()` step");
    expect(row!).toContain("2h30m");
  });

  it("keeps the healthz runbook from re-asserting the falsified every-other claim", () => {
    const healthz = read(HEALTHZ_RUNBOOK);
    expect(healthz).not.toMatch(/every other scheduled workflow in this\s*repo,/);
    // the correction names the workflow that broke the pattern and links the new runbook
    expect(healthz).toContain("actionlint-failure-monitoring.md");
    expect(healthz).toContain("#7612");
  });

  it("keeps slo.md from re-asserting the falsified pattern unqualified", () => {
    const slo = read(SLO);
    expect(slo).not.toMatch(
      /matching the pattern used by the repo's other\s*scheduled workflows/
    );
    expect(slo).toContain("actionlint-failure-monitoring.md");
  });

  it("keeps the link-checker runbook from presenting itself as the only gap", () => {
    const link = read(LINK_RUNBOOK);
    expect(link).not.toMatch(
      /Every other\s*scheduled workflow in this\s*repository that can fail has/
    );
    expect(link).toContain("actionlint-failure-monitoring.md");
  });
});
