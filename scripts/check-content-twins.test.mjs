/**
 * Unit tests for scripts/check-content-twins.mjs - twin-pair drift
 * detection for the duplicated non-news route files, with the pair
 * list derived from the nav-reachability allowlist's twin reasons
 * (#7970). Both routes in each pair are live, so a silent edit to
 * one twin serves divergent content.
 */
import { describe, it, expect } from "vitest";
import { findTwinDrifts, twinPairsFromAllowlist, allTwinPairs } from "./check-content-twins.mjs";

function fakeFs(files) {
  return (p) => {
    if (!(p in files)) throw new Error(`missing fixture: ${p}`);
    return files[p];
  };
}

describe("twinPairsFromAllowlist", () => {
  it("derives a pair from every byte-identical-twin reason with a resolvable sibling", () => {
    const allowlist = {
      "a/alias.md": "byte-identical twin of a/canonical.md (nav lists a/canonical.md)",
      "b/alias.md": "twin of b/canonical.md (both exist; nav lists b/canonical.md)",
      "c/orphan.md": "superseded by c/other.md (no twin relationship)",
    };
    const files = {
      "root/a/canonical.md": "x",
      "root/a/alias.md": "x",
      "root/b/canonical.md": "x",
      "root/b/alias.md": "x",
    };
    const readFile = (p) => {
      if (!(p in files)) throw new Error(`missing fixture: ${p}`);
      return files[p];
    };
    const pairs = twinPairsFromAllowlist(allowlist, "root", readFile);
    expect(pairs).toContainEqual(["a/canonical.md", "a/alias.md"]);
    expect(pairs).toContainEqual(["b/canonical.md", "b/alias.md"]);
    expect(pairs).not.toContainEqual(["c/other.md", "c/orphan.md"]);
  });

  it("skips a twin reason whose sibling is not a content file", () => {
    const allowlist = {
      "contributing/governance-inc.md":
        "byte-identical twin of governance.md (CONTRIBUTINGKS.md's canonical text)",
    };
    const readFile = (p) => {
      throw new Error("missing fixture");
    };
    // The allowlist's own reader throws on a non-content sibling, so
    // the pair cannot resolve and is skipped rather than crashing.
    expect(twinPairsFromAllowlist(allowlist, "root", readFile)).toEqual([]);
  });

  it("strips a content-wise qualifier from the sibling name", () => {
    const allowlist = {
      "multi-plugin/overview.md":
        "byte-identical twin of multi-plugin/readme.md content-wise (nav lists readme.md)",
    };
    const files = {
      "root/multi-plugin/readme.md": "x",
      "root/multi-plugin/overview.md": "x",
    };
    const readFile = (p) => {
      if (!(p in files)) throw new Error(`missing fixture: ${p}`);
      return files[p];
    };
    const pairs = twinPairsFromAllowlist(allowlist, "root", readFile);
    expect(pairs).toEqual([["multi-plugin/readme.md", "multi-plugin/overview.md"]]);
  });
});

describe("findTwinDrifts (allowlist-derived pairs)", () => {
  it("reports no drift on the repository's own tree", () => {
    expect(findTwinDrifts()).toEqual([]);
  });

  it("flags a drifted pair when one twin is edited alone", () => {
    const pairs = [["multi-plugin/readme.md", "multi-plugin/overview.md"]];
    const files = {
      "x/multi-plugin/readme.md": "## How to Install",
      "x/multi-plugin/overview.md": "## how to install",
    };
    expect(findTwinDrifts(fakeFs(files), "x", pairs)).toEqual([
      { canonical: "multi-plugin/readme.md", alias: "multi-plugin/overview.md" },
    ]);
  });

  it("includes the news pairs among the gated set", () => {
    const pairs = allTwinPairs();
    expect(pairs).toContainEqual(["news/index.md", "news/latest-news.md"]);
  });

  it("treats whitespace-only differences as drift", () => {
    const pairs = [["a.md", "b.md"]];
    const files = { "x/a.md": "line\n", "x/b.md": "line" };
    expect(findTwinDrifts(fakeFs(files), "x", pairs)).toHaveLength(1);
  });
});
