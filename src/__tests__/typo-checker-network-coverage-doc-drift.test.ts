/**
 * Documentation-drift invariants for
 * runbooks/typo-checker-network-coverage.md and the runbooks/README.md
 * index row pointing at it - the doc half of the typo-checker network
 * finding (issue #7964).
 *
 * The finding: `.github/workflows/typo-checker.md` declares
 * `network: defaults`, and gh-aw's documented `defaults` baseline
 * allows no package registry of any ecosystem, so the nightly agent's
 * codespell/cspell/typos-cli installs fail every night by design. The
 * runs stay green (the agent improvises a fallback scan), the
 * limitation lived only in ephemeral run output (a closed tracker's
 * scan note, a run-log noop message), and nothing forced the runbook
 * and the workflow source to agree on the declared policy. Without a
 * guard, either side can rot silently, in either direction:
 *
 *   1. The workflow source really does declare the restricted policy
 *      today (`network: defaults`, no `allowed:` list). If the
 *      workflow half of #7964 lands (`network.allowed` with a package
 *      ecosystem entry), this test forces the runbook's "The declared
 *      policy" section to flip in the same change; the runbook must
 *      not keep documenting a registry blackout the workflow no
 *      longer carries.
 *   2. The runbook describes the blackout state - the declared policy,
 *      what `defaults` allows, the measured evidence, the misdiagnosis
 *      ("TLS interception" is the firewall), the runtime cost, and the
 *      by-hand backstop - and no longer relies on the ephemeral scan
 *      notes to carry the fact. If someone re-widens the workflow
 *      without flipping the runbook, or narrows a widened one back,
 *      the same assertions fail until the two agree again.
 *   3. The README index row agrees with the runbook's headline (green
 *      runs with a weaker scan, `network: defaults`, the #7964
 *      tracker), so the index cannot drift into advertising a runbook
 *      whose subject changed.
 *   4. The `_typos.toml` pointer honesty: the prompt's issue-body
 *      template points responders at `_typos.toml`, and the runbook
 *      names what that file is (crate-ci/typos configuration) and that
 *      no sandbox-side tool reads it while the registry blackout
 *      stands. If the workflow half lands with the `rust` ecosystem
 *      (the `typos` CLI), the runbook's consumer note must flip in the
 *      same change.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls. Mirrors the doc-drift test pattern this
 * repository already uses (link-checker-failure-doc-drift.test.ts,
 * fuzz-mdx-failure-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const TYPO_MD = join(REPO_ROOT, ".github", "workflows", "typo-checker.md");
const TYPO_LOCK = join(
  REPO_ROOT,
  ".github",
  "workflows",
  "typo-checker.lock.yml"
);
const TYPOS_TOML = join(REPO_ROOT, "_typos.toml");
const RUNBOOK = join(REPO_ROOT, "runbooks", "typo-checker-network-coverage.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

// Wrap-tolerant contain: the runbook is hard-wrapped at ~72 columns,
// so a phrase broken across a line break must still match (the
// link-checker and fuzz suites hit the same wrapping; the joined form
// is what every claim below greps).
function unwrapped(s: string): string {
  return s.replace(/\s+/g, " ");
}

describe("typo-checker-network-coverage runbook drift", () => {
  const typoMd = read(TYPO_MD);
  const lock = read(TYPO_LOCK);
  const typosToml = read(TYPOS_TOML);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("exists alongside the workflow files it documents", () => {
    expect(typoMd).toContain("Typo Checker");
    expect(lock).toContain('name: "Typo Checker"');
    expect(typosToml).toContain("KubeStellar");
  });

  it("the workflow source really declares the restricted policy the runbook documents (the #7964 blackout state)", () => {
    // Claim 1: the declared policy is `network: defaults` with no
    // `allowed:` list - the state the runbook's "The declared policy"
    // section describes. If this assertion fails, the workflow half of
    // #7964 landed: flip the runbook's declared-policy and
    // by-hand-backstop sections to the widened state in the same
    // change (the runbook must not keep documenting a registry
    // blackout the workflow no longer carries).
    expect(typoMd).toMatch(/^network: defaults$/m);
    // No ecosystem allowlist has been added to the source yet. The
    // known ecosystem identifiers a fix would add; any of them means
    // the fix landed and the runbook must flip.
    expect(typoMd).not.toMatch(/^ {2}- (python|node|rust)$/m);
    // And the compiled lock still bakes the defaults-only allowlist:
    // the lock's firewall config and GH_AW_ALLOWED_DOMAINS lines carry
    // the Ubuntu/CA/JSON-schema hosts and no registry host. If a
    // recompile lands the widened policy, the registry hosts appear
    // here and this fails - flip the runbook with the recompile.
    expect(lock).toContain("archive.ubuntu.com");
    expect(lock).not.toMatch(/allowDomains[^}]*pypi\.org/);
    expect(lock).not.toMatch(/allowDomains[^}]*registry\.npmjs\.org/);
    expect(lock).not.toMatch(/allowDomains[^}]*crates\.io/);
    expect(lock).not.toMatch(/GH_AW_ALLOWED_DOMAINS:[^\n]*pypi\.org/);
  });

  it("runbook documents the blackout state, not a registry the workflow has", () => {
    // Claim 2: the runbook's framing matches the declared policy. The
    // policy is named with the exact YAML, what defaults allows is
    // stated, and the registry absence is explicit. If the workflow
    // half lands, claim 1 above fails first; this assertion then
    // forces the runbook to be re-flipped rather than kept half-true.
    expect(runbook).toContain("```yaml");
    expect(runbook).toContain("network: defaults");
    expect(unwrapped(runbook)).toContain(
      "No package registry of any ecosystem is"
    );
    expect(unwrapped(runbook)).toContain("least-privilege default, not a bug");
    // The workflow-half spec stays recorded so a workflows-capable
    // lane can apply it mechanically (the park shape this repository
    // already uses for its unwired halves).
    expect(runbook).toContain("network:");
    expect(runbook).toContain("- python # codespell");
    expect(runbook).toContain("gh aw compile");
    expect(runbook).toContain("check-aw-lock-drift.mjs");
  });

  it("runbook keeps the measured evidence anchored (four runs, the SNI guard, the misdiagnosis)", () => {
    // Claim 2b: the evidence record stays anchored to the runs and
    // issues that produced it, so a future edit cannot soften the
    // finding into a vague "installs may fail" note. The named runs
    // and the two misdiagnosis sentences are the substance a
    // responder needs when a scan note says "TLS interception".
    expect(runbook).toContain("48484653328");
    expect(runbook).toContain("48725640623");
    expect(runbook).toContain("48939705659");
    expect(runbook).toContain("49224660787");
    expect(runbook).toContain("awf-sni-guard.invalid");
    expect(runbook).toContain("25 of 25 registry CONNECTs denied");
    expect(runbook).toContain("a misdiagnosis");
    expect(runbook).toContain("#7899");
    expect(runbook).toContain("#7924");
  });

  it("runbook records the by-hand backstop and the no-red-dispatch caveat", () => {
    // Claim 2c: the backstop names the two CLIs, points at
    // _typos.toml as what it is, and warns that workflow_dispatch
    // does NOT widen the policy (a responder's natural first move
    // would be to re-dispatch and wait for the same failure).
    expect(runbook).toContain("codespell docs/ content/ --config _typos.toml");
    expect(runbook).toContain("typos --config _typos.toml");
    expect(unwrapped(runbook)).toContain("`crate-ci/typos` configuration file");
    expect(unwrapped(runbook)).toContain("does NOT get registry access");
  });

  it("_typos.toml pointer honesty: the runbook names its consumer state", () => {
    // Claim 4: the prompt's issue-body template points responders at
    // _typos.toml, and while the blackout stands no sandbox-side tool
    // reads it. The runbook records that fact, so a responder who
    // edits the file knows it changes nothing until the workflow half
    // lands. If the `rust`-ecosystem variant lands, this note flips
    // with the runbook (the file gains its consumer).
    expect(unwrapped(runbook)).toContain("a file no sandbox-side tool reads");
    expect(runbook).toContain("#1252");
  });

  it("README index row agrees with the runbook's headline", () => {
    // Claim 3: the index row cannot drift into contradicting the
    // runbook it points at. It must state the green-but-degraded
    // surface, the declared policy, and the #7964 tracker.
    expect(index).toContain("](typo-checker-network-coverage.md)");
    expect(index).toContain("network: defaults");
    expect(index).toContain("TCP_DENIED");
    expect(index).toContain("https://github.com/kubestellar/docs/issues/7964");
    // The row must not advertise the workflow half as landed while
    // the source still declares defaults.
    expect(index).not.toMatch(
      /typo-checker-network-coverage\.md[^|]*network\.allowed with a landed/
    );
  });
});
