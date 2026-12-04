/**
 * Bounded, in-process request metrics for API routes, exposed via
 * `/api/metrics` in Prometheus text format.
 *
 * Scope note: this module only registers a local Prometheus registry and
 * exports it for local scraping (pull-based, on-box). It does not push
 * data anywhere or configure any exporter/backend — no observability
 * backend is confirmed for this repo, so nothing leaves the process.
 *
 * Cardinality safety: `route` is restricted to the fixed `ApiRoute` union
 * below (one label value per known route handler) and `status_class` is
 * one of "2xx"/"3xx"/"4xx"/"5xx". Neither label is ever populated from
 * user input (query strings, path segments, headers), so the label
 * cardinality is bounded by the number of routes we instrument. Likewise
 * `locale` on `docs_i18n_locale_fallback_total` is restricted to the
 * fixed `Locale` union from src/i18n/settings.ts (currently 10 values),
 * never from request-controlled input. The `project`/`outcome` labels on
 * `docs_page_renders_total` are restricted to the `ProjectId` union from
 * src/config/versions/types.ts, with the router's own fallback to
 * "kubestellar" when no project matched) and the closed
 * PageRenderOutcome enum below — the raw slug is never used as a label
 * value.
 */
import {
  Counter,
  Histogram,
  Registry,
  type CounterConfiguration,
  type HistogramConfiguration,
} from "prom-client";
import type { Locale } from "@/i18n/settings";

export const ApiRoutes = ["search", "docs-image", "healthz", "livez"] as const;
export type ApiRoute = (typeof ApiRoutes)[number];

/**
 * Shared-registry plumbing (kubestellar/docs#7714).
 *
 * Next.js/Turbopack compiles the app's server code into separate module
 * graphs: API route handlers resolve through
 * `.next/server/chunks/[turbopack]_runtime.js` while SSR page renders
 * resolve through `.next/server/chunks/ssr/[turbopack]_runtime.js`. Each
 * graph loads its own copy of this module, so module-local state is NOT
 * shared: with a plain `new Registry()` here, counters incremented from
 * page-render code (`docs_page_renders_total` from
 * `src/app/docs/[...slug]/page.tsx`, `docs_i18n_locale_fallback_total`
 * from `src/i18n/request.ts`) landed in the SSR graph's registry while
 * `GET /api/metrics` served the API graph's — those series were never
 * exposed to a scrape and the alerts over them could never fire.
 *
 * Anchoring the registry on `globalThis` via `Symbol.for` gives every
 * module-graph copy the same registry object. Each metric is then looked
 * up with `getOrCreate*` below: when a second module-graph copy loads, it
 * reuses the already-registered metric object instead of constructing a
 * duplicate (a second `new Counter({ registers: [sharedRegistry] })`
 * throws "A metric with the name X has already been registered").
 */
const METRICS_REGISTRY_KEY = Symbol.for("kubestellar-docs.metrics-registry");

type GlobalWithMetricsRegistry = typeof globalThis & {
  [METRICS_REGISTRY_KEY]?: Registry;
};

const globalWithMetricsRegistry = globalThis as GlobalWithMetricsRegistry;

export const metricsRegistry: Registry =
  globalWithMetricsRegistry[METRICS_REGISTRY_KEY] ?? new Registry();
globalWithMetricsRegistry[METRICS_REGISTRY_KEY] = metricsRegistry;

/**
 * Returns the already-registered `Counter` for `config.name`, or registers
 * a new one. Called at module scope so the second module-graph copy to load
 * binds to the first copy's metric object.
 *
 * The configuration is passed as the same object shape `new Counter()`
 * takes (name:/help:/labelNames: literals) so
 * scripts/lint-dashboard-helpers.mjs's extractDeclaredMetrics — which
 * scans this file's source for `name: "<metric>"` literals to derive the
 * known-metric allow-list for dashboard.json and alerts.yaml — keeps
 * finding every declared name.
 */
function getOrCreateCounter(
  config: CounterConfiguration<string> & { labelNames: readonly string[] }
): Counter<string> {
  const existing = metricsRegistry.getSingleMetric(config.name);
  if (existing) return existing as Counter<string>;
  return new Counter({
    ...config,
    labelNames: config.labelNames as string[],
    registers: [metricsRegistry],
  });
}

/** Same `getOrCreate` contract as `getOrCreateCounter`, for histograms. */
function getOrCreateHistogram(
  config: HistogramConfiguration<string> & { labelNames: readonly string[] }
): Histogram<string> {
  const existing = metricsRegistry.getSingleMetric(config.name);
  if (existing) return existing as Histogram<string>;
  return new Histogram({
    ...config,
    labelNames: config.labelNames as string[],
    registers: [metricsRegistry],
  });
}

export const httpRequestsTotal = getOrCreateCounter({
  name: "docs_api_requests_total",
  help: "Total number of docs site API requests handled, by route and status class.",
  labelNames: ["route", "method", "status_class"],
});

export const httpRequestDurationSeconds = getOrCreateHistogram({
  name: "docs_api_request_duration_seconds",
  help: "Docs site API request duration in seconds, by route.",
  labelNames: ["route", "method"],
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});

// Separate, small registry-local counter for i18n locale-bundle load
// failures (src/i18n/request.ts). Kept distinct from docs_api_* (which is
// scoped to request-path API routes) since this fires during SSR page
// rendering, not an /api/* handler. Recorded from the SSR module graph, so
// it only reaches /api/metrics through the shared registry above (#7714).
export const i18nLocaleFallbackTotal = getOrCreateCounter({
  name: "docs_i18n_locale_fallback_total",
  help: "Count of requests where a locale's message bundle failed to load and the default locale's messages were used instead, by locale.",
  labelNames: ["locale"],
});

/** Records one locale-bundle load failure that fell back to the default locale's messages. */
export function recordLocaleFallback(locale: Locale) {
  i18nLocaleFallbackTotal.inc({ locale });
}

// Closed outcome enum for docs page renders (src/app/docs/[...slug]/page.tsx):
//   - "hit": a content file was found and rendered (with or without the MDX
//     compile fallback; see "compile_fallback" for the degraded arm).
//   - "not_found": neither filesystem lookup nor the routeMap resolved the
//     slug, so the render ended in notFound()'s 404. Sustained non-zero rate
//     here is the mass-404 signal (sitemap/router divergence, a renamed
//     content directory, a broken redirect) that no docs_api_* series can
//     see: /api/healthz stays 200 while every advertised URL 404s.
//   - "compile_fallback": the page rendered via the plain-text <pre> dump
//     because compileMdx() threw — the June-2026 unstyled-pages incident
//     class (PR #6261). Renders still "succeed" (no 4xx/5xx), so without
//     this label the degradation is invisible to every status-based alert.
export const PAGE_RENDER_OUTCOMES = [
  "hit",
  "not_found",
  "compile_fallback",
] as const;
export type PageRenderOutcome = (typeof PAGE_RENDER_OUTCOMES)[number];

// Registry-local counter for /docs/[...slug] page renders, recorded from the
// page component itself. Kept distinct from docs_api_* (scoped to /api/*
// route handlers) for the same reason as docs_i18n_locale_fallback_total: a
// page render is SSR work, not an API-handler call, and it has no HTTP
// status at the instrumentation point (notFound() throws before a status
// exists) — `outcome` carries the signal instead of `status_class`.
// Recorded from the SSR module graph, so it only reaches /api/metrics
// through the shared registry above (#7714).
export const docsPageRendersTotal = getOrCreateCounter({
  name: "docs_page_renders_total",
  help: "Docs page renders by project and outcome, from /docs/[...slug].",
  labelNames: ["project", "outcome"],
});

/**
 * Records one /docs page render. `project` must be a `ProjectId` from
 * src/config/versions/types.ts (the page component falls back to
 * "kubestellar", its own Wrapper fallback, when no project matched the
 * slug) — never a raw path segment, so label cardinality stays bounded.
 */
export function recordPageRender(project: string, outcome: PageRenderOutcome) {
  docsPageRendersTotal.inc({ project, outcome });
}

function statusClass(status: number): "2xx" | "3xx" | "4xx" | "5xx" | "other" {
  if (status >= 200 && status < 300) return "2xx";
  if (status >= 300 && status < 400) return "3xx";
  if (status >= 400 && status < 500) return "4xx";
  if (status >= 500 && status < 600) return "5xx";
  return "other";
}

/** Records one completed request. `durationMs` comes from a monotonic timer at the call site. */
export function recordApiRequest(
  route: ApiRoute,
  method: string,
  status: number,
  durationMs: number
) {
  const labels = { route, method, status_class: statusClass(status) };
  httpRequestsTotal.inc(labels);
  httpRequestDurationSeconds.observe(
    { route, method },
    Math.max(0, durationMs) / 1000
  );
}
