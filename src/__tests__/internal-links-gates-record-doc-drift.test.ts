/**
 * Documentation-drift invariants for
 * runbooks/internal-links-gates-ci-record.md, the runbooks/README.md index
 * row pointing at it, and the gate emissions the runbook documents (issue
 * #8044; issue #8082 added the fifth and sixth gates).
 *
 * The Internal Links job runs six content gates; only its first (the
 * links check) left a stdout record before #8044 - the MDX compile step
 * wrote only a $GITHUB_STEP_SUMMARY table (invisible in the job log and
 * absent from fork runs, which get no Summary tab), and the two twins
 * steps left only free text ("OK: N twin pairs identical."). #8082
 * closed the same gap for the two #8070-wired gates (news-index
 * completeness, nav reachability), whose steps left only free text
 * ("OK: every news article is listed on the index."). Without a
 * guard, either side can rot silently, in either direction:
 *
 *   1. The gates really do emit the records this runbook documents (the
 *      twins gates' CI_OBSERVABILITY lines built from the shared emitter;
 *      the MDX gate's line logged by reportMdxCompileObservability; the
 *      news-index and nav-reachability gates' lines built from the same
 *      shared emitter since #8082). If an emission is ever removed, this
 *      test forces the runbook's framing to flip in the same change; the
 *      runbook must not keep advertising a record the job no longer
 *      leaves behind.
 *   2. The step-summary appends stay best-effort (inside try/catch), so a
 *      read-only $GITHUB_STEP_SUMMARY in a fork run cannot fail a gate.
 *   3. The behavioral suites the runbook's verification section names
 *      exist and pin the emissions, so the runbook cannot point at a
 *      suite that no longer exists.
 *   4. The README index row exists and states the same headline fact
 *      (six CI_OBSERVABILITY lines, one job), so the index cannot drift
 *      into advertising a runbook whose subject changed.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift pattern this repository
 * already uses (dashboard-lint-record-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const NEWS_TWINS = join(REPO_ROOT, "scripts", "check-news-twins.mjs");
const CONTENT_TWINS = join(REPO_ROOT, "scripts", "check-content-twins.mjs");
const NEWS_INDEX = join(REPO_ROOT, "scripts", "check-news-index.mjs");
const NAV_REACHABILITY = join(
  REPO_ROOT,
  "scripts",
  "check-nav-reachability.mjs"
);
const MDX_HELPERS = join(REPO_ROOT, "scripts", "check-mdx-compile-helpers.ts");
const EMITTER = join(
  REPO_ROOT,
  "scripts",
  "lib",
  "check-gates-observability.mjs"
);
const EMITTER_SUITE = join(
  REPO_ROOT,
  "scripts",
  "lib",
  "check-gates-observability.test.mjs"
);
const MDX_SUITE = join(
  REPO_ROOT,
  "scripts",
  "check-mdx-compile-helpers.test.ts"
);
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "internal-links-gates-ci-record.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("internal-links gates record runbook drift (issue #8044)", () => {
  const newsTwins = read(NEWS_TWINS);
  const contentTwins = read(CONTENT_TWINS);
  const newsIndex = read(NEWS_INDEX);
  const navReachability = read(NAV_REACHABILITY);
  const mdxHelpers = read(MDX_HELPERS);
  const emitter = read(EMITTER);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("the twins gates really emit the records the runbook advertises", () => {
    // Claim 1: both twins mains call the shared emitter on every exit
    // path (the emission precedes the drift branch, so a red run still
    // leaves its record behind). If either call is removed, flip the
    // runbook's "The records" framing in the same change.
    for (const [label, gate] of [
      ["check-news-twins.mjs", newsTwins],
      ["check-content-twins.mjs", contentTwins],
    ] as const) {
      expect(gate, `${label} must import the shared emitter`).toContain(
        "check-gates-observability.mjs"
      );
      expect(
        gate,
        `${label} must call emitTwinsObservability before its drift branch`
      ).toContain("emitTwinsObservability(");
      const emitAt = gate.indexOf("emitTwinsObservability(");
      const failAt = gate.indexOf("if (drifts.length > 0)");
      expect(emitAt, `${label}'s emission is missing`).toBeGreaterThan(-1);
      expect(failAt, `${label}'s drift branch is missing`).toBeGreaterThan(-1);
      expect(
        emitAt,
        `${label}'s record must be emitted before the drift branch - a record emitted only on the green path vanishes on every failing run`
      ).toBeLessThan(failAt);
    }
  });

  it("the fifth and sixth gates really emit the records the runbook advertises (issue #8082)", () => {
    // Claim 1d: the two #8070-wired gates' mains call the shared emitter
    // on every exit path, the same contract the twins gates carry. If
    // either call is removed, flip the runbook's "The records" framing
    // in the same change.
    for (const [label, gate, emitFn] of [
      ["check-news-index.mjs", newsIndex, "emitNewsIndexObservability"],
      [
        "check-nav-reachability.mjs",
        navReachability,
        "emitNavReachabilityObservability",
      ],
    ] as const) {
      expect(gate, `${label} must import the shared emitter`).toContain(
        "check-gates-observability.mjs"
      );
      expect(
        gate,
        `${label} must call ${emitFn} before its fail branch`
      ).toContain(`${emitFn}(`);
      const emitAt = gate.indexOf(`${emitFn}(`);
      const failAt = gate.indexOf("if (unreachable.length > 0)");
      const failAtNews = gate.indexOf("if (unlisted.length > 0)");
      const branchAt = Math.max(failAt, failAtNews);
      expect(emitAt, `${label}'s emission is missing`).toBeGreaterThan(-1);
      expect(branchAt, `${label}'s fail branch is missing`).toBeGreaterThan(-1);
      expect(
        emitAt,
        `${label}'s record must be emitted before the fail branch - a record emitted only on the green path vanishes on every failing run`
      ).toBeLessThan(branchAt);
    }
  });

  it("the mdx gate logs the stdout line the runbook advertises", () => {
    // Claim 1b: the MDX gate's reporter logs the CI_OBSERVABILITY line
    // unconditionally (before the step-summary append), so the line rides
    // the pass and fail paths alike - the Summary-tab table alone was the
    // pre-#8044 gap (invisible in the job log, absent from fork runs).
    const logAt = mdxHelpers.indexOf(
      "CI_OBSERVABILITY check=mdx-compile files="
    );
    expect(
      logAt,
      "reportMdxCompileObservability must log the CI_OBSERVABILITY line"
    ).toBeGreaterThan(-1);
    const summaryAt = mdxHelpers.indexOf("## MDX Compile Sweep");
    expect(summaryAt).toBeGreaterThan(-1);
    expect(
      logAt,
      "the stdout line must be logged before the step-summary append - it is the record, the table is decoration"
    ).toBeLessThan(summaryAt);
  });

  it("the step-summary appends stay best-effort (never a gate)", () => {
    // Claim 2: a failed $GITHUB_STEP_SUMMARY append must not fail the
    // gate (a read-only filesystem in a fork run), the same
    // observability-never-a-gate shape every sibling record carries. The
    // twins gates' append lives in the shared emitter; the MDX gate's in
    // its own reporter.
    expect(
      emitter,
      "the shared emitter's step-summary append must stay inside a try/catch"
    ).toMatch(/try\s*\{[\s\S]*?appendFile[\s\S]*?\}\s*catch/);
    expect(
      mdxHelpers,
      "the MDX reporter's step-summary append must stay inside a try/catch"
    ).toMatch(/try\s*\{[\s\S]*?appendFileSync[\s\S]*?\}\s*catch/);
  });

  it("the runbook documents all six record lines and their legs", () => {
    // Claim 2b: every check name the gates emit has a documented row or
    // example, so a reader grepping one line finds its meaning.
    for (const check of [
      "check=internal-links",
      "check=mdx-compile",
      "check=news-twins",
      "check=content-twins",
      "check=news-index",
      "check=nav-reachability",
    ]) {
      expect(
        runbook,
        `the runbook's example block must carry the ${check} line`
      ).toContain(check);
    }
    for (const leg of [
      "`links_checked`",
      "`files`",
      "`pairs`",
      "`drifts`",
      "`broken`",
      "`articles`",
      "`unlisted`",
      "`allowlist`",
      "`unreachable`",
    ]) {
      expect(runbook, `the leg table must document the ${leg} leg`).toContain(
        leg
      );
    }
    expect(runbook).toContain("#8044");
    expect(runbook).toContain("#8082");
    expect(runbook).toContain("grep CI_OBSERVABILITY");
  });

  it("the behavioral suites the verification section names exist and pin the emissions", () => {
    // Claim 3: the runbook names two suites; removing either fails here,
    // so the verification section cannot point at a suite that no longer
    // exists.
    const emitterSuite = read(EMITTER_SUITE);
    expect(emitterSuite).toContain("CI_OBSERVABILITY");
    expect(emitterSuite).toContain("issue #8044");
    expect(emitterSuite).toContain("issue #8082");
    const mdxSuite = read(MDX_SUITE);
    expect(mdxSuite).toContain("CI_OBSERVABILITY check=mdx-compile");
    expect(runbook).toContain("internal-links-gates-record-doc-drift.test.ts");
    expect(runbook).toContain("check-gates-observability.test.mjs");
  });

  it("the emitter's field discipline stays bounded", () => {
    // Claim 1c: the shared emitter's stdout lines carry only the check
    // name, counts and the status - no pair names, article names or
    // paths (the unbounded classes the runbook's cardinality paragraph
    // names).
    expect(emitter).toContain(
      "CI_OBSERVABILITY check=${check} pairs=${pairs} drifts=${drifts} status=${status}"
    );
    expect(emitter).toContain("emitTwinsObservability");
    expect(emitter).toContain("renderTwinsSummaryMarkdown");
    expect(emitter).toContain(
      "CI_OBSERVABILITY check=news-index articles=${articles} unlisted=${unlisted} status=${status}"
    );
    expect(emitter).toContain("emitNewsIndexObservability");
    expect(emitter).toContain(
      "CI_OBSERVABILITY check=nav-reachability files=${files} allowlist=${allowlist} unreachable=${unreachable} status=${status}"
    );
    expect(emitter).toContain("emitNavReachabilityObservability");
  });

  it("README index row agrees with the runbook's headline", () => {
    // Claim 4: the index row cannot drift into contradicting the runbook
    // it points at. It must state the six-lines headline and cite the
    // issues.
    expect(index).toContain("](internal-links-gates-ci-record.md)");
    const row = index
      .split("\n")
      .find(l => l.includes("internal-links-gates-ci-record.md"));
    expect(
      row,
      "the runbooks index must carry a row for internal-links-gates-ci-record.md"
    ).toBeTruthy();
    expect(row!).toContain("CI_OBSERVABILITY");
    expect(row!).toContain("#8044");
    expect(row!).toContain("#8082");
  });
});
