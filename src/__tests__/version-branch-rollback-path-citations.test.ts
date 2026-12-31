/**
 * Path-citation drift invariants for
 * runbooks/version-branch-rollback.md: every repository path the
 * runbook cites in backticks must resolve to a real file or
 * directory in the tree.
 *
 * The founding gap this suite closes (issue #8317): the runbook
 * taught `src/config/versions.ts` in five places - a file PR #6986
 * deleted on 2026-09-17 when it split the config into the
 * `src/config/versions/` directory - and one of those cites was the
 * detection section's instruction to "check
 * `src/config/versions.ts` history on `main`" during a suspected
 * unauthorized version-routing change. A responder running that
 * check as written got a git log that stopped at the September
 * refactor while the real config carried 20+ sync commits since,
 * silently misdiagnosing "no recent config changes" in exactly the
 * incident window the runbook exists for. No existing gate caught
 * the class: the doc-drift family pins counts, links, workflow
 * facts and alert series, but nothing validated that a repository
 * path cited in a runbook resolves to a real file.
 *
 * Invariants (all pure filesystem reads; no network, no API calls):
 *
 *   1. Every backticked token in the runbook that looks like an
 *      in-repo path (starts with one of the known repo prefixes and
 *      carries a file-ish shape) resolves to an existing file or
 *      directory. A runbook that cites a deleted, renamed or
 *      typo'd path misdirects an on-call responder with no red
 *      check anywhere.
 *   2. The extraction is structurally alive: the runbook carries at
 *      least one path in each watched prefix family (a prefix that
 *      stops appearing would silently shrink the walk the same way
 *      a YAML restructure turns a coverage gate into a permanent
 *      pass).
 *
 * Scoped to this one runbook (the repo's per-runbook opt-in
 * doc-drift family shape) rather than the whole catalog: the family
 * lands one suite per runbook as findings surface, and #8317 is
 * this runbook's instance.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..");
const RUNBOOK = join(REPO_ROOT, "runbooks", "version-branch-rollback.md");

/** Repository prefixes whose backticked cites are file paths a
 * responder is meant to open or run git commands against. Docs
 * content paths (`docs/...`) are deliberately excluded: the runbook
 * cites branch-shaped placeholders like `docs/console/<version>`
 * that are git refs, not tree paths. */
const PATH_PREFIXES = [
  "src/",
  "scripts/",
  "cluster-objects/",
  "public/",
  ".github/",
] as const;

function read(p: string): string {
  return readFileSync(p, "utf8");
}

/** Extracts every backticked token that starts with a watched
 * prefix. */
function extractCitedPaths(runbook: string): string[] {
  const paths: string[] = [];
  for (const m of runbook.matchAll(/`([^`\n]+)`/g)) {
    const token = m[1];
    if (PATH_PREFIXES.some(p => token.startsWith(p))) {
      paths.push(token);
    }
  }
  return paths;
}

describe("version-branch-rollback runbook path citations", () => {
  const runbook = read(RUNBOOK);
  const cited = extractCitedPaths(runbook);

  it("the runbook cites at least one path per watched prefix (the walk is alive)", () => {
    // Claim 2: a prefix family that stops appearing in the runbook
    // would silently shrink this gate's coverage; each must hold at
    // least one cite today (and the extraction must have found
    // something at all).
    expect(cited.length).toBeGreaterThan(0);
    for (const prefix of ["src/", "scripts/", ".github/", "public/"]) {
      expect(
        cited.some(p => p.startsWith(prefix)),
        `the runbook no longer cites any ${prefix}... path - check whether the path vocabulary moved`
      ).toBe(true);
    }
  });

  it("every cited repository path resolves to a real file or directory", () => {
    // Claim 1: the founding instance (src/config/versions.ts cited
    // after #6986 deleted it) fails here; any future rename or
    // typo'd path fails the moment it lands. Placeholders carrying
    // `<` (e.g. `docs/<project>/<version>`-shaped cites under a
    // watched prefix) are skipped: they name a shape, not a path;
    // so are globs (`.github/workflows/*`, the agent-token scope
    // sentence at the runbook's tail), which name a set.
    const unresolved: string[] = [];
    for (const token of cited) {
      if (/[<*>[?]/.test(token)) continue;
      if (!existsSync(join(REPO_ROOT, token))) {
        unresolved.push(token);
      }
    }
    expect(
      unresolved,
      `cited path(s) that resolve to nothing in the tree (a responder following them lands nowhere): ${unresolved.join(", ")}`
    ).toEqual([]);
  });

  it("the version config surface is cited by its live path, not the pre-#6986 file", () => {
    // The mirror arm for the founding instance: if the config is
    // ever re-collapsed into a single file, this runbook and this
    // assertion must move together - the cite must track whatever
    // shape `src/config/versions` holds.
    expect(runbook).not.toContain("src/config/versions.ts");
    expect(
      existsSync(join(REPO_ROOT, "src/config/versions")),
      "the live config surface moved again - repoint the runbook's cites in the same change"
    ).toBe(true);
    expect(runbook).toContain("src/config/versions/");
  });
});
