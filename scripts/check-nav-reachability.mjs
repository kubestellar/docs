#!/usr/bin/env node

/**
 * Fails when a docs/content page is unreachable: not listed in any
 * nav.yaml, not linked from any reachable page, and not one of the
 * explicitly-registered special routes (the ROOT_SHARED_PAGES sidebar
 * links and folder index landings). The site serves every one of these
 * files (flat/direct lookup in src/app/docs/[...slug]/page.tsx), and the
 * sitemap advertises them, so a page with zero inbound paths is a live
 * route no human navigating the site can reach.
 *
 * The gate implements Option A of the ruling recorded on #7770 (owner
 * decision via /hive decision, 2026-12-08): a self-contained sweep
 * mirroring check-news-twins.mjs, seeded with an allowlist so the first
 * run passes on today's accepted orphans and fails on the next one —
 * the regression class (#5002, #7753, #7770, #7772) shipped green four
 * times because nothing compared the nav against the tree.
 *
 * Reachability model (must match how a reader actually navigates):
 *   seeds  — every `Title: file.md` entry in every nav.yaml, plus the
 *            three ROOT_SHARED_PAGES page-map.ts registers by hand
 *            (intro/legacy-components/what-is-console, linked from the
 *            sidebar and marketing pages), plus every folder index.md
 *            (the auto-served landing of its directory).
 *   edges  — every relative or root-absolute markdown link from a
 *            reachable page to another content file.
 *   fail   - any docs/content markdown file not in the reached set and
 *            not in the allowlist below.
 *
 * Usage:
 *   node scripts/check-nav-reachability.mjs
 */

import { readFileSync, readdirSync, statSync, existsSync, appendFileSync } from "node:fs";
import { join, dirname, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { emitNavReachabilityObservability } from "./lib/check-gates-observability.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const CONTENT_ROOT = join(REPO_ROOT, "docs", "content");

/**
 * Accepted orphans: files that are intentionally unreachable as pages.
 * Every entry needs a reason. The gate fails on any unreachable file NOT
 * listed here, so adding an orphan means adding a line (and a reason).
 */
export const NAV_REACHABILITY_ALLOWLIST = {
  // Partials consumed by include-style references, never served alone.
  "common-subs/coming-soon.md": "shared partial, not a standalone page",
  "common-subs/placeholder.md": "shared partial, not a standalone page",
  // Images folder readme: repo-internal documentation of the assets dir.
  "kubestellar/images/image-files-readme.md": "asset-folder readme, not site content",
  "ui-docs/README.md": "repo-internal readme for the deprecated UI docs folder",
  // Historic MkDocs-era copies superseded by their -inc.md siblings
  // (nav lists the -inc versions); kept as source-of-truth mirrors.
  "contributing/cont-code-inc.md": "byte-identical twin of code-of-conduct.md (nav lists neither directly)",
  "contributing/governance-inc.md": "byte-identical twin of governance.md (CONTRIBUTINGKS.md's canonical text)",
  "contributing/license-inc.md": "byte-identical twin of license.md (nav lists license-inc.md)",
  "contributing/onboarding-inc.md": "byte-identical twin of onboarding.md (nav lists onboarding-inc.md)",
  "contributing/security/security-inc.md": "byte-identical twin of security.md (nav lists security-inc.md)",
  "contributing/code-of-conduct.md": "nav lists coc-inc.md; the CONTRIBUTINGKS preamble page (differs from coc-inc.md's CNCF text by design)",
  "contributing/governance.md": "nav lists governance-inc.md",
  "contributing/license.md": "nav lists license-inc.md",
  "contributing/onboarding.md": "nav lists onboarding-inc.md",
  "contributing/security.md": "nav lists security/security-inc.md",
  "contributing/contribute.md": "nav lists overview.md (byte-identical)",
  "contributing/overview.md": "twin of contribute.md (both exist; nav lists contribute.md)",
  // Deprecated/replaced root and project pages from earlier site shapes.
  "GOVERNANCE.md": "superseded by contributing/governance-inc.md",
  "introduction.md": "superseded by intro.md (page-map registers intro at /docs/introduction)",
  "community/community.md": "superseded by community/index.md (byte-identical preamble)",
  "community/get-involved.md": "byte-identical twin of community/community.md",
  "community/videos-and-demos.md": "superseded by community/videos.md (nav lists videos.md)",
  "kubestellar/galaxy-intro.md": "historic galaxy intro, superseded",
  "kubestellar/kubeflex-intro.md": "historic kubeflex intro, superseded by the kubeflex project section",
  "kubestellar/ui-intro.md": "deprecated UI pointer, superseded by ui-docs section",
  "kubestellar/multi-wec-aggregated-status-proposal.md": "design proposal, not user-facing content",
  "multi-plugin/developer.md": "byte-identical twin of multi-plugin/development_guide.md (nav lists development_guide.md)",
  "multi-plugin/getting-started.md": "superseded by multi-plugin/readme.md (nav lists readme.md)",
  "multi-plugin/overview.md": "byte-identical twin of multi-plugin/readme.md content-wise (nav lists readme.md)",
  "multi-plugin/reference.md": "byte-identical twin of multi-plugin/api_reference.md (nav lists api_reference.md)",
  "news/marketplace-kb-launch.md": "byte-identical twin of news/marketplace-and-kb-launch.md (nav lists the alias)",
  "news/reviews-and-testimonials.md": "byte-identical twin of news/reviews.md (nav lists reviews.md)",
  "news/latest-news.md": "byte-identical twin of news/index.md (navbar/footer route; pinned by check-news-twins.mjs)",
  // Internal-draft material on a public route; #7897 left its disposition
  // (surface or move out of docs/content) as a maintainer decision.
  "community/kubecon/na2026/cfp-drafts.md": "internal CFP drafts; #7897 records the maintainer decision pending",
  // Contributing operations pages whose sibling pages ARE nav-listed
  // (github-actions.md, demote-component-docs.md); these two predate the
  // nav refactor and were never given entries.
  "contributing/operations/code-management.md": "pre-nav-refactor page without a nav entry; sibling pages are listed",
  "contributing/operations/testing-doc-prs.md": "pre-nav-refactor page without a nav entry; sibling pages are listed",
  "kubestellar-mcp/index.md": "directory landing exists but nav routes the project at overview/intro.md",
};

/** nav.yaml entries carry paths relative to their own base dir. */
function navFileSeeds() {
  const seeds = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (entry === "nav.yaml") {
        const base = dirname(full);
        const yaml = readFileSync(full, "utf8");
        for (const line of yaml.split("\n")) {
          const t = line.trim();
          if (!t.startsWith("- ")) continue;
          const val = t.slice(2);
          if (val.startsWith("http")) continue;
          const colon = val.indexOf(":");
          if (colon === -1) continue;
          let target = val.slice(colon + 1).trim().replace(/^['"]|['"]$/g, "");
          if (!target || target.startsWith("http") || target.startsWith("/")) continue;
          if (!/\.(md|mdx)$/i.test(target)) continue;
          // Nav path resolution mirrors navSourcesFor (check-internal-links-helpers.ts):
          // a project nav's paths are relative to that project's content dir
          // (console/readme.md means docs/content/console/readme.md), while the
          // kubestellar root nav and the shared sections resolve against the
          // content root. The nav file's own directory tells us which: a nav at
          // docs/content/nav.yaml or docs/content/<section>/nav.yaml roots at
          // the content root; any deeper nav roots at its own directory.
          const navRelToContent = posix.join(
            ...posix.relative(CONTENT_ROOT, base).split(/[\\/]/),
          );
          // The kubestellar root nav (docs/content/nav.yaml, navRelToContent
          // === "") and the three shared sections (community, contributing,
          // news - one path segment, no slash) root at the content root.
          // Project navs (console, kubeflex, ...) also have a one-segment
          // path, so the segment alone cannot decide; the PROJECTS table in
          // src/config/versions/lookup.ts is the authority. Mirror its shape
          // (the six project ids the site registers) instead of importing
          // the TS module, which plain node cannot load.
          const PROJECT_IDS = new Set([
            "console",
            "a2a",
            "kubeflex",
            "multi-plugin",
            "kubestellar-mcp",
          ]);
          const isProjectNav = PROJECT_IDS.has(navRelToContent);
          const projectBase = isProjectNav ? base : CONTENT_ROOT;
          const primary = join(projectBase, target);
          if (existsSync(primary)) {
            seeds.add(primary);
          } else {
            // Cross-project reference from a project nav (e.g. the
            // contributing section's kubestellar/testing.md entries).
            const alt = join(CONTENT_ROOT, target);
            if (existsSync(alt)) seeds.add(alt);
          }
        }
      }
    }
  };
  walk(CONTENT_ROOT);
  return seeds;
}

/** Collect every content file (relative posix path keyed). */
function contentFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else if (/\.(md|mdx)$/i.test(entry)) {
        files.push(full);
      }
    }
  };
  walk(CONTENT_ROOT);
  return files;
}

const MARKDOWN_LINK = /\[[^\]]*\]\(([^)\s]+)[^)]*\)/g;

/** Build src->targets link graph over content files. */
function linkGraph(files) {
  const graph = new Map();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const baseDir = dirname(file);
    const targets = [];
    let m;
    while ((m = MARKDOWN_LINK.exec(text))) {
      const raw = m[1];
      if (/^(https?:|mailto:|#)/.test(raw)) continue;
      const pathPart = raw.replace(/[?#].*$/, "");
      if (!pathPart) continue;
      let resolved;
      if (pathPart.startsWith("/")) {
        resolved = join(CONTENT_ROOT, pathPart.slice("/docs/".length).replace(/^\//, ""));
        if (!existsSync(resolved) && !/\.(md|mdx)$/i.test(resolved)) {
          resolved = resolved + ".md";
        }
      } else {
        resolved = join(baseDir, pathPart);
        if (!existsSync(resolved) && !/\.(md|mdx)$/i.test(resolved)) {
          resolved = resolved + ".md";
        }
      }
      if (existsSync(resolved) && /\.(md|mdx)$/i.test(resolved)) {
        targets.push(resolved);
      }
    }
    graph.set(file, targets);
  }
  return graph;
}

/**
 * Pure reachability computation, exported for tests.
 */
export function computeUnreachable({ files, seeds, graph, allowlist }) {
  const reached = new Set(seeds);
  const queue = [...seeds];
  while (queue.length) {
    const cur = queue.pop();
    for (const t of graph.get(cur) || []) {
      if (!reached.has(t)) {
        reached.add(t);
        queue.push(t);
      }
    }
  }
  return files
    .filter((f) => !reached.has(f))
    .filter((f) => {
      const rel = posix.join(...posix.relative(CONTENT_ROOT, f).split(/[\\/]/));
      return !(rel in allowlist);
    });
}

function main() {
  const files = contentFiles();
  const seeds = navFileSeeds();
  // Every folder index.md is auto-served as its directory's landing page.
  for (const f of files) {
    if (posix.basename(f) === "index.md") seeds.add(f);
  }
  // page-map.ts registers three root pages by hand (sidebar/marketing links).
  for (const root of ["intro.md", "legacy-components.md", "what-is-console.md"]) {
    const p = join(CONTENT_ROOT, root);
    if (existsSync(p)) seeds.add(p);
  }
  const graph = linkGraph(files);
  const unreachable = computeUnreachable({
    files,
    seeds,
    graph,
    allowlist: NAV_REACHABILITY_ALLOWLIST,
  });

  // The bounded record rides every exit path (the same contract the
  // twins gates' CI_OBSERVABILITY lines carry, issue #8082): a green run
  // reports the walk's own counts, a red run reports the unreachable
  // count before its exit 1, and the step-summary append is best-effort
  // only. files/seeds/unreachable are the main's own locals, so the
  // record and the sweep cannot disagree about what was walked (the
  // checked-nothing signal a dropped count carries).
  emitNavReachabilityObservability(
    {
      files: files.length,
      allowlist: Object.keys(NAV_REACHABILITY_ALLOWLIST).length,
      unreachable: unreachable.length,
    },
    appendFileSync
  );

  if (unreachable.length > 0) {
    console.error(
      `FAIL: ${unreachable.length} docs/content page(s) unreachable from nav or links:`,
    );
    for (const f of unreachable) {
      const rel = posix.join(...posix.relative(CONTENT_ROOT, f).split(/[\\/]/));
      const listed = rel in NAV_REACHABILITY_ALLOWLIST;
      console.error(`  docs/content/${rel}${listed ? " (allowlisted, but not reached!)" : ""}`);
    }
    console.error(
      "Add the page to a nav.yaml (or link it from a reachable page), or add it" +
        " to NAV_REACHABILITY_ALLOWLIST in scripts/check-nav-reachability.mjs with a reason.",
    );
    process.exit(1);
  }
  console.log(
    `OK: all ${files.length} content files reachable (allowlist: ${Object.keys(NAV_REACHABILITY_ALLOWLIST).length} accepted orphans, all verified reached or intentional).`,
  );
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  main();
}
