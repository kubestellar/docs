/**
 * Unit tests for scripts/check-content-twins.mjs - the non-news twin-pair
 * drift gate (issue #7970). Mirrors scripts/check-news-twins.test.mjs:
 * pure-function coverage for pair extraction from the reachability
 * allowlist and for the drift comparison, plus a live-tree run that
 * executes the CLI and asserts its exit contract.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import {
  twinPairsFromAllowlist,
  findContentTwinDrifts,
} from "./check-content-twins.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");

/** Minimal in-memory readFile stub. */
const fakeFs = (files) => (p) => {
  const key = Object.keys(files).find((k) => p.endsWith(k));
  if (key === undefined) throw new Error("ENOENT: " + p);
  return files[key];
};

describe("twinPairsFromAllowlist", () => {
  it("extracts a byte-identical-twin pair and its plain 'twin of' sibling", () => {
    const allowlist = {
      "contributing/license.md": "byte-identical twin of license-inc.md (nav lists license-inc.md)",
      "contributing/governance.md": "twin of governance-inc.md",
      "common-subs/coming-soon.md": "shared partial, not a standalone page",
      "GOVERNANCE.md": "superseded by contributing/governance-inc.md",
    };
    const exists = (p) => p === "license-inc.md" || p === "governance-inc.md";
    expect(twinPairsFromAllowlist(allowlist, exists)).toEqual([
      ["governance-inc.md", "contributing/governance.md"],
      ["license-inc.md", "contributing/license.md"],
    ]);
  });

  it("ignores reasons that name no twin file (superseded-by, partials, readmes, loose 'preamble twin')", () => {
    const allowlist = {
      "introduction.md": "superseded by intro.md (page-map registers intro at /docs/introduction)",
      "kubestellar/galaxy-intro.md": "historic galaxy intro, superseded",
      "ui-docs/README.md": "repo-internal readme for the deprecated UI docs folder",
      "contributing/code-of-conduct.md": "nav lists coc-inc.md; this is the CONTRIBUTINGKS preamble twin",
    };
    expect(twinPairsFromAllowlist(allowlist, () => false)).toEqual([]);
  });

  it("skips a pair whose named target cannot be resolved anywhere (no exists stub)", () => {
    const allowlist = {
      "contributing/license.md": "byte-identical twin of license-inc.md",
    };
    expect(twinPairsFromAllowlist(allowlist, () => false)).toEqual([]);
  });

  it("against the real allowlist: every extracted pair names two existing files", () => {
    const pairs = twinPairsFromAllowlist();
    expect(pairs.length).toBeGreaterThan(0);
    for (const [canonical, alias] of pairs) {
      expect(() =>
        readFileSync(join(REPO_ROOT, "docs", "content", canonical))
      ).not.toThrow();
      expect(() =>
        readFileSync(join(REPO_ROOT, "docs", "content", alias))
      ).not.toThrow();
    }
  });

  it("against the real allowlist: the multi-plugin pair that drifted on main is covered", () => {
    const pairs = twinPairsFromAllowlist();
    expect(pairs).toContainEqual(["multi-plugin/readme.md", "multi-plugin/overview.md"]);
  });
});

describe("findContentTwinDrifts", () => {
  it("reports nothing when a pair is byte-identical", () => {
    const files = { "a.md": "x", "b/c.md": "x" };
    expect(
      findContentTwinDrifts(fakeFs(files), "root", [["a.md", "b/c.md"]])
    ).toEqual([]);
  });

  it("reports a drifted pair and names both members", () => {
    const files = { "a.md": "x", "b/c.md": "y" };
    expect(
      findContentTwinDrifts(fakeFs(files), "root", [["a.md", "b/c.md"]])
    ).toEqual([{ canonical: "a.md", alias: "b/c.md" }]);
  });

  it("skips a pair with a missing member (reachability gate owns that report)", () => {
    const files = { "a.md": "x" };
    expect(
      findContentTwinDrifts(fakeFs(files), "root", [["a.md", "gone.md"]])
    ).toEqual([]);
  });
});

describe("real tree: no drifted non-news content twins", () => {
  it("every allowlist-derived twin pair is byte-identical (CLI exit 0)", () => {
    let stderr = "";
    try {
      execFileSync(
        process.execPath,
        [join(REPO_ROOT, "scripts", "check-content-twins.mjs")],
        { stdio: ["ignore", "ignore", "pipe"] }
      );
    } catch (err) {
      stderr = err.stderr?.toString() ?? "(no stderr)";
    }
    expect(stderr === "", `content-twins gate red:\n${stderr}`).toBe(true);
  });
});
