/**
 * Documentation-drift invariants for
 * runbooks/gh-aw-setup-contract-drift.md and the runbooks/README.md
 * index row pointing at it.
 *
 * The runbook records the cross-component contract break a
 * `github/gh-aw-actions/setup` bump inside a compiled `*.lock.yml`
 * produces: compiler-v1.0.1 locks call detection scripts the v1.4.1+
 * setup action no longer ships, so every threat-detection-enabled
 * workflow's `detection` job fails deterministically while the agent
 * scan itself stays green (first measured on run 47999287263, the
 * night after dependabot PR #7798 bumped the pin to v1.4.6). Without a
 * guard, any of these claims can rot silently:
 *
 *   1. The break is real on disk: the five threat-detection-enabled
 *      lock files still pin the v1.4.6 setup action and still call
 *      `prepare_threat_detection_files.sh` with no arguments and
 *      `install_threat_detect_binary.sh`. When the fix lands (recompile
 *      or pin revert), these assertions fail and force the runbook's
 *      exposure list and "Until the fix lands" framing to flip in the
 *      same change.
 *   2. The unaffected claim stays anchored to the manifest facts: the
 *      Link Checker and agentics-maintenance workflows pin the same
 *      action but call neither script (threat detection disabled), and
 *      every affected lock's metadata still records compiler v1.0.1.
 *   3. The measured incident (run 47999287263 failing "Prepare threat
 *      detection files", green predecessor 47761280508, the #7798
 *      origin, the v1.4.0 revert SHA) stays cited, so a future edit
 *      cannot soften the evidence without removing its anchors.
 *   4. The detection guidance keeps its two entry points (the
 *      `detection`-job-only failure shape, and the explicit warning
 *      that scripts/check-aw-lock-drift.mjs stays green for this class
 *      because it verifies hashes, not pins), and the README index row
 *      exists and states the same headline fact.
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
const WORKFLOWS_DIR = join(REPO_ROOT, ".github", "workflows");
const RUNBOOK = join(
  REPO_ROOT,
  "runbooks",
  "gh-aw-setup-contract-drift.md"
);
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

// The five threat-detection-enabled gh-aw lock workflows the runbook
// names, plus the two that share the bumped pin but are unaffected.
const AFFECTED_LOCKS = [
  "typo-checker.lock.yml",
  "maintainer-metrics.lock.yml",
  "technical-doc-writer.lock.yml",
  "daily-team-status.lock.yml",
  "devstats.lock.yml",
] as const;
const UNAFFECTED_FILES = [
  "link-checker.lock.yml",
  "agentics-maintenance.yml",
] as const;

function read(p: string): string {
  return readFileSync(p, "utf8");
}

describe("gh-aw-setup-contract-drift runbook drift", () => {
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("the break is real on disk while the runbook describes it", () => {
    // Claim 1: every affected lock pins the v1.4.6 setup action and
    // calls both scripts the new action no longer ships. If these
    // assertions fail, the fix landed: update the runbook's exposure
    // list and "Until the fix lands" section in the same change.
    for (const lock of AFFECTED_LOCKS) {
      const content = read(join(WORKFLOWS_DIR, lock));
      expect(
        content,
        `${lock} should still pin the v1.4.6 setup action`
      ).toContain(
        "uses: github/gh-aw-actions/setup@a2b1229fe98b05bde43bbab67d4985650da08514 # v1.4.6"
      );
      expect(
        content,
        `${lock} should still call prepare_threat_detection_files.sh with no arguments`
      ).toContain(
        'bash "${RUNNER_TEMP}/gh-aw/actions/prepare_threat_detection_files.sh"'
      );
      expect(
        content,
        `${lock} should still call install_threat_detect_binary.sh`
      ).toContain(
        'bash "${RUNNER_TEMP}/gh-aw/actions/install_threat_detect_binary.sh"'
      );
    }
    // And the runbook must still present this as an open break.
    expect(runbook).toMatch(/## Until the fix lands/);
  });

  it("the unaffected claim matches the manifest facts", () => {
    // Claim 2: the two unaffected workflows pin the same action but
    // call neither script, and every affected lock's metadata still
    // records compiler v1.0.1.
    for (const file of UNAFFECTED_FILES) {
      const content = read(join(WORKFLOWS_DIR, file));
      expect(content).toContain(
        "github/gh-aw-actions/setup@a2b1229fe98b05bde43bbab67d4985650da08514"
      );
      expect(content).not.toContain("prepare_threat_detection_files.sh");
      expect(content).not.toContain("install_threat_detect_binary.sh");
    }
    for (const lock of AFFECTED_LOCKS) {
      const content = read(join(WORKFLOWS_DIR, lock));
      expect(content).toContain('"compiler_version":"v1.0.1"');
    }
    // The runbook names all five affected workflows and the two
    // unaffected ones.
    for (const lock of AFFECTED_LOCKS) {
      expect(runbook).toContain(lock);
    }
    for (const file of UNAFFECTED_FILES) {
      expect(runbook).toContain(file);
    }
  });

  it("anchors the measured incident to the runs and PRs that document it", () => {
    // Claim 3: the evidence stays cited. The red run, the green
    // predecessor, the dependabot origin, and the v1.4.0 revert SHA.
    expect(runbook).toContain("47999287263");
    expect(runbook).toContain("47761280508");
    expect(runbook).toContain("#7798");
    expect(runbook).toContain(
      "b907753c079ddd7d6829a0d8c24e02e818b4b45f"
    );
    // The two signature lines, quoted so a re-measure cannot drift
    // them. The runbook wraps the first across two lines (markdown
    // line length), so match it with a whitespace-flexible regex.
    expect(runbook).toMatch(
      /Expected an isolated\s+activation artifact directory or\s+--no-activation/
    );
    expect(runbook).toContain(
      "install_threat_detect_binary.sh: No such file or directory"
    );
    // The tracker for the fix.
    expect(runbook).toContain(
      "https://github.com/kubestellar/docs/issues/7829"
    );
  });

  it("keeps the detection guidance's entry points and the lock-drift caveat", () => {
    // Claim 4a: the manual steps name the detection-job-only failure
    // shape and the offline checks, including the honest caveat that
    // the lock-drift script stays green for this class (it verifies
    // hashes, not pins) - a reader who runs it and sees green must not
    // conclude the class is ruled out.
    expect(runbook).toContain(
      "gh run list --repo kubestellar/docs --workflow typo-checker.lock.yml"
    );
    expect(runbook).toMatch(/detection.*job/i);
    expect(runbook).toContain("scripts/check-aw-lock-drift.mjs");
    expect(runbook).toMatch(/verifies.*hashes, not pins|stays \*\*green\*\*/);
  });

  it("names the push constraint and the fix options", () => {
    // Claim 4b: both fix paths stay attributed to a maintainer or an
    // ISSUES_PRS_MERGE agent, and the runbook points at the issue that
    // carries their exact replacement text.
    expect(runbook).toContain("ISSUES_PRS_MERGE");
    expect(runbook).toMatch(/cannot push/);
    expect(runbook).toMatch(/Option A/);
    expect(runbook).toMatch(/Option B/);
  });

  it("has a README index row stating the headline fact", () => {
    // Claim 4c: the index row cannot drift into advertising a runbook
    // whose subject changed. It must keep the two facts an operator
    // skims for: the detection-job failure shape and the #7829 tracker.
    expect(index).toMatch(
      /\[`gh-aw-setup-contract-drift\.md`\]\(gh-aw-setup-contract-drift\.md\)/
    );
    const row = index
      .split("\n")
      .find((l) => l.includes("gh-aw-setup-contract-drift.md"));
    expect(row).toBeTruthy();
    expect(row!).toContain("detection");
    expect(row!).toContain("#7829");
  });
});
