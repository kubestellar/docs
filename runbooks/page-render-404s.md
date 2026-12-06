# Runbook: Docs Page Render 404s / Compile Fallbacks

## Scope

Applies to the `DocsPageNotFoundSustained` and
`DocsPageCompileFallbackSustained` alerts in
`cluster-objects/alerts.yaml`, over the `docs_page_renders_total` counter
(`src/lib/metrics.ts`, incremented from
`src/app/docs/[...slug]/page.tsx` — the `/docs/*` renderer, which a
`npm run build` confirms is server-rendered on demand, not prerendered).

The counter records every `/docs/[...slug]` render once, with two
bounded labels: `project` (the fixed `ProjectId` union from
`src/config/versions/types.ts`; the page falls back to `kubestellar` when
no project matched the slug, matching its own Wrapper fallback) and `outcome` — a closed enum:

- `hit` — a content file resolved and rendered normally.
- `not_found` — neither the filesystem lookup nor the routeMap resolved
  the slug, so the render ended in `notFound()`'s 404 page.
- `compile_fallback` — the page rendered via the plain-text `<pre>` dump
  because `compileMdx()` threw (the June-2026 unstyled-pages incident
  class, PR #6261). The render still "succeeds" with no 4xx/5xx, so this
  label is the only request-path signal for that degradation.

- **`DocsPageNotFoundSustained`** — fires when a project's `not_found`
  rate has been non-zero continuously for 15 minutes. Count-based, like
  `DocsI18nLocaleFallbackSustained`: a ratio over render volume would be
  undefined in the exact situation this alert exists to catch (a site
  serving 404s to everything), and a small but steady 404 stream on an
  otherwise healthy site is itself worth investigating (crawl-budget
  waste, a stale inbound link farm, a half-applied rename).
- **`DocsPageCompileFallbackSustained`** — fires when a project's
  `compile_fallback` rate has been non-zero continuously for 15 minutes
  ([#7745](https://github.com/kubestellar/docs/issues/7745)). Mirrors the
  sibling alert over the same counter's third outcome; before it existed,
  the compile-fallback arm was the one degraded render outcome with a
  metric and dashboard panel but no alert — detectable only by watching
  the "Page renders by project and outcome" panel. Count-based for the
  sibling's reasons, plus: the pages return `200` through this state, so
  no status-based alert (or user-visible error page) surfaces it either —
  visitors silently read raw markdown dumps.

## Why no other alert sees this failure class

Every other docs alert evaluates series emitted only by `/api/*`
handlers. During a mass-404 state:

- `/api/healthz` returns `200` — the content tree is present, non-empty,
  and every `nav.yaml` parses. The route a URL resolves to is not
  something it checks.
- `/api/search` and `/api/docs-image` see no anomalous traffic; crawlers
  and visitors request the 404 HTML page, not the search API.
- `docs_api_*` series keep flowing normally, so
  `DocsApiMetricsTargetDown` stays quiet and every rate/ratio alert
  evaluates over healthy-looking data.

The confirmed instance of this class is
[#7692](https://github.com/kubestellar/docs/issues/7692): 52 sitemap
URLs 404ing on the live site with every readiness and scrape indicator
green. `runbooks/deploy-rollback.md`'s "Detecting a bad deploy" lists
"docs pages rendering empty/404 for known-good paths" as a manual,
user-visible check — this alert is that check, automated.

## Detecting and diagnosing

1. Identify the affected project from the alert's `{{ $labels.project }}`
   annotation, or from the "Page renders by project and outcome" panel in
   `cluster-objects/dashboard.json`. Note that `kubestellar` is also the
   fallback project for any slug whose first segment matches no registered
   project, so a 404 storm attributed to `kubestellar` with odd-looking
   URL shapes may mean a broken project mount or a stale link to a removed
   project rather than a KubeStellar-content problem.
2. Identify which URLs are 404ing from access logs (CDN/Netlify function
   logs, or `kubectl logs` on the `kubestellar-docs` pods in the
   container path). The metric deliberately carries no per-slug label —
   raw path segments as label values would be unbounded cardinality and
   user-controlled input in the series — so the URL detail lives in logs,
   not in Prometheus.
3. Compare a 404ing URL against the routes the router actually serves:
   `npm run check-links` builds the internal-link route set, and
   `src/app/sitemap.ts` builds the advertised set. A URL that is in the
   sitemap but 404s means sitemap/router divergence (the #7692 shape); a
   URL that 404s from both means the content moved or the redirect broke.
4. Run `scripts/verify-sitemap-routes.sh [site-url] [sample-size]` to
   spot-check a bounded sample of the live sitemap's /docs URLs against
   the deployed site. It exits non-zero and names each broken URL, so a
   divergence that starts after a deploy is confirmed on the site in
   seconds instead of surfacing through search-console crawl errors. It
   is the step-3 probe recommended in
   [#7692](https://github.com/kubestellar/docs/issues/7692), and its
   behavior is pinned by `scripts/test_verify-sitemap-routes.sh`.
5. For `compile_fallback` (the arm `DocsPageCompileFallbackSustained`
   fires on, also visible on the same dashboard panel): check
   application logs for the `mdx compilation failed, falling back to
plain text` entry, which records the offending `filePath` and error.
   That is a content or compile regression on a specific page, not a
   routing problem. A single page's malformed MDX construct (a stray
   JSX fragment, an unterminated import) or an `nextra/compile` version
   regression produces a sustained stream on one project while every
   other project stays clean — compare `project` label values to scope
   it, then fix the named file or pin the compile dependency back.

## Recovery

- For sitemap/router divergence, follow the canonical-route decision in
  [#7692](https://github.com/kubestellar/docs/issues/7692): fix whichever
  side drifted. The sitemap now derives its docs routes from the same
  data the router serves (nav.yaml routes plus the flat direct-lookup
  routes, `buildDocsRoutes()` in `src/app/sitemap.ts`), and
  `src/__tests__/sitemap-routes-resolve.test.ts` re-implements the
  router's resolution to assert every advertised URL is one the router
  serves — so a fresh divergence of this class fails the test suite at
  PR time.
- For moved or removed content, either restore the file, add it back to
  the relevant `nav.yaml`, or add a redirect in `netlify.toml` /
  `next.config.ts` for inbound links that must keep resolving.
- The alert clears automatically once the `not_found` rate returns to 0
  for a subsequent 15-minute evaluation window — no manual
  alert-clearing step is required.

This alert only fires if a Prometheus Operator is already scraping this
namespace via `cluster-objects/servicemonitor.yaml` — it does not assume
any specific monitoring backend is provisioned (see
`runbooks/slo.md`'s "Notes on monitoring backend").

## Deployment notes: where the series is actually visible

`docs_page_renders_total` is incremented in Next.js's SSR module graph
while `/api/metrics` is served from the API-route module graph;
`src/lib/metrics.ts` anchors the shared registry on `globalThis` so the
two graphs expose one registry (kubestellar/docs#7714 — before that
anchor, the counter recorded into a registry the endpoint never served,
and this alert could not fire anywhere).

- **Self-hosted / k8s deployment** (`cluster-objects/deployment.yaml`):
  one Node process per pod serves both graphs, so the shared registry
  holds and the ServiceMonitor-scraped `/api/metrics` carries the series.
- **Netlify**: the Next runtime may execute API routes and page renders
  in isolated function instances, where even a shared `globalThis`
  cannot carry state between them. Treat the Netlify `/api/metrics`
  output as API-graph-only; the scrape-based alert path is the k8s
  deployment. `e2e/metrics.pw.ts` guards the join for any deployment
  where both run in one process.
