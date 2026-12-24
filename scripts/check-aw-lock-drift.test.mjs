/**
 * Unit tests for scripts/check-aw-lock-drift.mjs — frontmatter and body
 * hash computation and lock-file hash extraction, which gate the
 * check-aw-lock-drift.yml CI workflow (kubestellar/docs#7423 stale-lock
 * class of failure). Prior to this file these pure functions had zero
 * test coverage. The body-hash half (computeBodyHash/extractLockBodyHash)
 * covers the folded telemetry finding on the tracker issue: a body-only
 * .md edit (the agent prompt the lock runtime-imports) previously left
 * every recorded hash the gate checked unchanged.
 *
 * The real-tree enforcement block at the bottom (the check-news-index
 * .test.mjs real-tree shape, issue #8065/#8068) runs the gate's own CLI
 * against the actual .github/workflows tree: the fixture cases above pin
 * the pure functions, but the main() loop that walks the directory,
 * pairs each .md source with its .lock.yml, and prints the ok/skip/stale
 * verdicts is a separate execution surface. Its exit contract (0 in
 * sync, 1 with ::error annotations naming each stale lock) is what the
 * check-aw-lock-drift.yml step consumes, and nothing else in the suite
 * executes it — the workflow's own paths filter fires only on
 * .github/workflows/*.md and *.lock.yml edits, so a break in the walk
 * itself (a renamed constant, a moved WORKFLOWS_DIR) ships silently
 * between workflow runs. This arm fails `npm test` instead (the Vitest
 * workflow's paths filter covers scripts/**).
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeFrontmatterHash,
  computeBodyHash,
  extractLockHash,
  extractLockBodyHash,
} from "./check-aw-lock-drift.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

function withFrontmatter(frontmatter, body = "") {
  return `---\n${frontmatter}\n---\n${body}`;
}

describe("computeFrontmatterHash", () => {
  it("is deterministic for the same content", () => {
    const content = withFrontmatter("on: push", "echo hi");
    expect(computeFrontmatterHash(content)).toBe(
      computeFrontmatterHash(content)
    );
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
    expect(computeFrontmatterHash(base)).not.toBe(
      computeFrontmatterHash(changedExpr)
    );
  });

  it("ignores non env./vars. template expressions (e.g. secrets.*) in the body", () => {
    const withSecret = withFrontmatter("on: push", "run: ${{ secrets.TOKEN }}");
    const withoutSecret = withFrontmatter("on: push", "run: plain text");
    expect(computeFrontmatterHash(withSecret)).toBe(
      computeFrontmatterHash(withoutSecret)
    );
  });

  it("dedupes and sorts repeated template expressions", () => {
    const content = withFrontmatter(
      "on: push",
      "${{ env.B }} ${{ env.A }} ${{ env.A }}"
    );
    // Order of occurrence must not matter.
    const reordered = withFrontmatter(
      "on: push",
      "${{ env.A }} ${{ env.B }} ${{ env.A }}"
    );
    expect(computeFrontmatterHash(content)).toBe(
      computeFrontmatterHash(reordered)
    );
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
    expect(() => computeFrontmatterHash(unclosed)).toThrow(
      /frontmatter not properly closed/
    );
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
    const edited = withFrontmatter(
      "on: push",
      "You are an agent. Check links. Also check images."
    );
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
      computeBodyHash(
        withFrontmatter("on: push", "just a body\nwith no frontmatter")
      )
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

// The real-tree enforcement block (the check-news-index.test.mjs shape,
// issues #8065/#8068): the fixture cases above pin the pure hash
// functions, but the main() walk is what the CI step executes. Both
// surfaces must agree, so this arm never needs removing when the
// workflow step runs — it goes red the moment the walk itself breaks
// (a lock that drifts on main fails here the same way it fails the
// workflow).
describe("real tree: gh-aw locks in sync (the walk main() performs)", () => {
  it("every compiled lock matches its .md source on the real tree", () => {
    const cli = join(__dirname, "check-aw-lock-drift.mjs");
    let stderr = "";
    let stdout = "";
    try {
      // cwd-independent: the CLI resolves .github/workflows relative to
      // its own file, so it runs from any cwd; stdio pipes capture the
      // per-file verdicts the ::error annotations ride on.
      stdout = execFileSync(process.execPath, [cli], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (err) {
      stderr = err.stderr?.toString() ?? "(no stderr)";
    }
    // The green path's last stdout line is the checked count; assert it
    // so a walk that checked nothing (an empty directory read, a broken
    // glob) cannot pass vacuously — the repo carries six compiled locks
    // today, so zero checked is the checked-nothing signal.
    expect(
      stderr === "",
      `gh-aw lock drift gate red on the real tree (the workflow step for it is the same gate; this arm surfaces it in npm test):\n${stderr}`
    ).toBe(true);
    expect(stdout).toMatch(
      /gh-aw workflow\(s\) in sync with their lock files$/m
    );
    const checked = Number(
      stdout.match(/^(\d+) gh-aw workflow\(s\) in sync/m)?.[1]
    );
    expect(
      checked,
      `the walk checked ${checked} lock(s); the repo carries 6 compiled .lock.yml files — a drop means the walk broke, not that locks disappeared (the checked-nothing signal)`
    ).toBeGreaterThanOrEqual(6);
  });
});
