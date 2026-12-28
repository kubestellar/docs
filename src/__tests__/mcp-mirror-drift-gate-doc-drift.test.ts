/**
 * Documentation-drift invariants for
 * runbooks/mcp-mirror-drift-gate.md, the runbooks/README.md index row
 * pointing at it, the root README.md Operational Readiness row, the
 * .github/workflows/check-mcp-mirror-drift.yml alert job the runbook
 * describes (issue #8087, the #7738/#7760 class's third member), and
 * the MIRROR_DRIFT_SUMMARY record the gate emits (the telemetry-lane
 * record finding; before it the gate's newest scheduled run,
 * 50729203200 on 2026-12-21, printed exactly one stdout line - the
 * free-text "OK: all 27 ... match" - while every sibling gate in this
 * repository already left a bounded record).
 *
 * The gate itself landed in #8072 (closing #8066) with no failure
 * signal: no `if: failure()` step, `permissions: read-all` at both
 * levels, no issue-creation step, and no runbook. This suite pins
 * the landed signal half so neither half can silently revert:
 *
 *   1. The workflow really does carry the alert machinery today (an
 *      `alert-on-failure` job gated on
 *      `failure() && github.event_name == 'schedule'`, job-level
 *      `issues: write`, the `[mcp-mirror-drift-failure]` tracker tag,
 *      and the label-scoped dedupe comment). If someone removes the
 *      job, this test forces the runbook's "Known gap (closed)"
 *      framing to flip back in the same change; the runbook must not
 *      keep describing a landed signal as closed after it is gone.
 *   2. The top-level permissions stay `read-all` - the issue-writing
 *      grant must remain job-scoped, never workflow-wide - and the
 *      comparison job carries no step the alert could mask.
 *   3. The runbook's failure vocabulary (DRIFT vs ERROR vs UNLISTED,
 *      the `--json` arm's `drifted`/`errors`/`checked` shape), the
 *      cron, and the 27-page checked count stay anchored to the
 *      script and workflow that implement them.
 *   4. The catalog rows exist: the runbooks/README.md index row and
 *      the root README.md Operational Readiness row cannot drift
 *      into advertising a runbook whose subject changed.
 *   5. The run record really is emitted by the script on every exit
 *      path (the MIRROR_DRIFT_SUMMARY line built from the tested
 *      builders in scripts/lib/mirror-drift-summary.mjs; the
 *      emission placed ahead of process.exit on the red branch and
 *      after the OK line on the green one). If the emission is ever
 *      removed, this test forces the runbook's "The run record"
 *      section to flip back to a no-record framing in the same
 *      change; the runbook must not keep advertising a record the
 *      gate no longer leaves behind. The record's closed status
 *      vocabulary and leg table stay anchored to the builder module,
 *      and the unit suite the runbook's verification section names
 *      must exist.
 *
 * All claims are about files on disk; pure filesystem reads, no
 * network and no GitHub API calls. Mirrors the doc-drift test
 * pattern this repository already uses
 * (actionlint-failure-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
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
const RECORD_BUILDERS = join(
  REPO_ROOT,
  "scripts",
  "lib",
  "mirror-drift-summary.mjs"
);
const RECORD_SUITE = join(
  REPO_ROOT,
  "scripts",
  "lib",
  "mirror-drift-summary.test.mjs"
);
const RUNBOOK = join(REPO_ROOT, "runbooks", "mcp-mirror-drift-gate.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");
const ROOT_README = join(REPO_ROOT, "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("mcp-mirror-drift-gate runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const script = read(SCRIPT);

  it("keeps the alert job landed and the runbook's gap framing closed", () => {
    // Claim 1: the signal half is real on disk. If these assertions
    // fail, the job was removed or reshaped - flip the runbook's
    // "Known gap (closed)" section back to an open-gap framing in
    // the same change.
    expect(workflow).toMatch(/alert-on-failure:/);
    expect(workflow).toMatch(
      /if: failure\(\) && github\.event_name == 'schedule'/
    );
    expect(workflow).toMatch(/needs: \[check-mcp-mirror-drift\]/);
    expect(workflow).toContain("[mcp-mirror-drift-failure]");
    expect(workflow).toContain("Still failing as of");
    expect(workflow).toMatch(/labels: 'ci-failure'/);
    expect(runbook).toMatch(/## Known gap \(closed\)/);
    expect(runbook).toContain("#8087");
  });

  it("keeps the issue-write grant job-scoped, never workflow-wide", () => {
    // Claim 2: the top-level permissions block stays read-all. The
    // grant must sit at the job level (the scorecard precedent shape
    // the runbook records), so a dispatch or PR-path run never
    // carries an issue-writing token.
    const topLevel = workflow.split(/^jobs:\n/m)[0];
    expect(topLevel).toMatch(/permissions: read-all/);
    expect(topLevel).not.toMatch(/issues:\s*write/);
    const jobsBlock = workflow.split(/^jobs:\n/m).pop()!;
    const alertJob = jobsBlock.split(/^ {2}alert-on-failure:$/m).pop()!;
    expect(alertJob).toMatch(/issues:\s*write/);
    expect(runbook).toMatch(/read-all/);
    expect(runbook).toMatch(/job level/);
  });

  it("anchors the failure vocabulary to the script's real output lines", () => {
    // Claim 3a: DRIFT/UNLISTED/ERROR are the script's literal line
    // prefixes and the --json arm's keys; the runbook must keep
    // teaching exactly those.
    expect(script).toMatch(/DRIFT docs\/content\/kubestellar-mcp\//);
    expect(script).toMatch(/UNLISTED docs\/content\/kubestellar-mcp\//);
    expect(script).toContain("ERROR ");
    expect(script).toContain("checked: MIRROR_TABLE.length");
    for (const word of ["DRIFT", "UNLISTED", "ERROR", "checked=27"]) {
      expect(runbook).toContain(word);
    }
    expect(runbook).toContain('"drifted"');
    expect(runbook).toContain('"errors"');
  });

  it("anchors the cron and the workflow_dispatch re-run claim", () => {
    // Claim 3b: the schedule is Monday 04:30 UTC and the dispatch
    // re-run stays outside the alert's if (the tracker's close
    // evidence), as the runbook's detection and alert sections
    // state.
    expect(workflow).toContain('- cron: "30 4 * * 1"');
    expect(workflow).toMatch(/workflow_dispatch:/);
    expect(runbook).toContain("'30 4 * * 1'");
    expect(runbook).toMatch(/Monday 04:30 UTC/);
    expect(runbook).toMatch(/workflow_dispatch/);
  });

  it("anchors the manual detection command and the re-run command", () => {
    expect(runbook).toMatch(
      /gh run list --repo kubestellar\/docs --workflow check-mcp-mirror-drift\.yml/
    );
    expect(runbook).toContain(
      "gh workflow run check-mcp-mirror-drift.yml --repo kubestellar/docs"
    );
    expect(runbook).toContain("node scripts/check-mcp-mirror-drift.mjs --json");
  });

  it("names the documented rewrites the refresh procedure must preserve", () => {
    // The refresh section tells a responder to keep the site-side
    // presentation forms; the four rewrite tables are the load-bearing
    // ones, named in the script and the runbook alike.
    expect(script).toContain("HOMEBREW_LINK_REWRITES");
    expect(script).toContain("TOOL_SCHEMA_SPAN_REWRITES");
    expect(script).toContain("ARCHITECTURE_LINK_REWRITES");
    expect(script).toContain("K8S_OWNERSHIP_LINK_REWRITES");
    expect(runbook).toContain("HOMEBREW_LINK_REWRITES");
    expect(runbook).toContain("TOOL_SCHEMA_SPAN_REWRITES");
    expect(runbook).toContain("ARCHITECTURE_LINK_REWRITES");
    expect(runbook).toContain("K8S_OWNERSHIP_LINK_REWRITES");
  });

  it("has a runbooks/README.md index row stating the headline fact", () => {
    const index = read(RUNBOOKS_INDEX);
    expect(index).toMatch(
      /\[`mcp-mirror-drift-gate\.md`\]\(mcp-mirror-drift-gate\.md\)/
    );
    const row = index
      .split("\n")
      .find(l => l.includes("mcp-mirror-drift-gate.md"));
    expect(row).toBeTruthy();
    expect(row!).toMatch(/27/);
    expect(row!).toMatch(/DRIFT/);
  });

  it("has a root README.md Operational Readiness row", () => {
    const readme = read(ROOT_README);
    expect(readme).toMatch(
      /\[`runbooks\/mcp-mirror-drift-gate\.md`\]\(\.\/runbooks\/mcp-mirror-drift-gate\.md\)/
    );
  });

  it("prior-member runbooks name the gate as the class's third member", () => {
    // Claim 5: the class's membership is stated on every member's
    // page. The Link Checker (#7738) and actionlint (#7760)
    // runbooks each name the other two members; when this gate's
    // alert job landed (the signal half this suite pins), each
    // prior-member runbook gained the same note: the mcp-mirror
    // drift gate was the class's third member but left it when its
    // own alert-on-failure job landed. If the alert job is ever
    // removed, these runbook notes and this test must flip back in
    // the same change (the mirror direction of claim 1).
    const priorMembers = [
      "runbooks/link-checker-failure-monitoring.md",
      "runbooks/actionlint-failure-monitoring.md",
    ];
    const priorRunbookLinkNames = [
      "[`link-checker-failure-monitoring.md`](link-checker-failure-monitoring.md)",
      "[`actionlint-failure-monitoring.md`](actionlint-failure-monitoring.md)",
    ];
    for (const path of priorMembers) {
      const priorRunbook = read(join(REPO_ROOT, path));
      // Direction 1: the note names this gate and links its runbook.
      expect(priorRunbook).toContain("MCP Mirror Drift Check");
      expect(priorRunbook).toContain(
        "[`mcp-mirror-drift-gate.md`](mcp-mirror-drift-gate.md)"
      );
      // Direction 2: the note states the landed alert, so it must
      // flip back if the alert job ever goes away (claim 1's guard).
      expect(priorRunbook).toMatch(/alert-on-failure/);
      expect(priorRunbook).toContain("[mcp-mirror-drift-failure]");
      // The note's distinctive phrase: the gate left the no-signal
      // class when its alert job landed. If claim 1 ever flips back
      // (alert job removed), this phrase stops being true and the
      // note must be rewritten in the same change.
      expect(priorRunbook).toContain("left the class");
    }
    // Direction 3 (the mirror direction): the gate's own runbook
    // names both prior members, so the class's membership is stated
    // on every member's page.
    expect(priorRunbookLinkNames.every(l => runbook.includes(l))).toBe(true);
  });

  it("the script really emits the MIRROR_DRIFT_SUMMARY record the runbook advertises", () => {
    // Claim 5: the emission is present and wired to the tested
    // builder module, on BOTH exit paths. If any of these fail, the
    // record was removed or unwired: flip the runbook's "The run
    // record" section back to a no-record framing in the same change
    // (the runbook must not keep advertising a record the gate no
    // longer leaves behind).
    expect(script).toContain("emitMirrorDriftObservability");
    expect(script).toContain("MIRROR_DRIFT_SUMMARY ");
    expect(script).toMatch(
      /import \{ emitMirrorDriftObservability \} from "\.\/lib\/mirror-drift-summary\.mjs"/
    );
    // The red branch emits BEFORE process.exit (record-first: a
    // failing run still leaves its record behind) and the green
    // branch emits after the OK line (both orders are after the
    // vocabulary lines, which stay the human-readable detail).
    const emitAt = script.indexOf("emitMirrorDriftObservability(");
    const exitAt = script.indexOf("process.exit(1)");
    expect(emitAt, "the red-branch emission is missing").toBeGreaterThan(-1);
    expect(exitAt, "the red-branch exit is missing").toBeGreaterThan(-1);
    expect(
      emitAt,
      "the red-branch record must be emitted before process.exit - a record emitted only on the green path vanishes on every failing run"
    ).toBeLessThan(exitAt);
    // There are exactly two emission sites (red and green branches).
    const emissionCount =
      script.split("emitMirrorDriftObservability(").length - 1;
    expect(
      emissionCount,
      "expected one red-branch and one green-branch emission"
    ).toBe(2);
    // The builder module and its unit suite exist and export the
    // closed vocabulary the runbook's leg table names.
    expect(
      existsSync(RECORD_BUILDERS),
      "mirror-drift-summary.mjs is missing"
    ).toBe(true);
    expect(
      existsSync(RECORD_SUITE),
      "the runbook's named unit suite is missing"
    ).toBe(true);
    const builders = read(RECORD_BUILDERS);
    expect(builders).toContain("export const MIRROR_DRIFT_STATUSES");
    expect(builders).toContain("export function buildSummaryRecord");
    expect(builders).toContain("export function renderSummaryMarkdown");
    expect(builders).toContain("export function emitMirrorDriftObservability");
  });

  it("the run record section and its leg table stay anchored to the builder module", () => {
    // Claim 5b: the runbook's record section names the record line,
    // the closed status vocabulary (exactly the four values the
    // builder module declares), the leg table's legs, and the unit
    // suite that pins them - so a vocabulary edit cannot leave the
    // documented how-to-read stale, and a removed emission forces
    // the section to flip (claim 5's guard).
    expect(runbook).toMatch(/## The run record/);
    expect(runbook).toContain("MIRROR_DRIFT_SUMMARY");
    const builders = read(RECORD_BUILDERS);
    const m = builders.match(/MIRROR_DRIFT_STATUSES = \[([\s\S]*?)\]/);
    expect(m, "the builder module's status vocabulary is missing").toBeTruthy();
    const vocabValues = (m![1].match(/"([a-z_]+)"/g) ?? []).map(s =>
      s.slice(1, -1)
    );
    expect(vocabValues).toEqual(["in_sync", "drift", "blind", "unlisted"]);
    for (const word of vocabValues) {
      expect(
        runbook,
        `the run record section must name status=${word}`
      ).toContain(word);
    }
    for (const leg of ["checked", "drifted", "errors", "unlisted"]) {
      expect(runbook, `the leg table must name the ${leg} leg`).toContain(
        `\`${leg}\``
      );
    }
    expect(runbook).toContain("mirror-drift-summary.test.mjs");
    expect(runbook).toContain("grep MIRROR_DRIFT_SUMMARY");
  });

  it("the catalog rows name the run record", () => {
    // Claim 5c: the runbooks/README.md index row and the root
    // README.md Operational Readiness row state the record's
    // existence, so the catalogs cannot drift into advertising a
    // runbook whose subject changed back.
    const index = read(RUNBOOKS_INDEX);
    const row = index
      .split("\n")
      .find(l => l.includes("mcp-mirror-drift-gate.md"));
    expect(row).toBeTruthy();
    expect(row!).toContain("MIRROR_DRIFT_SUMMARY");
    const readme = read(ROOT_README);
    const bullet = readme
      .split("\n")
      .slice(
        readme
          .split("\n")
          .findIndex(l => l.includes("mcp-mirror-drift-gate.md"))
      )
      .slice(0, 8)
      .join("\n");
    expect(bullet).toContain("MIRROR_DRIFT_SUMMARY");
  });
});
