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
 *      names what that file is (crate-ci/typos configuration) and
 *      which state its consumer is in. The `python`-ecosystem widening
 *      unblocked the PyPI-published `typos` wheel (the original guard
 *      here anticipated only a `rust`-ecosystem flip and missed that
 *      path), so since the Dec 16 run (49731604068) the file HAS a
 *      sandbox-side consumer; the runbook's consumer note must state
 *      the landed state, and any future ecosystem change (adding
 *      node/rust, or narrowing python back out) must re-derive the
 *      consumer claim in the same change, whichever ecosystem it
 *      touches.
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

  it("the workflow source really declares the widened policy the runbook documents (the #7964 landed state)", () => {
    // Claim 1: the declared policy is the `network.allowed` list with
    // the `python` ecosystem - the state the runbook's "The declared
    // policy" section describes after the workflow half of #7964
    // landed. If this assertion fails, the policy was narrowed back or
    // widened again: flip the runbook's declared-policy and
    // by-hand-backstop sections in the same change (the runbook must
    // not keep documenting a registry state the workflow no longer
    // carries, in either direction).
    expect(typoMd).toMatch(/^network:$/m);
    expect(typoMd).toMatch(/^ {2}allowed:$/m);
    expect(typoMd).toMatch(/^ {4}- defaults$/m);
    expect(typoMd).toMatch(
      /^ {4}- python # codespell \(pypi\.org, files\.pythonhosted\.org\)$/m
    );
    // The other known ecosystem identifiers stay absent: `node` (cspell)
    // and `rust` (typos) were named as alternatives and not taken. If
    // one is added later, the runbook's declared-policy section must
    // flip in the same change.
    expect(typoMd).not.toMatch(/^ {4}- (node|rust) /m);
    // And the compiled lock bakes the widened allowlist: the lock's
    // firewall config and GH_AW_ALLOWED_DOMAINS lines carry the python
    // registry hosts (the 12-domain python ecosystem merge, sorted into
    // both lists). If the lock is recompiled to a different policy,
    // these fail - flip the runbook with the recompile.
    expect(lock).toContain("archive.ubuntu.com");
    expect(lock).toMatch(/allowDomains[^}]*pypi\.org/);
    expect(lock).toMatch(/allowDomains[^}]*files\.pythonhosted\.org/);
    expect(lock).toMatch(/GH_AW_ALLOWED_DOMAINS:[^\n]*pypi\.org/);
    // The other ecosystems' registries stay out: only python was added.
    expect(lock).not.toMatch(/allowDomains[^}]*registry\.npmjs\.org/);
    expect(lock).not.toMatch(/allowDomains[^}]*crates\.io/);
    expect(lock).not.toMatch(
      /GH_AW_ALLOWED_DOMAINS:[^\n]*registry\.npmjs\.org/
    );
    // The info leg records the declared ecosystems for run readers.
    expect(lock).toContain(
      'GH_AW_INFO_ALLOWED_DOMAINS: \'["defaults","python"]\''
    );
  });

  it("runbook documents the widened state, not a blackout the workflow no longer has", () => {
    // Claim 2: the runbook's framing matches the declared policy. The
    // policy is named with the exact YAML, what defaults alone allowed
    // is stated as the history, and the python-ecosystem widening is
    // explicit. If the policy is narrowed or widened again, claim 1
    // above fails first; this assertion then forces the runbook to be
    // re-flipped rather than kept half-true.
    expect(runbook).toContain("```yaml");
    expect(runbook).toContain("network:");
    expect(runbook).toContain("    - defaults");
    expect(runbook).toContain("    - python # codespell");
    expect(unwrapped(runbook)).toContain(
      "no package registry of any ecosystem was"
    );
    expect(unwrapped(runbook)).toContain("least-privilege default, not a bug");
    // The landed-state record keeps the compile discipline named so a
    // future frontmatter edit knows the lock recompile rides with it.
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

  it("runbook records the engine-side outage as its own class, distinct from the registry blackout (issue #8227)", () => {
    // Claim 5: the runbook's detection steps were written for a
    // started agent whose installs fail. The Dec-19-onward outage is
    // the other failure mode - the run dies exit-78 before any agent
    // session starts, so there is no agent log to read - and without
    // this record a responder reading only this runbook during the
    // outage found detection steps that assume the workflow runs.
    // The outage section must stay, anchored to its runs and its
    // discriminator, and the registry-only scope framing must not
    // come back as the whole story.
    expect(runbook).toContain("#8227");
    expect(runbook).toContain("Engine-side outage");
    expect(runbook).toContain("exit code");
    // The outage record's dated writing matches the link-checker
    // sibling's (the shared-boundary rule the pointer below states).
    expect(runbook).toContain("**2027-01-01 writing: CLOSED at");
    expect(runbook).toContain("night 14**");
    expect(runbook).toContain("thirteen consecutive red nights");
    expect(unwrapped(runbook)).toContain(
      "Model routing failed (provider_unavailable)"
    );
    // The discriminator a responder triages on.
    expect(unwrapped(runbook)).toContain(
      "the discriminator is the first error line"
    );
    expect(unwrapped(runbook)).toContain("wait, and read the sibling nightly");
    // Every night's run id stays named (the per-run evidence).
    expect(runbook).toContain("50452217715");
    expect(runbook).toContain("50589105223");
    expect(runbook).toContain("50740235537");
    expect(runbook).toContain("50986729359");
    expect(runbook).toContain("51262108103");
    expect(runbook).toContain("51523204995");
    expect(runbook).toContain("51736555240");
    expect(runbook).toContain("51906702485");
    expect(runbook).toContain("52066421467");
    expect(runbook).toContain("52236642282");
    expect(runbook).toContain("52461364273");
    expect(runbook).toContain("52691640118");
    expect(runbook).toContain("52913027174");
    // Night 14 (Jan 1) is the recovery: the first green run since
    // Dec 18 and a full real scan, named by its run id.
    expect(runbook).toContain("53098215335");
    expect(unwrapped(runbook)).toContain("ended the outage");
    // The stale open-shape count must not come back.
    expect(runbook).not.toContain("twelve consecutive nights");
    // Night 9 was the #7738 edit 1's first firing on this workflow:
    // the issue it filed is named (the prediction is now a record).
    expect(runbook).toContain("#8253");
    // Night 10 was the flag's first recurrence here: the record states
    // the observed comment-on-the-same-issue behavior.
    expect(runbook).toContain("Occurrences: 2");
    // Night 11 split the recurrence on this workflow: the v1.5.6
    // setup bump renamed the failure classification, the dedupe
    // opened #8279 beside #8253. The record states the split, the
    // classification rename that caused it, and that both issues
    // stay open.
    expect(runbook).toContain("#8279");
    expect(runbook).toContain("#8275");
    expect(unwrapped(runbook)).toContain(
      "classifies the same exit-78 `provider_unavailable` failure as `agent_startup_failure`"
    );
    // Night 12 (Dec 30) recurred on the renamed classification's own
    // issue (#8279, Occurrences: 2), confirming the version-split
    // shape is stable; the sibling nightly's own night-12 tracker
    // split (the self-alert class) is named as the sibling's, not
    // this workflow's.
    expect(runbook).toContain("#8293");
    expect(unwrapped(runbook)).toContain(
      "recurred on the renamed classification"
    );
    expect(unwrapped(runbook)).toContain(
      "this workflow's lock carries no self-alert step"
    );
    // The last-green boundary and the engine-wide sibling evidence.
    expect(runbook).toContain("50237014395");
    expect(runbook).toContain("#8121");
    // The scope section must keep naming the outage surface so the
    // index-level reader is routed to it.
    expect(unwrapped(runbook)).toContain(
      "Engine-side outage (Dec 19 onward): runs red before the agent starts"
    );
    // The pre-outage scope framing (degraded-coverage only) must not
    // come back as the runbook's whole subject.
    expect(unwrapped(runbook)).not.toMatch(
      /This runbook covers the workflow's degraded-coverage surface[^.]*\.$/
    );
    // The eight-nights shape must not come back: the record moves
    // with the sibling's shared night count.
    expect(runbook).not.toContain("eight consecutive nights completed");
    // Nor the night-9 shape: nine nights was the Dec-27 writing's
    // count, superseded by the Dec-28 movement.
    expect(runbook).not.toContain("nine consecutive nights completed");
    // Nor the night-10 shape: ten nights was the Dec-28 writing's
    // count, superseded by the Dec-29 movement.
    expect(runbook).not.toContain("ten consecutive nights completed");
    // Nor the night-11 shape: eleven nights was the Dec-29 writing's
    // count, superseded by the Dec-30 movement.
    expect(runbook).not.toContain("eleven consecutive nights completed");
  });

  it("runbook records the by-hand backstop and the dispatch caveat", () => {
    // Claim 2c: the backstop names the two CLIs, points at
    // _typos.toml as what it is, and states that a `workflow_dispatch`
    // run now DOES get the widened policy (the policy is compiled into
    // the lock, so re-dispatching is a valid verification once the
    // workflow half has landed).
    expect(runbook).toContain("codespell docs/ content/ --config _typos.toml");
    expect(runbook).toContain("typos --config _typos.toml");
    expect(unwrapped(runbook)).toContain("`crate-ci/typos` configuration file");
    expect(unwrapped(runbook)).toContain("A `workflow_dispatch` run");
  });

  it("_typos.toml pointer honesty: the runbook names its consumer state", () => {
    // Claim 4: the prompt's issue-body template points responders at
    // _typos.toml. The landed widening is the `python` ecosystem
    // (codespell via pip), and it turned out to unblock the `typos`
    // CLI too (the crate ships a PyPI wheel), so the file HAS a
    // sandbox-side consumer since the Dec 16 run (49731604068) ran
    // `typos --format brief --config _typos.toml` over the corpus;
    // the runbook keeps recording that landed state so a responder
    // who edits the file knows it changes the nightly scan. The
    // original guard here anticipated only the `rust`-ecosystem flip
    // condition and missed this one; the lesson is recorded in the
    // test comment below.
    expect(unwrapped(runbook)).toContain(
      "gained one when the `python` ecosystem entry unblocked"
    );
    expect(runbook).toContain("typos --format brief --config");
    expect(runbook).toContain("49731604068");
    expect(unwrapped(runbook)).not.toContain(
      "a file no sandbox-side tool reads"
    );
    // The historical anchor stays: the file dates from the workflow's
    // birth in #1252, named wherever its consumer history is told.
    expect(runbook).toContain("#1252");
    // ANY future ecosystem decision (adding node/rust, or narrowing
    // python back out) must re-check this consumer claim in the same
    // change, regardless of which ecosystem it touches: the consumer
    // follows whichever registry can install the CLI, not the one the
    // change was named for. The declared-policy suite (claim 1) fails
    // first on the ecosystem edit; this assertion then forces the
    // consumer note to be re-derived rather than kept half-true.
  });

  it("the outage section defers its continuation clock to the link-checker runbook's shared record (issue #8236)", () => {
    // The typo half's outage record shares the boundary run pair and
    // the night count with the link-checker half, so it must not
    // invent a second clock: the continuation contract (the
    // dated-writing freshness bound) lives in the sibling runbook's
    // measured-record section, and this runbook's section must say
    // so, keeping both records moving in one change. The sibling
    // suite enforces the freshness bound itself; this arm enforces
    // the deferral, so the two records can never disagree about
    // which writing date they carry.
    const outage = runbook.slice(runbook.indexOf("## Engine-side outage"));
    expect(outage).toContain("continuation contract");
    expect(outage).toContain("in one change");
    expect(outage).toContain("Nothing here invents a second clock");
    // And the deferral is to the sibling runbook, named.
    expect(outage).toContain("measured-record section");
  });

  it("README index row agrees with the runbook's headline", () => {
    // Claim 3: the index row cannot drift into contradicting the
    // runbook it points at. It must state the green-but-degraded
    // history, the landed declared policy, and the #7964 tracker.
    expect(index).toContain("](typo-checker-network-coverage.md)");
    expect(index).toContain("network.allowed");
    expect(index).toContain("TCP_DENIED");
    expect(index).toContain("https://github.com/kubestellar/docs/issues/7964");
    // The row must not advertise the registry blackout as current
    // while the source declares the widened policy.
    expect(index).not.toMatch(
      /typo-checker-network-coverage\.md[^|]*declares `network: defaults`/
    );
    // The row must also speak in the outcome voice the runbook's
    // closing section speaks in (claim 4's resolved state, the
    // third-copy half): the prediction that the first post-widening
    // run would install codespell resolved true on Dec 15 (run
    // 49476365618) and Dec 16 (run 49731604068, `typos 1.53.0` with
    // `_typos.toml`), and the row is the on-call quick-lookup copy
    // of that fact. The original claim-3 anticipated only the
    // policy direction (blackout-as-current) and missed the
    // runtime-outcome direction: the row survived PR #8035's
    // runbook flip carrying the open-prediction phrasing "codespell
    // installs should succeed" under this suite's green checkmark.
    // The row now moves with EVERY runtime-state flip of the
    // runbook, not only policy flips - the #8034 lesson applied to
    // the third copy.
    expect(unwrapped(index)).toContain(
      "the post-widening runs install real spell-checkers"
    );
    expect(index).toContain("49476365618");
    expect(index).toContain("49731604068");
    // Both directions, like claim 4: the open-prediction voice is
    // gone from the row while the outcome is recorded.
    expect(unwrapped(index)).not.toContain("codespell installs should succeed");
  });
});
