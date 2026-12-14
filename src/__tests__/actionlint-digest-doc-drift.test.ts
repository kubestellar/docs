/**
 * Documentation-drift invariants for runbooks/actionlint-digest-pin.md
 * and the runbooks/README.md index row pointing at it - the drift pin
 * for the actionlint digest fix that landed in PR #7968 (issue #7966,
 * the docs site of the kubestellar/homebrew-tap#1009 option-A ruling).
 *
 * The fix replaced the `Download actionlint` step's upstream-installer
 * path (curl | tar, no digest check anywhere) with a direct tarball
 * fetch verified through `sha256sum -c` before extraction, and nothing
 * in the repository recorded the new state: the runbook family's
 * actionlint entry (actionlint-failure-monitoring.md) documents the
 * workflow's failure-alerting gap, not its download path, and no test
 * pins the step. Without a guard, either side can rot silently, in
 * either direction:
 *
 *   1. The workflow really does carry the digest-verified fetch today
 *      (the ACTIONLINT_SHA256 env var, the `sha256sum -c -` line
 *      before `tar xzf`, and the installer script fetched but never
 *      executed). If the step is reverted to the upstream installer,
 *      or the digest check is dropped from a version bump, this test
 *      forces the runbook's "The landed state" framing to flip in the
 *      same change; the runbook must not keep advertising a digest pin
 *      the workflow no longer carries.
 *   2. The version and the digest travel together: ACTIONLINT_VERSION
 *      and ACTIONLINT_SHA256 name the same release (the runbook pins
 *      both, and the bump procedure re-derives the digest from the
 *      new release's own checksums file). A bump that moves one
 *      without the other fails here before it can red the weekly
 *      catch-all on a Monday with no failure alert of its own.
 *   3. The runbook's bump procedure and the no-standing-check caveat
 *      stay recorded: a maintainer bumping the version needs the
 *      checksums-file derivation steps in one place, and a reader
 *      must know a NEW unverified release-asset fetch in this
 *      repository is caught only by review (the tap's
 *      check_workflow_download_digests.py gate does not run here).
 *   4. The README index row agrees with the runbook's headline (the
 *      tarball is digest-verified before extraction), so the index
 *      cannot drift into advertising a runbook whose subject changed.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls (the digest value itself is asserted only as
 * the workflow's own literal, never re-derived here). Mirrors the
 * doc-drift test pattern this repository already uses
 * (fuzz-mdx-failure-doc-drift.test.ts,
 * typo-checker-network-coverage-doc-drift.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const WORKFLOW = join(REPO_ROOT, ".github", "workflows", "actionlint.yml");
const RUNBOOK = join(REPO_ROOT, "runbooks", "actionlint-digest-pin.md");
const RUNBOOKS_INDEX = join(REPO_ROOT, "runbooks", "README.md");

function read(p: string): string {
  return readFileSync(p, "utf8");
}

/** The digest-pinned version literal the workflow carries. */
const PINNED_VERSION = "1.7.7";
/** The v1.7.7 linux_amd64 tarball sha256 the workflow pins (from the
 * release's own actionlint_1.7.7_checksums.txt; asserted as the
 * workflow's own literal, never re-derived by this test). */
const PINNED_SHA256 =
  "023070a287cd8cccd71515fedc843f1985bf96c436b7effaecce67290e7e0757";

describe("actionlint digest pin runbook drift", () => {
  const workflow = read(WORKFLOW);
  const runbook = read(RUNBOOK);
  const index = read(RUNBOOKS_INDEX);

  it("exists alongside the workflow step it documents", () => {
    expect(workflow).toContain("Download actionlint");
    expect(workflow).toContain("ACTIONLINT_SHA256");
  });

  it("the workflow really ships the digest-verified fetch the runbook advertises (the #7968 landed state)", () => {
    // Claim 1: the pin is present and in the right order - the digest
    // check must run BEFORE the tarball is extracted, or the bytes
    // have already crossed into the tree the moment the check fails.
    // If any of these fail, the step was reverted or restructured:
    // flip the runbook's "The landed state" section in the same
    // change (the runbook must not keep advertising a pin the
    // workflow no longer carries).
    expect(workflow).toContain(`ACTIONLINT_SHA256: '${PINNED_SHA256}'`);
    const verify = workflow.indexOf("| sha256sum -c -");
    const extract = workflow.indexOf("tar xzf actionlint.tar.gz");
    expect(verify, "the digest check line is missing from the download step").toBeGreaterThan(-1);
    expect(extract, "the tarball extraction line is missing from the download step").toBeGreaterThan(-1);
    expect(
      verify,
      "the sha256sum verification must run before the tarball is extracted - an extraction that precedes its digest check has already run the risk the pin exists to remove"
    ).toBeLessThan(extract);
    // The verified fetch points at the pinned version's release asset.
    expect(workflow).toContain(
      `actionlint_\${ACTIONLINT_VERSION}_linux_amd64.tar.gz`
    );
    // The upstream installer must not be executed: it is fetched (its
    // URL stays pinned to ACTIONLINT_REF) but never run, only deleted.
    expect(workflow).not.toMatch(
      /bash download-actionlint\.bash/
    );
  });

  it("the version and the digest name the same release (a bump must move both)", () => {
    // Claim 2: ACTIONLINT_VERSION and the digest travel together. The
    // digest is only valid for the exact tarball the version names; a
    // version bump that leaves the old digest fails the weekly run on
    // the next Monday with no failure alert of its own, so this pin
    // fails in CI first, at the bump's own PR.
    expect(workflow).toContain(`ACTIONLINT_VERSION: '${PINNED_VERSION}'`);
    expect(workflow).toContain(`# v${PINNED_VERSION}`);
    // The runbook pins the same pair, so its "landed state" block is
    // the one place a bumper copies both from.
    expect(runbook).toContain(PINNED_SHA256);
    expect(runbook).toContain(`ACTIONLINT_VERSION: '${PINNED_VERSION}'`);
  });

  it("runbook documents the landed state, not the pre-#7968 installer path", () => {
    // Claim 1b: the runbook's framing matches the workflow. The
    // digest-verified fetch is named with the exact step shape, the
    // installer's unverified path is stated as the history, and the
    // bump procedure (the checksums-file re-derivation) is recorded.
    // If the step is reverted, claim 1 above fails first; this
    // assertion then forces the runbook to be re-flipped rather than
    // kept half-true.
    expect(runbook).toContain("## The landed state");
    expect(runbook).toContain("| sha256sum -c -");
    expect(runbook).toContain("ACTIONLINT_SHA256");
    expect(unwrapped(runbook)).toContain(
      "no digest check anywhere on the path"
    );
    expect(runbook).toContain("## Bumping the pin");
    expect(runbook).toContain("actionlint_<VERSION>_checksums.txt");
    expect(runbook).toContain("grep linux_amd64 /tmp/checksums.txt");
    // The stale-digest consequence stays recorded: the mismatch reds
    // the weekly catch-all, which has no failure alert of its own -
    // the runbook must keep pointing at that coupling so a bumper
    // knows the red arrives silently.
    expect(unwrapped(runbook)).toContain(
      "no failure alert of its own"
    );
    expect(runbook).toContain("actionlint-failure-monitoring.md");
  });

  it("runbook keeps the cross-repo ruling and sibling pins anchored", () => {
    // Claim 2b: the pin's provenance is the tap #1009 option-A ruling
    // and the three sibling sites it ruled on; a future edit cannot
    // soften the record into a local-only decision without also
    // removing these citations.
    expect(runbook).toContain("#7968");
    expect(runbook).toContain("#7966");
    expect(runbook).toContain("kubestellar/homebrew-tap#1009");
    expect(runbook).toContain("kubestellar/homebrew-tap#1027");
    expect(runbook).toContain("kubestellar/kubestellar-mcp#1630");
  });

  it("runbook records the standing-check caveat and the already-pinned sibling site", () => {
    // Claim 3: the honest edges stay recorded. The tap's standing
    // download-digest gate does not run in this repository, so a new
    // unverified release-asset fetch here is caught only by review -
    // and kubeconform's install (cluster-objects-lint.yml) already
    // carried the digest-verified shape before this pin, so the
    // runbook names it as the precedent, not a second gap.
    expect(unwrapped(runbook)).toContain(
      "docs has no equivalent yet"
    );
    expect(runbook).toContain("check_workflow_download_digests.py");
    expect(runbook).toContain("cluster-objects-lint.yml");
    expect(runbook).toContain("KUBECONFORM_SHA256");
  });

  it("README index row agrees with the runbook's headline", () => {
    // Claim 4: the index row cannot drift into contradicting the
    // runbook it points at (the state this repository's catalog drift
    // family - #7811, #7958 - keeps proving). It must state the
    // digest-verified fetch and cite the landed pin's PR.
    expect(index).toContain("](actionlint-digest-pin.md)");
    const row = index
      .split("\n")
      .find((l) => l.includes("actionlint-digest-pin.md"));
    expect(row, "the runbooks index must carry a row for actionlint-digest-pin.md").toBeTruthy();
    expect(row!).toContain("digest");
    expect(row!).toContain("#7968");
    // And the runbook must keep presenting the same headline.
    expect(unwrapped(runbook)).toContain(
      "verifies it before extracting"
    );
  });
});

/** Wrap-tolerant contain: the runbook is hard-wrapped at ~72 columns,
 * so a phrase broken across a line break must still match (the
 * link-checker and typo-checker suites hit the same wrapping). */
function unwrapped(s: string): string {
  return s.replace(/\s+/g, " ");
}
