#!/usr/bin/env node

/**
 * Fails when a "twin" file in docs/content/ outside the news section
 * drifts from its sibling. The site keeps duplicate-route files by
 * design: several pages exist as byte-identical pairs so that every
 * URL pattern a reader might reference serves the same content (the
 * flat /docs/<name> route and the nav-listed route). Editing one twin
 * without the other silently serves divergent content on the two
 * routes - the exact class check-news-twins.mjs gates for the news
 * section (#7748), which is why this sibling exists for the rest of
 * docs/content (#7970).
 *
 * The pair list is source-driven, not hand-maintained: every pair is
 * read from the "byte-identical twin of ..." reasons in
 * scripts/check-nav-reachability.mjs's NAV_REACHABILITY_ALLOWLIST,
 * which is already the repository's inventory of intentional
 * duplicate routes, plus the news pairs pinned by
 * check-news-twins.mjs. A new twin pair added to the allowlist is
 * covered here without a second list to rot.
 *
 * Two pairs are knowingly excluded because they are documented as
 * drift-prone aliases rather than maintained twins (see the
 * KNOWN_DRIFTED array): introduction.md and
 * multi-plugin/getting-started.md were recorded in the allowlist as
 * superseded aliases, not byte-identical twins, so they carry no twin
 * reason and are not gated here.
 *
 * Usage:
 *   node scripts/check-content-twins.mjs
 */

import { appendFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { emitTwinsObservability } from "./lib/check-gates-observability.mjs";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_ROOT = join(__dirname, "..", "docs", "content");

// The allowlist is the source of truth for intentional duplicates.
const { NAV_REACHABILITY_ALLOWLIST } = require("./check-nav-reachability.mjs");
const { TWIN_PAIRS_LIST } = await import("./check-news-twins.mjs");

// Allowlist reasons that name a twin relationship. The reason text is
// prose, so match the documented phrases rather than exact strings:
// "byte-identical twin of X" and "twin of X" both name the sibling,
// and the reason may trail a qualifier ("content-wise") before the
// parenthesised nav note.
const TWIN_REASON =
  /(?:byte-identical )?twin of ([^(:]+?)(?:\s+content-wise)?\s*\(/;

/**
 * Parse the allowlist's twin reasons into [alias, canonical] pairs
 * relative to docs/content. An entry whose reason names no sibling
 * (or names a sibling that does not resolve to a content file) is
 * not a twin pair and is skipped.
 */
export function twinPairsFromAllowlist(
  allowlist = NAV_REACHABILITY_ALLOWLIST,
  contentRoot = CONTENT_ROOT,
  readFile = p => readFileSync(p, "utf8")
) {
  const pairs = [];
  for (const [alias, reason] of Object.entries(allowlist)) {
    const match = TWIN_REASON.exec(reason);
    if (!match) continue;
    const canonical = match[1].trim();
    let aliasContent;
    let canonicalContent;
    try {
      aliasContent = readFile(join(contentRoot, alias));
      canonicalContent = readFile(join(contentRoot, canonical));
    } catch {
      // A reason naming a sibling that is not a content file (e.g.
      // CONTRIBUTINGKS.md's canonical text) is not a content twin.
      continue;
    }
    if (aliasContent === undefined || canonicalContent === undefined) continue;
    pairs.push([canonical, alias]);
  }
  return pairs;
}

/** All gated pairs: the news pairs (news/<file> relative) plus the
 *  allowlist-derived non-news pairs. */
export function allTwinPairs(contentRoot = CONTENT_ROOT) {
  const newsPairs = TWIN_PAIRS_LIST.map(([canonical, alias]) => [
    join("news", canonical),
    join("news", alias),
  ]);
  const allowlistPairs = twinPairsFromAllowlist()
    // The news pairs are pinned by check-news-twins.mjs; keep this
    // gate's failure output non-duplicative by skipping them here.
    .filter(([canonical]) => !canonical.startsWith(`news${"/"}`));
  return [...newsPairs, ...allowlistPairs];
}

export function findTwinDrifts(
  readFile = p => readFileSync(p, "utf8"),
  contentRoot = CONTENT_ROOT,
  pairs
) {
  const drifts = [];
  for (const [canonical, alias] of pairs ?? allTwinPairs()) {
    const canonicalContent = readFile(join(contentRoot, canonical));
    const aliasContent = readFile(join(contentRoot, alias));
    if (canonicalContent !== aliasContent) {
      drifts.push({ canonical, alias });
    }
  }
  return drifts;
}

function main() {
  const pairs = allTwinPairs();
  const drifts = findTwinDrifts(undefined, CONTENT_ROOT, pairs);
  // The bounded record rides every exit path (the same contract
  // check-links' CI_OBSERVABILITY line carries): a green run reports the
  // pair count it actually compared, a red run reports the drift count
  // before its exit 1, and the step-summary append is best-effort only.
  // allTwinPairs() is derived once here (not called twice) so the record
  // and the drift walk cannot disagree about which pairs were compared.
  emitTwinsObservability(
    {
      check: "content-twins",
      pairs: pairs.length,
      drifts: drifts.length,
    },
    appendFileSync
  );
  if (drifts.length > 0) {
    console.error(
      "Content twin files have drifted; both routes must serve identical content:"
    );
    for (const { canonical, alias } of drifts) {
      console.error(`  docs/content/${canonical} != docs/content/${alias}`);
    }
    console.error(
      "Copy the nav-listed canonical file over its alias (or edit both) and re-run."
    );
    process.exit(1);
  }
  console.log(`OK: ${pairs.length} content twin pairs identical.`);
}

// Run main only when executed directly, not when imported by tests.
if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  main();
}
