/**
 * Documentation-drift invariants for
 * runbooks/mcp-mirror-drift-gate.md and the runbooks/README.md index
 * row pointing at it.
 *
 * The runbook records the weekly MCP Mirror Drift Check's
 * silent-failure surface: no `if: failure()` step, no `issues: write`
 * permission, and a gate whose expected state at write time is red
 * (the pre-existing setup/homebrew.md drift, upstream PR
 * kubestellar/kubestellar-mcp#1731) - so every Monday run fails while
 * nobody is told. Without a guard, any of these claims can rot
 * silently and the runbook goes back to understating a signal gap:
 *
 *   1. The workflow really does lack failure machinery today (no
 *      `if: failure()` anywhere, `permissions: read-all` at both
 *      levels, no issue-creation step). If someone lands the spec in
 *      the runbook's closing section, this test forces the runbook's
 *      "Known gap" framing to flip in the same change; the runbook
 *      must not keep describing a gap that is closed.
 *   2. The gate's structural claims (weekly Monday 04:30 UTC cron,
 *      the 27-page checked count, the script path, the network
 *      dependency on raw.githubusercontent.com, the documented
 *      per-page rewrites) stay anchored to the workflow and script
 *      that implement them, so a cron change, a page count change, or
 *      a script rename fails here in the same change.
 *   3. The runbook's guidance names the triage entry points a reader
 *      needs (the `gh run list` detection command, the `--json` arm's
 *      drifted/errors split for telling drift from blindness, the
 *      MDX code-span precedent for MDX-hostile upstream forms), and
 *      the README index row exists and states the same headline fact,
 *      so the index cannot drift into advertising a runbook whose
 *      subject changed.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern this
 * repository already uses (link-checker-failure-doc-drift.test.ts,
 * actionlint-failure-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOW = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "check-mcp-mirror-drift.yml"
);
const SCRIPT = join(REPO_ROOT, "scripts", "check-mcp-mirror-drift.mjs");
const RUNBOOK = join(REPO_ROOT, "runbooks", "mcp-mirror-drift-gate.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const ROADMAP = join(REPO_ROOT, "ROADMAP.md");
const ROOT_README = join(REPO_ROOT, "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("mcp-mirror-drift-gate runbook drift", () => {
  const workflow = read(WORKFLOW);
  const script = read(SCRIPT);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("keeps the known-gap framing while the workflow lacks failure machinery", () => {
    // Claim 1: the gap is real on disk. The workflow has no failure
    // alert, no issues: write anywhere, and no issue-creation step. If
    // this assertion fails, the spec landed: flip the runbook's
    // "Known gap" section to record the landed state in the same
    // change.
    expect(workflow).not.toMatch(/if:\s*failure\(\)/);
    expect(workflow).not.toMatch(/issues:\s*write/);
    expect(workflow).not.toMatch(/createIssue|issues\/create|gh issue create/);
    expect(workflow).toContain("permissions: read-all");
    expect(runbook).toMatch(/## Known gap/);
    expect(runbook).toMatch(/no `if: failure\(\)`\s*step/);
    expect(runbook).toMatch(/\*\*no failure signal of its own\*\*/);
  });

  it("anchors the gap to the finding and names the third-member class", () => {
    // The runbook cites its own tracker and the two prior members of
    // the no-failure-signal class, so a reader can find the pattern.
    expect(runbook).toContain("#8087");
    expect(runbook).toContain("#7738");
    expect(runbook).toContain("#7760");
  });

  it("pins the workflow's cron to the runbook's scope (a schedule change updates both)", () => {
    // Claim 2a: the Scope section states the weekly Monday 04:30 UTC
    // cadence and the workflow_dispatch arm. The cron string and the
    // prose must move together.
    expect(workflow).toContain('"30 4 * * 1"');
    expect(workflow).toMatch(/workflow_dispatch:/);
    expect(runbook).toContain("'30 4 * * 1'");
    expect(runbook).toMatch(/Monday 04:30 UTC/);
    expect(runbook).toMatch(/workflow_dispatch/);
  });

  it("pins the checked-count claim to the script's mirror table", () => {
    // Claim 2b: the runbook states the 27-page surface and the
    // healthy `checked: 27` shape. The count is derived from the
    // MIRROR_TABLE export, never hand-trusted, so a page count change
    // fails here in the same change.
    const tableMatch = script.match(
      /export const MIRROR_TABLE = \[([\s\S]*?)\n\];/
    );
    expect(
      tableMatch,
      "the MIRROR_TABLE export was not found - check the script's export shape"
    ).toBeTruthy();
    const rows = tableMatch![1].match(/\{\s*page:/g) ?? [];
    // The command-reference block builds its rows with .map(name => ({...})),
    // so count the array literals feeding it plus the literal objects.
    const cmdList = script.match(/"app-logs",[\s\S]*?"label",/);
    const cmdCount = cmdList ? cmdList[0].match(/"/g)!.length / 2 - 1 : 0;
    const expected = rows.length + cmdCount;
    expect(runbook).toContain(`checked: 27`);
    expect(
      expected,
      "the script's MIRROR_TABLE row count drifted from the runbook's 27-page claim - update the runbook (and this test) in the same change"
    ).toBe(27);
  });

  it("pins the network-dependency claim to the script's upstream base", () => {
    // Claim 2c: the runbook's ERROR class is about the raw CDN fetch.
    // The URL the runbook names must stay the URL the script fetches.
    expect(script).toContain(
      '"https://raw.githubusercontent.com/kubestellar/kubestellar-mcp/main"'
    );
    expect(runbook).toContain("raw.githubusercontent.com");
    expect(runbook).toMatch(/cannot fetch/);
    expect(runbook).toMatch(/went blind/);
  });

  it("names the documented per-page rewrites the refresh procedure re-applies", () => {
    // Claim 2d: the Recovery section names both rewrite constants; a
    // rename of either fails here in the same change.
    expect(script).toContain("HOMEBREW_LINK_REWRITES");
    expect(script).toContain("TOOL_SCHEMA_SPAN_REWRITES");
    expect(runbook).toContain("HOMEBREW_LINK_REWRITES");
    expect(runbook).toContain("TOOL_SCHEMA_SPAN_REWRITES");
  });

  it("names the manual detection command and the json arm's split", () => {
    // Claim 3a: the manual steps point at the gh run list command, the
    // by-hand script invocation, and the --json arm whose
    // drifted/errors arrays distinguish drift from blindness.
    expect(runbook).toMatch(
      /gh run list --repo kubestellar\/docs --workflow check-mcp-mirror-drift\.yml/
    );
    expect(runbook).toContain("node scripts/check-mcp-mirror-drift.mjs --json");
    expect(runbook).toMatch(/"drifted"/);
    expect(runbook).toMatch(/"errors"/);
    expect(runbook).toMatch(/checked: 27/);
  });

  it("names the MDX code-span precedent for MDX-hostile upstream forms", () => {
    // Claim 3b: the refresh procedure's one non-obvious trap is the
    // #7763 class (a bare angle-bracket placeholder failing the MDX
    // compile sweep), which PR #8085 hit and fixed. The precedent and
    // the class's issue number stay cited.
    expect(runbook).toContain("#7763");
    expect(runbook).toContain("#8085");
    expect(runbook).toMatch(/code span/);
  });

  it("records the push constraint for the alert-job half", () => {
    expect(runbook).toContain("ISSUES_PRS_MERGE");
    expect(runbook).toMatch(
      /`contributor`\s*\n?\s*the `contributor` tier|contributor` tier/
    );
    expect(runbook).toMatch(/cannot push/);
  });

  it("has a README index row stating the headline fact", () => {
    // Claim 3c: the runbooks/README.md index row exists and keeps the
    // facts an operator skims for: the gate is red without filing any
    // issue, and the expected state at write time is red.
    expect(index).toMatch(
      /\[`mcp-mirror-drift-gate\.md`\]\(mcp-mirror-drift-gate\.md\)/
    );
    const row = index
      .split("\n")
      .find(l => l.includes("mcp-mirror-drift-gate.md"));
    expect(row).toBeTruthy();
    expect(row!).toContain("no `if: failure()` step");
    expect(row!).toMatch(/already red|red on main|expected state today is red/);
  });

  it("keeps the root README and ROADMAP catalog copies in sync with the new runbook", () => {
    // The readme-operational-readiness-drift and
    // roadmap-current-state-counts-drift suites force the row and the
    // count; this pins the ROADMAP count wording too so the three
    // copies cannot drift apart in a single PR that touches only one.
    expect(read(ROOT_README)).toContain(
      "](./runbooks/mcp-mirror-drift-gate.md)"
    );
    expect(read(ROADMAP)).toMatch(/29 operational runbooks/);
  });
});
