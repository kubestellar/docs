/**
 * Unit tests for scripts/check-internal-links-routes.ts — the route-table
 * construction and link-check walk behind `npm run check-links`
 * (check-internal-links.yml).
 *
 * Until this extraction the logic lived as top-level side effects in
 * check-internal-links.ts and sat at 0% coverage (#7720 follow-up list):
 * a regression in the shadowed-route exclusion (#7692) or the nav-alias
 * registration would resurface as 404s shipping green or as mass false
 * "broken link" reports on every content PR. These tests drive the
 * functions against a temp fixture tree, so no fixture can drift from
 * real content and every case is hermetic.
 *
 * The pure per-link rules (slugify, normRoute, isExternalOrAnchor,
 * resolveInternalLink, the nav parser) are pinned separately in
 * check-internal-links-helpers.test.ts; this file pins the fs-side wiring:
 * the route sets, the walk, and the CI-observability contract.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  buildValidRoutes,
  checkContentLinks,
  collectFlatRoutes,
  collectNavAliasRoutes,
  extractLinkTargets,
  fileRoute,
  reportInternalLinksObservability,
  type ProjectsLike,
} from "./check-internal-links-routes";

// Fixture projects table: one root project (empty basePath, the
// shadowed-route case from #7692) and one subdir project with a nav.yaml.
const FIXTURE_PROJECTS: ProjectsLike = {
  kubestellar: {
    id: "kubestellar",
    basePath: "",
    navPath: "docs/content/nav.yaml",
  },
  console: {
    id: "console",
    basePath: "console",
    navPath: "docs/content/console/nav.yaml",
  },
};

let root: string;
let contentRoot: string;

/** Write a file under the fixture root, creating parent directories. */
function put(rel: string, content: string): string {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return abs;
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "cil-routes-"));
  contentRoot = path.join(root, "docs", "content");
  mkdirSync(contentRoot, { recursive: true });
  // Every nav.yaml the fixture projects table references: present but
  // empty, exactly like the real repo guarantees (buildPageMap reads them
  // at build time, so a missing one is a build error there too). Tests
  // that need entries overwrite them via put().
  put("docs/content/nav.yaml", "[]\n");
  put("docs/content/console/nav.yaml", "[]\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// ─────────────────────────────────────────────────────────────────────────
// collectFlatRoutes — one route per markdown file, minus the shadowed
// family (#7692). This is the regression the dead-link fix lived in.
// ─────────────────────────────────────────────────────────────────────────
describe("collectFlatRoutes", () => {
  it("registers one /docs/<rel> route per .md and .mdx file", () => {
    put("docs/content/intro.md", "x");
    put("docs/content/guides/deep-dive.md", "x");
    put("docs/content/console/readme.md", "x");
    put("docs/content/legacy.mdx", "x");
    const routes = collectFlatRoutes(contentRoot, FIXTURE_PROJECTS);
    expect(routes).toEqual(
      new Set([
        "/docs/intro",
        "/docs/guides/deep-dive",
        "/docs/console/readme",
        "/docs/legacy",
      ]),
    );
  });

  it("skips non-markdown files", () => {
    put("docs/content/intro.md", "x");
    put("docs/content/images/logo.png", "x");
    put("docs/content/data.json", "x");
    const routes = collectFlatRoutes(contentRoot, FIXTURE_PROJECTS);
    expect([...routes]).toEqual(["/docs/intro"]);
  });

  it("skips dot-directories and node_modules but keeps their siblings", () => {
    put("docs/content/intro.md", "x");
    put("docs/content/.hidden/secret.md", "x");
    put("docs/content/node_modules/pkg/readme.md", "x");
    const routes = collectFlatRoutes(contentRoot, FIXTURE_PROJECTS);
    expect([...routes]).toEqual(["/docs/intro"]);
  });

  it("EXCLUDES shadowed routes: a project-id first segment outside that project's content dir (#7692)", () => {
    // docs/content/kubestellar/architecture.md looks like /docs/kubestellar/architecture,
    // but the router strips "kubestellar" as the project id (whose contentPath
    // IS the content root) and 404s. The checker must not register the route.
    put("docs/content/kubestellar/architecture.md", "x");
    put("docs/content/intro.md", "x");
    const routes = collectFlatRoutes(contentRoot, FIXTURE_PROJECTS);
    expect(routes.has("/docs/kubestellar/architecture")).toBe(false);
    expect(routes.has("/docs/intro")).toBe(true);
  });

  it("KEEPS a project-id first segment when that project has a basePath (content lives inside it)", () => {
    // 'console' is a project id AND a subdir project, so
    // docs/content/console/readme.md IS served at /docs/console/readme.
    put("docs/content/console/readme.md", "x");
    const routes = collectFlatRoutes(contentRoot, FIXTURE_PROJECTS);
    expect(routes.has("/docs/console/readme")).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// collectNavAliasRoutes — routes derived from nav.yaml titles, filtered by
// file existence on disk.
// ─────────────────────────────────────────────────────────────────────────
describe("collectNavAliasRoutes", () => {
  const consoleSource = {
    name: "console",
    base: "docs/console",
    navPath: "docs/content/console/nav.yaml",
  };
  const generalSource = {
    name: "contributing",
    base: "docs",
    navPath: "docs/content/contributing/nav.yaml",
  };

  it("registers a sectioned route for every nav entry whose file exists", () => {
    put(
      "docs/content/console/nav.yaml",
      "- title: Overview\n  items:\n    - Introduction: readme.md\n",
    );
    put("docs/content/console/readme.md", "x");
    const routes = collectNavAliasRoutes(contentRoot, root, [consoleSource]);
    expect(routes.has("/docs/console/overview/introduction")).toBe(true);
  });

  it("skips entries whose target file does not exist", () => {
    put(
      "docs/content/console/nav.yaml",
      "- title: Overview\n  items:\n    - Introduction: readme.md\n",
    );
    // readme.md deliberately absent.
    const routes = collectNavAliasRoutes(contentRoot, root, [consoleSource]);
    expect(routes.has("/docs/console/overview/introduction")).toBe(false);
  });

  it("skips a project entry missing at BOTH its project join and the content-root alt lookup", () => {
    // base 'docs/console': a file that exists neither under
    // docs/content/console/ nor (for a bare-'docs' alt) under docs/content/.
    put(
      "docs/content/console/nav.yaml",
      "- title: Overview\n  items:\n    - Introduction: missing.md\n",
    );
    const routes = collectNavAliasRoutes(contentRoot, root, [consoleSource]);
    expect(routes.has("/docs/console/overview/introduction")).toBe(false);
    expect(routes.size).toBe(0);
  });

  it("registers a PROJECT entry whose file sits at the content root, not under the project dir", () => {
    // The cross-project reference case the alt lookup exists for: a
    // console nav entry pointing at a file that lives directly under
    // docs/content/ (e.g. a general-section page). The direct join
    // (docs/content/console/) misses, the alt join (docs/content/) hits,
    // and the route registers.
    put(
      "docs/content/console/nav.yaml",
      "- title: Overview\n  items:\n    - Introduction: contributing.md\n",
    );
    put("docs/content/contributing.md", "x");
    const routes = collectNavAliasRoutes(contentRoot, root, [consoleSource]);
    expect(routes.has("/docs/console/overview/introduction")).toBe(true);
  });

  it("registers a bare-'docs' entry even when the direct join is absent (original behaviour, kept)", () => {
    // For base === 'docs' the existence check short-circuits and the entry
    // registers unconditionally — the original main's behaviour, preserved
    // verbatim by the extraction (cross-project sections always live under
    // the content root, so the alt join is unnecessary there).
    put(
      "docs/content/contributing/nav.yaml",
      "- title: Contributing\n  items:\n    - Overview: missing-everywhere.md\n",
    );
    const routes = collectNavAliasRoutes(contentRoot, root, [generalSource]);
    expect(routes.has("/docs/contributing/overview")).toBe(true);
  });

  it("resolves cross-project section entries directly under the content root", () => {
    // base 'docs' + file 'contributing/overview.md': the alt lookup finds
    // the file under docs/content directly even though the 'docs/contributing'
    // join does not exist.
    put(
      "docs/content/contributing/nav.yaml",
      "- title: Contributing\n  items:\n    - Overview: contributing/overview.md\n",
    );
    put("docs/content/contributing/overview.md", "x");
    const routes = collectNavAliasRoutes(contentRoot, root, [generalSource]);
    expect(routes.has("/docs/contributing/overview")).toBe(true);
  });

  it("registers a cross-project entry found at its direct join when base is 'docs'", () => {
    // base === 'docs' means the first join already lands under the content
    // root (docs/content/<file>), so the alt lookup is never taken: the
    // entry registers straight from the direct join.
    put(
      "docs/content/contributing/nav.yaml",
      "- title: Contributing\n  items:\n    - Overview: overview.md\n",
    );
    put("docs/content/overview.md", "x");
    const routes = collectNavAliasRoutes(contentRoot, root, [generalSource]);
    expect(routes.has("/docs/contributing/overview")).toBe(true);
  });

  it("fails with a NavFileError on a malformed nav.yaml, like the site build", () => {
    put(
      "docs/content/console/nav.yaml",
      "- title: X\n  items: nope\n",
    );
    expect(() =>
      collectNavAliasRoutes(contentRoot, root, [consoleSource]),
    ).toThrow(/Invalid sidebar nav file docs\/content\/console\/nav\.yaml/);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// buildValidRoutes — the union, trailing-slash normalized.
// ─────────────────────────────────────────────────────────────────────────
describe("buildValidRoutes", () => {
  it("unions flat and nav-alias routes, normalized for trailing slashes", () => {
    put("docs/content/intro.md", "x");
    put(
      "docs/content/console/nav.yaml",
      "- title: Overview\n  items:\n    - Introduction: readme.md\n",
    );
    put("docs/content/console/readme.md", "x");
    put("docs/content/contributing/nav.yaml", "[]\n");
    const routes = buildValidRoutes(
      contentRoot,
      root,
      FIXTURE_PROJECTS,
      ["contributing"],
    );
    expect(routes.has("/docs/intro")).toBe(true);
    expect(routes.has("/docs/console/readme")).toBe(true);
    expect(routes.has("/docs/console/overview/introduction")).toBe(true);
    expect(routes.has("/docs/contributing")).toBe(false);
  });

  it("reads nav.yaml paths relative to the repo root passed in", () => {
    put("docs/content/intro.md", "x");
    put(
      "docs/content/console/nav.yaml",
      "- title: Overview\n  items:\n    - Introduction: readme.md\n",
    );
    put("docs/content/console/readme.md", "x");
    const routes = buildValidRoutes(contentRoot, root, FIXTURE_PROJECTS, []);
    expect(routes.has("/docs/console/overview/introduction")).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────
// extractLinkTargets / fileRoute — per-file link extraction.
// ─────────────────────────────────────────────────────────────────────────
describe("extractLinkTargets", () => {
  it("collects inline links, including titled forms", () => {
    const targets = extractLinkTargets(
      "See [a](intro.md) and [b](guides/deep.md \"Deep dive\") please.",
    );
    expect(targets).toEqual(["intro.md", "guides/deep.md"]);
  });

  it("collects reference-style link definitions", () => {
    const targets = extractLinkTargets(
      "Text.\n\n[ref1]: /docs/intro\n[ref2]: other.md\n",
    );
    expect(targets).toEqual(["/docs/intro", "other.md"]);
  });

  it("returns an empty list for a document with no links", () => {
    expect(extractLinkTargets("Plain text, no links.")).toEqual([]);
  });
});

describe("fileRoute", () => {
  it("maps a content file to its /docs/<rel> route, extension stripped", () => {
    expect(fileRoute(contentRoot, path.join(contentRoot, "a", "b.md"))).toBe(
      "/docs/a/b",
    );
    expect(fileRoute(contentRoot, path.join(contentRoot, "top.mdx"))).toBe(
      "/docs/top",
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────
// checkContentLinks — the walk + per-link rules, end to end on a fixture.
// ─────────────────────────────────────────────────────────────────────────
describe("checkContentLinks", () => {
  function checkFixture(): ReturnType<typeof checkContentLinks> {
    const valid = buildValidRoutes(contentRoot, root, FIXTURE_PROJECTS, []);
    return checkContentLinks(contentRoot, root, valid);
  }

  it("reports a broken relative link with the file it lives in and the unresolved route", () => {
    put("docs/content/intro.md", "See [nothing](./missing.md).");
    const { broken, linksChecked } = checkFixture();
    expect(linksChecked).toBe(1);
    expect(broken).toEqual([
      {
        file: "docs/content/intro.md",
        link: "./missing.md",
        resolved: "/docs/missing",
      },
    ]);
  });

  it("reports a broken root-absolute /docs/... link", () => {
    put("docs/content/intro.md", "See [gone](/docs/no-such-route).");
    const { broken } = checkFixture();
    expect(broken).toEqual([
      {
        file: "docs/content/intro.md",
        link: "/docs/no-such-route",
        resolved: "/docs/no-such-route",
      },
    ]);
  });

  it("accepts a valid link to an existing flat route and counts it as checked", () => {
    put("docs/content/intro.md", "See [target](target.md).");
    put("docs/content/target.md", "x");
    const { broken, linksChecked } = checkFixture();
    expect(broken).toEqual([]);
    expect(linksChecked).toBe(1);
  });

  it("resolves relative links against the containing file's route directory", () => {
    put("docs/content/guides/index.md", "See [deep](deep-dive.md).");
    put("docs/content/guides/deep-dive.md", "x");
    // Deliberately NO docs/content/deep-dive.md: a naive join against the
    // route root (/docs + deep-dive.md) would resolve to /docs/deep-dive,
    // which no file backs, and the link would be reported broken. Only the
    // correct per-file join (/docs/guides + deep-dive.md) passes.
    const { broken, linksChecked } = checkFixture();
    expect(linksChecked).toBe(1);
    expect(broken).toEqual([]);
  });

  it("counts links in every markdown file under the content root", () => {
    put("docs/content/a.md", "[x](b.md)");
    put("docs/content/b.md", "[y](a.md)");
    put("docs/content/c.mdx", "[z](a.md)");
    const { linksChecked } = checkFixture();
    expect(linksChecked).toBe(3);
  });

  it("skips external, anchor, query-only, and asset links without counting them", () => {
    put(
      "docs/content/intro.md",
      [
        "[ext](https://example.com/x.md)",
        "[mail](mailto:a@b.c)",
        "[proto](//cdn.example.com/x)",
        "[anchor](#section)",
        "[query](?tab=1)",
        "[img](images/logo.png)",
        "[zip](bundle.zip)",
      ].join(" "),
    );
    const { broken, linksChecked } = checkFixture();
    expect(linksChecked).toBe(0);
    expect(broken).toEqual([]);
  });

  it("strips a #fragment and ?query before resolving, then checks the route", () => {
    put("docs/content/intro.md", "See [t](target.md#sec) and [u](target.md?x=1).");
    put("docs/content/target.md", "x");
    const { broken, linksChecked } = checkFixture();
    expect(linksChecked).toBe(2);
    expect(broken).toEqual([]);
  });

  it("normalizes a trailing slash on the resolved side before the route lookup", () => {
    // A directory-style relative link (`target/`, no extension) resolves to
    // `/docs/target/`; checkContentLinks must normalize it to `/docs/target`
    // before the set lookup. The route-set side is normalized by
    // buildValidRoutes, so this pins the resolved-side half of the contract.
    put("docs/content/intro.md", "See [t](target/).");
    put("docs/content/target.md", "x");
    const raw = new Set(["/docs/target"]);
    const { broken, linksChecked } = checkContentLinks(contentRoot, root, raw);
    expect(broken).toEqual([]);
    expect(linksChecked).toBe(1);
  });

  it("flags a link to a shadowed route the flat walk never registered (#7692 end to end)", () => {
    // The file exists on disk but its /docs/kubestellar/* route is NOT
    // served by the router, so a link to it must be reported broken —
    // this is exactly the 48-dead-link class the #7692 fix hunted down.
    put("docs/content/kubestellar/architecture.md", "x");
    put("docs/content/intro.md", "See [arch](kubestellar/architecture.md).");
    const { broken } = checkFixture();
    expect(broken).toEqual([
      {
        file: "docs/content/intro.md",
        link: "kubestellar/architecture.md",
        resolved: "/docs/kubestellar/architecture",
      },
    ]);
  });

  it("reports the file path relative to the repo root, not the content root", () => {
    put("docs/content/intro.md", "[x](missing.md)");
    const { broken } = checkFixture();
    expect(broken[0].file).toBe("docs/content/intro.md");
  });
});

// ─────────────────────────────────────────────────────────────────────────
// reportInternalLinksObservability — the CI_OBSERVABILITY +
// $GITHUB_STEP_SUMMARY contract (#6801).
// ─────────────────────────────────────────────────────────────────────────
describe("reportInternalLinksObservability", () => {
  // The module logs to console.log by design (the CI gate's grep target), so
  // each test spies on it via vi.spyOn — the same pattern
  // src/__tests__/playwright-ci-observability-reporter.test.ts uses — rather
  // than assigning console.log directly.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs the bounded CI_OBSERVABILITY line with counts and status", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const table = reportInternalLinksObservability(undefined, 12, 34, 0, "pass");
    expect(table).toBe("");
    expect(spy).toHaveBeenCalledWith(
      "CI_OBSERVABILITY check=internal-links links_checked=12 routes=34 broken=0 status=pass",
    );

    // A failing run must report the real broken count, not a constant: the
    // SRE dashboards grep this line to spot a dead-link spike.
    reportInternalLinksObservability(undefined, 12, 34, 7, "fail");
    expect(spy).toHaveBeenLastCalledWith(
      "CI_OBSERVABILITY check=internal-links links_checked=12 routes=34 broken=7 status=fail",
    );
  });

  it("appends a markdown table to GITHUB_STEP_SUMMARY without clobbering it", () => {
    const summaryPath = path.join(root, "step-summary.md");
    writeFileSync(summaryPath, "PREEXISTING\n");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const table = reportInternalLinksObservability(summaryPath, 5, 6, 2, "fail");
    expect(table).toContain("| 5 | 6 | 2 | ❌ fail |");
    const written = readFileSync(summaryPath, "utf8");
    expect(written.startsWith("PREEXISTING\n")).toBe(true);
    expect(written).toContain("## Internal Links Check");
    expect(written).toContain("| --- | --- | --- | --- |");
  });

  it("uses the pass icon and status on a green run", () => {
    const summaryPath = path.join(root, "step-summary.md");
    vi.spyOn(console, "log").mockImplementation(() => {});
    const table = reportInternalLinksObservability(summaryPath, 7, 8, 0, "pass");
    expect(table).toContain("| 7 | 8 | 0 | ✅ pass |");
  });

  it("writes no summary file when the env var is unset", () => {
    const summaryPath = path.join(root, "step-summary.md");
    vi.spyOn(console, "log").mockImplementation(() => {});
    reportInternalLinksObservability(undefined, 1, 2, 0, "pass");
    expect(existsSync(summaryPath)).toBe(false);
  });
});
