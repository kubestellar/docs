/**
 * Route-table and link-check logic extracted from check-internal-links.ts.
 *
 * WHY: the entry main was a top-level side-effecting script (fs walks and
 * nav.yaml reads ran at import time), so the vitest suite could never load
 * it and the whole file sat at 0% coverage while its pure helpers sat at
 * 100% (#7720 named this extraction as the first follow-up). The block
 * extracted here is exactly the logic the #7692 dead-link fix had to change
 * (the shadowed-route exclusion in the flat-route walk), so a regression
 * in it resurfaces as 404s shipping green.
 *
 * The functions are parameterized on their roots (content root, repo root)
 * instead of resolving them from process.cwd() at module load, which keeps
 * them deterministic and lets the tests drive them against a fixture tree.
 * The entry main passes the real paths and keeps the same behaviour.
 *
 * Route model (must match src/app/docs/[...slug]/page.tsx + page-map.ts):
 *   1. Every `docs/content/<rel>.md(x)` file is served at `/docs/<rel>`
 *      (generateStaticParams strips the extension). This is the flat/direct
 *      route set.
 *   2. buildPageMap() adds nav routes whose slug derives from the nav title
 *      (e.g. console `readme.md` -> `/docs/console/overview/introduction`).
 * A link is valid if it resolves to a route in EITHER set.
 *
 * All filesystem access is confined to the roots handed in; the functions
 * here have no other side effects.
 */
import fs from "fs";
import path from "path";
import {
  normRoute,
  isExternalOrAnchor,
  ASSET_EXT,
  navSourcesFor,
  parseNavStructure,
  navEntryRoute,
} from "./check-internal-links-helpers";
import type { NavSource } from "./check-internal-links-helpers";

/** Projects table shape the route builder reads (a subset of ProjectConfig). */
export type ProjectsLike = Record<
  string,
  { id: string; basePath: string; navPath: string }
>;

/**
 * Build the flat/direct route set: one route per markdown file under
 * `contentRoot`, EXCEPT the "shadowed" family.
 *
 * A route whose first segment is a registered project id while the file
 * lives outside that project's content directory is NOT served there
 * (kubestellar/docs#7692): the router strips the leading segment as the
 * project id and then looks for the file at that project's contentPath —
 * for the kubestellar project that is the content ROOT — so e.g.
 * docs/content/kubestellar/architecture.md is NOT served at
 * /docs/kubestellar/architecture. Registering such routes made the checker
 * validate links against URLs the site 404s, which is how 48 dead
 * /docs/kubestellar/* links and one videos.md link shipped green.
 */
export function collectFlatRoutes(contentRoot: string, projects: ProjectsLike): Set<string> {
  const routes = new Set<string>();
  const projectIds = new Set(Object.keys(projects));
  const projectSubDirs = new Set(
    Object.values(projects)
      .map((p) => p.basePath)
      .filter((b) => b.length > 0),
  );
  walkMd(contentRoot, (full) => {
    const rel = path
      .relative(contentRoot, full)
      .replace(/\\/g, "/")
      .replace(/\.mdx?$/i, "");
    const firstSeg = rel.split("/")[0];
    if (projectIds.has(firstSeg) && !projectSubDirs.has(firstSeg)) return;
    routes.add(`/docs/${rel}`);
  });
  return routes;
}

/**
 * Build the nav-alias route set: routes whose slug derives from a nav
 * title rather than the file path, derived from the same nav.yaml files
 * the site loads (PROJECTS[id].navPath plus the cross-project
 * GENERAL_SECTIONS), replicating buildPageMap's title->slug rule, WITHOUT
 * importing page-map.ts (it pulls in nextra's bundler-only
 * normalizePageMap export, which does not resolve under a plain Node/tsx
 * run). A malformed nav.yaml fails with the same NavFileError the site
 * build would raise.
 *
 * Only entries whose target file actually exists on disk are registered,
 * as valid routes. `navPaths` are read relative to `repoRoot`.
 */
export function collectNavAliasRoutes(
  contentRoot: string,
  repoRoot: string,
  sources: NavSource[],
): Set<string> {
  const routes = new Set<string>();
  for (const source of sources) {
    const yamlSrc = fs.readFileSync(path.join(repoRoot, source.navPath), "utf8");
    for (const entry of parseNavStructure(source, yamlSrc)) {
      const fileAbs = path.join(
        contentRoot,
        entry.base.replace(/^docs\/?/, ""),
        entry.file,
      );
      if (!fs.existsSync(fileAbs) && entry.base !== "docs") {
        // Cross-project section references live under docs/content directly.
        const alt = path.join(contentRoot, entry.file);
        if (!fs.existsSync(alt)) continue;
      }
      routes.add(navEntryRoute(entry));
    }
  }
  return routes;
}

/** The full valid-route table the checker validates links against. */
export function buildValidRoutes(
  contentRoot: string,
  repoRoot: string,
  projects: ProjectsLike,
  generalSections: readonly string[],
): Set<string> {
  const sources = navSourcesFor(projects, generalSections, path.relative(repoRoot, contentRoot).replace(/\\/g, "/"));
  const routes = new Set<string>([
    ...collectFlatRoutes(contentRoot, projects),
    ...collectNavAliasRoutes(contentRoot, repoRoot, sources),
  ]);
  return new Set([...routes].map(normRoute));
}

/** One broken internal link found by the checker. */
export interface BrokenLink {
  /** Repo-relative path of the file containing the link. */
  file: string;
  /** The link target exactly as it appears in markdown. */
  link: string;
  /** The route the link resolves to, which has no matching valid route. */
  resolved: string;
}

/** Result of checking one content tree. */
export interface LinkCheckResult {
  /** Every broken link, in file-then-encounter order. */
  broken: BrokenLink[];
  /** How many internal (non-asset, non-external) links were checked. */
  linksChecked: number;
}

const INLINE_LINK = /\]\(\s*([^)\s]+)(?:\s+[^)]*)?\)/g;
const REF_LINK = /^\s*\[[^\]]+\]:\s*(\S+)/gm;

/**
 * Extract every markdown link target from one document: inline
 * `[text](target)` links (including titled `[text](target "title")` forms)
 * and reference-style `[label]: target` definitions.
 */
export function extractLinkTargets(content: string): string[] {
  const targets: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = INLINE_LINK.exec(content))) targets.push(m[1]);
  while ((m = REF_LINK.exec(content))) targets.push(m[1]);
  return targets;
}

/**
 * Route at which a given content file is served (its flat/direct route).
 * `fileAbs` must live under `contentRoot`.
 */
export function fileRoute(contentRoot: string, fileAbs: string): string {
  const rel = path
    .relative(contentRoot, fileAbs)
    .replace(/\\/g, "/")
    .replace(/\.mdx?$/i, "");
  return `/docs/${rel}`;
}

/**
 * Walk every markdown file under `root`, check its internal links against
 * `validRoutes` (already normalized via normRoute), and return the broken
 * ones. Files are reported relative to `repoRoot`.
 *
 * Mirrors the entry main's per-link rules: external/anchor and asset links
 * are skipped without counting; `?query`/`#fragment` parts are stripped;
 * root-absolute targets are compared as-is while relative targets resolve
 * against the containing file's route directory; a trailing `.md`/`.mdx`
 * suffix is stripped (a discouraged but checked form).
 */
export function checkContentLinks(
  contentRoot: string,
  repoRoot: string,
  validRoutes: Set<string>,
): LinkCheckResult {
  const broken: BrokenLink[] = [];
  let linksChecked = 0;

  walkMd(contentRoot, (fileAbs) => {
    const content = fs.readFileSync(fileAbs, "utf8");
    const fileRel = path.relative(repoRoot, fileAbs).replace(/\\/g, "/");
    const baseRoute = fileRoute(contentRoot, fileAbs);
    const baseDir = path.posix.dirname(baseRoute);

    for (const raw of extractLinkTargets(content)) {
      if (isExternalOrAnchor(raw)) continue;
      // Strip #fragment / ?query before resolving to a route.
      const pathPart = raw.replace(/[?#].*$/, "");
      if (pathPart === "") continue; // pure fragment/query on the current page.
      if (ASSET_EXT.test(pathPart)) continue; // image/asset, not a doc route.

      linksChecked++;
      // Resolve to an absolute site route.
      let resolved: string;
      if (pathPart.startsWith("/")) {
        resolved = pathPart;
      } else {
        resolved = path.posix.normalize(path.posix.join(baseDir, pathPart));
      }
      // A `.md`/`.mdx` suffix is never part of a valid route; strip it so a
      // (discouraged) `foo.md` link is still checked against the real route.
      resolved = resolved.replace(/\.mdx?$/i, "");

      if (!validRoutes.has(normRoute(resolved))) {
        broken.push({ file: fileRel, link: raw, resolved });
      }
    }
  });

  return { broken, linksChecked };
}

/**
 * Emit the CI-observability line and, when GITHUB_STEP_SUMMARY names a
 * real path, the $GITHUB_STEP_SUMMARY markdown table. Returns the text of
 * the summary block appended (empty string when none was written) so tests
 * can assert the contract without capturing stdout.
 *
 * Counts only are emitted — never file paths or link targets, which are
 * unbounded — matching the CI_OBSERVABILITY convention vitest.yml and
 * fuzz-mdx.yml use.
 */
export function reportInternalLinksObservability(
  summaryPath: string | undefined,
  linksChecked: number,
  routes: number,
  brokenCount: number,
  status: "pass" | "fail",
): string {
  console.log(
    `CI_OBSERVABILITY check=internal-links links_checked=${linksChecked} routes=${routes} broken=${brokenCount} status=${status}`
  );

  if (!summaryPath) return "";
  const icon = status === "pass" ? "✅" : "❌";
  const table = [
    "## Internal Links Check",
    "",
    "| Links checked | Routes | Broken | Status |",
    "| --- | --- | --- | --- |",
    `| ${linksChecked} | ${routes} | ${brokenCount} | ${icon} ${status} |`,
    "",
  ].join("\n");
  fs.appendFileSync(summaryPath, table);
  return table;
}

/** Visit every .md/.mdx file under `dir` (skipping dotdirs/node_modules). */
function walkMd(dir: string, visit: (fileAbs: string) => void): void {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      walkMd(full, visit);
    } else if (/\.mdx?$/i.test(entry.name)) {
      visit(full);
    }
  }
}
