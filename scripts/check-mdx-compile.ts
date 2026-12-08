/**
 * MDX compile sweep for the docs content tree.
 *
 * WHY: the docs renderer (src/app/docs/[...slug]/page.tsx) catches every
 * `compileMdx` throw and falls back to a plain-text `<pre>` dump, so a page
 * whose markdown the MDX pipeline cannot compile renders as a source dump on
 * kubestellar.io while every CI check stays green. The class has shipped
 * twice: eleven `contributing/*-inc.md` files with MkDocs-era
 * `{% include-markdown %}` directives (PR #1431), then four siblings plus
 * five files with MDX-hostile prose (angle autolinks, `<VM_IP>`, bolded
 * `< 0.11`, bare `{{`, indented fence closers, invalid `</br>`) that PR
 * #7759 fixed after all nine had been serving plain-text dumps (issue
 * #7763). A class that recurred once past a targeted fix is the
 * three-of-a-class trigger; this sweep is the gate that proposal landed.
 *
 * WHAT: run the renderer's own pipeline — `replaceTemplateVariables`,
 * `rewriteRelativeImagePaths`, `removeCommentPatterns`,
 * `sanitizeHtmlForMdx`, then `compileMdx` — over every
 * `docs/content/**` markdown and MDX file, and fail on any throw. The transform
 * sequence is exactly the renderer's `buildContent()` + `compileMdx` call:
 * a file that compiles here compiles there, and a file that throws here is
 * the exact file that would render as a fallback dump.
 *
 * The per-file pipeline lives in ./check-mdx-compile-helpers.ts
 * (unit-tested with fixture files that throw and pass); this main only
 * wires the real repo paths, prints the report, and sets the exit code.
 */
import path from "path";
import {
  sweepContentTree,
  reportMdxCompileObservability,
} from "./check-mdx-compile-helpers";

const contentRoot = path.join(process.cwd(), "docs", "content");

async function main() {
  const { failures, filesChecked } = await sweepContentTree(contentRoot);

  console.log(
    `Compiled ${filesChecked} docs/content files through the renderer's MDX pipeline.`
  );

  if (failures.length > 0) {
    console.error(`\n❌ Found ${failures.length} MDX compile failure(s):\n`);
    for (const f of failures) {
      console.error(`  ${f.file}\n    error: ${f.error}`);
    }
    console.error(
      "\nEvery file above would render as a plain-text compile_fallback dump " +
        "on the site (the renderer catches the throw and serves the source). " +
        "Fix the markdown so compileMdx accepts it; see issue #7763 for the " +
        "class's two prior occurrences."
    );
    reportMdxCompileObservability(
      process.env.GITHUB_STEP_SUMMARY,
      filesChecked,
      failures.length,
      "fail"
    );
    process.exit(1);
  }

  console.log("✅ Every docs/content file compiles through the MDX pipeline.");
  reportMdxCompileObservability(
    process.env.GITHUB_STEP_SUMMARY,
    filesChecked,
    failures.length,
    "pass"
  );
}

main().catch((error) => {
  console.error("mdx compile sweep crashed:", error);
  process.exit(1);
});
