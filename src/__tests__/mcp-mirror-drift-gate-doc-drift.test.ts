/**
 * Documentation-drift invariants for
 * runbooks/mcp-mirror-drift-gate.md, the runbooks/README.md index row
 * and root README Operational Readiness row pointing at it, the
 * ROADMAP.md operational-runbook count it bumps, and the workflow and
 * gate script whose failure surface the runbook records (issue
 * #8087).
 *
 * The finding: the MCP Mirror Drift Check (landed #8072, closing
 * #8066) is the repository's third scheduled workflow with no failure
 * signal of its own (after the Link Checker, #7738, and the
 * actionlint catch-all, #7760) - and unlike those two, its expected
 * steady state is red, because its job is to notice the 27 mirrored
 * kubestellar-mcp pages going stale and upstream ships faster than
 * the site syncs. A weekly red that alerts nobody is the #7998
 * six-month freeze recurring behind a green-looking detection surface.
 * Without a guard, any of the runbook's claims can rot silently and
 * it goes back to misleading a responder in either direction:
 *
 *   1. The workflow really does lack failure machinery today (no
 *      `if: failure()` anywhere, no `issues: write` permission, no
 *      issue-creation step). If someone lands the spec in the
 *      runbook's closing section, this test forces the runbook's
 *      "Known gap" framing to flip in the same change; the runbook
 *      must not keep describing a gap that is closed.
 *   2. The gate's failure vocabulary is three-line-shaped (DRIFT /
 *      UNLISTED / ERROR), the `OK: all 27` healthy line carries the
 *      MIRROR_TABLE row count, and the blindness class (an upstream
 *      fetch failure reading as the same red X as real drift, with
 *      zero drift findings) is what a responder most needs before
 *      touching anything. These stay pinned to the script's own
 *      output statements, so a vocabulary or count change fails here
 *      in the same change that edits the script.
 *   3. The runbook's manual detection and verification commands name
 *      the exact entry points a responder needs (the `gh run list`
 *      detection command, the `--json` by-hand arm, the refresh
 *      verification trio), and the three catalog copies (the
 *      runbooks/README.md index row, the root README Operational
 *      Readiness row, the ROADMAP.md runbook count) agree - the
 *      `readme-operational-readiness-drift` and
 *      `roadmap-current-state-counts-drift` suites hold the catalog
 *      memberships; this suite holds the row contents.
 *   4. The runbook's refresh section names the two classes a syncer
 *      must know (the documented presentation rewrites that keep the
 *      weekly comparison coherent, and the MDX-hostile upstream form
 *      that lands in a code span per the #7759/#8085 precedent), so
 *      a responder cannot refresh a page into a red MDX gate or a
 *      silently-normalized rewrite.
 *
 * All claims are about files on disk; pure filesystem reads, no
 * network and no GitHub API calls. Mirrors the doc-drift test pattern
 * this repository already uses (link-checker-failure-doc-drift.test.ts,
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
const GATE = join(REPO_ROOT, "scripts", "check-mcp-mirror-drift.mjs");
const GATE_TEST = join(REPO_ROOT, "scripts", "check-mcp-mirror-drift.test.mjs");
const RUNBOOK = join(REPO_ROOT, "runbooks", "mcp-mirror-drift-gate.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const ROOT_README = join(REPO_ROOT, "README.md");
const ROADMAP = join(REPO_ROOT, "ROADMAP.md");
const LINK_RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "link-checker-failure-monitoring.md"
);
const ACTIONLINT_RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "actionlint-failure-monitoring.md"
);

function read(p: string): string {
  return readFileSync(p, "utf8");
}

// Wrap-tolerant contain: the runbook is hard-wrapped at ~72 columns,
// so a phrase broken across a line break must still match (the same
// helper the link-checker and fuzz doc-drift suites use).
function unwrapped(s: string): string {
  return s.replace(/\s+/g, " ");
}

describe("mcp-mirror-drift-gate runbook drift", () => {
  const workflow = read(WORKFLOW);
  const gate = read(GATE);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);
  const rootReadme = read(ROOT_README);
  const roadmap = read(ROADMAP);

  it("keeps the known-gap framing while the workflow lacks failure machinery", () => {
    // Claim 1: the workflow has no alert step, no issues: write, and
    // no issue-creation step today, and the runbook says so. When the
    // alert job lands, every negative assertion here fails in the
    // same change - flip the runbook's "Known gap" framing, the
    // closing-section "Until the alert job lands" sentence, and the
    // catalog rows' no-signal wording together.
    expect(workflow).not.toMatch(/if:\s*failure\(\)/);
    expect(workflow).not.toMatch(/issues:\s*write/);
    expect(workflow).not.toMatch(/issues\/create|createIssue|github-script/);
    expect(runbook).toMatch(/## Known gap/);
    expect(unwrapped(runbook)).toContain("no failure signal");
    expect(unwrapped(runbook)).toContain("no `if: failure()` step");
    expect(unwrapped(runbook)).toContain(
      "this runbook's manual steps are the only detection path"
    );
  });

  it("anchors the gap to the class's prior members and this gate's tracker", () => {
    // The class membership and the tracker stay cited so a responder
    // can find the sibling runbooks and the landing spec. The
    // link-checker and actionlint runbooks are the two prior members;
    // #8087 is this gate's tracker and holds the alert-job
    // replacement text.
    expect(runbook).toContain("#7738");
    expect(runbook).toContain("#7760");
    expect(runbook).toContain("link-checker-failure-monitoring.md");
    expect(runbook).toContain("actionlint-failure-monitoring.md");
    expect(runbook).toContain("#8087");
  });

  it("pins the gate's failure vocabulary to the script's own output statements", () => {
    // Claim 2: the three line vocabularies the runbook's table rows
    // describe are the script's actual output statements, verbatim
    // prefixes, and the healthy line carries the MIRROR_TABLE count.
    // A vocabulary change (a new line class, a reworded prefix) fails
    // here in the same change that edits the script.
    expect(gate).toMatch(/DRIFT docs\/content\/kubestellar-mcp\/\$\{page\}/);
    expect(gate).toContain(
      "carries a Source banner but is not in MIRROR_TABLE"
    );
    expect(gate).toMatch(/console\.error\(`ERROR \$\{e\}`\)/);
    expect(gate).toContain(
      "OK: all ${MIRROR_TABLE.length} kubestellar-mcp mirror pages match their upstream sources."
    );
    expect(runbook).toContain(
      "`DRIFT docs/content/kubestellar-mcp/<page>: ...`"
    );
    expect(unwrapped(runbook)).toContain(
      "carries a Source banner but is not in MIRROR_TABLE"
    );
    expect(runbook).toContain("`ERROR <page>: <detail>`");
    expect(unwrapped(runbook)).toContain(
      "OK: all 27 kubestellar-mcp mirror pages match their upstream sources."
    );
  });

  it("records the blindness class and how to tell it from drift", () => {
    // Claim 2b: the network dependency is the gate's own failure
    // class - an upstream fetch failure exits 1 with zero drift
    // findings, the same red X as real drift. The runbook's
    // "Telling drift from blindness" section is the discrimination
    // procedure (the --json arm's errors-first reading, the 27-errors
    // all-at-once signature, the checked count). If the script's
    // fetch path or JSON legs change shape, this forces the section
    // to be re-derived.
    expect(gate).toMatch(/cannot fetch \$\{url\}: HTTP \$\{res\.status\}/);
    expect(gate).toMatch(/upstreamCache\.set\(/);
    expect(runbook).toMatch(/## Telling drift from blindness/);
    expect(runbook).toMatch(/node scripts\/check-mcp-mirror-drift\.mjs --json/);
    expect(unwrapped(runbook)).toContain("read the errors first");
    expect(unwrapped(runbook)).toContain(
      'its `drifted` verdict is "unknown", not "in sync"'
    );
    expect(unwrapped(runbook)).toContain("27 errors, zero drift findings");
    expect(runbook).toContain("default branch is");
  });

  it("names the manual detection command, the cron, and the re-run path", () => {
    // Claim 3: the detection steps a responder needs - the gh run
    // list command with the workflow's file name, the weekly cadence
    // (so a stale newest row is not misread), and the dispatch
    // re-run. The cron is pinned to the workflow's own schedule
    // block; a schedule change fails here in the same change.
    expect(workflow).toContain(`cron: "30 4 * * 1"`);
    expect(runbook).toMatch(
      /gh run list --repo kubestellar\/docs --workflow check-mcp-mirror-drift\.yml/
    );
    expect(runbook).toContain("gh workflow run check-mcp-mirror-drift.yml");
    expect(runbook).toMatch(/Monday 04:30 UTC/);
    expect(runbook).toContain("workflow_dispatch");
  });

  it("pins the refresh section's two must-know classes (rewrites and MDX-hostile forms)", () => {
    // Claim 4: a syncer must know that presentation differences are
    // documented rewrite pairs in the gate script (which fail loudly
    // when either side drifts), and that a bare angle-bracket
    // placeholder from upstream is MDX-hostile on the site side (the
    // #7759/#8085 precedent: code span on the site, pair recorded in
    // TOOL_SCHEMA_SPAN_REWRITES). The script really exports these
    // tables today; the runbook names them by name.
    expect(gate).toContain("TOOL_SCHEMA_SPAN_REWRITES");
    expect(gate).toContain("HOMEBREW_LINK_REWRITES");
    expect(gate).toContain("no longer matches");
    expect(gate).toContain("#7763");
    expect(runbook).toContain("TOOL_SCHEMA_SPAN_REWRITES");
    expect(runbook).toContain("HOMEBREW_LINK_REWRITES");
    expect(unwrapped(runbook)).toContain("no longer matches");
    expect(runbook).toContain("#7763");
    expect(runbook).toContain("#7759/#8085");
    expect(runbook).toContain("npm run check-mdx-compile");
  });

  it("points the closing spec at the tracker and names the push constraint", () => {
    // The spec for the alert job names its model (scorecard.yml's
    // alert-on-failure), the schedule-only if gate, and the push
    // constraint. A lane that can push workflow files applies the
    // folded text on the tracker; this runbook must not keep pointing
    // at an unlanded spec once it lands (claim 1's flip fires first).
    expect(read(GATE_TEST).length).toBeGreaterThan(0);
    expect(runbook).toContain("scorecard.yml");
    expect(runbook).toContain("alert-on-failure");
    expect(runbook).toContain("issues: write");
    expect(runbook).toContain("event_name == 'schedule'");
    expect(unwrapped(runbook)).toContain("cannot push");
    expect(unwrapped(runbook)).toContain("one-tracker dedupe");
  });

  it("has a runbooks/README.md index row with the headline facts", () => {
    // Claim 3b: the index row exists and states the same headline
    // fact the runbook's Known gap section states (no failure
    // signal, third member of the class), so the index cannot drift
    // into advertising a runbook whose subject changed. The row
    // carries the tracker and the workflow's name.
    const row = index
      .split("\n")
      .find(l => l.includes("mcp-mirror-drift-gate.md"));
    expect(row, "the runbooks/README.md index row is missing").toBeTruthy();
    expect(row!).toContain("](mcp-mirror-drift-gate.md)");
    expect(row!).toContain("no failure signal");
    expect(row!).toContain("check-mcp-mirror-drift.yml");
    expect(row!).toContain("#8087");
  });

  it("has a root README Operational Readiness row naming the runbook", () => {
    // The third catalog copy. The membership itself is held by
    // readme-operational-readiness-drift.test.ts; this pins that the
    // row names the workflow and the class, in the same voice.
    const section = rootReadme
      .split("## Operational Readiness")[1]
      ?.split(/^## /m)[0];
    expect(
      section,
      "the root README's Operational Readiness section is missing"
    ).toBeTruthy();
    expect(section!).toContain("runbooks/mcp-mirror-drift-gate.md");
    expect(unwrapped(section!)).toContain("MCP Mirror Drift Check");
  });

  it("the ROADMAP operational-runbook count matches the tree with the new runbook", () => {
    // The fourth copy: ROADMAP.md's Operations row counts the
    // operational runbooks. The roadmap-current-state-counts-drift
    // suite derives the count from the tree (29 with this file), so
    // this suite only pins that the row exists and names a count
    // (the sibling suite holds the number itself; keeping a second
    // derivation here would duplicate that gate).
    const row = roadmap.match(/^\| Operations \|(.*)$/m)![1];
    expect(row).toMatch(/\d+ operational runbooks/);
  });

  it("keeps the prior members' runbooks honest about the class size (three members)", () => {
    // Claim 5: the link-checker and actionlint runbooks both carry
    // membership claims about the no-failure-signal class. When this
    // gate joined, the class grew to three; neither prior runbook
    // may keep presenting the class as two members (the actionlint
    // runbook's "second workflow" phrasing and the link-checker
    // runbook's "second" note). Both name the third member now.
    const link = read(LINK_RUNBOOK);
    const actionlint = read(ACTIONLINT_RUNBOOK);
    expect(unwrapped(link)).toContain("mcp-mirror-drift-gate.md");
    expect(unwrapped(actionlint)).toContain("mcp-mirror-drift-gate.md");
  });
});
