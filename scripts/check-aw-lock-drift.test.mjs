/**
 * Unit tests for scripts/check-aw-lock-drift.mjs — frontmatter and body
 * hash computation and lock-file hash extraction, which gate the
 * check-aw-lock-drift.yml CI workflow (kubestellar/docs#7423 stale-lock
 * class of failure). Prior to this file these pure functions had zero
 * test coverage. The body-hash half (computeBodyHash/extractLockBodyHash)
 * covers the folded telemetry finding on the tracker issue: a body-only
 * .md edit (the agent prompt the lock runtime-imports) previously left
 * every recorded hash the gate checked unchanged.
 */
import { describe, it, expect } from "vitest";
import {
  computeFrontmatterHash,
  computeBodyHash,
  extractLockHash,
  extractLockBodyHash,
} from "./check-aw-lock-drift.mjs";

function withFrontmatter(frontmatter, body = "") {
  return `---\n${frontmatter}\n---\n${body}`;
}

describe("computeFrontmatterHash", () => {
  it("is deterministic for the same content", () => {
    const content = withFrontmatter("on: push", "echo hi");
    expect(computeFrontmatterHash(content)).toBe(computeFrontmatterHash(content));
  });

  it("changes when the frontmatter text changes", () => {
    const a = computeFrontmatterHash(withFrontmatter("on: push"));
    const b = computeFrontmatterHash(withFrontmatter("on: pull_request"));
    expect(a).not.toBe(b);
  });

  it("is stable across \\r\\n vs \\n line endings", () => {
    const lf = withFrontmatter("on: push", "echo hi");
    const crlf = lf.replace(/\n/g, "\r\n");
    expect(computeFrontmatterHash(crlf)).toBe(computeFrontmatterHash(lf));
  });

  it("folds in env./vars. template expressions from the body", () => {
    const base = withFrontmatter("on: push", "run: ${{ env.FOO }}");
    const changedExpr = withFrontmatter("on: push", "run: ${{ env.BAR }}");
    expect(computeFrontmatterHash(base)).not.toBe(computeFrontmatterHash(changedExpr));
  });

  it("ignores non env./vars. template expressions (e.g. secrets.*) in the body", () => {
    const withSecret = withFrontmatter("on: push", "run: ${{ secrets.TOKEN }}");
    const withoutSecret = withFrontmatter("on: push", "run: plain text");
    expect(computeFrontmatterHash(withSecret)).toBe(computeFrontmatterHash(withoutSecret));
  });

  it("dedupes and sorts repeated template expressions", () => {
    const content = withFrontmatter("on: push", "${{ env.B }} ${{ env.A }} ${{ env.A }}");
    // Order of occurrence must not matter.
    const reordered = withFrontmatter("on: push", "${{ env.A }} ${{ env.B }} ${{ env.A }}");
    expect(computeFrontmatterHash(content)).toBe(computeFrontmatterHash(reordered));
  });

  it("treats content with no frontmatter delimiter as frontmatter-less", () => {
    const noFrontmatter = "just a plain markdown file\nwith no frontmatter";
    // Must not throw, and must differ from a file that does have frontmatter.
    expect(() => computeFrontmatterHash(noFrontmatter)).not.toThrow();
    expect(computeFrontmatterHash(noFrontmatter)).not.toBe(
      computeFrontmatterHash(withFrontmatter("on: push"))
    );
  });

  it("throws when frontmatter is never closed", () => {
    const unclosed = "---\non: push\nno closing delimiter";
    expect(() => computeFrontmatterHash(unclosed)).toThrow(/frontmatter not properly closed/);
  });
});

describe("extractLockHash", () => {
  it("reads the hash from a gh-aw-metadata JSON comment", () => {
    const lock = `# gh-aw-metadata: {"frontmatter_hash":"abc123"}\nname: test\n`;
    expect(extractLockHash(lock)).toBe("abc123");
  });

  it("falls back to the legacy frontmatter-hash comment format", () => {
    const lock = `# frontmatter-hash: def456\nname: test\n`;
    expect(extractLockHash(lock)).toBe("def456");
  });

  it("prefers gh-aw-metadata over a legacy line when both are present", () => {
    const lock = `# gh-aw-metadata: {"frontmatter_hash":"new"}\n# frontmatter-hash: old\n`;
    expect(extractLockHash(lock)).toBe("new");
  });

  it("falls through to the legacy format when the metadata JSON is malformed", () => {
    const lock = `# gh-aw-metadata: {not valid json}\n# frontmatter-hash: fallback\n`;
    expect(extractLockHash(lock)).toBe("fallback");
  });

  it("falls through to the legacy format when metadata JSON has no frontmatter_hash key", () => {
    const lock = `# gh-aw-metadata: {"other_field":"x"}\n# frontmatter-hash: fallback2\n`;
    expect(extractLockHash(lock)).toBe("fallback2");
  });

  it("returns an empty string when no recognizable hash comment is present", () => {
    const lock = `name: test\non: push\n`;
    expect(extractLockHash(lock)).toBe("");
  });
});

describe("computeBodyHash", () => {
  it("is deterministic for the same content", () => {
    const content = withFrontmatter("on: push", "You are an agent.");
    expect(computeBodyHash(content)).toBe(computeBodyHash(content));
  });

  it("changes when the body changes but the frontmatter is identical", () => {
    const a = withFrontmatter("on: push", "You are an agent.");
    const b = withFrontmatter("on: push", "You are an agent. Report issues.");
    expect(computeBodyHash(a)).not.toBe(computeBodyHash(b));
  });

  it("matches computeFrontmatterHash's blindness: a body-only prose edit leaves the frontmatter hash unchanged", () => {
    // The gap this suite pins (the tracker's folded telemetry finding): the
    // original gate only saw frontmatter + env./vars. expressions, so a
    // prompt-body edit was invisible to it. computeBodyHash is the half that
    // must see it.
    const src = withFrontmatter("on: push", "You are an agent. Check links.");
    const edited = withFrontmatter("on: push", "You are an agent. Check links. Also check images.");
    expect(computeFrontmatterHash(src)).toBe(computeFrontmatterHash(edited));
    expect(computeBodyHash(src)).not.toBe(computeBodyHash(edited));
  });

  it("is stable across \\r\\n vs \\n line endings", () => {
    const lf = withFrontmatter("on: push", "line one\nline two");
    const crlf = lf.replace(/\n/g, "\r\n");
    expect(computeBodyHash(crlf)).toBe(computeBodyHash(lf));
  });

  it("ignores leading/trailing blank lines around the body (trim)", () => {
    const padded = withFrontmatter("on: push", "\n\n\nYou are an agent.\n\n\n");
    const tight = withFrontmatter("on: push", "You are an agent.");
    expect(computeBodyHash(padded)).toBe(computeBodyHash(tight));
  });

  it("treats content with no frontmatter delimiter as all-body", () => {
    const noFrontmatter = "just a body\nwith no frontmatter";
    expect(() => computeBodyHash(noFrontmatter)).not.toThrow();
    // Matching gh-aw's extractFrontmatterAndBody: with no leading `---`,
    // the whole text IS the body, so wrapping the same text in frontmatter
    // does not change the body hash (only the frontmatter hash).
    expect(computeBodyHash(noFrontmatter)).toBe(
      computeBodyHash(withFrontmatter("on: push", "just a body\nwith no frontmatter"))
    );
  });
});

describe("extractLockBodyHash", () => {
  it("reads the body hash from a gh-aw-metadata JSON comment", () => {
    const lock = `# gh-aw-metadata: {"frontmatter_hash":"abc123","body_hash":"def456"}\nname: test\n`;
    expect(extractLockBodyHash(lock)).toBe("def456");
  });

  it("returns an empty string when the metadata JSON has no body_hash key (lock predates body-hash support)", () => {
    const lock = `# gh-aw-metadata: {"frontmatter_hash":"abc123"}\nname: test\n`;
    expect(extractLockBodyHash(lock)).toBe("");
  });

  it("returns an empty string when the metadata JSON is malformed", () => {
    const lock = `# gh-aw-metadata: {not valid json}\nname: test\n`;
    expect(extractLockBodyHash(lock)).toBe("");
  });

  it("returns an empty string for legacy-format locks (no gh-aw-metadata line)", () => {
    const lock = `# frontmatter-hash: abc123\nname: test\n`;
    expect(extractLockBodyHash(lock)).toBe("");
  });

  it("returns an empty string when no recognizable metadata comment is present", () => {
    const lock = `name: test\non: push\n`;
    expect(extractLockBodyHash(lock)).toBe("");
  });
});
