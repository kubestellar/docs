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
 *   1. The runbook's resolution framing matches the on-disk state of
 *      the five threat-detection-enabled lock files, in both
 *      directions. Option A (the gh-aw v1.4.8 recompile) has landed, so
 *      the locks record compiler v1.4.8, pin the compiler-emitted setup
 *      SHA, and call the new detection contract
 *      (`prepare_detection_inputs.sh` with an isolated activation
 *      directory, no `install_threat_detect_binary.sh` call) - and the
 *      runbook must present the break as fixed (the "fix that landed"
 *      framing). A future dependabot bump that moves the pin off the
 *      compiler-emitted SHA fails this case and forces the runbook's
 *      exposure list and framing to flip back in the same change.
 *   2. The unaffected claim stays anchored to the manifest facts: the
 *      Link Checker and agentics-maintenance workflows pin the same
 *      action but call neither script (threat detection disabled), and
 *      every affected lock's metadata records the recompiled compiler
 *      v1.4.8. The pair's pin moved to the v1.4.8 compiler-emitted SHA
 *      in #7983, so either pin satisfies the claim - what must not
 *      drift is that the pair pins a known action SHA and calls
 *      neither detection script.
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
const RUNBOOK = join(REPO_ROOT, "runbooks", "gh-aw-setup-contract-drift.md");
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

  it("the runbook's resolution framing matches the on-disk lock state", () => {
    // Claim 1: the runbook records exactly the state the five
    // threat-detection-enabled lock files are in. Option A (the gh-aw
    // v1.4.8 recompile) landed first, and the 2026-12-22 v1.5.0
    // dependabot wave (#8158) then moved the pins again without a
    // recompile, so every lock still records compiler v1.4.8 and still
    // calls the new detection contract's scripts while pinning the
    // v1.5.0 setup SHA. A future dependabot bump that moves the pin
    // off a known SHA fails this case and forces the runbook's framing
    // to flip in the same change.
    let recompiled = true;
    for (const lock of AFFECTED_LOCKS) {
      const content = read(join(WORKFLOWS_DIR, lock));
      const pinsV150 = content.includes(
        "uses: github/gh-aw-actions/setup@6d77ef24e7a61c131f257a3ce1b03d7cca24e34b"
      );
      const pinsV148 = content.includes(
        "uses: github/gh-aw-actions/setup@77d9990c6365a3aec005be071518ac236abafce5"
      );
      const pinsV146 = content.includes(
        "uses: github/gh-aw-actions/setup@a2b1229fe98b05bde43bbab67d4985650da08514 # v1.4.6"
      );
      expect(
        pinsV150 || pinsV148 || pinsV146,
        `${lock} pins none of the v1.5.0 wave SHA, the v1.4.8 compiler-emitted SHA, or the v1.4.6 bump SHA - a different pin landed; update this test and the runbook in the same change`
      ).toBe(true);
      if (pinsV146) recompiled = false;
      if (recompiled) {
        // The new contract: prepare_detection_inputs.sh with the
        // isolated activation directory, and no
        // install_threat_detect_binary.sh call at all.
        expect(
          content,
          `${lock} should call prepare_detection_inputs.sh with the isolated activation directory`
        ).toContain(
          'bash "${RUNNER_TEMP}/gh-aw/actions/prepare_detection_inputs.sh" "${RUNNER_TEMP}/gh-aw-detection-activation" "/tmp/gh-aw"'
        );
        expect(
          content,
          `${lock} should no longer call install_threat_detect_binary.sh`
        ).not.toContain("install_threat_detect_binary.sh");
      }
    }
    if (!recompiled) {
      // Break still live on disk: the runbook must present it that way.
      expect(runbook).toMatch(/## The fix in flight/);
      expect(runbook).toContain("#7831");
      expect(runbook).toMatch(/not yet merged/);
    } else {
      // Both fixes landed: the runbook must present the resolved state.
      expect(runbook).toMatch(/## The fix that landed/);
      expect(runbook).toContain("v1.4.8");
    }
    // Either way the Option A recompile stays named, and the v1.5.0
    // wave (the second firing of the class, the pin every lock now
    // carries) has its own recorded section naming both wave PRs.
    expect(runbook).toMatch(/Option A/);
    expect(runbook).toMatch(/## The 2026-12-22 v1\.5\.0 wave/);
    expect(runbook).toContain("#8158");
    expect(runbook).toContain("#8157");
    expect(runbook).toContain("#8173");
  });

  it("the unaffected claim matches the manifest facts", () => {
    // Claim 2: the two unaffected workflows pin the same action but
    // call neither script, and every affected lock's metadata records
    // the recompiled compiler v1.4.8. The pair's pin moved from the
    // v1.4.6 bump SHA to the v1.4.8 compiler-emitted SHA in #7983
    // (the same dependabot line that touched them in #7798), then to
    // the v1.5.0 wave SHA in #8158, so this accepts any of the three -
    // the same dual-accept shape Claim 1 uses - and the runbook
    // records whichever state is on disk.
    for (const file of UNAFFECTED_FILES) {
      const content = read(join(WORKFLOWS_DIR, file));
      const pinsV150 = content.includes(
        "github/gh-aw-actions/setup@6d77ef24e7a61c131f257a3ce1b03d7cca24e34b"
      );
      const pinsV148 = content.includes(
        "github/gh-aw-actions/setup@77d9990c6365a3aec005be071518ac236abafce5"
      );
      const pinsV146 = content.includes(
        "github/gh-aw-actions/setup@a2b1229fe98b05bde43bbab67d4985650da08514"
      );
      expect(
        pinsV150 || pinsV148 || pinsV146,
        `${file} pins none of the v1.5.0 wave SHA, the v1.4.8 compiler-emitted SHA, or the v1.4.6 bump SHA - a different pin landed; update this test and the runbook in the same change`
      ).toBe(true);
      expect(content).not.toContain("prepare_threat_detection_files.sh");
      expect(content).not.toContain("install_threat_detect_binary.sh");
    }
    for (const lock of AFFECTED_LOCKS) {
      const content = read(join(WORKFLOWS_DIR, lock));
      expect(content).toContain('"compiler_version":"v1.4.8"');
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
    expect(runbook).toContain("b907753c079ddd7d6829a0d8c24e02e818b4b45f");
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
      .find(l => l.includes("gh-aw-setup-contract-drift.md"));
    expect(row).toBeTruthy();
    expect(row!).toContain("detection");
    expect(row!).toContain("#7829");
  });
});
