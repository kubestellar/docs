#!/usr/bin/env node

/**
 * Fails when a byte-identical "twin" file pair in docs/content/ drifts
 * apart. Extends scripts/check-news-twins.mjs (#7748's news pairs) to the
 * rest of the duplicate-route files PR #6001 created: the nav-reachability
 * allowlist in scripts/check-nav-reachability.mjs is the source-driven
 * inventory of intentional duplicates (every entry whose reason says
 * "byte-identical twin of ..."), so this gate reads its pair list from
 * there rather than keeping a second hand-maintained list that could
 * itself rot (issue #7970).
 *
 * Pairs are read as: an allowlist entry whose reason names another file
 * ("byte-identical twin of X" / "twin of X") pairs the allowlisted alias
 * with that named file. The named file's path resolves against the same
 * docs/content root the allowlist uses.
 *
 * Usage:
 *   node scripts/check-content-twins.mjs
 *
 * Exit contract: 0 when every pair is byte-identical, 1 with a per-pair
 * list on drift (copy the canonical file over its alias, or edit both).
 */

import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  NAV_REACHABILITY_ALLOWLIST,
} from "./check-nav-reachability.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONTENT_DIR = join(__dirname, "..", "docs", "content");

// Allowlist reasons that name a twin: "byte-identical twin of X (…)",
// "twin of X (…)". The captured path is the canonical file.
const TWIN_REASON = /^(?:byte-identical )?twin of ([^ (]+)/;

/**
 * Resolve a reason-named target against the alias's entry: allowlist
 * reasons name targets three ways — content-relative (`news/index.md`,
 * `multi-plugin/readme.md`), a bare filename in the alias's own
 * directory (`contributing/governance-inc.md` names `governance.md`),
 * or a bare filename one level up from a nested alias
 * (`contributing/security/security-inc.md` names `security.md` at
 * `contributing/security.md`). Try each in order; return null when none
 * exists (the pair is skipped — the reachability gate owns missing
 * files). Pure; exported for tests.
 */
export function resolveTwinTarget(
  named,
  alias,
  exists = (p) => {
    try {
      readFileSync(join(CONTENT_DIR, p));
      return true;
    } catch {
      return false;
    }
  }
) {
  if (exists(named)) return named;
  const segs = alias.split("/");
  const candidates = [
    // the alias's own directory
    segs.slice(0, -1).concat(named).join("/"),
    // the parent of the alias's directory (nested -inc.md shapes)
    segs.slice(0, -2).concat(named).join("/"),
  ];
  for (const c of candidates) {
    if (exists(c)) return c;
  }
  return null;
}

/**
 * Extract [canonical, alias] pairs from the reachability allowlist,
 * resolving each reason-named target. Pure; exported for tests.
 */
export function twinPairsFromAllowlist(
  allowlist = NAV_REACHABILITY_ALLOWLIST,
  exists = undefined
) {
  const pairs = [];
  for (const [alias, reason] of Object.entries(allowlist)) {
    const m = TWIN_REASON.exec(reason);
    if (!m) continue;
    const canonical = resolveTwinTarget(m[1], alias, exists);
    if (!canonical) continue;
    pairs.push([canonical, alias]);
  }
  return pairs.sort((a, b) => a[0].localeCompare(b[0]));
}

/**
 * Compare each pair's bytes. Returns the drifted pairs.
 * Pure; exported for tests.
 */
export function findContentTwinDrifts(
  readFile = (p) => readFileSync(p, "utf8"),
  contentDir = CONTENT_DIR,
  pairs = twinPairsFromAllowlist(),
) {
  const drifts = [];
  for (const [canonical, alias] of pairs) {
    let a, b;
    try {
      a = readFile(join(contentDir, canonical));
      b = readFile(join(contentDir, alias));
    } catch {
      // A missing member of a pair is a reachability/typing problem the
      // nav-reachability and links gates already report; skip here.
      continue;
    }
    if (a !== b) {
      drifts.push({ canonical, alias });
    }
  }
  return drifts;
}

function main() {
  const pairs = twinPairsFromAllowlist();
  const drifts = findContentTwinDrifts(undefined, undefined, pairs);
  if (drifts.length > 0) {
    console.error(
      "Content twin files have drifted; both routes must serve identical content:",
    );
    for (const { canonical, alias } of drifts) {
      console.error(`  docs/content/${canonical} != docs/content/${alias}`);
    }
    console.error(
      "Copy the canonical file over its alias (or edit both) and re-run.",
    );
    process.exit(1);
  }
  console.log(`OK: ${pairs.length} content twin pairs identical.`);
}

// Run main only when executed directly, not when imported by tests.
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main();
}
