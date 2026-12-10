/**
 * Drift guard for the body-hash half of the gh-aw lock drift gate
 * (scripts/check-aw-lock-drift.mjs).
 *
 * The folded telemetry finding on the tracker issue (#7728): the gate
 * verified only the frontmatter_hash recorded in each lock's
 * `# gh-aw-metadata` line, while every compiled lock ALSO records a
 * body_hash over the source `.md`'s prompt body — the exact text the
 * lock's agent job ships to the agent at run time. Compilers emit two
 * embed shapes: v1.0.1's runtime-import directive
 * (`GH_AW_PROMPT_CONTENT_0005: "{{#runtime-import ...}}"`) and v1.4.8's
 * `author_file` entry of `GH_AW_PROMPT_CONFIG`. A body-only edit
 * therefore changed what the scheduled agent executes while every
 * hash the gate checked stayed unchanged, and gh-aw's own runtime check
 * only enforces the body hash when GH_AW_STALE_CHECK_FULL=true (set by
 * none of this repo's six locks). These tests pin the wiring so a future
 * refactor cannot drop the body half silently.
 *
 * All claims are about files on disk; pure filesystem reads, no network
 * and no GitHub API calls (the source-pinning pattern already used by
 * netlify-freshness-doc-drift.test.ts and
 * acmm-history-summary-wiring.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeBodyHash,
  extractLockBodyHash,
} from "../../scripts/check-aw-lock-drift.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = join(__dirname, "..", "..", ".github", "workflows");
const RUNNER = join(__dirname, "..", "..", "scripts", "check-aw-lock-drift.mjs");

function read(p: string): string {
  return readFileSync(p, "utf-8");
}

/** The (source, lock) pairs the gate iterates over today. */
function lockPairs(): Array<{ md: string; lock: string }> {
  const pairs: Array<{ md: string; lock: string }> = [];
  for (const file of readdirSync(WORKFLOWS_DIR).sort()) {
    if (!file.endsWith(".md")) continue;
    const lockFile = `${file.slice(0, -3)}.lock.yml`;
    if (existsSync(join(WORKFLOWS_DIR, lockFile))) {
      pairs.push({ md: file, lock: lockFile });
    }
  }
  return pairs;
}

describe("aw-lock drift gate wiring: body-hash half", () => {
  const runner = read(RUNNER);

  it("the runner extracts and compares the lock's body_hash", () => {
    expect(runner).toContain("extractLockBodyHash");
    expect(runner).toContain("computeBodyHash");
  });

  it("a body mismatch reports its own error kind, distinct from the frontmatter half", () => {
    // The two halves must stay distinguishable in the log: the runner
    // names which one drifted.
    expect(runner).toContain(`kind: "body"`);
    expect(runner).toContain(`kind: "frontmatter"`);
    expect(runner).toContain("body of ${s.file} changed");
  });

  it("a lock with no recorded body_hash is a skip, not a failure", () => {
    // Locks compiled before body-hash support must not fail the gate:
    // the skip mirrors the existing no-frontmatter_hash treatment.
    expect(runner).toContain("lock predates body_hash, body not checked");
  });

  it("every md/lock pair on the real tree is body-hash in sync", () => {
    // The invariant the gate exists to enforce, asserted here directly
    // so a stale body hash fails the test suite too, not only the CI
    // step (the same belt-and-braces pattern check-shared-config-drift
    // uses with its vitest describe block).
    const pairs = lockPairs();
    expect(pairs.length).toBeGreaterThanOrEqual(1);
    for (const { md, lock } of pairs) {
      const mdContent = read(join(WORKFLOWS_DIR, md));
      const lockContent = read(join(WORKFLOWS_DIR, lock));
      const recordedBody = extractLockBodyHash(lockContent);
      if (!recordedBody) continue; // lock predates body-hash support
      expect(
        computeBodyHash(mdContent),
        `${lock}'s body_hash must match ${md}`
      ).toBe(recordedBody);
    }
  });

  it("at least one real lock records a body_hash (the check is not vacuous)", () => {
    // Guards the derivation above: if every lock somehow predates
    // body-hash support, the in-sync loop asserts nothing and this pin
    // would silently stop pinning anything.
    const withBodyHash = lockPairs().filter(({ lock }) =>
      Boolean(extractLockBodyHash(read(join(WORKFLOWS_DIR, lock))))
    );
    expect(withBodyHash.length).toBeGreaterThan(0);
  });

  it("every compiled lock embeds its md body, so body drift is behavior drift", () => {
    // The premise of the finding: the .md body is not dead text in the
    // lock; the agent job executes it. Compilers emit two shapes: v1.0.1
    // embeds the body through the runtime-import directive
    // (`GH_AW_PROMPT_CONTENT_nnnn: "{{#runtime-import .github/workflows/<md>}}"`),
    // while v1.4.8 embeds it through the author_file entry of
    // GH_AW_PROMPT_CONFIG (`"author_file":".github/workflows/<md>"`) -
    // both ship body edits to the agent at run time. If a future
    // compiler stops embedding the body through either shape, the
    // runbook framing (body edits ship to the agent) must be revisited
    // with it.
    for (const { md, lock } of lockPairs()) {
      const lockContent = read(join(WORKFLOWS_DIR, lock));
      const runtimeImport = lockContent.includes(
        `{{#runtime-import .github/workflows/${md}}}`
      );
      const authorFile = lockContent.includes(
        `author_file\\":\\".github/workflows/${md}`
      );
      expect(
        runtimeImport || authorFile,
        `${lock} must embed ${md} (runtime-import directive or author_file entry)`
      ).toBe(true);
    }
  });

  it("none of the compiled locks enforce the body hash at run time (GH_AW_STALE_CHECK_FULL)", () => {
    // Documents why the PR-time gate is the only enforcement point: the
    // runtime activation check verifies the body hash only in full-check
    // mode, which no lock sets. If a lock ever starts setting it, the
    // gate stops being the only line of defense and this test should be
    // revisited (in the direction of relaxing the gate, not the runtime
    // check).
    for (const { lock } of lockPairs()) {
      const lockContent = read(join(WORKFLOWS_DIR, lock));
      expect(lockContent).not.toContain("GH_AW_STALE_CHECK_FULL: true");
    }
  });
});
