/**
 * Documentation-drift invariants for the UPDATE_VERSION_SUMMARY record:
 * runbooks/version-branch-rollback.md's "The sync run's structured
 * record" section, the runner that emits the record
 * (scripts/update-version.js), and the builders that shape it
 * (scripts/lib/update-version-summary.cjs).
 *
 * The section makes verifiable claims about files in this repository.
 * Without a guard, any of them can rot silently and the runbook goes
 * back to misleading an on-call reader in either direction:
 *
 *   1. The runner emits the record on EVERY exit path: all five of its
 *      process.exit calls go through the shared emitSummaryAndExit
 *      helper (a bare process.exit would leave that exit path recordless
 *      — the exact gap the record exists to close). If a bare exit
 *      returns, the runbook's "every exit path" wording must be weakened
 *      in the same change.
 *   2. The runner counts every warn-and-continue arm (countWarning
 *      accompanies every console.warn the script can hit on a run that
 *      reaches its main flow) and every config-surface write
 *      (summaryLegs.*Changed), so the record's legs cannot silently
 *      stop being fed. If a warn site loses its counter, the runbook's
 *      `warnings`-leg row and the "partial" action row go stale.
 *   3. The step-summary append is wrapped in try/catch (a failed append
 *      must never fail the script — the runbook's status table and the
 *      sibling summaries' contract both say so).
 *   4. The runbook documents the three status words, the five legs, the
 *      by-hand grep, and the 2026-12-13 benign-partial example; the
 *      builders' closed vocabulary is exactly the three words the
 *      runbook's table rows name.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern of
 * src/__tests__/netlify-freshness-doc-drift.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const RUNNER = join(REPO_ROOT, "scripts", "update-version.js");
const BUILDERS = join(
  REPO_ROOT,
  "scripts",
  "lib",
  "update-version-summary.cjs"
);
const RUNBOOK = join(REPO_ROOT, "runbooks", "version-branch-rollback.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

describe("version-branch-rollback runbook drift (UPDATE_VERSION_SUMMARY)", () => {
  const runner = read(RUNNER);
  const builders = read(BUILDERS);
  const runbook = read(RUNBOOK);

  it("the runner and the builders module both exist and stay wired", () => {
    expect(runner).toContain("require('./lib/update-version-summary.cjs')");
    expect(runner).toContain("emitSummaryAndExit");
    expect(builders).toContain("function buildSummaryRecord");
    expect(builders).toContain("function renderSummaryMarkdown");
  });

  it("every process.exit in the runner goes through the emit helper (no recordless exit path)", () => {
    // Claim 1: strip the helper's own body and the doc comments, then
    // require that no bare process.exit call remains. The helper itself
    // holds the only real one.
    const withoutHelperBody = runner
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    const bareExits = withoutHelperBody.match(/process\.exit\(/g) ?? [];
    expect(bareExits.length).toBe(1);
    // And the record's stdout line is the helper's, emitted before the exit.
    expect(runner).toContain(
      "console.log(`UPDATE_VERSION_SUMMARY ${JSON.stringify(summary)}`)"
    );
    expect(runner).toContain("process.exit(code);");
  });

  it("the runner counts every warn-and-continue arm the runbook's partial row depends on", () => {
    // Claim 2: every console.warn in the runner's reachable flow carries
    // a countWarning() call within its block. The two console.error
    // file-not-found exits each count one too (they emit-then-exit).
    const warnBlocks = runner.match(/console\.warn\([\s\S]*?\);/g) ?? [];
    expect(warnBlocks.length).toBeGreaterThan(0);
    for (const block of warnBlocks) {
      // Find the statement after each warn: the next few lines must
      // contain the counter (the emit-and-exit arms count it inline).
      const idx = runner.indexOf(block);
      const after = runner.slice(idx, idx + block.length + 200);
      expect(after).toContain("countWarning()");
    }
    // The four surface legs are fed by the four write sites.
    expect(runner).toContain("summaryLegs.dataChanged = 1;");
    expect(runner).toContain("summaryLegs.lookupChanged = 1;");
    expect(runner).toContain("summaryLegs.sharedChanged = 1;");
    expect(runner).toContain("summaryLegs.driftPinChanged = 1;");
  });

  it("the step-summary append failure cannot fail the script", () => {
    // Claim 3: the append sits inside try/catch inside the helper.
    expect(runner).toMatch(
      /try\s*\{\s*fs\.appendFileSync\(process\.env\.GITHUB_STEP_SUMMARY/
    );
    expect(runner).toContain("} catch {");
  });

  it("the runbook's status table matches the builders' closed vocabulary and the leg names", () => {
    // Claim 4: three rows, the exact status words, and all five legs.
    for (const status of ["`updated`", "`noop`", "`partial`"]) {
      expect(runbook).toContain(`| ${status} |`);
    }
    expect(builders).toContain('["updated", "noop", "partial"]');
    for (const leg of [
      "`data_changed`",
      "`lookup_changed`",
      "`shared_changed`",
      "`drift_pin_changed`",
      "`warnings`",
    ]) {
      expect(runbook).toContain(leg);
    }
    // The by-hand grep the runbook teaches must match the record's name.
    expect(runbook).toContain('grep "UPDATE_VERSION_SUMMARY"');
  });

  it("the runbook's benign-partial example cites the live run it was measured on", () => {
    // The 2026-12-13 kubestellar-mcp v0.9.27 run (49070716842) is the
    // documented benign partial; the 0.4.1 sync (#7877) is the harmful
    // one. Both citations must stay attached to the section.
    expect(runbook).toContain("49070716842");
    expect(runbook).toContain("#7877");
    expect(runbook).toContain("docs#7880");
  });

  it("the runbooks index still routes version-sync questions at the runbook", () => {
    const index = read(RUNBOOKS_INDEX);
    expect(index).toContain("version-branch-rollback.md");
    expect(index).toContain("sync-console-release-versions.yml");
  });
});
