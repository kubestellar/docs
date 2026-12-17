/**
 * Unit tests for scripts/prettier-ratchet-helpers.mjs (issue #8039) -
 * the pure decision logic of the prettier ratchet, following the same
 * contract shape as jscpd-ratchet-helpers.test.mjs.
 */
import { describe, it, expect } from "vitest";
import {
  evaluateRatchet,
  buildSummaryRecord,
  renderSummaryMarkdown,
  parseUnformattedFiles,
} from "./prettier-ratchet-helpers.mjs";

describe("evaluateRatchet", () => {
  it("fails when a file not in the baseline is unformatted", () => {
    const result = evaluateRatchet(
      ["src/a.ts", "src/new-file.ts"],
      ["src/a.ts"]
    );
    expect(result.ok).toBe(false);
    expect(result.newFiles).toEqual(["src/new-file.ts"]);
    expect(result.errorLine).toMatch(
      /Formatting regressed: 1 new unformatted file/
    );
    expect(result.errorLine).toContain("src/new-file.ts");
    expect(result.errorLine).toContain("npx prettier --write");
  });

  it("passes with no notice when the sets match exactly", () => {
    const result = evaluateRatchet(["src/a.ts"], ["src/a.ts"]);
    expect(result.ok).toBe(true);
    expect(result.errorLine).toBeNull();
    expect(result.removedFiles).toEqual([]);
    expect(result.logLines).toHaveLength(1);
    expect(result.logLines[0]).toMatch(
      /1 unformatted file\(s\) found, baseline 1/
    );
  });

  it("passes and emits a ratchet-down notice when files were formatted", () => {
    const result = evaluateRatchet(["src/a.ts"], ["src/a.ts", "src/b.ts"]);
    expect(result.ok).toBe(true);
    expect(result.removedFiles).toEqual(["src/b.ts"]);
    expect(result.logLines[1]).toMatch(
      /Formatting improved: 1 baseline file\(s\) now formatted/
    );
  });

  it("fails when the tree has no unformatted files but a zero-set baseline was expected and vice versa", () => {
    // zero-vs-zero passes; one new file against an empty baseline fails
    expect(evaluateRatchet([], []).ok).toBe(true);
    const result = evaluateRatchet(["src/x.ts"], []);
    expect(result.ok).toBe(false);
    expect(result.newFiles).toEqual(["src/x.ts"]);
  });

  it("names every new file in the error line, not just the first", () => {
    const result = evaluateRatchet(
      ["src/a.ts", "src/b.ts", "src/c.ts"],
      ["src/a.ts"]
    );
    expect(result.newFiles).toEqual(["src/b.ts", "src/c.ts"]);
    expect(result.errorLine).toContain("src/b.ts");
    expect(result.errorLine).toContain("src/c.ts");
    expect(result.errorLine).toMatch(/2 new unformatted file/);
  });

  it("treats a baseline entry that no longer exists as removed, not an error", () => {
    // A deleted file leaves the baseline stale; that is a ratchet-down
    // notice (regenerate), never a failure.
    const result = evaluateRatchet(
      ["src/a.ts"],
      ["src/a.ts", "src/deleted.ts"]
    );
    expect(result.ok).toBe(true);
    expect(result.removedFiles).toEqual(["src/deleted.ts"]);
  });
});

describe("buildSummaryRecord", () => {
  it("records a regression with success false", () => {
    const record = buildSummaryRecord(5, 3, { ok: false });
    expect(record).toEqual({
      event: "prettier_ratchet_summary",
      success: false,
      unformatted: 5,
      baseline: 3,
      status: "regression",
    });
  });

  it("records a plain pass at parity", () => {
    const record = buildSummaryRecord(3, 3, { ok: true });
    expect(record.success).toBe(true);
    expect(record.status).toBe("pass");
  });

  it("records a ratchet-down pass", () => {
    const record = buildSummaryRecord(2, 3, { ok: true });
    expect(record.status).toBe("ratchet_down");
    expect(record.success).toBe(true);
  });

  it("carries no file paths (bounded record)", () => {
    const record = buildSummaryRecord(2, 3, { ok: true });
    expect(JSON.stringify(record)).not.toContain("src/");
  });
});

describe("renderSummaryMarkdown", () => {
  it("renders the fixed table shape", () => {
    const md = renderSummaryMarkdown(
      buildSummaryRecord(627, 627, { ok: true })
    );
    expect(md).toContain("### Prettier Ratchet");
    expect(md).toContain("| Unformatted files | 627 |");
    expect(md).toContain("| Baseline | 627 |");
    expect(md).toContain("| Status | pass |");
  });
});

describe("parseUnformattedFiles", () => {
  it("extracts [warn] paths and drops the summary line", () => {
    const files = parseUnformattedFiles(
      "Checking formatting...\n[warn] src/b.ts\n[warn] src/a.ts\n[warn] Code style issues found in 2 files. Run Prettier with --write to fix.\n"
    );
    expect(files).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("returns an empty list on a clean tree", () => {
    expect(parseUnformattedFiles("Checking formatting...\n")).toEqual([]);
  });

  it("sorts deterministically regardless of prettier's output order", () => {
    const files = parseUnformattedFiles(
      "[warn] src/z.ts\n[warn] src/a.ts\n[warn] src/m.ts\n"
    );
    expect(files).toEqual(["src/a.ts", "src/m.ts", "src/z.ts"]);
  });

  // The GitHub Actions shape (found in review on the ratchet PR):
  // prettier 3.x force-enables stderr color when CI is truthy
  // (isStderrColorSupported = ... || Boolean(env.CI)), and its logger
  // colors the word inside the brackets, so every warn line arrives
  // as "[\x1b[33mwarn\x1b[39m] <path>" (picocolors yellow + reset),
  // not plain "[warn] <path>". A parser that read only the plain
  // shape returned ZERO files on every CI run, failing the ratchet
  // open; the runner now passes --no-color and this parse strips the
  // escapes defensively. The fixture bytes are the exact pair
  // prettier's createLogFunc emits (colors.yellow("warn")).
  it("reads ANSI-colored warn lines (the CI=true shape) instead of returning zero", () => {
    const files = parseUnformattedFiles(
      "Checking formatting...\n[\x1b[33mwarn\x1b[39m] src/b.ts\n[\x1b[33mwarn\x1b[39m] src/a.ts\n[\x1b[33mwarn\x1b[39m] Code style issues found in 2 files. Run Prettier with --write to fix.\n"
    );
    expect(files).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("reads the colored shape even when only some lines carry ANSI escapes", () => {
    const files = parseUnformattedFiles(
      "[warn] src/plain.ts\n[\x1b[33mwarn\x1b[39m] src/colored.ts\n"
    );
    expect(files).toEqual(["src/colored.ts", "src/plain.ts"]);
  });
});
