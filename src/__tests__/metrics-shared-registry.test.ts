import { describe, it, expect, beforeEach } from "vitest";
import { metricsRegistry, recordPageRender } from "@/lib/metrics";

/**
 * Regression guard for kubestellar/docs#7714.
 *
 * Next.js/Turbopack compiles server code into separate module graphs: API
 * route handlers (chunks/[turbopack]_runtime.js, which serves
 * /api/metrics) and SSR page renders (chunks/ssr/[turbopack]_runtime.js,
 * where recordPageRender actually runs) each load their own copy of
 * src/lib/metrics.ts. When this module held a module-local `new
 * Registry()`, the page-render copy's increments never reached the
 * registry /api/metrics serves: docs_page_renders_total and
 * docs_i18n_locale_fallback_total printed HELP/TYPE lines with zero
 * series on the live site, and the alerts over them could never fire.
 *
 * vitest normally loads the module once per process, which is exactly why
 * the existing recording-site tests (docs-page-render.branches.test.ts)
 * passed while production served nothing: the test process has a single
 * module graph. Importing the same specifier twice with a distinct query
 * string forces vitest to instantiate the module twice — two independent
 * copies in one process, the same shape as the two production graphs.
 */
describe("shared metrics registry across module copies (#7714)", () => {
  beforeEach(() => {
    metricsRegistry.resetMetrics();
  });

  it("both module copies export the same registry object", async () => {
    // ?graph=ssr forces a second, independent module instantiation.
    const ssrGraphCopy = await import("@/lib/metrics?graph=ssr");

    expect(ssrGraphCopy.metricsRegistry).toBe(metricsRegistry);
  });

  it("both module copies bind the same metric objects", async () => {
    const ssrGraphCopy = await import("@/lib/metrics?graph=ssr");

    // Distinct Counter objects registered into a shared registry would
    // throw "already registered" at load; the shared-object contract is
    // what lets both graphs' record helpers move the same series.
    expect(ssrGraphCopy.docsPageRendersTotal).toBe(
      (await import("@/lib/metrics")).docsPageRendersTotal
    );
    expect(ssrGraphCopy.httpRequestsTotal).toBe(
      (await import("@/lib/metrics")).httpRequestsTotal
    );
  });

  it("an increment through the second copy is served by the first copy's registry", async () => {
    const ssrGraphCopy = await import("@/lib/metrics?graph=ssr");

    // The production shape: recordPageRender runs in the SSR module
    // copy (page.tsx lives in the ssr graph), while /api/metrics reads
    // the API graph's registry.
    ssrGraphCopy.recordPageRender("kubestellar", "not_found");

    const text = await metricsRegistry.metrics();
    expect(text).toMatch(
      /docs_page_renders_total\{project="kubestellar",outcome="not_found"\} 1/
    );
  });

  it("an increment through the first copy is visible to the second", async () => {
    const ssrGraphCopy = await import("@/lib/metrics?graph=ssr");

    recordPageRender("console", "hit");

    const text = await ssrGraphCopy.metricsRegistry.metrics();
    expect(text).toMatch(
      /docs_page_renders_total\{project="console",outcome="hit"\} 1/
    );
  });

  it("resetMetrics on one copy resets the series both copies see", async () => {
    const ssrGraphCopy = await import("@/lib/metrics?graph=ssr");
    recordPageRender("kubestellar", "hit");

    ssrGraphCopy.metricsRegistry.resetMetrics();

    const text = await metricsRegistry.metrics();
    expect(text).not.toMatch(/docs_page_renders_total\{[^}]+\} [1-9]/);
  });
});
