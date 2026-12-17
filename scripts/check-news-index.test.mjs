/**
 * Unit tests for scripts/check-news-index.mjs - index-completeness
 * detection for the news section. The index is the only reader-facing
 * listing of news articles, so an article that ships without an index
 * row is unreachable except by knowing its URL (the drift class that
 * shipped green four times: #5002, #7753, #7770, #7772).
 */
import { describe, it, expect } from "vitest";
import { findUnlistedArticles } from "./check-news-index.mjs";

const FILES = {
  "index.md": [
    "## April 2026",
    "- **[Mission Control](./mission-control-overview.md)** - tour",
  ].join("\n"),
  "latest-news.md": "same as index",
  "mission-control-overview.md": "# Mission Control",
  "reviews.md": "# Reviews",
  "reviews-and-testimonials.md": "# Reviews",
  "marketplace-kb-launch.md": "# Marketplace",
  "marketplace-and-kb-launch.md": "# Marketplace",
};

function fakeRead(files) {
  return p => {
    const name = p.split("/").pop();
    if (!(name in files)) throw new Error(`missing fixture: ${name}`);
    return files[name];
  };
}

function fakeList(files) {
  return () => Object.keys(files);
}

describe("findUnlistedArticles", () => {
  it("reports nothing when every canonical article is linked from the index", () => {
    const files = { ...FILES };
    files["index.md"] += "\n- **[Reviews](./reviews.md)** - quotes";
    files["index.md"] +=
      "\n- **[Marketplace](./marketplace-kb-launch.md)** - launch";
    expect(findUnlistedArticles(fakeRead(files), fakeList(files), "x")).toEqual(
      []
    );
  });

  it("flags an article with no index link", () => {
    const files = { ...FILES };
    files["index.md"] += "\n- **[Reviews](./reviews.md)** - quotes";
    expect(findUnlistedArticles(fakeRead(files), fakeList(files), "x")).toEqual(
      ["marketplace-kb-launch.md"]
    );
  });

  it("lists every unlisted article, sorted", () => {
    const files = { ...FILES };
    expect(findUnlistedArticles(fakeRead(files), fakeList(files), "x")).toEqual(
      ["marketplace-kb-launch.md", "reviews.md"]
    );
  });

  it("ignores the index twin, alias twins and non-markdown files", () => {
    const files = {
      "index.md": "- **[Reviews](./reviews.md)** - quotes",
      "latest-news.md": "twin",
      "reviews.md": "# Reviews",
      "reviews-and-testimonials.md": "# Reviews",
      "marketplace-kb-launch.md": "# Marketplace",
      "marketplace-and-kb-launch.md": "# Marketplace",
      assets: "directory",
      "nav.yaml": "nav",
    };
    expect(findUnlistedArticles(fakeRead(files), fakeList(files), "x")).toEqual(
      ["marketplace-kb-launch.md"]
    );
  });

  it("counts only relative markdown links, not external or anchor links", () => {
    const files = {
      "index.md": [
        "- **[Medium post](https://kubestellar.medium.com/some-post)** - external",
        "- **[Docs](/docs/news/reviews)** - root-absolute",
        "- [Anchor](#section)",
        "- **[Reviews](./reviews.md)** - quotes",
      ].join("\n"),
      "reviews.md": "# Reviews",
      "reviews-and-testimonials.md": "# Reviews",
      "marketplace-kb-launch.md": "# Marketplace",
      "marketplace-and-kb-launch.md": "# Marketplace",
      "latest-news.md": "twin",
    };
    expect(findUnlistedArticles(fakeRead(files), fakeList(files), "x")).toEqual(
      ["marketplace-kb-launch.md"]
    );
  });

  it("a link in prose (not a bullet) still counts as a listing", () => {
    const files = {
      "index.md":
        "Read the [reviews](./reviews.md) and the launch in [March](./marketplace-kb-launch.md).",
      "reviews.md": "# Reviews",
      "reviews-and-testimonials.md": "# Reviews",
      "marketplace-kb-launch.md": "# Marketplace",
      "marketplace-and-kb-launch.md": "# Marketplace",
      "latest-news.md": "twin",
    };
    expect(findUnlistedArticles(fakeRead(files), fakeList(files), "x")).toEqual(
      []
    );
  });
});
