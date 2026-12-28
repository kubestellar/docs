#!/usr/bin/env node

/**
 * Fails when a docs/content/kubestellar-mcp mirror page drifts from its
 * upstream source in kubestellar/kubestellar-mcp (issue #8066, the #7998
 * class's deliverable 3). The section mirrors 27 pages from that
 * repository under a `> Source: [...]` provenance banner - 20 command
 * references, 5 architecture pages (sections of docs/ARCHITECTURE.md),
 * setup/homebrew.md, and tool-schemas.md - and the copy contract each
 * banner states is prose only ("refresh this copy when the tool count
 * or a tool's parameters change"): no check, workflow, or suite gated
 * any of them, and the whole section was once frozen at its 2026-06
 * import for six months (#7998) before a human re-noticed.
 *
 * Model: every page is compared against the upstream file's raw content
 * fetched from raw.githubusercontent.com at the source repository's
 * default-branch HEAD (the mirroring convention all banners state is
 * "copy of main below a banner"; a pinned ref would turn the gate into
 * a second copy to update). Normalization removes the presentation
 * differences the site adds, so only CONTENT drift fails:
 *   - frontmatter and the banner block (site-only);
 *   - blank lines adjacent to code fences (markdownlint adds them on
 *     the site side);
 *   - three-or-more consecutive blank lines;
 *   - the site page's own H1 and its inserted `## Overview` heading for
 *     section-scoped architecture pages, whose upstream sections join
 *     with the non-first sections keeping their `##` headings;
 *   - the two documented link rewrites in setup/homebrew.md's closing
 *     "Need Help?" section, where the site repoints repo-relative links
 *     at the site's own routes (each pair carries the exact site form
 *     and the exact upstream form; a new rewrite is a new pair here);
 *   - the documented link rewrite in architecture/testing.md's
 *     build-test.yml paragraph, where the site repoints upstream's
 *     repo-relative CONTRIBUTING.md link at the absolute upstream URL;
 *   - tool-schemas.md's repo_url example row, where the site wraps the
 *     URL in a code span so MDX treats its angle-bracket placeholder as
 *     text (a bare `<org>` is an unclosed JSX tag to the MDX compiler,
 *     the #7763 class the MDX compile sweep gates; upstream renders on
 *     GitHub where the bare form is fine).
 *
 * The architecture pages each mirror one or two `##` sections of the
 * single upstream docs/ARCHITECTURE.md, joined in the MIRROR_TABLE's
 * declared order - the section headings recorded on each page's Source
 * banner.
 *
 * Usage:
 *   node scripts/check-mcp-mirror-drift.mjs            # check the real tree
 *   node scripts/check-mcp-mirror-drift.mjs --json     # machine-readable
 *
 * Exits 1 naming every drifted pair; exits 0 with an in-sync line.
 *
 * CI observability: on every exit path (including --json runs) the
 * runner emits one bounded `MIRROR_DRIFT_SUMMARY {...}` JSON line on
 * stdout and, when $GITHUB_STEP_SUMMARY is set (CI), a short Markdown
 * table - the same convention as the Internal Links job's
 * CI_OBSERVABILITY lines and the sibling *_SUMMARY records
 * (DASHBOARD_LINT_SUMMARY, JSCPD_RATCHET_SUMMARY,
 * PRETTIER_RATCHET_SUMMARY, ACMM_HISTORY_SUMMARY). The record's
 * checked/drifted/errors/unlisted counts make the runbook's
 * DRIFT-vs-ERROR (stale-vs-blind) vocabulary grep-able as one line,
 * and `checked=0` is the checked-nothing signal. The builders live in
 * scripts/lib/mirror-drift-summary.mjs so the shape is unit-testable
 * independently of the network fetch.
 */

import { appendFileSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { emitMirrorDriftObservability } from "./lib/mirror-drift-summary.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const MIRROR_ROOT = join(REPO_ROOT, "docs", "content", "kubestellar-mcp");
const UPSTREAM_RAW_BASE =
  "https://raw.githubusercontent.com/kubestellar/kubestellar-mcp/main";

/**
 * The mirror table: every page under docs/content/kubestellar-mcp that
 * mirrors an upstream file, with its upstream path and - for the
 * architecture pages - the ARCHITECTURE.md sections it carries. A new
 * mirror page is a new row here (the gate fails on an unlisted mirror
 * carrying a Source banner, so the table cannot silently rot).
 */
export const MIRROR_TABLE = [
  // command references: one page per upstream commands/<name>.md
  ...[
    "app-logs",
    "app-status",
    "delete",
    "deploy",
    "gitops-drift",
    "gitops-sync",
    "helm-install",
    "helm-rollback",
    "helm-uninstall",
    "k8s-analyze",
    "k8s-audit-kubeconfig",
    "k8s-health",
    "k8s-issues",
    "k8s-ownership",
    "k8s-rbac",
    "k8s-security",
    "k8s-upgrade-check",
    "k8s-upgrade",
    "kustomize",
    "label",
  ].map(name => ({
    page: `commands/${name}.md`,
    upstreamPath: `commands/${name}.md`,
    sections: null,
  })),
  // architecture pages: sections of docs/ARCHITECTURE.md
  {
    page: "architecture/overview.md",
    upstreamPath: "docs/ARCHITECTURE.md",
    sections: ["Overview", "Repository structure"],
  },
  {
    page: "architecture/local-development.md",
    upstreamPath: "docs/ARCHITECTURE.md",
    sections: ["Running locally"],
  },
  {
    page: "architecture/request-response-lifecycle.md",
    upstreamPath: "docs/ARCHITECTURE.md",
    sections: ["Request/response lifecycle for an MCP tool call"],
  },
  {
    page: "architecture/adding-a-tool.md",
    upstreamPath: "docs/ARCHITECTURE.md",
    sections: ["How to add a new tool"],
  },
  {
    page: "architecture/testing.md",
    upstreamPath: "docs/ARCHITECTURE.md",
    sections: ["Testing approach"],
  },
  // setup and the generated tool-schema reference
  {
    page: "setup/homebrew.md",
    upstreamPath: "docs/HOMEBREW.md",
    sections: null,
  },
  {
    page: "tool-schemas.md",
    upstreamPath: "docs/tool-schemas.md",
    sections: null,
  },
];

/** Pages in the section that are NOT mirrors (no upstream source). */
export const NON_MIRROR_PAGES = new Set([
  "index.md",
  "overview/intro.md",
  "nav.yaml",
]);

/**
 * The documented link rewrites in setup/homebrew.md's closing section:
 * each entry is [exact site form, exact upstream form]. The site
 * repoints repo-relative links at the site's own routes; a new rewrite
 * is a new entry (a rewrite that drifts on either side fails the gate
 * rather than being silently normalized away).
 */
export const HOMEBREW_LINK_REWRITES = [
  [
    "- See the [README](https://github.com/kubestellar/kubestellar-mcp/blob/main/README.md) for installation and usage instructions",
    "- See the [README.md](../README.md) for installation and usage instructions",
  ],
  [
    "- Read the [Introduction](../overview/intro.md) for expanded setup and operational guidance",
    "- Read [`docs/index.md`](index.md) for expanded setup and operational guidance",
  ],
];

/**
 * The documented presentation rewrite in tool-schemas.md's
 * gitops_check_drift repo_url row: the site wraps the example URL in a
 * code span so the MDX compiler treats its angle-bracket placeholder
 * as text (a bare `<org>` in prose is an unclosed JSX tag - the exact
 * #7763 shape the MDX compile sweep gates; PR #8085's CI). Upstream
 * renders on GitHub, where the bare form is fine and the nightly Link
 * Checker reads it as a placeholder either way. Same entry shape as
 * HOMEBREW_LINK_REWRITES: a rewrite that drifts on either side fails
 * the gate rather than being silently normalized away.
 */
export const TOOL_SCHEMA_SPAN_REWRITES = [
  [
    "| `repo_url` | string | yes | Git repository URL (e.g., `https://github.com/<org>/manifests`) |",
    "| `repo_url` | string | yes | Git repository URL (e.g., https://github.com/<org>/manifests) |",
  ],
];

/**
 * The documented link rewrite in architecture/testing.md's
 * build-test.yml paragraph: upstream's prose points the reader at
 * its own repo-relative `[CONTRIBUTING.md](../CONTRIBUTING.md)`, which
 * on the site side is repointed at the absolute upstream URL (the
 * same HOMEBREW_LINK_REWRITES README precedent) so the internal link
 * checker does not see a broken relative path. A rewrite that drifts
 * on either side fails the gate rather than being silently
 * normalized away.
 */
export const ARCHITECTURE_LINK_REWRITES = [
  [
    "[CONTRIBUTING.md](https://github.com/kubestellar/kubestellar-mcp/blob/main/CONTRIBUTING.md)",
    "[`CONTRIBUTING.md`](../CONTRIBUTING.md)",
  ],
];

/**
 * The documented link rewrite in commands/k8s-ownership.md's tool list
 * closing paragraph: upstream's prose points the reader at its own
 * repo-relative `[Kubernetes RBAC](../README.md#kubernetes-rbac)`, which
 * on the site side is repointed at the absolute upstream URL (the same
 * HOMEBREW_LINK_REWRITES README and ARCHITECTURE_LINK_REWRITES
 * CONTRIBUTING.md precedent) because the mirror section carries no
 * README.md of its own, so the repo-relative path would break the
 * internal link checker. A rewrite that drifts on either side fails
 * the gate rather than being silently normalized away.
 */
export const K8S_OWNERSHIP_LINK_REWRITES = [
  [
    "These tools need RBAC on the `templates.gatekeeper.sh` and `constraints.gatekeeper.sh` API groups; see [Kubernetes RBAC](https://github.com/kubestellar/kubestellar-mcp/blob/main/README.md#kubernetes-rbac).",
    "These tools need RBAC on the `templates.gatekeeper.sh` and `constraints.gatekeeper.sh` API groups; see [Kubernetes RBAC](../README.md#kubernetes-rbac).",
  ],
];

/** All documented per-page site-side rewrites, by page. */
const PAGE_REWRITES = {
  "setup/homebrew.md": HOMEBREW_LINK_REWRITES,
  "tool-schemas.md": TOOL_SCHEMA_SPAN_REWRITES,
  "architecture/testing.md": ARCHITECTURE_LINK_REWRITES,
  "commands/k8s-ownership.md": K8S_OWNERSHIP_LINK_REWRITES,
};

/** The rewrite pairs for a page (empty list when none are documented). */
export function rewritesForPage(page) {
  return PAGE_REWRITES[page] ?? [];
}

const isFence = line => /^\s*```/.test(line);

function stripFrontmatter(text) {
  if (!text.startsWith("---\n")) return text;
  const end = text.indexOf("\n---\n", 4);
  return end === -1 ? text : text.slice(end + 5);
}

/** Keep from the first markdown H1 onward (drops the banner block). */
function fromFirstHeading(text) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^#\s/.test(lines[i])) return lines.slice(i).join("\n");
  }
  return text;
}

/** Drop the first markdown H1 (section pages carry their own H1). */
function afterFirstHeading(text) {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (/^#\s/.test(lines[i])) return lines.slice(i + 1).join("\n");
  }
  return text;
}

/**
 * The markdownlint-shape normalization applied to BOTH sides: collapse
 * 3+ blank lines, then remove blank lines adjacent to a code fence
 * (site-side markdownlint adds them; upstream does not carry them) to a
 * fixpoint, so nested and indented fences converge too.
 */
export function normalizeMarkdown(text) {
  let t = text.replace(/\n{3,}/g, "\n\n");
  let prev;
  do {
    prev = t;
    const lines = t.split("\n");
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const blank = lines[i].trim() === "";
      const prevFence = i > 0 && isFence(lines[i - 1]);
      const nextFence = i + 1 < lines.length && isFence(lines[i + 1]);
      if (blank && (prevFence || nextFence)) continue;
      out.push(lines[i]);
    }
    t = out.join("\n");
  } while (t !== prev);
  return t;
}

/** Remove a top-level `## Overview` line (fence-aware). */
function dropOverviewHeading(text) {
  const lines = text.split("\n");
  const out = [];
  let inFence = false;
  for (const line of lines) {
    if (isFence(line)) inFence = !inFence;
    if (!inFence && /^## Overview\s*$/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n");
}

/** Split an upstream doc into its `##` sections (fence-aware). */
export function splitSections(text) {
  const sections = {};
  const headings = {};
  const lines = text.split("\n");
  let current = null;
  let inFence = false;
  let buf = [];
  for (const line of lines) {
    if (isFence(line)) inFence = !inFence;
    const m = !inFence && line.match(/^## (.*)$/);
    if (m) {
      if (current) sections[current] = buf.join("\n");
      current = m[1];
      headings[current] = line;
      buf = [];
    } else if (current) {
      buf.push(line);
    }
  }
  if (current) sections[current] = buf.join("\n");
  return { sections, headings };
}

/** Join upstream sections: the first drops its heading, the rest keep
 * theirs - the site page's own H1 and inserted `## Overview` stand in
 * for the first section's heading. */
function joinSections(upstreamText, sectionNames) {
  const { sections, headings } = splitSections(upstreamText);
  return sectionNames
    .map((name, i) => {
      const body = sections[name];
      if (body === undefined) {
        throw new Error(
          `upstream section "${name}" not found (sections present: ${Object.keys(sections).join(", ")})`
        );
      }
      return (i === 0 ? "" : headings[name] + "\n") + body;
    })
    .join("\n");
}

/** The site body of a mirror page, normalized for comparison. */
export function normalizedSiteBody(siteText, { sections }) {
  let body = sections
    ? afterFirstHeading(stripFrontmatter(siteText))
    : fromFirstHeading(stripFrontmatter(siteText));
  if (sections) body = dropOverviewHeading(body);
  return normalizeMarkdown(body).trim();
}

/** The upstream body for a mirror row, normalized for comparison. */
export function normalizedUpstreamBody(upstreamText, { page, sections }) {
  let body = sections ? joinSections(upstreamText, sections) : upstreamText;
  for (const [, upForm] of rewritesForPage(page)) {
    body = body.split(upForm).join("__REWRITE__");
  }
  return normalizeMarkdown(body).trim();
}

/** Apply the site-side rewrites (the documented presentation changes). */
function applySiteRewrites(text, page) {
  let t = text;
  for (const [siteForm] of rewritesForPage(page)) {
    if (!t.includes(siteForm)) {
      throw new Error(
        `${page}'s documented rewrite no longer matches the site text: ${siteForm.slice(0, 60)}... - update the page's rewrite pair in the same change that edits the page`
      );
    }
    t = t.split(siteForm).join("__REWRITE__");
  }
  return t;
}

/** Apply the upstream-side rewrites. */
function applyUpstreamRewrites(text, page) {
  let t = text;
  for (const [, upForm] of rewritesForPage(page)) {
    t = t.split(upForm).join("__REWRITE__");
  }
  return t;
}

/**
 * Compare one mirror page against its upstream body.
 * Returns null when in sync, or a short drift description.
 */
export function compareMirror(siteText, upstreamText, row) {
  let site = normalizedSiteBody(siteText, row);
  site = applySiteRewrites(site, row.page);
  let upstream = row.sections
    ? joinSections(upstreamText, row.sections)
    : upstreamText;
  upstream = applyUpstreamRewrites(upstream, row.page);
  upstream = normalizeMarkdown(upstream).trim();
  if (site === upstream) return null;
  const siteLines = site.split("\n");
  const upLines = upstream.split("\n");
  let firstDiff = -1;
  for (let i = 0; i < Math.max(siteLines.length, upLines.length); i++) {
    if (siteLines[i] !== upLines[i]) {
      firstDiff = i;
      break;
    }
  }
  return firstDiff === -1
    ? `line-count drift (site ${siteLines.length}, upstream ${upLines.length})`
    : `first differing line ${firstDiff + 1}: site=${JSON.stringify(siteLines[firstDiff])} upstream=${JSON.stringify(upLines[firstDiff])}`;
}

async function fetchUpstream(path) {
  const url = `${UPSTREAM_RAW_BASE}/${path}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`cannot fetch ${url}: HTTP ${res.status}`);
  }
  return res.text();
}

/**
 * Find mirror pages carrying a Source banner but missing from the table
 * (a new mirror the gate does not cover yet).
 */
export function findUnlistedMirrors(listDir, readFileSync_, root) {
  const unlisted = [];
  const listed = new Set(MIRROR_TABLE.map(r => r.page));
  const walk = dir => {
    for (const name of listDir(join(root, dir))) {
      const rel = dir === "" ? name : `${dir}/${name}`;
      const full = join(root, rel);
      // Directory discrimination: a non-.md/.yaml name that lists as a
      // directory is recursed into; everything else with an .md suffix
      // is read and banner-checked. The test seams inject listDir and
      // readFileSync_, so no fs probing happens here.
      if (!name.endsWith(".md") && !name.endsWith(".yaml")) {
        let entries = null;
        try {
          entries = listDir(full);
        } catch {
          entries = null;
        }
        if (Array.isArray(entries)) {
          walk(rel);
          continue;
        }
      }
      if (name.endsWith(".md")) {
        if (listed.has(rel) || NON_MIRROR_PAGES.has(rel)) continue;
        const text = readFileSync_(full, "utf8");
        if (/^> Source:.*kubestellar\/kubestellar-mcp/m.test(text)) {
          unlisted.push(rel);
        }
      }
    }
  };
  walk("");
  return unlisted.sort();
}

async function main() {
  const asJson = process.argv.includes("--json");
  const drifted = [];
  const errors = [];
  const upstreamCache = new Map();
  for (const row of MIRROR_TABLE) {
    const sitePath = join(MIRROR_ROOT, row.page);
    let siteText;
    try {
      siteText = readFileSync(sitePath, "utf8");
    } catch (err) {
      errors.push(`${row.page}: cannot read site mirror: ${err.message}`);
      continue;
    }
    if (!/^> Source:.*kubestellar\/kubestellar-mcp/m.test(siteText)) {
      errors.push(
        `${row.page}: no Source banner found - a mirror table entry whose page lost its banner is a stale entry`
      );
      continue;
    }
    let upstreamText;
    if (!upstreamCache.has(row.upstreamPath)) {
      try {
        upstreamCache.set(
          row.upstreamPath,
          await fetchUpstream(row.upstreamPath)
        );
      } catch (err) {
        errors.push(`${row.page}: ${err.message}`);
        continue;
      }
    }
    upstreamText = upstreamCache.get(row.upstreamPath);
    let drift;
    try {
      drift = compareMirror(siteText, upstreamText, row);
    } catch (err) {
      errors.push(`${row.page}: ${err.message}`);
      continue;
    }
    if (drift) drifted.push({ page: row.page, drift });
  }
  const unlisted = findUnlistedMirrors(
    p => readdirSync(p),
    (p, enc) => readFileSync(p, enc),
    MIRROR_ROOT
  );
  if (asJson) {
    console.log(
      JSON.stringify({
        drifted,
        unlisted,
        errors,
        checked: MIRROR_TABLE.length,
      })
    );
  } else {
    for (const { page, drift } of drifted) {
      console.error(`DRIFT docs/content/kubestellar-mcp/${page}: ${drift}`);
    }
    for (const page of unlisted) {
      console.error(
        `UNLISTED docs/content/kubestellar-mcp/${page}: carries a Source banner but is not in MIRROR_TABLE`
      );
    }
    for (const e of errors) {
      console.error(`ERROR ${e}`);
    }
  }
  if (drifted.length || unlisted.length || errors.length) {
    // Record-first on every exit path: the summary line is emitted
    // before process.exit so a red run still leaves its record behind
    // (the same contract the Internal Links gates and the sibling
    // *_SUMMARY records carry). The stderr vocabulary lines above stay
    // the human-readable detail; this line is the grep target.
    emitMirrorDriftObservability(
      {
        checked: MIRROR_TABLE.length,
        drifted: drifted.length,
        errors: errors.length,
        unlisted: unlisted.length,
      },
      appendFileSync
    );
    if (!asJson) {
      console.error(
        "Mirror drift: refresh the site pages from their upstream sources (the Source banner on each page names the upstream path)."
      );
    }
    process.exit(1);
  }
  console.log(
    `OK: all ${MIRROR_TABLE.length} kubestellar-mcp mirror pages match their upstream sources.`
  );
  emitMirrorDriftObservability(
    {
      checked: MIRROR_TABLE.length,
      drifted: 0,
      errors: 0,
      unlisted: 0,
    },
    appendFileSync
  );
}

// Run main only when executed directly, not when imported by tests.
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}
