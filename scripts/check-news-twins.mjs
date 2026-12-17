#!/usr/bin/env node

/**
 * Fails when a byte-identical "twin" file in docs/content/news/ drifts
 * from its sibling. The news section keeps duplicate route files by
 * design: index.md and latest-news.md must stay identical because both
 * build live routes (/docs/news/index from the sidebar,
 * /docs/news/latest-news from the navbar and footer), as do the
 * reviews.md / reviews-and-testimonials.md and marketplace-kb-launch.md /
 * marketplace-and-kb-launch.md pairs. Editing one twin without the other
 * silently serves different content on the two routes.
 *
 * Usage:
 *   node scripts/check-news-twins.mjs
 */

import { appendFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { emitTwinsObservability } from "./lib/check-gates-observability.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const NEWS_DIR = join(__dirname, "..", "docs", "content", "news");

// Twin pairs: [canonical, alias]. The canonical name is the one the
// sidebar nav.yaml references; the alias is the duplicate route.
const TWIN_PAIRS = [
  ["index.md", "latest-news.md"],
  ["reviews.md", "reviews-and-testimonials.md"],
  ["marketplace-kb-launch.md", "marketplace-and-kb-launch.md"],
];

export function findTwinDrifts(
  readFile = p => readFileSync(p, "utf8"),
  newsDir = NEWS_DIR,
  pairs = TWIN_PAIRS
) {
  const drifts = [];
  for (const [canonical, alias] of pairs) {
    const canonicalContent = readFile(join(newsDir, canonical));
    const aliasContent = readFile(join(newsDir, alias));
    if (canonicalContent !== aliasContent) {
      drifts.push({ canonical, alias });
    }
  }
  return drifts;
}

export const TWIN_PAIRS_LIST = TWIN_PAIRS;

function main() {
  const drifts = findTwinDrifts();
  // The bounded record rides every exit path (the same contract
  // check-links' CI_OBSERVABILITY line carries): a green run reports the
  // pair count it actually compared, a red run reports the drift count
  // before its exit 1, and the step-summary append is best-effort only.
  emitTwinsObservability(
    {
      check: "news-twins",
      pairs: TWIN_PAIRS.length,
      drifts: drifts.length,
    },
    appendFileSync
  );
  if (drifts.length > 0) {
    console.error(
      "News twin files have drifted; both routes must serve identical content:"
    );
    for (const { canonical, alias } of drifts) {
      console.error(
        `  docs/content/news/${canonical} != docs/content/news/${alias}`
      );
    }
    console.error(
      "Copy the canonical file over its alias (or edit both) and re-run."
    );
    process.exit(1);
  }
  console.log(`OK: ${TWIN_PAIRS.length} news twin pairs identical.`);
}

// Run main only when executed directly, not when imported by tests.
if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  main();
}
