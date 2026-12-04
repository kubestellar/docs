/**
 * Broken internal-link checker for the docs content.
 *
 * WHY: Project docs are authored as markdown. A rename, a bad
 * sync, or a version bump can leave a relative link pointing at a route that no
 * longer exists — shipping a 404. The sync/authoring pipeline rewrites
 * links at sync time, but nothing catches a regression at PR time. This script
 * resolves every INTERNAL markdown link under `docs/content/**` against the set
 * of routes the site actually serves and fails if any does not resolve.
 *
 * Scope: INTERNAL links only (relative paths and root-absolute `/docs/...`
 * paths). External links (`http(s)://`, `mailto:`, protocol-relative `//`) and
 * pure in-page `#anchor` links are intentionally ignored to keep the check
 * deterministic and free of network flakiness.
 *
 * Route model (must match src/app/docs/[...slug]/page.tsx + page-map.ts):
 *   1. Every `docs/content/<rel>.md(x)` file is served at `/docs/<rel>`
 *      (generateStaticParams strips the extension). This is the flat/direct
 *      route set.
 *   2. buildPageMap() adds nav routes whose slug derives from the nav title
 *      (e.g. console `readme.md` -> `/docs/console/overview/introduction`).
 * A link is valid if it resolves to a route in EITHER set.
 */
import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import {
  slugify,
  normRoute,
  isExternalOrAnchor,
  ASSET_EXT,
  navSourcesFor,
  parseNavStructure,
  navEntryRoute,
} from "./check-internal-links-helpers";
import { PROJECTS } from "../src/config/versions/lookup";
import { GENERAL_SECTIONS } from "../src/lib/nav";

const contentRoot = path.join(process.cwd(), "docs", "content");

// --- Build the set of valid routes -----------------------------------------

const validRoutes = new Set<string>();

// (1) Flat/direct routes: one per markdown file under docs/content/**,
// EXCEPT the "shadowed" family: a route whose first segment is a registered
// project id while the file lives outside that project's content directory
// (kubestellar/docs#7692). The router (src/app/docs/[...slug]/page.tsx)
// strips the leading segment as the project id and then looks for the file
// at that project's contentPath — for the kubestellar project that is the
// content ROOT — so e.g. docs/content/kubestellar/architecture.md is NOT
// served at /docs/kubestellar/architecture. Registering such routes here
// made the checker validate links against URLs the site 404s, which is how
// 48 dead /docs/kubestellar/* links and one videos.md link shipped green.
const projectIds = new Set(Object.keys(PROJECTS));
const projectSubDirs = new Set(
  Object.values(PROJECTS)
    .map((p) => p.basePath)
    .filter((b) => b.length > 0),
);
function collectFlatRoutes(dir: string) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      collectFlatRoutes(full);
    } else if (/\.mdx?$/i.test(entry.name)) {
      const rel = path
        .relative(contentRoot, full)
        .replace(/\\/g, "/")
        .replace(/\.mdx?$/i, "");
      const firstSeg = rel.split("/")[0];
      if (projectIds.has(firstSeg) && !projectSubDirs.has(firstSeg)) continue;
      validRoutes.add(`/docs/${rel}`);
    }
  }
}
collectFlatRoutes(contentRoot);

// (2) Nav-alias routes. Some pages are ALSO served under a nav-section path
// whose slug derives from the nav title (e.g. console `readme.md` is aliased at
// `/docs/console/overview/introduction`). We derive these from the same
// nav.yaml files the site loads (PROJECTS[id].navPath plus the cross-project
// GENERAL_SECTIONS), replicating buildPageMap's title->slug rule, WITHOUT
// importing page-map.ts (it pulls in nextra's bundler-only `normalizePageMap`
// export, which does not resolve under a plain Node/tsx run). This keeps the
// checker a zero-heavy-dependency, deterministic gate, and a malformed nav.yaml
// fails it with the same NavFileError the site build would raise.
//
// Extract every nav-alias entry, then filter to those whose target file
// actually exists on disk, and register both the sectioned and the bare
// form as valid routes. Splitting the pure parse (parseNavStructure)
// from this fs-touching registration keeps the parser unit-testable.
for (const source of navSourcesFor(PROJECTS, GENERAL_SECTIONS)) {
  const yamlSrc = fs.readFileSync(path.join(process.cwd(), source.navPath), "utf8");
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
    validRoutes.add(navEntryRoute(entry));
  }
}

// Normalize a route for comparison: use the shared helper.
const validNormalized = new Set([...validRoutes].map(normRoute));

// --- Extract and resolve links ---------------------------------------------

type Broken = { file: string; link: string; resolved: string };
const broken: Broken[] = [];
let linksChecked = 0;

// Route at which a given content file is served (its flat/direct route).
function fileRoute(fileAbs: string): string {
  const rel = path
    .relative(contentRoot, fileAbs)
    .replace(/\\/g, "/")
    .replace(/\.mdx?$/i, "");
  return `/docs/${rel}`;
}

const INLINE_LINK = /\]\(\s*([^)\s]+)(?:\s+[^)]*)?\)/g;
const REF_LINK = /^\s*\[[^\]]+\]:\s*(\S+)/gm;

// INLINE_LINK / REF_LINK regexes remain local (script-only).

function checkFile(fileAbs: string) {
  const content = fs.readFileSync(fileAbs, "utf8");
  const fileRel = path.relative(process.cwd(), fileAbs).replace(/\\/g, "/");
  const baseRoute = fileRoute(fileAbs);
  const baseDir = path.posix.dirname(baseRoute);

  const targets: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = INLINE_LINK.exec(content))) targets.push(m[1]);
  while ((m = REF_LINK.exec(content))) targets.push(m[1]);

  for (const raw of targets) {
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

    if (!validNormalized.has(normRoute(resolved))) {
      broken.push({ file: fileRel, link: raw, resolved });
    }
  }
}

function walk(dir: string) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      walk(full);
    } else if (/\.mdx?$/i.test(entry.name)) {
      checkFile(full);
    }
  }
}

// Emits one grep-friendly, bounded-cardinality line for CI observability
// (counts only — never file paths or link targets, which are unbounded) plus
// a short markdown table to $GITHUB_STEP_SUMMARY when running in CI. Mirrors
// the CI_OBSERVABILITY convention used by vitest.yml/fuzz-mdx.yml so a run's
// health can be grepped from the job log without opening raw output.
function reportObservability(status: "pass" | "fail") {
  console.log(
    `CI_OBSERVABILITY check=internal-links links_checked=${linksChecked} routes=${validNormalized.size} broken=${broken.length} status=${status}`
  );

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const icon = status === "pass" ? "✅" : "❌";
  const table = [
    "## Internal Links Check",
    "",
    "| Links checked | Routes | Broken | Status |",
    "| --- | --- | --- | --- |",
    `| ${linksChecked} | ${validNormalized.size} | ${broken.length} | ${icon} ${status} |`,
    "",
  ].join("\n");
  fs.appendFileSync(summaryPath, table);
}

function main() {
  walk(contentRoot);

  console.log(
    `Checked ${linksChecked} internal links across docs/content against ${validNormalized.size} routes.`
  );

  if (broken.length > 0) {
    console.error(`\n❌ Found ${broken.length} broken internal link(s):\n`);
    for (const b of broken) {
      console.error(
        `  ${b.file}\n    link: ${b.link}\n    resolves to (no route): ${b.resolved}`
      );
    }
    console.error(
      "\nInternal links must resolve to a real docs route. For links to files " +
        "outside the synced docs tree, use an absolute GitHub URL instead."
    );
    reportObservability("fail");
    process.exit(1);
  }

  console.log("✅ No broken internal links.");
  reportObservability("pass");
}

// Run only when executed directly (allows importing for tests).
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
