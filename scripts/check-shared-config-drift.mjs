#!/usr/bin/env node

/**
 * Fails when the committed public/config/shared.json no longer matches what
 * the canonical generator (scripts/generate-shared-config.ts) would produce
 * from src/config/versions/ (kubestellar/docs#7735).
 *
 * The single-source-of-truth contract (PR #2582) says versions/ is canonical
 * and generate-shared-config.ts is the mechanism that keeps shared.json in
 * sync. Nothing enforced it: the generator runs only as `prebuild` inside the
 * build, where it silently rewrites the artifact, so a drifted committed file
 * was invisible until someone ran the generator by hand. Meanwhile
 * scripts/update-version.js writes shared.json directly (documented as a
 * release-workflow convenience) with different insertion semantics and
 * warning-only regex paths, so the two writers' outputs diverged — the
 * committed file carried console "0.3.43" at the end of the version map while
 * the TS source carries it at the top.
 *
 * This check runs the generator's own transformation in memory — the exact
 * helpers generate-shared-config.ts uses (buildVersionsAndProjects,
 * deriveEditBaseUrls, mergeSharedConfig) over the real version data — renders
 * the result with the generator's serialization (JSON.stringify(..., null, 2)
 * + "\n"), and compares against the committed file with the `updatedAt` line
 * excluded (it is a timestamp stamped by every run and carries no drift
 * signal).
 *
 * Run through tsx (the same runner the generator's prebuild and
 * check-internal-links use): the versions module and the helpers are
 * TypeScript with extensionless relative imports that plain node cannot
 * resolve. The vitest suite also runs this comparison against the real
 * tree (check-shared-config-drift.test.mjs's "real tree" describe block),
 * so a drifted shared.json fails `npm test` even where this CLI is not
 * invoked directly (docs#7735's interim enforcement).
 *
 * Usage:
 *   npm run check:shared-config
 *   npx tsx scripts/check-shared-config-drift.mjs
 *
 * Exits 1 with the differing JSON keys when the files diverge; exits 0 with
 * an in-sync line otherwise. Mirrors scripts/check-aw-lock-drift.mjs, the
 * repo's existing generated-artifact drift gate.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
// tsx resolves these TS modules (extensionless relative imports); under plain
// node they would fail with ERR_MODULE_NOT_FOUND. The vitest suite imports
// this file's exported pure helpers, which never touch these imports.
const { PROJECTS } = await import("../src/config/versions/index.ts");
const {
  buildVersionsAndProjects,
  deriveEditBaseUrls,
  mergeSharedConfig,
  parseExistingSharedConfig,
} = await import("./generate-shared-config-helpers.ts");

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
const sharedJsonPath = join(repoRoot, "public", "config", "shared.json");

/** The only line excluded from comparison: a run timestamp, not content. */
const UPDATED_AT_LINE = /^  "updatedAt": ".*",?$/;

/**
 * Render a shared-config object exactly the way the canonical generator
 * serializes it, so the comparison is byte-level after the updatedAt line
 * is blanked on both sides.
 *
 * @param {Record<string, unknown>} sharedConfig - the merged config object
 * @returns {string} the generator-shaped serialization
 */
export function renderCanonical(sharedConfig) {
  return JSON.stringify(sharedConfig, null, 2) + "\n";
}

/**
 * Blank the updatedAt line in a serialized shared.json so two serializations
 * that differ only by run timestamp compare equal.
 *
 * @param {string} serialized - shared.json contents (or canonical render)
 * @returns {string} same text with the updatedAt value removed
 */
export function blankUpdatedAt(serialized) {
  return serialized
    .split("\n")
    .map((line) =>
      UPDATED_AT_LINE.test(line)
        ? line.replace(/("updatedAt": ").*(")$/, "$1$2")
        : line,
    )
    .join("\n");
}

/**
 * List the JSON keys at which two shared.json serializations diverge, for
 * the ::error message. Compares the parsed objects key-by-key (deep) rather
 * than diffing text, so the message names the drifted field. Key ORDER is
 * compared separately by the caller via the serialized text.
 *
 * @param {string} committed - the committed shared.json text
 * @param {string} canonical - the generator's render
 * @returns {string[]} dotted key paths that differ (empty when content-equal)
 */
export function diffKeys(committed, canonical) {
  const a = JSON.parse(committed);
  const b = JSON.parse(canonical);
  const out = [];
  /**
   * @param {Record<string, unknown>} x
   * @param {Record<string, unknown>} y
   */
  const walk = (x, y, prefix) => {
    const keys = new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})]);
    for (const key of keys) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (path === "updatedAt") continue; // run timestamp, not content
      const xv = x?.[key];
      const yv = y?.[key];
      const bothObjects =
        xv && yv && typeof xv === "object" && typeof yv === "object" &&
        !Array.isArray(xv) && !Array.isArray(yv);
      if (bothObjects) {
        walk(xv, yv, path);
      } else if (JSON.stringify(xv) !== JSON.stringify(yv)) {
        out.push(path);
      }
    }
  };
  walk(a, b, "");
  return out;
}

function main() {
  const committed = readFileSync(sharedJsonPath, "utf8");
  const existing = parseExistingSharedConfig(committed);
  const { versions, projects } = buildVersionsAndProjects(PROJECTS);
  const editBaseUrls = deriveEditBaseUrls(
    existing.editBaseUrls,
    PROJECTS.kubestellar.versions.latest?.branch,
  );
  const canonical = renderCanonical(
    mergeSharedConfig(existing, versions, projects, editBaseUrls),
  );

  if (blankUpdatedAt(committed) === blankUpdatedAt(canonical)) {
    console.log("shared.json is in sync with src/config/versions/");
    return;
  }

  const keys = diffKeys(committed, canonical).slice(0, 10);
  const orderOnly = keys.length === 0;
  console.error(
    "::error file=public/config/shared.json::shared.json is stale: it no longer " +
      "matches what scripts/generate-shared-config.ts produces from " +
      "src/config/versions/." +
      (orderOnly
        ? " Content matches but key order differs from the TS source order" +
          " (the two writers insert new versions in different positions)."
        : ` Differing keys: ${keys.join(", ")}.`) +
      " Run `npx tsx scripts/generate-shared-config.ts` and commit the " +
      "regenerated file. update-version.js writes shared.json directly with " +
      "different insertion semantics; the canonical generator is the arbiter " +
      "(docs#7735).",
  );
  process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
