/**
 * Unit tests for scripts/assemble-changelog.mjs
 *
 * Issue #7768: the fragment directory changelog.d/ accumulated 65
 * fragments with zero consumers, so the de facto changelog-of-record
 * never reached CHANGELOG.md (whose [Unreleased] block still carried
 * only its creation-day entry). These tests pin the assembler's
 * contract — ported from kubestellar/console's
 * scripts/__tests__/assemble-changelog.test.mjs (#25362) and adapted to
 * this repository's conventions: vitest (not node:test), tests beside
 * the script (scripts/*.test.mjs), and the full Keep a Changelog
 * section set this file's [Unreleased] block carries
 * (Added/Changed/Deprecated/Removed/Fixed/Security, so removed- folds
 * under Removed here, not Changed as the console port mapped it).
 *
 *   1. Every category prefix maps to the right subsection (added-,
 *      changed-, deprecated-, fixed-, removed-, security- verbatim;
 *      improved- -> Fixed).
 *   2. Prose fragments (no "- " bullet marker) become bullets.
 *   3. Multi-paragraph fragments contribute one bullet per paragraph;
 *      a bullet-style multi-line fragment keeps its wrapped lines.
 *   4. An empty fragment fails, naming the file.
 *   5. An unrecognized prefix fails, naming the file.
 *   6. Folding into a changelog with an existing [Unreleased] section
 *      appends under the right subsections and preserves the released
 *      sections below unchanged.
 *   7. Folding creates a missing [Unreleased] section (and missing
 *      subsections) in the file's section order.
 *   8. A bullet whose text already exists in [Unreleased] is skipped
 *      as a duplicate (idempotent re-run after a partial fold).
 *   9. The full pipeline on a sandbox copy: write + delete happen on
 *      the real run, nothing happens on --dry-run, --check exits 1
 *      while fragments are unconsumed and 0 after the fold.
 *  10. changelog.d/README.md (the directory placeholder that keeps the
 *      empty directory in git after a fold) is not a fragment.
 *  11. The real tree passes --check after this PR's fold (the folded
 *      CHANGELOG.md and the emptied changelog.d/ agree).
 */
import { describe, it, expect, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(SCRIPT_DIR, "..");
const SCRIPT_PATH = join(SCRIPT_DIR, "assemble-changelog.mjs");

// The sandbox pipeline tests in this file spawn real child processes
// (`execFileSync("node", [SCRIPT_PATH, ...])`, up to three per test
// against a freshly built temp fixture tree, plus the real-tree
// --check run), which is cheap on an idle box but can exceed vitest's
// 5000ms default under the full-suite worker contention CI runs
// (isolate mode spawns ~222 workers; the prow
// `pull-kubestellar-docs-test` container gives the suite 1 CPU).
// Prow builds 2132394980691351552 (#7911, 2026-12-12) and others in
// the December window failed this file's tests on exactly that
// timeout - `TestTimeoutError: Test timed out in 5000ms` with the rest
// of the suite green - while their PRs touched nothing here. Same
// remedy as scripts/update-version.test.ts (#8003, the #6923 class):
// raise this file's timeout above the default rather than the global
// vitest.config.ts, so no other test's timeout is softened. Tracked
// in #8000.
vi.setConfig({ testTimeout: 30000 });

import {
  parseFragment,
  extractUnreleased,
  foldFragments,
  listFragments,
} from "./assemble-changelog.mjs";

const BASE_CHANGELOG = [
  "# Changelog",
  "",
  "All notable documentation changes to this repository will be documented in this file.",
  "",
  "## [Unreleased]",
  "",
  "### Fixed",
  "- Pre-existing bullet that must stay first.",
  "",
  "## [v0.1.0] - 2026-06-02",
  "",
  "### Added",
  "- Released bullet that must not move.",
  "",
  "[Unreleased]: https://example/compare/v0.1.0...HEAD",
  "[v0.1.0]: https://example/tag/v0.1.0",
].join("\n");

function sandbox() {
  return mkdtempSync(join(tmpdir(), "assemble-changelog-"));
}

function frag(dir, name, text) {
  writeFileSync(join(dir, name), text);
}

function parsedOf(fileName, text) {
  return { fileName, ...parseFragment(fileName, text) };
}

// ── parseFragment ───────────────────────────────────────────────────────────

describe("parseFragment", () => {
  it("maps each filename prefix to its subsection", () => {
    expect(parseFragment("added-x.md", "- Added thing.").section).toBe("Added");
    expect(parseFragment("changed-x.md", "- Changed thing.").section).toBe("Changed");
    expect(parseFragment("deprecated-x.md", "- Deprecated thing.").section).toBe("Deprecated");
    expect(parseFragment("fixed-x.md", "- Fixed thing.").section).toBe("Fixed");
    expect(parseFragment("removed-x.md", "- Removed thing.").section).toBe("Removed");
    expect(parseFragment("security-x.md", "- Secured thing.").section).toBe("Security");
    // The one derived mapping this port keeps from the console original.
    expect(parseFragment("improved-x.md", "- Improved thing.").section).toBe("Fixed");
  });

  it("turns a prose fragment into one bullet", () => {
    const { section, bullets } = parseFragment(
      "fixed-prose.md",
      "The docs site keeps serving cached pages when the build fails.",
    );
    expect(section).toBe("Fixed");
    expect(bullets).toEqual([
      "- The docs site keeps serving cached pages when the build fails.",
    ]);
  });

  it("makes one bullet per paragraph of a multi-paragraph fragment", () => {
    const { bullets } = parseFragment(
      "fixed-two-paragraphs.md",
      "First paragraph line one.\n\nSecond paragraph.",
    );
    expect(bullets.length).toBe(2);
    expect(bullets[0]).toBe("- First paragraph line one.");
    expect(bullets[1]).toBe("- Second paragraph.");
  });

  it("keeps wrapped lines inside one bullet for a multi-line bullet fragment", () => {
    const { bullets } = parseFragment(
      "fixed-wrapped.md",
      "- First bullet line\n  wrapped continuation\n- Second bullet",
    );
    expect(bullets.length).toBe(2);
    expect(bullets[0]).toBe("- First bullet line\n  wrapped continuation");
    expect(bullets[1]).toBe("- Second bullet");
  });

  it("fails on an empty fragment, naming the file", () => {
    expect(() => parseFragment("fixed-empty.md", "\n \n")).toThrow(
      /fixed-empty\.md: fragment is empty/,
    );
  });

  it("fails on an unrecognized prefix, naming the file", () => {
    expect(() => parseFragment("renamed-x.md", "- Renamed thing.")).toThrow(
      /renamed-x\.md: unrecognized category prefix/,
    );
  });
});

// ── extractUnreleased ───────────────────────────────────────────────────────

describe("extractUnreleased", () => {
  it("returns the section body and stops at the next release heading", () => {
    const body = extractUnreleased(BASE_CHANGELOG);
    expect(body).toMatch(/### Fixed/);
    expect(body).toMatch(/Pre-existing bullet/);
    expect(body).not.toMatch(/Released bullet/);
  });

  it("returns null when no Unreleased section exists", () => {
    expect(extractUnreleased("# Changelog\n\n## [v0.1.0]\n")).toBeNull();
  });
});

// ── foldFragments ───────────────────────────────────────────────────────────

describe("foldFragments", () => {
  it("appends bullets under the existing subsection and keeps prior order", () => {
    const { newText, folded } = foldFragments(BASE_CHANGELOG, [
      parsedOf("fixed-new.md", "- New fixed thing."),
    ]);
    expect(folded.Fixed).toBe(1);
    const unreleased = extractUnreleased(newText);
    const lines = unreleased.split("\n");
    const prior = lines.findIndex((l) => l.includes("Pre-existing bullet"));
    const added = lines.findIndex((l) => l.includes("New fixed thing"));
    expect(prior).toBeGreaterThanOrEqual(0);
    expect(added).toBeGreaterThan(prior);
  });

  it("creates a missing subsection at the section-order position", () => {
    const { newText } = foldFragments(BASE_CHANGELOG, [
      parsedOf("security-new.md", "- New security thing."),
      parsedOf("added-new.md", "- New added thing."),
    ]);
    const unreleased = extractUnreleased(newText);
    const addedIdx = unreleased.indexOf("### Added");
    const fixedIdx = unreleased.indexOf("### Fixed");
    const securityIdx = unreleased.indexOf("### Security");
    expect(addedIdx).toBeGreaterThanOrEqual(0);
    expect(securityIdx).toBeGreaterThanOrEqual(0);
    expect(addedIdx).toBeLessThan(fixedIdx);
    expect(fixedIdx).toBeLessThan(securityIdx);
  });

  it("creates the whole Unreleased section when absent", () => {
    const noUnreleased = [
      "# Changelog",
      "",
      "## [v0.1.0] - 2026-06-02",
      "",
      "### Added",
      "- Old.",
      "",
    ].join("\n");
    const { newText, folded } = foldFragments(noUnreleased, [
      parsedOf("added-new.md", "- New thing."),
    ]);
    expect(folded.Added).toBe(1);
    expect(newText).toMatch(/^## \[Unreleased\]\n\n### Added\n- New thing\./m);
    expect(newText).toMatch(/## \[v0\.1\.0\] - 2026-06-02\n\n### Added\n- Old\./);
  });

  it("leaves the released sections and link block untouched", () => {
    const { newText } = foldFragments(BASE_CHANGELOG, [parsedOf("added-new.md", "- New.")]);
    const tail = newText.slice(newText.indexOf("## [v0.1.0]"));
    expect(tail).toBe(
      [
        "## [v0.1.0] - 2026-06-02",
        "",
        "### Added",
        "- Released bullet that must not move.",
        "",
        "[Unreleased]: https://example/compare/v0.1.0...HEAD",
        "[v0.1.0]: https://example/tag/v0.1.0",
      ].join("\n"),
    );
  });

  it("skips a duplicate bullet and reports it", () => {
    const { folded, duplicates } = foldFragments(BASE_CHANGELOG, [
      parsedOf("fixed-dup.md", "- Pre-existing bullet that must stay first."),
    ]);
    expect(folded.Fixed).toBe(0);
    expect(duplicates).toBe(1);
  });

  it("is idempotent: folding the folded text adds nothing", () => {
    const parsed = [
      parsedOf("added-a.md", "- Added one."),
      parsedOf("fixed-b.md", "- Fixed two."),
    ];
    const once = foldFragments(BASE_CHANGELOG, parsed);
    const twice = foldFragments(once.newText, parsed);
    expect(Object.values(twice.folded).reduce((a, b) => a + b, 0)).toBe(0);
    expect(twice.newText).toBe(once.newText);
  });

  it("keeps exactly one blank line around headings", () => {
    const { newText } = foldFragments(BASE_CHANGELOG, [
      parsedOf("added-a.md", "- Added one."),
      parsedOf("security-s.md", "- Secured one."),
    ]);
    expect(newText).not.toMatch(/\n{3,}/);
    expect(newText).toMatch(/^## \[Unreleased\]\n\n### Added\n/m);
  });
});

// ── end-to-end on a sandbox copy (write, delete, dry-run, check) ────────────

describe("script end-to-end (sandbox copy)", () => {
  it("folds and consumes fragments, and --check gates the drift", () => {
    const dir = sandbox();
    try {
      const fakeRoot = join(dir, "root");
      mkdirSync(fakeRoot, { recursive: true });
      const fragDir = join(fakeRoot, "changelog.d");
      mkdirSync(fragDir, { recursive: true });
      writeFileSync(join(fakeRoot, "CHANGELOG.md"), BASE_CHANGELOG);
      frag(fragDir, "added-one.md", "- Sandbox added thing.");
      frag(fragDir, "fixed-two.md", "Sandbox prose fixed thing.");

      const scriptsDir = join(fakeRoot, "scripts");
      mkdirSync(scriptsDir, { recursive: true });
      writeFileSync(join(scriptsDir, "assemble-changelog.mjs"), readFileSync(SCRIPT_PATH));

      const run = (args) =>
        execFileSync("node", [join(scriptsDir, "assemble-changelog.mjs"), ...args], {
          encoding: "utf8",
          cwd: fakeRoot,
        });

      // --check exits non-zero before the fold.
      let checkCode = 0;
      try {
        execFileSync("node", [join(scriptsDir, "assemble-changelog.mjs"), "--check"], {
          encoding: "utf8",
          cwd: fakeRoot,
          stdio: "pipe",
        });
      } catch (err) {
        checkCode = err.status;
      }
      expect(checkCode).toBe(1);

      // --dry-run writes nothing.
      const dryOut = run(["--dry-run"]);
      expect(dryOut).toMatch(/would fold 2 fragment\(s\)/);
      expect(readdirSync(fragDir).length).toBe(2);
      const before = readFileSync(join(fakeRoot, "CHANGELOG.md"), "utf8");

      // Real run folds both, deletes the fragments.
      const out = run([]);
      expect(out).toMatch(/folded 2 bullet\(s\) from 2 fragment\(s\)/);
      expect(readdirSync(fragDir)).toEqual([]);
      const after = readFileSync(join(fakeRoot, "CHANGELOG.md"), "utf8");
      expect(after).not.toBe(before);
      expect(after).toMatch(/- Sandbox added thing\./);
      expect(after).toMatch(/- Sandbox prose fixed thing\./);
      expect(after).toMatch(/Pre-existing bullet that must stay first\./);

      // --check now passes (exit 0, drift-free).
      const checkOut = run(["--check"]);
      expect(checkOut).toMatch(/no fragments: nothing to fold/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("fails with the file named on a malformed fragment and consumes nothing", () => {
    const dir = sandbox();
    try {
      const fakeRoot = join(dir, "root");
      mkdirSync(fakeRoot, { recursive: true });
      const fragDir = join(fakeRoot, "changelog.d");
      mkdirSync(fragDir, { recursive: true });
      writeFileSync(join(fakeRoot, "CHANGELOG.md"), BASE_CHANGELOG);
      frag(fragDir, "bogus-name.md", "- Whatever.");
      const scriptsDir = join(fakeRoot, "scripts");
      mkdirSync(scriptsDir, { recursive: true });
      writeFileSync(join(scriptsDir, "assemble-changelog.mjs"), readFileSync(SCRIPT_PATH));

      let stderr = "";
      let code = 0;
      try {
        execFileSync("node", [join(scriptsDir, "assemble-changelog.mjs")], {
          encoding: "utf8",
          cwd: fakeRoot,
          stdio: "pipe",
        });
      } catch (err) {
        code = err.status;
        stderr = err.stderr;
      }
      expect(code).toBe(1);
      expect(stderr).toMatch(/bogus-name\.md: unrecognized category prefix/);
      expect(readdirSync(fragDir)).toEqual(["bogus-name.md"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── listFragments ───────────────────────────────────────────────────────────

describe("listFragments", () => {
  it("lists only fragment .md files, sorted, and tolerates a missing directory", () => {
    const dir = sandbox();
    try {
      const fragDir = join(dir, "changelog.d");
      mkdirSync(fragDir, { recursive: true });
      frag(fragDir, "added-b.md", "- B");
      frag(fragDir, "added-a.md", "- A");
      frag(fragDir, "notes.txt", "not a fragment");
      frag(fragDir, "README.md", "placeholder");
      expect(listFragments(fragDir)).toEqual(["added-a.md", "added-b.md"]);
      expect(listFragments(join(dir, "no-such-dir"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ── the real tree after this PR's fold ──────────────────────────────────────

describe("real tree (post-fold state pinned by this PR)", () => {
  it("passes --check: every landed fragment is folded", () => {
    const out = execFileSync("node", [SCRIPT_PATH, "--check"], {
      encoding: "utf8",
      cwd: REPO_ROOT,
    });
    expect(out).toMatch(/no fragments: nothing to fold/);
  });
});
