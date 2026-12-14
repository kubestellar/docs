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

  it("workflow source declares the widened policy (#7964 python)", () => {
    // Claim 1 (flipped with the workflow half landing 2026-12-14): the
    // declared policy is now `network.allowed` with the defaults
    // baseline plus the python ecosystem - the state the runbook's
    // "The declared policy" section describes. If this assertion
    // fails, the policy was narrowed or re-widened: flip the runbook's
    // declared-policy section in the same change (the runbook must not
    // document a registry the workflow blocks, or a blackout it no
    // longer carries).
    expect(typoMd).toMatch(/^network:$/m);
    expect(typoMd).toMatch(/^ {2}allowed:$/m);
    expect(typoMd).toMatch(/^ {4}- defaults$/m);
    expect(typoMd).toMatch(/^ {4}- python # codespell/m);
    // The other two ecosystems stay absent (the least-privilege
    // ruling: one spell-checker, not a choice of three). Either one
    // appearing means a future widening the runbook must record.
    expect(typoMd).not.toMatch(/^ {4}- (node|rust) #/m);
    // And the compiled lock bakes the widened allowlist: the lock's
    // firewall config and GH_AW_ALLOWED_DOMAINS lines carry the python
    // registry hosts on top of the Ubuntu/CA/JSON-schema hosts. If a
    // recompile narrows the policy back, the registry hosts vanish
    // here and this fails - flip the runbook with the recompile.
    expect(lock).toContain("archive.ubuntu.com");
    expect(lock).toMatch(/pypi\.org/);
    expect(lock).toMatch(/pythonhosted\.org/);
    expect(lock).not.toMatch(/registry\.npmjs\.org/);
    expect(lock).not.toMatch(/crates\.io/);
    expect(lock).toMatch(/GH_AW_ALLOWED_DOMAINS:[^\n]*pypi\.org/);
  });

  it("runbook documents the widened state, not a stale blackout", () => {
    // Claim 2 (flipped with the workflow half): the runbook's framing
    // matches the declared policy. The widened policy is named with
    // the exact YAML, the python-only ruling is stated, and the node
    // and rust absences are explicit. If the policy changes again,
    // claim 1 above fails first; this assertion then forces the
    // runbook to be re-flipped rather than kept half-true.
    expect(runbook).toContain("```yaml");
    expect(runbook).toContain("- python # codespell");
    expect(unwrapped(runbook)).toContain(
      "least-privilege reading favors one ecosystem"
    );
    // The widened-state record: both halves are described as landed,
    // so a reader knows the nightly run installs codespell now.
    expect(unwrapped(runbook)).toContain("widened to the python ecosystem");
    // The historical evidence stays recorded (the runs, the SNI guard,
    // the misdiagnosis), anchored in the evidence section.
    expect(runbook).toContain("gh aw compile");
    expect(runbook).toContain("check-aw-lock-drift.mjs");
  });

  it("runbook keeps the measured evidence anchored (the SNI guard)", () => {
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

  it("runbook records the by-hand backstop and the dispatch caveat", () => {
    // Claim 2c: the backstop names the two CLIs, points at
    // _typos.toml as what it is, and states that workflow_dispatch
    // runs the same compiled policy as the nightly (the widened
    // policy applies to dispatches too; nothing per-run widens it).
    expect(runbook).toContain("codespell docs/ content/ --config _typos.toml");
    expect(runbook).toContain("typos --config _typos.toml");
    expect(unwrapped(runbook)).toContain("`crate-ci/typos` configuration file");
    expect(unwrapped(runbook)).toContain(
      "runs under the same compiled policy as the nightly run"
    );
  });

  it("_typos.toml pointer honesty: names its consumer state", () => {
    // Claim 4 (flipped with the workflow half landing python, not
    // rust): the prompt's issue-body template points responders at
    // _typos.toml, and the widened policy still gives it no sandbox
    // consumer - python's codespell cannot read a crate-ci/typos
    // config, so the note keeps its honesty while the runbook says
    // what would flip it (the rust ecosystem giving typos its
    // consumer).
    expect(unwrapped(runbook)).toContain("a file no sandbox-side tool reads");
    expect(runbook).toContain("#1252");
  });

  it("README index row agrees with the runbook's headline", () => {
    // Claim 3 (flipped with the workflow half): the index row cannot
    // drift into contradicting the runbook it points at. It must state
    // the historical green-but-degraded surface (past tense), the
    // landed widened policy, and the #7964 tracker.
    expect(index).toContain("](typo-checker-network-coverage.md)");
    expect(index).toContain("network: defaults");
    expect(index).toContain("TCP_DENIED");
    expect(index).toContain("https://github.com/kubestellar/docs/issues/7964");
    // The row must advertise the landed widened policy (both halves
    // landed) and name the python ecosystem.
    expect(index).toMatch(
      /typo-checker-network-coverage\.md[\s\S]*?Both halves landed 2026-12-14/
    );
    expect(index).toContain("python ecosystem (codespell");
  });
});
