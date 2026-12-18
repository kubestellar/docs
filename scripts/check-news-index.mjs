#!/usr/bin/env node

/**
 * Fails when a news article file in docs/content/news/ is not referenced
 * by a relative link from the news index (index.md, whose twin
 * latest-news.md must stay byte-identical per check-news-twins.mjs).
 *
 * The index is the only reader-facing listing of news articles - the
 * sidebar nav carries a handful of entries - so an article that ships
 * without an index row is unreachable except by knowing its URL. That
 * drift class has shipped green four times (#5002, #7753, #7770, #7772)
 * because no existing gate compares the index against the file set:
 * check-news-twins.mjs compares twin pairs, check-content-twins.mjs
 * compares declared pairs, and check-internal-links.mjs only verifies
 * that links resolve - never that articles are listed.
 *
 * Usage:
 *   node scripts/check-news-index.mjs
 */

import { readFileSync, readdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { emitNewsIndexObservability } from "./lib/check-gates-observability.mjs";

// Resolved from the working directory (the repo root when run as a
// script or from vitest) so this module needs no __dirname machinery.
const DEFAULT_NEWS_DIR = join(process.cwd(), "docs", "content", "news");

function readFileOrThrow(p) {
  try {
    return readFileSync(p, "utf8");
  } catch (err) {
    throw new Error(`cannot read ${p}: ${err.message}`);
  }
}

// Files that are not articles and must not be indexed. The alias half of
// each byte-identical twin pair (latest-news.md, reviews-and-
// testimonials.md, marketplace-and-kb-launch.md) is covered by listing
// its canonical sibling: check-news-twins.mjs already fails if the two
// drift, so listing one twin proves the route; requiring both would make
// the index carry duplicate links.
const NON_ARTICLES = new Set([
  "index.md",
  "latest-news.md",
  "reviews-and-testimonials.md",
  "marketplace-and-kb-launch.md",
  "nav.yaml",
]);

// The index twins are the only files whose relative links count as
// listings; the alias is checked for identity by check-news-twins.mjs.
const INDEX_FILE = "index.md";

// A relative markdown link to ./<name>.md counts as a listing. External
// links (http...) and non-.md targets are irrelevant to completeness.
const RELATIVE_LINK = /\]\((\.\/[^\s)]+\.md)\)/g;

export function findUnlistedArticles(
  readFile = p => readFileOrThrow(p),
  listDir = p => readdirSync(p),
  newsDir = DEFAULT_NEWS_DIR
) {
  const indexContent = readFile(join(newsDir, INDEX_FILE));
  const listed = new Set();
  for (const match of indexContent.matchAll(RELATIVE_LINK)) {
    listed.add(match[1].replace(/^\.\//, ""));
  }

  const unlisted = [];
  for (const name of listDir(newsDir)) {
    if (!name.endsWith(".md")) continue;
    if (NON_ARTICLES.has(name)) continue;
    if (!listed.has(name)) {
      unlisted.push(name);
    }
  }
  // Deterministic order for stable output and tests.
  unlisted.sort();
  return unlisted;
}

function main() {
  const unlisted = findUnlistedArticles();
  // The bounded record rides every exit path (the same contract the
  // twins gates' CI_OBSERVABILITY lines carry, issue #8082): a green run
  // reports the article count it actually compared, a red run reports
  // the unlisted count before its exit 1, and the step-summary append
  // is best-effort only. The article count is derived here, not passed
  // in, so the record and the walk cannot disagree about what was
  // compared (the checked-nothing signal a dropped count carries).
  emitNewsIndexObservability(
    {
      articles: readdirSync(DEFAULT_NEWS_DIR).filter(
        name => name.endsWith(".md") && !NON_ARTICLES.has(name)
      ).length,
      unlisted: unlisted.length,
    },
    appendFileSync
  );
  if (unlisted.length > 0) {
    console.error(
      "News articles missing from the index (docs/content/news/index.md):"
    );
    for (const name of unlisted) {
      console.error(`  docs/content/news/${name}`);
    }
    console.error(
      "Add a bullet linking ./<file> to the right month section in index.md, " +
        "then copy index.md over latest-news.md (they must stay identical)."
    );
    process.exit(1);
  }
  console.log("OK: every news article is listed on the index.");
}

// Run main only when executed directly, not when imported by tests.
if (process.argv[1] && process.argv[1].endsWith("check-news-index.mjs")) {
  main();
}
