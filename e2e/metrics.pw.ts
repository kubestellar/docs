import { test, expect } from "@playwright/test";

/**
 * End-to-end guard for kubestellar/docs#7714.
 *
 * The /docs page-render counter (docs_page_renders_total) is incremented
 * in Next.js's SSR module graph while GET /api/metrics is served from the
 * API-route module graph. Before #7714 those were two separate registries,
 * so the counter printed HELP/TYPE lines with zero series on the live
 * site and the DocsPageNotFoundSustained alert could never fire — the
 * unit tests never saw it because vitest loads a single module graph per
 * process, and nothing at the HTTP boundary checked the join. This spec
 * exercises that boundary: request a docs page (which runs the same
 * server-side DocPage render a browser navigation triggers), then scrape
 * /api/metrics and assert the series exists.
 *
 * Uses only Playwright's request context: the metric is recorded during
 * server-side rendering, so a plain HTTP GET exercises it exactly like a
 * page navigation, and the spec stays independent of browser binaries.
 */
test("page render is visible on /api/metrics (docs_page_renders_total)", async ({
  request,
}) => {
  // Render a real docs page (a hit) through the SSR graph.
  const render = await request.get("/docs/introduction");
  expect(render.status(), "status for /docs/introduction").toBeLessThan(400);

  // Then scrape the API graph's registry.
  const metrics = await request.get("/api/metrics");
  expect(metrics.status()).toBe(200);
  const body = await metrics.text();

  // A hit must have produced at least one series entry (a label line with
  // a value), not just the HELP/TYPE headers. The project label is the
  // bounded ProjectId the router resolves for /docs/introduction.
  expect(body).toMatch(
    /docs_page_renders_total\{project="kubestellar",outcome="hit"\} [1-9]/
  );
});

test('a 404 render records outcome="not_found" on /api/metrics', async ({
  request,
}) => {
  const render = await request.get("/docs/this-slug-does-not-exist-anywhere");
  expect(render.status()).toBe(404);

  const metrics = await request.get("/api/metrics");
  expect(metrics.status()).toBe(200);
  const body = await metrics.text();

  // The not_found arm is the mass-404 signal DocsPageNotFoundSustained
  // alerts on (#7693/#7694); it must actually reach the served registry.
  expect(body).toMatch(
    /docs_page_renders_total\{project="kubestellar",outcome="not_found"\} [1-9]/
  );
});
