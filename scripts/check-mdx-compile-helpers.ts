/**
 * Per-file MDX pipeline for scripts/check-mdx-compile.ts.
 *
 * Extracted so the sweep's transform sequence is unit-testable without
 * spawning a subprocess (the same extraction pattern
 * check-internal-links-routes.ts set): `runRendererPipeline(file, content)`
 * applies the renderer's own buildContent() steps and compileMdx call to one
 * file, and `sweepContentTree(root)` walks every all markdown and MDX files under the
 * root applying it.
 *
 * The pipeline mirrors src/app/docs/[...slug]/page.tsx exactly:
 *   replaceTemplateVariables -> rewriteImagePaths -> removeCommentPatterns
 *   -> sanitizeHtmlForMdx -> compileMdx({mdxOptions: {remarkPlugins: [],
 *   rehypePlugins: []}})
 * A file that throws here is the file the renderer serves as a
 * compile_fallback plain-text dump (issue #7763).
 */
// nextra's ./compile export exposes only an "import" condition (no
// "require"), and this package.json has no "type": "module", so tsx
// compiles a static `import ... from "nextra/compile"` to a require()
// that fails ERR_PACKAGE_PATH_NOT_EXPORTED (the same class
// check-internal-links-routes.ts documents for nextra/page-map). A lazy
// dynamic import() keeps the ESM resolution path, defers nextra's ~3.9s
// cold-start beyond module load, and loads it once per process.
let compileMdxFn: typeof import("nextra/compile").compileMdx | null = null;
async function getCompileMdx() {
  if (!compileMdxFn) {
    const mod = await import("nextra/compile");
    compileMdxFn = mod.compileMdx;
  }
  return compileMdxFn;
}
import fs from "fs";
import path from "path";
import {
  removeCommentPatterns,
  sanitizeHtmlForMdx,
} from "../src/lib/sanitizeHtml";
import { rewriteRelativeImagePaths } from "../src/lib/rewriteImagePaths";
import { CURRENT_VERSION } from "../src/config/versions";

export type MdxCompileFailure = {
  file: string;
  error: string;
};

/** The renderer's template-variable substitution (page.tsx), verbatim. */
export function replaceTemplateVariables(content: string): string {
  // Same static import the renderer uses (page.tsx imports CURRENT_VERSION
  // from "@/config/versions" at module scope); this sweep must substitute
  // exactly what the site substitutes or it would report false failures.
  const version = CURRENT_VERSION as string;
  const versionBranch = version === "0.29.0" ? "main" : `release-${version}`;
  const versionTag = version === "0.29.0" ? "latest" : `v${version}`;

  const vars: Record<string, string> = {
    "config.ks_branch": versionBranch,
    "config.ks_tag": versionTag,
    "config.ks_latest_release": CURRENT_VERSION,
    "config.ks_latest_regular_release": CURRENT_VERSION,
    "config.docs_url": "https://docs.kubestellar.io",
    "config.repo_url": "https://github.com/kubestellar/kubestellar",
    "config.site_url": "https://docs.kubestellar.io",
  };

  let result = content;
  for (const [key, value] of Object.entries(vars)) {
    result = result.replace(
      new RegExp(`\\{\\{\\s*${key.replace(".", "\\.")}\\s*\\}\\}`, "g"),
      value
    );
  }

  // Remove any remaining template variables (the renderer does the same, so
  // a stray {{ ... }} must not fail this sweep for a file the site serves
  // fine).
  result = result.replace(/\{\{[^}]+\}\}/g, "");

  return result;
}

/**
 * Run the renderer's buildContent() + compileMdx pipeline on one file.
 * Resolves with null when the pipeline accepts the file; rejects with the
 * compile error when the renderer would fall back to a plain-text dump.
 */
export async function runRendererPipeline(
  filePath: string,
  content: string
): Promise<null> {
  let processed = replaceTemplateVariables(content);
  processed = rewriteRelativeImagePaths(
    processed,
    path.posix.dirname(filePath)
  );
  processed = removeCommentPatterns(processed);
  processed = sanitizeHtmlForMdx(processed);

  const compileMdx = await getCompileMdx();
  await compileMdx(processed, {
    mdxOptions: {
      remarkPlugins: [],
      rehypePlugins: [],
    },
  });
  return null;
}

/** Walk every md/mdx file under root through the renderer pipeline. */
export async function sweepContentTree(
  root: string
): Promise<{ failures: MdxCompileFailure[]; filesChecked: number }> {
  const failures: MdxCompileFailure[] = [];
  const files: string[] = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(".md") || entry.name.endsWith(".mdx")) {
        files.push(full);
      }
    }
  };
  walk(root);

  for (const file of files) {
    const rel = path.relative(process.cwd(), file);
    try {
      const content = fs.readFileSync(file, "utf8");
      await runRendererPipeline(path.relative(root, file), content);
    } catch (error) {
      failures.push({
        file: rel,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { failures, filesChecked: files.length };
}

/**
 * Bounded CI-observability record for the sweep: one CI_OBSERVABILITY
 * line on stdout (the job log's grep target, the same contract the links
 * gate's line carries) plus the $GITHUB_STEP_SUMMARY table when that
 * variable is set (same shape as the links gate). The stdout line is the
 * record: a step-summary append failure (a read-only filesystem in a
 * fork run) must not fail the sweep.
 */
export function reportMdxCompileObservability(
  stepSummaryPath: string | undefined,
  filesChecked: number,
  failureCount: number,
  outcome: "pass" | "fail"
): void {
  console.log(
    `CI_OBSERVABILITY check=mdx-compile files=${filesChecked} failures=${failureCount} status=${outcome}`
  );
  if (!stepSummaryPath) return;
  try {
    fs.appendFileSync(
      stepSummaryPath,
      [
        "",
        "## MDX Compile Sweep",
        "",
        `| Outcome | Files checked | Failures |`,
        `| --- | --- | --- |`,
        `| ${outcome} | ${filesChecked} | ${failureCount} |`,
        "",
      ].join("\n")
    );
  } catch {
    // The summary is observability, never a gate: a write failure (e.g. a
    // read-only filesystem in a fork run) must not fail the sweep.
  }
}
