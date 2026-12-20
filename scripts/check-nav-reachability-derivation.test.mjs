/**
 * The derivation gate for check-nav-reachability.mjs's hand-maintained
 * mirrors (issue #8108, the #1117 class settled by the accepted
 * console-marketplace ruling: derive from the source of truth, fail on
 * disagreement, in both directions).
 *
 * The nav-reachability gate (the #7770 Option A ruling) decides each
 * nav.yaml's resolution base from two literals inside
 * scripts/check-nav-reachability.mjs:
 *
 *   - PROJECT_IDS (inside navFileSeeds): the set of one-segment
 *     nav-relative directories whose nav roots at its own directory
 *     (project navs) instead of the content root. It mirrors the
 *     non-root project ids of the PROJECTS registry in
 *     src/config/versions/lookup.ts — the script states the reason for
 *     the literal ("plain node cannot load" the TS module), and until
 *     this file nothing held the two together.
 *   - the ROOT_SHARED_PAGES seed array (inside main): the three root
 *     pages page-map.ts registers by hand as routes. It mirrors
 *     ROOT_SHARED_PAGES in src/app/docs/page-map.ts.
 *
 * When either mirror disagrees with its registry the walk runs on the
 * wrong seed set and the verdict is wrong in both directions: a
 * registered project missing from PROJECT_IDS turns every nav entry it
 * lists into a false orphan (whose remedy text instructs allowlist
 * poisoning), and a dead project left in PROJECT_IDS keeps seeding from
 * a nav the site no longer renders.
 *
 * The suite derives each mirror's authority and holds the literal to it
 * in BOTH directions, the same shape as the mode-registry gate
 * (scripts/lib/startup-failure-patrol-mode-registry.test.mjs, the
 * #8025 port of console-kb #4315 the issue names as local precedent):
 * a registry project missing from the mirror fails, a mirror entry with
 * no registry project fails, and the source-reading derivations fail
 * loudly when their needle moves (no vacuous green over an empty set).
 *
 * Pure filesystem/module reads: no network, no workflow edits — the
 * Vitest workflow's scripts/** path filter already covers this file
 * (pinned by src/__tests__/check-workflow-paths.test.ts), and vitest
 * resolves the TS registry fine where plain node cannot.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PROJECTS } from "../src/config/versions/lookup";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = join(__dirname, "check-nav-reachability.mjs");
const PAGE_MAP_PATH = join(
  __dirname,
  "..",
  "src",
  "app",
  "docs",
  "page-map.ts"
);

const script = readFileSync(SCRIPT_PATH, "utf8");
const pageMap = readFileSync(PAGE_MAP_PATH, "utf8");

/**
 * Derivation 1 (authority): the non-root project ids from the
 * PROJECTS registry. `basePath` is the site's own notion of a
 * project's nav directory relative to docs/content ("console",
 * "a2a", ...; the kubestellar root project's basePath is ""), which
 * is exactly the vocabulary PROJECT_IDS mirrors: navRelToContent of a
 * project nav is `docs/content/<basePath>/nav.yaml` relativized, and
 * the root nav's "" keys the content-root branch of the same ternary.
 */
function registryProjectIds() {
  return Object.values(PROJECTS)
    .map(p => p.basePath)
    .filter(basePath => basePath !== "");
}

/**
 * Derivation 2 (mirror): the PROJECT_IDS literal from the script's
 * own text. The `new Set([...])` block inside navFileSeeds; the
 * entries are the double-quoted one-line string literals between the
 * constructor's parens. The derivation anchors on the assignment's
 * own name so a rename fails the found-something assertion below
 * instead of quietly matching some other array.
 */
function mirroredProjectIds() {
  const block = script.split("const PROJECT_IDS = new Set([", 2)[1] ?? "";
  const body = block.split("]);", 2)[0] ?? "";
  const ids = [];
  for (const line of body.split("\n")) {
    const match = line.match(/^\s*"([a-z0-9-]+)",?\s*$/);
    if (match) ids.push(match[1]);
  }
  return ids;
}

/**
 * Derivation 3 (authority): ROOT_SHARED_PAGES from page-map.ts's own
 * text. The `as const` array literal is the registered-routes
 * declaration; text-parsing it (rather than importing page-map.ts)
 * keeps this suite free of the module's Next.js/nextra import chain,
 * the same trade the page-map-defensive-arms drift suite makes.
 */
function registeredRootSharedPages() {
  const match = pageMap.match(
    /const ROOT_SHARED_PAGES = \[([^\]]*)\] as const/
  );
  if (!match) return null;
  return [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
}

/**
 * Derivation 4 (mirror): the ROOT_SHARED_PAGES seed array from the
 * nav-reachability script's main(), the `for (const root of [...])`
 * loop that seeds the hand-registered root pages. Anchored on the
 * loop head the comment above it names ("page-map.ts registers three
 * root pages by hand").
 */
function mirroredRootSharedPages() {
  const match = script.match(/for \(const root of \[([^\]]*)\]\) \{/);
  if (!match) return null;
  return [...match[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
}

describe("check-nav-reachability.mjs PROJECT_IDS mirror (issue #8108)", () => {
  it("the derivations found the registry, the literal and the comment's count", () => {
    // The regex-rot guard (the mode-registry gate's shape): if either
    // side's reading shape changes, these assertions fail loudly here
    // first instead of every pin below quietly vacuously passing on
    // an empty set.
    const registry = registryProjectIds();
    expect(
      registry.length,
      "the PROJECTS registry derivation found no non-root projects: lookup.ts moved or every project gained an empty basePath - update registryProjectIds() in the same change"
    ).toBeGreaterThan(0);
    expect(
      new Set(registry).size,
      "the PROJECTS registry has two projects with the same basePath"
    ).toBe(registry.length);

    const mirror = mirroredProjectIds();
    expect(
      mirror.length,
      "the PROJECT_IDS literal was not found in scripts/check-nav-reachability.mjs: the assignment moved, was renamed, or changed shape - update mirroredProjectIds() in the same change"
    ).toBeGreaterThan(0);
    expect(
      new Set(mirror).size,
      "the PROJECT_IDS literal lists a project id twice"
    ).toBe(mirror.length);
  });

  it("every registered non-root project is in the PROJECT_IDS mirror", () => {
    // Forward direction: a new project registered in PROJECTS without
    // its mirror entry turns every page its nav lists into a false
    // orphan whose remedy text instructs allowlist poisoning, and
    // every nav entry silently resolves against the content root
    // instead of the project directory (the #8108 under-seed drift).
    const missing = registryProjectIds().filter(
      id => !mirroredProjectIds().includes(id)
    );
    expect(
      missing,
      `PROJECTS registry project(s) missing from PROJECT_IDS in scripts/check-nav-reachability.mjs: ${missing.join(", ")} - their nav entries resolve against the content root instead of the project directory and their pages read as false orphans (the #1117 class)`
    ).toEqual([]);
  });

  it("every PROJECT_IDS mirror entry is a registered non-root project", () => {
    // Reverse direction: a deregistered project (or a typo'd id) left
    // in the mirror keeps seeding from a nav the site no longer
    // renders (the #8108 over-seed drift).
    const stale = mirroredProjectIds().filter(
      id => !registryProjectIds().includes(id)
    );
    expect(
      stale,
      `PROJECT_IDS in scripts/check-nav-reachability.mjs names project(s) with no PROJECTS registry entry: ${stale.join(", ")} - a deregistered or misspelled project keeps seeding from a nav the site no longer renders (the mirror direction of the #1117 class)`
    ).toEqual([]);
  });

  it("the script's registry-size comment matches the PROJECTS registry", () => {
    // The comment above the literal ("the six project ids the site
    // registers") is the third lockstep site: it counts the registry,
    // not the mirror, so a project landing that forgets to bump it
    // ships a comment that misstates the registry the literal is
    // supposed to mirror. Pin the count to Object.keys(PROJECTS)
    // (all projects, root included).
    const match = script.match(/\(the (\w+) project ids the site registers\)/);
    expect(
      match,
      "the PROJECT_IDS comment's registry-size phrase '(the N project ids the site registers)' was not found in scripts/check-nav-reachability.mjs - update this pin in the same change that rewords the comment"
    ).not.toBeNull();
    const words = [
      "zero",
      "one",
      "two",
      "three",
      "four",
      "five",
      "six",
      "seven",
      "eight",
      "nine",
      "ten",
      "eleven",
      "twelve",
    ];
    const count = words.indexOf(match[1]);
    expect(
      count,
      `the PROJECT_IDS comment's count word "${match[1]}" is not a known small-number word; extend the words list or reword the comment to a numeral`
    ).toBeGreaterThan(-1);
    expect(
      count,
      `the PROJECT_IDS comment says "${match[1]} project ids the site registers" but the PROJECTS registry holds ${Object.keys(PROJECTS).length}: ${Object.keys(PROJECTS).join(", ")} - fix the comment in the same change that lands the registry edit`
    ).toBe(Object.keys(PROJECTS).length);
  });
});

describe("check-nav-reachability.mjs ROOT_SHARED_PAGES mirror (issue #8108)", () => {
  it("the derivations found both arrays", () => {
    // The regex-rot guard for the second mirror pair.
    const registered = registeredRootSharedPages();
    expect(
      registered,
      "ROOT_SHARED_PAGES was not found in src/app/docs/page-map.ts: the declaration moved or changed shape - update registeredRootSharedPages() in the same change"
    ).not.toBeNull();
    expect(registered.length).toBeGreaterThan(0);

    const mirrored = mirroredRootSharedPages();
    expect(
      mirrored,
      "the ROOT_SHARED_PAGES seed loop was not found in scripts/check-nav-reachability.mjs: the 'for (const root of [...])' loop moved or changed shape - update mirroredRootSharedPages() in the same change"
    ).not.toBeNull();
    expect(mirrored.length).toBeGreaterThan(0);
  });

  it("every page-map root shared page is seeded by the gate", () => {
    // Forward direction: a page registered by page-map.ts but missing
    // from the gate's seed array is a live route the gate reports as
    // an orphan (false red).
    const registered = registeredRootSharedPages() ?? [];
    const mirrored = mirroredRootSharedPages() ?? [];
    const missing = registered.filter(p => !mirrored.includes(p));
    expect(
      missing,
      `page-map.ts ROOT_SHARED_PAGES entry/entries missing from the seed loop in scripts/check-nav-reachability.mjs: ${missing.join(", ")} - a hand-registered live route the gate reports as an orphan (the #1117 class)`
    ).toEqual([]);
  });

  it("every seeded root page is registered in page-map.ts", () => {
    // Reverse direction: a seeded file page-map.ts no longer
    // registers is a seed for a page the site does not serve from
    // that arm (over-seed; harmless for the page itself but it keeps
    // any page linked from it reachable on the strength of a route
    // that no longer exists).
    const registered = registeredRootSharedPages() ?? [];
    const mirrored = mirroredRootSharedPages() ?? [];
    const stale = mirrored.filter(p => !registered.includes(p));
    expect(
      stale,
      `the seed loop in scripts/check-nav-reachability.mjs names root page(s) page-map.ts does not register: ${stale.join(", ")} - a removed route keeps seeding the walk (the mirror direction of the #1117 class)`
    ).toEqual([]);
  });
});
