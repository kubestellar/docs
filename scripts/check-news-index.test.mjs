/**
 * Unit tests for scripts/check-news-index.mjs - index-completeness
 * detection for the news section. The index is the only reader-facing
 * listing of news articles, so an article that ships without an index
 * row is unreachable except by knowing its URL (the drift class that
 * shipped green four times: #5002, #7753, #7770, #7772).
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { findUnlistedArticles } from "./check-news-index.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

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

// The real-tree enforcement block (issue #8065's script half, the
// check-nav-reachability.test.mjs real-tree shape): the fixture cases
// above pin findUnlistedArticles' logic, but no workflow runs the
// CLI - the check-internal-links.yml step for it never landed (the
// wiring half tracked on #8065) - and a fixture-only suite cannot
// see the real tree. This arm runs the sweep's own CLI against the
// actual docs/content/news tree so an unlisted article fails
// `npm test` (the Vitest workflow's path filters cover scripts/**,
// and CONTRIBUTING's same-PR changelog fold puts CHANGELOG.md - a
// filter entry - in every compliant content PR) instead of shipping
// silently, the four-instance class (#5002, #7753, #7770, #7772)
// the gate exists to close. It goes red the moment the workflow
// step lands too (both surfaces then agree), so it never needs
// removing.
describe("real-tree news index completeness (issue #8065)", () => {
  it("every real news article is listed on the real index", () => {
    const cli = join(__dirname, "check-news-index.mjs");
    let stderr = "";
    try {
      // cwd-independent: the CLI resolves docs/content/news from
      // process.cwd(), so run it with the repo root (two levels up
      // from scripts/) as cwd rather than relying on the runner's
      // ambient cwd.
      execFileSync(process.execPath, [cli], {
        cwd: join(__dirname, ".."),
        stdio: ["ignore", "ignore", "pipe"],
      });
    } catch (err) {
      stderr = err.stderr?.toString() ?? "(no stderr)";
    }
    expect(
      stderr === "",
      `news-index gate red on the real tree (the workflow step for it is unlanded; this arm is the only CI surface):\n${stderr}`
    ).toBe(true);
  });
});
