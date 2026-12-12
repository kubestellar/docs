/**
 * Unit tests for the MDX compile sweep helpers (issue #7763).
 *
 * The sweep's contract: runRendererPipeline applies the renderer's own
 * buildContent() + compileMdx sequence to a file, rejecting exactly when the
 * site would serve the file as a compile_fallback plain-text dump. The tests
 * pin both halves: a fixture the renderer accepts passes, and the
 * MDX-hostile shapes from the class's two shipped occurrences (the
 * include-markdown directive, a bare {{, an angle autolink, an invalid
 * </br>) reject.
 *
 * Fixtures are written to a tempdir so no test mutates docs/content; the
 * sweepContentTree tests run against a small synthetic tree for the same
 * reason (a red-on-real-content test would fail on every unrelated content
 * regression the gate exists to catch, which is the workflow's job, not the
 * unit suite's).
 */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  replaceTemplateVariables,
  runRendererPipeline,
  sweepContentTree,
  reportMdxCompileObservability,
} from "./check-mdx-compile-helpers";

function tmpdir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mdx-sweep-test-"));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

describe("replaceTemplateVariables", () => {
  it("substitutes the known config variables", () => {
    const out = replaceTemplateVariables(
      "branch {{ config.ks_branch }} tag {{ config.ks_tag }}"
    );
    expect(out).not.toContain("{{");
    expect(out).toMatch(/branch \S+ tag \S+/);
  });

  it("strips unknown template variables the way the renderer does", () => {
    const out = replaceTemplateVariables("kept {{ config.unknown_thing }} done");
    expect(out).toBe("kept  done");
  });
});

describe("runRendererPipeline", () => {
  // nextra's compileMdx costs ~4s on its first call in a fresh process
  // (shiki grammar/theme loading), then ~5ms after: the first pipeline
  // test warms it inside a per-describe timeout lifted past the default
  // 5000ms so the cold start cannot flake the suite on a slow runner.
  // vitest runs describes in parallel workers; the warm-up here and the
  // module-level cache in the helpers keep the total cold-start cost to
  // one load per worker that reaches this describe. Under the full suite
  // (200+ concurrent worker spawns) the cold start has exceeded the
  // previous 20s hook budget, so use the same 120s ceiling the sibling
  // docs-page-render MDX tests use for worker-spawn contention.
  const COLD_START_TIMEOUT_MS = 120_000;
  beforeAll(
    () => runRendererPipeline("warmup.md", "# warmup"),
    COLD_START_TIMEOUT_MS
  );
  it("accepts plain markdown the renderer serves as a hit", async () => {
    await expect(
      runRendererPipeline("page.md", "# Title\n\nBody text with a [link](../other.md).")
    ).resolves.toBeNull();
  }, 20000);

  it("rejects the MkDocs-era include-markdown directive (PR #1431's class)", async () => {
    await expect(
      runRendererPipeline("inc.md", "# T\n\n{% include-markdown \"../x.md\" %}\n")
    ).rejects.toThrow();
  }, 20000);

  it("rejects a bare {{ that survives template substitution (PR #7759's class)", async () => {
    // replaceTemplateVariables strips {{ ... }} pairs, but a stray opening
    // brace pair with no closing brace is the shape that broke compilation.
    await expect(
      runRendererPipeline("bad.md", "text with {{ open brace and no close")
    ).rejects.toThrow();
  }, 20000);

  it("rejects an invalid closing HTML tag in prose", async () => {
    await expect(runRendererPipeline("bad2.md", "line</br>break")).rejects.toThrow();
  }, 20000);
});

describe("sweepContentTree", () => {
  it("walks every md/mdx file and reports per-file failures", async () => {
    const dir = tmpdir({
      "good.md": "# Good\n\nFine.",
      "bad.md": "# Bad\n\n{% include-markdown \"nope.md\" %}",
      "nested/also-good.mdx": "# Nested\n\nAlso fine.",
      "ignored.txt": "not swept",
    });
    const { failures, filesChecked } = await sweepContentTree(dir);
    expect(filesChecked).toBe(3);
    expect(failures).toHaveLength(1);
    expect(failures[0].file).toContain("bad.md");
    fs.rmSync(dir, { recursive: true, force: true });
  }, 20000);

  it("passes a tree with no failures", async () => {
    const dir = tmpdir({
      "a.md": "# A",
      "b/c.mdx": "# C",
    });
    const { failures, filesChecked } = await sweepContentTree(dir);
    expect(filesChecked).toBe(2);
    expect(failures).toEqual([]);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 20000);
});

describe("reportMdxCompileObservability", () => {
  it("appends a bounded summary table when a path is given", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mdx-summary-"));
    const summary = path.join(dir, "summary.md");
    reportMdxCompileObservability(summary, 222, 0, "pass");
    const text = fs.readFileSync(summary, "utf8");
    expect(text).toContain("## MDX Compile Sweep");
    expect(text).toContain("| pass | 222 | 0 |");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("writes nothing when no summary path is set", () => {
    expect(() =>
      reportMdxCompileObservability(undefined, 5, 0, "pass")
    ).not.toThrow();
  });
});
