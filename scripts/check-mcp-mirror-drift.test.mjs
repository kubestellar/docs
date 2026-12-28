/**
 * Unit tests for scripts/check-mcp-mirror-drift.mjs - the pure
 * normalization and comparison logic (issue #8066, the #7998 class's
 * deliverable 3), plus a banner-and-table real-tree arm. The network
 * fetch is deliberately NOT tested here (the weekly workflow owns the
 * live comparison): every helper takes its inputs as arguments.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync as rf, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MIRROR_TABLE,
  HOMEBREW_LINK_REWRITES,
  TOOL_SCHEMA_SPAN_REWRITES,
  ARCHITECTURE_LINK_REWRITES,
  K8S_OWNERSHIP_LINK_REWRITES,
  normalizeMarkdown,
  splitSections,
  compareMirror,
  findUnlistedMirrors,
  NON_MIRROR_PAGES,
} from "./check-mcp-mirror-drift.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

const WHOLE_FILE_ROW = {
  page: "commands/x.md",
  upstreamPath: "commands/x.md",
  sections: null,
};
const SECTION_ROW = {
  page: "architecture/x.md",
  upstreamPath: "docs/ARCHITECTURE.md",
  sections: ["Running locally"],
};

describe("normalizeMarkdown", () => {
  it("collapses three or more blank lines into one", () => {
    expect(normalizeMarkdown("a\n\n\n\nb")).toBe("a\n\nb");
  });

  it("removes blank lines adjacent to a fence (markdownlint shape)", () => {
    expect(normalizeMarkdown("text\n\n```bash\n\nls\n\n```\n\ntext")).toBe(
      "text\n```bash\nls\n```\ntext"
    );
  });

  it("removes blank lines adjacent to indented fences to a fixpoint", () => {
    expect(
      normalizeMarkdown("1. item\n\n   ```bash\n\n   ls\n\n   ```\n\n2. next")
    ).toBe("1. item\n   ```bash\n   ls\n   ```\n2. next");
  });

  it("leaves non-fence blank lines alone", () => {
    expect(normalizeMarkdown("para one\n\npara two")).toBe(
      "para one\n\npara two"
    );
  });
});

describe("splitSections", () => {
  it("splits a document into ## sections, fence-aware", () => {
    const doc = [
      "# Title",
      "",
      "## Alpha",
      "",
      "content a",
      "",
      "```bash",
      "## not a heading",
      "```",
      "",
      "## Beta",
      "",
      "content b",
    ].join("\n");
    const { sections, headings } = splitSections(doc);
    expect(Object.keys(sections)).toEqual(["Alpha", "Beta"]);
    expect(sections["Alpha"]).toContain("content a");
    expect(sections["Alpha"]).toContain("## not a heading");
    expect(headings["Beta"]).toBe("## Beta");
  });
});

describe("compareMirror", () => {
  const sitePage = (title, body) =>
    `---\ntitle: "${title}"\n---\n\n> Source: [\`kubestellar/kubestellar-mcp/commands/x.md\`](https://github.com/kubestellar/kubestellar-mcp/blob/main/commands/x.md)\n\n# ${title}\n\n${body}`;

  it("whole-file page matches upstream despite frontmatter, banner and fence blanks", () => {
    const upstream = "# Deploy\n\npara\n\n```bash\nls\n```\n";
    const site = sitePage("Deploy", "para\n\n```bash\n\nls\n\n```\n");
    expect(compareMirror(site, upstream, WHOLE_FILE_ROW)).toBeNull();
  });

  it("whole-file page drift is reported with the first differing line", () => {
    const upstream = "# Deploy\n\npara one\n";
    const site = sitePage("Deploy", "para two\n");
    const drift = compareMirror(site, upstream, WHOLE_FILE_ROW);
    expect(drift).toContain("para two");
    expect(drift).toContain("para one");
  });

  it("section page matches the joined upstream section (H1 + Overview dropped)", () => {
    const upstream = [
      "# Architecture and Developer Guide",
      "",
      "## Running locally",
      "",
      "build steps",
      "",
      "```bash",
      "go build",
      "```",
    ].join("\n");
    const site = [
      "---",
      'title: "Local Development"',
      "---",
      "",
      '> Source: the "Running locally" section of [`kubestellar/kubestellar-mcp/docs/ARCHITECTURE.md`](https://github.com/kubestellar/kubestellar-mcp/blob/main/docs/ARCHITECTURE.md)',
      "",
      "# Local Development",
      "",
      "## Overview",
      "",
      "build steps",
      "",
      "```bash",
      "",
      "go build",
      "",
      "```",
    ].join("\n");
    expect(compareMirror(site, upstream, SECTION_ROW)).toBeNull();
  });

  it("section page keeps the non-first section heading on both sides", () => {
    const upstream = [
      "## Alpha",
      "",
      "alpha body",
      "",
      "## Beta",
      "",
      "beta body",
    ].join("\n");
    const row = { ...SECTION_ROW, sections: ["Alpha", "Beta"] };
    const site = [
      "---",
      'title: "Page"',
      "---",
      "> Source: x",
      "",
      "# Page",
      "",
      "## Overview",
      "",
      "alpha body",
      "",
      "## Beta",
      "",
      "beta body",
    ].join("\n");
    expect(compareMirror(site, upstream, row)).toBeNull();
  });

  it("a missing upstream section is an error, not a silent pass", () => {
    const site = sitePage("Page", "body");
    expect(() => compareMirror(site, "## Other\n\nbody", SECTION_ROW)).toThrow(
      /section "Running locally" not found/
    );
  });

  it("homebrew's documented rewrites normalize to the same text", () => {
    const row = {
      page: "setup/homebrew.md",
      upstreamPath: "docs/HOMEBREW.md",
      sections: null,
    };
    const closing = HOMEBREW_LINK_REWRITES.map(([, up]) => up).join("\n");
    const siteClosing = HOMEBREW_LINK_REWRITES.map(([sf]) => sf).join("\n");
    const upstream = `# Homebrew\n\n${closing}\n`;
    const site = `---\ntitle: "H"\n---\n\n> Source: x\n\n# Homebrew\n\n${siteClosing}\n`;
    expect(compareMirror(site, upstream, row)).toBeNull();
  });

  it("a homebrew rewrite that no longer matches the site fails loudly", () => {
    const row = {
      page: "setup/homebrew.md",
      upstreamPath: "docs/HOMEBREW.md",
      sections: null,
    };
    const upstream = `# Homebrew\n\n${HOMEBREW_LINK_REWRITES.map(([, up]) => up).join("\n")}\n`;
    // site without the rewritten lines
    const site = `---\ntitle: "H"\n---\n\n> Source: x\n\n# Homebrew\n\nplain text\n`;
    expect(() => compareMirror(site, upstream, row)).toThrow(
      /no longer matches the site text/
    );
  });

  it("tool-schemas' documented code-span rewrite normalizes to the same text", () => {
    // PR #8085's CI: the site wraps the repo_url example URL in a code
    // span because a bare angle-bracket placeholder is an unclosed JSX
    // tag to the MDX compiler (the #7763 class the MDX compile sweep
    // gates); upstream keeps the bare form, where GitHub renders it fine.
    const upstream = `# MCP Tool Schemas\n\n${TOOL_SCHEMA_SPAN_REWRITES.map(([, up]) => up).join("\n")}\n`;
    const site = `---\ntitle: "T"\n---\n\n> Source: x\n\n# MCP Tool Schemas\n\n${TOOL_SCHEMA_SPAN_REWRITES.map(([sf]) => sf).join("\n")}\n`;
    expect(
      compareMirror(site, upstream, {
        page: "tool-schemas.md",
        upstreamPath: "docs/tool-schemas.md",
        sections: null,
      })
    ).toBeNull();
  });

  it("a tool-schemas rewrite that no longer matches the site fails loudly", () => {
    const upstream = `# MCP Tool Schemas\n\n${TOOL_SCHEMA_SPAN_REWRITES.map(([, up]) => up).join("\n")}\n`;
    // site lost the code span (the PR-#8085 failure shape: the bare
    // form compiles as JSX and the MDX sweep reddens the build)
    const site = `---\ntitle: "T"\n---\n\n> Source: x\n\n# MCP Tool Schemas\n\nplain text\n`;
    expect(() =>
      compareMirror(site, upstream, {
        page: "tool-schemas.md",
        upstreamPath: "docs/tool-schemas.md",
        sections: null,
      })
    ).toThrow(/no longer matches the site text/);
  });

  it("architecture/testing.md's documented link rewrite normalizes to the same text", () => {
    // The site repoints upstream's repo-relative CONTRIBUTING.md link
    // at the absolute upstream URL (the HOMEBREW_LINK_REWRITES README
    // precedent) so the internal link checker sees a valid link.
    const upstream = `## Testing approach\n\n${ARCHITECTURE_LINK_REWRITES.map(([, up]) => up).join("\n")}\n`;
    const site = `---\ntitle: "T"\n---\n\n> Source: x\n\n# Testing\n\n${ARCHITECTURE_LINK_REWRITES.map(([sf]) => sf).join("\n")}\n`;
    expect(
      compareMirror(site, upstream, {
        page: "architecture/testing.md",
        upstreamPath: "docs/ARCHITECTURE.md",
        sections: ["Testing approach"],
      })
    ).toBeNull();
  });

  it("an architecture/testing.md rewrite that no longer matches the site fails loudly", () => {
    const upstream = `## Testing approach\n\n${ARCHITECTURE_LINK_REWRITES.map(([, up]) => up).join("\n")}\n`;
    // site lost the repointed link (the failure shape: the raw
    // repo-relative ../CONTRIBUTING.md path breaks the link checker)
    const site = `---\ntitle: "T"\n---\n\n> Source: x\n\n# Testing\n\nplain text\n`;
    expect(() =>
      compareMirror(site, upstream, {
        page: "architecture/testing.md",
        upstreamPath: "docs/ARCHITECTURE.md",
        sections: ["Testing approach"],
      })
    ).toThrow(/no longer matches the site text/);
  });

  it("commands/k8s-ownership.md's documented link rewrite normalizes to the same text", () => {
    // The site repoints upstream's repo-relative README.md RBAC link
    // at the absolute upstream URL (the HOMEBREW_LINK_REWRITES README
    // and ARCHITECTURE_LINK_REWRITES CONTRIBUTING.md precedent) because
    // the mirror section carries no README.md of its own.
    const upstream = `# K8s Ownership\n\n## MCP Tools Used\n\n- \`install_ownership_policy\`\n\n${K8S_OWNERSHIP_LINK_REWRITES.map(([, up]) => up).join("\n")}\n`;
    const site = `---\ntitle: "T"\n---\n\n> Source: x\n\n# K8s Ownership\n\n## MCP Tools Used\n\n- \`install_ownership_policy\`\n\n${K8S_OWNERSHIP_LINK_REWRITES.map(([sf]) => sf).join("\n")}\n`;
    expect(
      compareMirror(site, upstream, {
        page: "commands/k8s-ownership.md",
        upstreamPath: "commands/k8s-ownership.md",
        sections: null,
      })
    ).toBeNull();
  });

  it("a commands/k8s-ownership.md rewrite that no longer matches the site fails loudly", () => {
    const upstream = `# K8s Ownership\n\n${K8S_OWNERSHIP_LINK_REWRITES.map(([, up]) => up).join("\n")}\n`;
    // site lost the repointed link (the failure shape: the raw
    // repo-relative ../README.md path breaks the link checker)
    const site = `---\ntitle: "T"\n---\n\n> Source: x\n\n# K8s Ownership\n\nplain text\n`;
    expect(() =>
      compareMirror(site, upstream, {
        page: "commands/k8s-ownership.md",
        upstreamPath: "commands/k8s-ownership.md",
        sections: null,
      })
    ).toThrow(/no longer matches the site text/);
  });
});

describe("findUnlistedMirrors", () => {
  it("reports a banner-carrying page missing from the table", () => {
    // The listed twin uses a real MIRROR_TABLE page name (deploy) so
    // the table's own membership is the fixture's listed set; the
    // unlisted twin differs only by its name.
    const files = {
      "commands/deploy.md":
        "> Source: [`kubestellar/kubestellar-mcp/commands/deploy.md`](x)",
      "commands/new-unlisted.md":
        "> Source: [`kubestellar/kubestellar-mcp/commands/new-unlisted.md`](x)",
      "index.md": "> Source: nope", // in NON_MIRROR_PAGES
      "overview/intro.md": "no banner",
    };
    const dirs = {
      "": ["commands", "index.md", "overview"],
      commands: ["deploy.md", "new-unlisted.md"],
      overview: ["intro.md"],
    };
    // listDir: return the entries for the exact relative dir path
    // (root is "root"; subdirs arrive as "root/commands").
    const listDir = p => {
      if (p === "root") return dirs[""];
      const sub = p.replace(/^root\//, "");
      if (sub in dirs) return dirs[sub];
      throw new Error(`not a directory: ${p}`);
    };
    const read = (p, _enc) => {
      const name = p.split("/").pop();
      const key = Object.keys(files).find(
        k => k.endsWith("/" + name) || k === name
      );
      return key === undefined ? "" : files[key];
    };
    const unlisted = findUnlistedMirrors(listDir, read, "root");
    expect(unlisted).toContain("commands/new-unlisted.md");
    expect(unlisted).not.toContain("commands/deploy.md");
  });
});

describe("real-tree banner and table integrity (issue #8066)", () => {
  it("every table entry's page exists and carries a Source banner", () => {
    for (const row of MIRROR_TABLE) {
      const p = join(
        __dirname,
        "..",
        "docs",
        "content",
        "kubestellar-mcp",
        row.page
      );
      let text;
      try {
        text = rf(p, "utf8");
      } catch {
        text = null;
      }
      expect(
        text,
        `${row.page} is in MIRROR_TABLE but absent from the tree - a stale entry; remove it in the same change`
      ).not.toBeNull();
      expect(
        text,
        `${row.page} is in MIRROR_TABLE but carries no Source banner`
      ).toMatch(/^> Source:.*kubestellar\/kubestellar-mcp/m);
    }
  });

  it("no banner-carrying mirror page is missing from the table", () => {
    // Walk the real tree with the same shape findUnlistedMirrors uses
    // (the CLI itself fetches upstreams first, so the walk is inlined
    // here against the exported table).
    const root = join(__dirname, "..", "docs", "content", "kubestellar-mcp");
    const listed = new Set(MIRROR_TABLE.map(r => r.page));
    const unlisted = [];
    const walk = dir => {
      for (const name of readdirSync(join(root, dir))) {
        const rel = dir === "" ? name : `${dir}/${name}`;
        const full = join(root, rel);
        if (statSync(full).isDirectory()) {
          walk(rel);
        } else if (name.endsWith(".md")) {
          if (listed.has(rel) || NON_MIRROR_PAGES.has(rel)) continue;
          if (
            /^> Source:.*kubestellar\/kubestellar-mcp/m.test(rf(full, "utf8"))
          ) {
            unlisted.push(rel);
          }
        }
      }
    };
    walk("");
    expect(
      unlisted.sort(),
      "mirror pages carrying a Source banner but missing from MIRROR_TABLE - add them to the table in the same change"
    ).toEqual([]);
  });
});
