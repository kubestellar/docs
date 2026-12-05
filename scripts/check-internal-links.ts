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
 *
 * The route-table construction and link-check walk live in
 * ./check-internal-links-routes.ts (unit-tested; this file sat at 0%
 * coverage until that extraction because its logic ran at import time —
 * see #7720's follow-up list). This main only wires the real repo paths,
 * prints the report, and sets the exit code.
 */
import path from "path";
import { pathToFileURL } from "url";
import {
  buildValidRoutes,
  checkContentLinks,
  reportInternalLinksObservability,
} from "./check-internal-links-routes";
import { PROJECTS } from "../src/config/versions/lookup";
import { GENERAL_SECTIONS } from "../src/lib/nav";

const contentRoot = path.join(process.cwd(), "docs", "content");
const repoRoot = process.cwd();

function main() {
  const validRoutes = buildValidRoutes(contentRoot, repoRoot, PROJECTS, GENERAL_SECTIONS);
  const { broken, linksChecked } = checkContentLinks(contentRoot, repoRoot, validRoutes);

  console.log(
    `Checked ${linksChecked} internal links across docs/content against ${validRoutes.size} routes.`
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
    reportInternalLinksObservability(
      process.env.GITHUB_STEP_SUMMARY,
      linksChecked,
      validRoutes.size,
      broken.length,
      "fail",
    );
    process.exit(1);
  }

  console.log("✅ No broken internal links.");
  reportInternalLinksObservability(
    process.env.GITHUB_STEP_SUMMARY,
    linksChecked,
    validRoutes.size,
    broken.length,
    "pass",
  );
}

// Run only when executed directly (allows importing for tests).
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
