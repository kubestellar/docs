/**
 * Unit tests for scripts/check-news-twins.mjs - twin-pair drift
 * detection for the duplicated news route files. Both routes in each
 * pair are live (sidebar vs navbar/footer links), so a silent edit to
 * one twin serves divergent content.
 */
import { describe, it, expect } from "vitest";
import { findTwinDrifts, TWIN_PAIRS_LIST } from "./check-news-twins.mjs";

function fakeFs(files) {
  return (p) => {
    const name = p.split("/").pop();
    if (!(name in files)) throw new Error(`missing fixture: ${name}`);
    return files[name];
  };
}

describe("findTwinDrifts", () => {
  it("reports no drift when every twin pair is identical", () => {
    const files = {};
    for (const [canonical, alias] of TWIN_PAIRS_LIST) {
      files[canonical] = "same content";
      files[alias] = "same content";
    }
    expect(findTwinDrifts(fakeFs(files), "x", TWIN_PAIRS_LIST)).toEqual([]);
  });

  it("flags exactly the drifted pair when one twin is edited alone", () => {
    const files = {};
    for (const [canonical, alias] of TWIN_PAIRS_LIST) {
      files[canonical] = "base";
      files[alias] = "base";
    }
    files["index.md"] = "base + December 2026 section";
    expect(findTwinDrifts(fakeFs(files), "x", TWIN_PAIRS_LIST)).toEqual([
      { canonical: "index.md", alias: "latest-news.md" },
    ]);
  });

  it("flags every drifted pair when several twins diverge", () => {
    const files = {};
    for (const [canonical, alias] of TWIN_PAIRS_LIST) {
      files[canonical] = "canonical body";
      files[alias] = "different alias body";
    }
    const drifts = findTwinDrifts(fakeFs(files), "x", TWIN_PAIRS_LIST);
    expect(drifts).toHaveLength(TWIN_PAIRS_LIST.length);
  });

  it("treats whitespace-only differences as drift", () => {
    const files = {};
    for (const [canonical, alias] of TWIN_PAIRS_LIST) {
      files[canonical] = "line\n";
      files[alias] = "line";
    }
    const drifts = findTwinDrifts(fakeFs(files), "x", TWIN_PAIRS_LIST);
    expect(drifts).toHaveLength(TWIN_PAIRS_LIST.length);
  });
});
