#!/usr/bin/env node

/**
 * Fails when a gh-aw workflow source (.github/workflows/<name>.md) no
 * longer matches the hashes recorded in its compiled <name>.lock.yml.
 * A stale lock file makes every run fail activation with E009
 * CONFIG_HASH_MISMATCH (kubestellar/docs#7423).
 *
 * Two hashes are checked, matching what gh-aw records in the lock's
 * `# gh-aw-metadata` line:
 *
 *   1. frontmatter_hash — sha256 of canonical JSON of
 *      {"frontmatter-text", "template-expressions"} over the frontmatter
 *      plus any env./vars. template expressions found in the body
 *      (gh-aw's frontmatter_hash_pure.cjs). The original #7479 check.
 *   2. body_hash — sha256 of the source's prompt body (everything after
 *      the closing `---`, LF-normalized and trimmed). gh-aw records this
 *      in every lock compiled with body-hash support, and every lock's
 *      agent job runtime-imports the `.md` body
 *      (`GH_AW_PROMPT_CONTENT_0005: "{{#runtime-import ...}}"`), so a
 *      body-only edit changes what the scheduled agent actually does
 *      while leaving frontmatter_hash — and therefore the original check
 *      — unchanged. gh-aw's own runtime activation check only enforces
 *      the body hash when GH_AW_STALE_CHECK_FULL=true, which none of
 *      this repo's compiled locks set, so the PR-time gate is the only
 *      place this half of the contract is verified.
 *
 * Hash comparison only; the gh aw extension is not required.
 *
 * A lock with no body_hash recorded (predating body-hash support) is a
 * skip, not a failure — same treatment as a missing frontmatter_hash.
 *
 * Usage:
 *   node scripts/check-aw-lock-drift.mjs
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WORKFLOWS_DIR = join(__dirname, "..", ".github", "workflows");

function extractFrontmatterAndBody(content) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines[0].trim() !== "---") return { frontmatter: "", body: lines.join("\n") };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end === -1) throw new Error("frontmatter not properly closed");
  return {
    frontmatter: lines.slice(1, end).join("\n"),
    body: lines.slice(end + 1).join("\n"),
  };
}

function relevantExpressions(body) {
  const found = new Set();
  for (const m of body.matchAll(/\$\{\{([^}]+)\}\}/g)) {
    const inner = m[1].trim();
    if (inner.includes("env.") || inner.includes("vars.")) found.add(m[0]);
  }
  return [...found].sort();
}

// Keys sorted, compact JSON: matches gh-aw's marshalSorted for this shape.
function canonicalJSON(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJSON(value[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function computeFrontmatterHash(mdContent) {
  const { frontmatter, body } = extractFrontmatterAndBody(mdContent);
  const canonical = { "frontmatter-text": frontmatter.trim() };
  const expressions = relevantExpressions(body);
  if (expressions.length > 0) canonical["template-expressions"] = expressions;
  return createHash("sha256").update(canonicalJSON(canonical), "utf8").digest("hex");
}

/**
 * Compute the body hash the way gh-aw's frontmatter_hash_pure.cjs does:
 * sha256 over the source's prompt body (everything after the closing
 * `---`), LF-normalized and trimmed. None of this repo's workflow
 * sources declare an `imports:` frontmatter list, so the
 * sorted-imported-bodies join gh-aw appends when they exist is not
 * needed here; if a source ever gains imports, extend this to match
 * gh-aw's collectImportedBodies (sorted normalized bodies joined with
 * "\n---\n" after the main body).
 *
 * The runtime-import directive means this body is exactly what the
 * compiled lock's agent job executes, so a body edit without a lock
 * recompile is a behavior change that ships unreviewed by the compiled
 * artifact — the drift this gate exists to catch.
 */
export function computeBodyHash(mdContent) {
  const { body } = extractFrontmatterAndBody(mdContent);
  const normalized = body.trim().replace(/\r\n/g, "\n");
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function extractLockHash(lockContent) {
  for (const line of lockContent.split("\n")) {
    const meta = line.match(/^#\s*gh-aw-metadata:\s*(\{.+\})/);
    if (meta) {
      try {
        const h = JSON.parse(meta[1]).frontmatter_hash;
        if (h) return h;
      } catch {
        // fall through to legacy format
      }
    }
    if (line.startsWith("# frontmatter-hash: ")) return line.slice(20).trim();
  }
  return "";
}

/**
 * Extract the body_hash from the lock's `# gh-aw-metadata` JSON comment.
 * The legacy `# frontmatter-hash:` line format predates body-hash support
 * entirely, so there is no legacy fallback: an empty string means the lock
 * was compiled before body hashes existed and the body check is skipped.
 */
export function extractLockBodyHash(lockContent) {
  for (const line of lockContent.split("\n")) {
    const meta = line.match(/^#\s*gh-aw-metadata:\s*(\{.+\})/);
    if (meta) {
      try {
        const h = JSON.parse(meta[1]).body_hash;
        if (h) return h;
      } catch {
        // malformed metadata JSON: no body hash to check
      }
      return "";
    }
  }
  return "";
}

function main() {
  const stale = [];
  let checked = 0;

  for (const file of readdirSync(WORKFLOWS_DIR).sort()) {
    if (!file.endsWith(".md")) continue;
    const name = file.slice(0, -3);
    const lockFile = `${name}.lock.yml`;
    if (!existsSync(join(WORKFLOWS_DIR, lockFile))) continue;

    const lockContent = readFileSync(join(WORKFLOWS_DIR, lockFile), "utf8");
    const mdContent = readFileSync(join(WORKFLOWS_DIR, file), "utf8");

    const recorded = extractLockHash(lockContent);
    if (!recorded) {
      console.log(`skip  ${lockFile}: no frontmatter_hash recorded`);
      continue;
    }
    checked++;

    const actualFrontmatter = computeFrontmatterHash(mdContent);
    if (actualFrontmatter !== recorded) {
      stale.push({
        file,
        lockFile,
        kind: "frontmatter",
        recorded,
        actual: actualFrontmatter,
      });
      continue;
    }

    const recordedBody = extractLockBodyHash(lockContent);
    if (!recordedBody) {
      console.log(`ok    ${file} matches ${lockFile} (frontmatter; lock predates body_hash, body not checked)`);
      continue;
    }
    const actualBody = computeBodyHash(mdContent);
    if (actualBody === recordedBody) {
      console.log(`ok    ${file} matches ${lockFile} (frontmatter + body)`);
    } else {
      stale.push({
        file,
        lockFile,
        kind: "body",
        recorded: recordedBody,
        actual: actualBody,
      });
    }
  }

  for (const s of stale) {
    const what = s.kind === "body" ? `body of ${s.file} changed` : `frontmatter of ${s.file} changed`;
    console.error(
      `::error file=.github/workflows/${s.lockFile}::${s.lockFile} is stale: ${what} ` +
        `(lock ${s.recorded.slice(0, 12)}..., source ${s.actual.slice(0, 12)}...). ` +
        `Run \`gh aw compile ${s.file.slice(0, -3)}\` and commit the regenerated ${s.lockFile}. ` +
        `A stale lock fails every run with E009 CONFIG_HASH_MISMATCH.`
    );
  }
  if (stale.length > 0) process.exit(1);
  console.log(`${checked} gh-aw workflow(s) in sync with their lock files`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
