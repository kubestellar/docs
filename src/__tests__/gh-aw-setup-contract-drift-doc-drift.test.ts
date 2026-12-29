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

// Wrap-tolerant contain: the runbook is hard-wrapped, so a phrase
// broken across a line break must still match (the link-checker and
// typo suites carry the same helper for the same reason).
function unwrapped(s: string): string {
  return s.replace(/\s+/g, " ");
}

describe("gh-aw-setup-contract-drift runbook drift", () => {
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("the runbook's resolution framing matches the on-disk lock state", () => {
    // Claim 1: the runbook records exactly the state the five
    // threat-detection-enabled lock files are in. Option A (the gh-aw
    // v1.4.8 recompile) has landed, so every lock records compiler
    // v1.4.8, pins a setup SHA the registry carries (the
    // compiler-emitted v1.4.8 SHA before the Dec-22 dependabot wave,
    // the v1.5.0 bump SHA #8158 moved it to, then the v1.5.6 bump SHA
    // the #8268 superseding PR moved it to since), and calls the new
    // detection contract's scripts. A future dependabot bump that moves
    // the pin onto an unregistered SHA fails this case and forces the
    // runbook's framing to flip back in the same change.
    let recompiled = true;
    for (const lock of AFFECTED_LOCKS) {
      const content = read(join(WORKFLOWS_DIR, lock));
      const pinsV148 =
        content.includes(
          "uses: github/gh-aw-actions/setup@77d9990c6365a3aec005be071518ac236abafce5"
        );
      const pinsV150 =
        content.includes(
          "uses: github/gh-aw-actions/setup@6d77ef24e7a61c131f257a3ce1b03d7cca24e34b"
        );
      const pinsV156 =
        content.includes(
          "uses: github/gh-aw-actions/setup@29b01478ccbdb65ea27177feaa565e847ff2c698"
        );
      const pinsV146 =
        content.includes(
          "uses: github/gh-aw-actions/setup@a2b1229fe98b05bde43bbab67d4985650da08514 # v1.4.6"
        );
      expect(
        pinsV148 || pinsV150 || pinsV156 || pinsV146,
        `${lock} pins neither the v1.4.8 compiler-emitted SHA, the v1.5.0 wave SHA, the v1.5.6 bump SHA, nor the v1.4.6 bump SHA - a different pin landed; update this test and the runbook in the same change`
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
    // Either way the Option A recompile stays named.
    expect(runbook).toMatch(/Option A/);
  });

  it("the unaffected claim matches the manifest facts", () => {
    // Claim 2: the two unaffected workflows pin the same action but
    // call neither script, and every affected lock's metadata records
    // the recompiled compiler v1.4.8. The pair's pin moved from the
    // v1.4.6 bump SHA to the v1.4.8 compiler-emitted SHA in #7983,
    // then to the v1.5.0 wave SHA in #8158 (the same dependabot line
    // that touched the locks), then to the v1.5.6 bump SHA in the
    // #8268 superseding PR, so this accepts any registered pin -
    // the same multi-accept shape Claim 1 uses - and the runbook
    // records whichever state is on disk.
    for (const file of UNAFFECTED_FILES) {
      const content = read(join(WORKFLOWS_DIR, file));
      const pinsV148 = content.includes(
        "github/gh-aw-actions/setup@77d9990c6365a3aec005be071518ac236abafce5"
      );
      const pinsV150 = content.includes(
        "github/gh-aw-actions/setup@6d77ef24e7a61c131f257a3ce1b03d7cca24e34b"
      );
      const pinsV156 = content.includes(
        "github/gh-aw-actions/setup@29b01478ccbdb65ea27177feaa565e847ff2c698"
      );
      const pinsV146 = content.includes(
        "github/gh-aw-actions/setup@a2b1229fe98b05bde43bbab67d4985650da08514"
      );
      expect(
        pinsV148 || pinsV150 || pinsV156 || pinsV146,
        `${file} pins neither the v1.4.8 compiler-emitted SHA, the v1.5.0 wave SHA, the v1.5.6 bump SHA, nor the v1.4.6 bump SHA - a different pin landed; update this test and the runbook in the same change`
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

  it("records the answered v1.5.0 urgency question (the Dec-23 first live run)", () => {
    // Claim 5: the second-firing section's open urgency question
    // ("the next 06:04Z nightly is the first live test under the
    // v1.5.0 pin") was answered by the Dec-23 06:04Z nightly run
    // 51262108103: every job resolved the wave SHA, the detection job
    // stayed green, and the run's red is the standing exit-78 provider
    // class. The runbook must not keep presenting the question as
    // open - a reader would conclude the v1.5.0 pin is still unproven
    // and re-escalate a closed question. The anchors are the run id,
    // the green-detection statement, and the provider-class framing
    // that keeps the failure attributed to the engine, not the pin.
    expect(runbook).toContain("51262108103");
    expect(runbook).toContain("answered green");
    // The question-as-open phrasing must be gone from the present
    // tense: the historical framing keeps it only inside the quoted
    // parenthetical of what the section originally left open.
    expect(runbook).not.toMatch(
      /no scheduled run of any bumped workflow has executed under the\s+v1\.5\.0 pin yet\.\*\*/
    );
    expect(runbook).toMatch(/first live test/);
    expect(runbook).toMatch(/detection.*concluded \*\*success\*\*|concluded \*\*success\*\*/s);
    // The failure attribution stays engine-side: exit 78 with the
    // provider class, twin-run framing including the Dec-22 pre-wave
    // run, so a responder does not chase the pin for the red.
    expect(runbook).toContain("(exit 78)");
    expect(runbook).toContain("50986729359");
    // The pairing rule survives even though the urgency is gone: the
    // next dependabot bump has no live-run proof behind it. (The
    // runbook wraps the phrase across lines, so match whitespace-
    // flexibly.)
    expect(runbook).toMatch(/no\s+live-run proof behind it/);
  });

  it("records the landed reachability half (#8193), not a pending spec", () => {
    // Claim 6: the reachability gap paragraph flipped from "specced
    // for a workflows-capable lane" to the landed state when #8193
    // merged (both vitest.yml filter blocks plus the gate's vitest
    // runner arm and the emptied KNOWN_VIOLATIONS ratchet). The
    // runbook must name the delivering PR and must not keep telling a
    // reader the fix is still waiting on a workflows-capable lane.
    expect(runbook).toContain("#8193");
    expect(runbook).not.toMatch(
      /specced for a workflows-capable lane on\s+\[#8173\]/
    );
    expect(runbook).not.toMatch(
      /it is\s+specced for a workflows-capable lane/
    );
    // The gate half is named with its arms, so a future edit cannot
    // claim the filter landed without the gate that holds it.
    expect(runbook).toContain("VITEST_RUNNER_RE");
    expect(runbook).toContain("KNOWN_VIOLATIONS");
    expect(runbook).toContain("#8186");
  });

  it("records the answered v1.5.6 live-run question (the Dec-29 first scheduled runs) and the classification change they carried", () => {
    // Claim 5's v1.5.6 twin: the third-wave section shipped saying
    // "no scheduled run of any bumped workflow has executed under the
    // v1.5.6 pin yet", so the pairing rule was live again. The
    // Dec-29 nightly pair answered it: both runs executed under the
    // v1.5.6 SHA (proof of execution, not of a green scan - both were
    // red on the standing engine-side outage). The runbook must not
    // keep presenting the v1.5.6 pin as unexecuted, and it must
    // record the first observed behavior change the bump carried:
    // the collector now classifies the typo checker's exit-78
    // provider_unavailable failure as `agent_startup_failure` where
    // v1.5.0 classified it `driver_crash`, which split the standing
    // outage issue in two (the dedupe keys on the classification).
    // Without this arm the section can rot back to "no live-run
    // proof" exactly the way the v1.5.0 section did before its
    // Dec-23 answer was pinned.
    expect(runbook).toContain("52461364273");
    expect(runbook).toContain("52462490437");
    expect(unwrapped(runbook)).toContain(
      "The first scheduled runs under the v1.5.6 pin have now answered"
    );
    expect(unwrapped(runbook)).toContain(
      "proof of execution, not of a green scan"
    );
    expect(unwrapped(runbook)).toContain("`agent_startup_failure`");
    expect(unwrapped(runbook)).toContain("`driver_crash`");
    expect(unwrapped(runbook)).toContain("#8253 + #8279");
    // The stale no-run-yet phrasing must be gone from the present
    // tense for the v1.5.6 wave (the v1.5.0 historical parenthetical
    // keeps its quoted copy, which names v1.5.0, not v1.5.6).
    expect(runbook).not.toMatch(
      /no scheduled run of any bumped workflow has executed under the\s+v1\.5\.6 pin yet/
    );
    // And the observation-point lesson stays stated, so the next
    // bump's first run is read for its failure metadata too.
    expect(unwrapped(runbook)).toContain(
      "the first scheduled run after a bump is the observation point for the failure metadata too"
    );
  });
});
