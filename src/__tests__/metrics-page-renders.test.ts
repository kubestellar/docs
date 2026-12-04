import { describe, it, expect, beforeEach } from "vitest"
import {
  metricsRegistry,
  recordPageRender,
  docsPageRendersTotal,
  PAGE_RENDER_OUTCOMES,
} from "@/lib/metrics"

/**
 * Label-bounds guard for docs_page_renders_total, mirroring the
 * cardinality-guard style of metrics.test.ts: the counter exists so a
 * sustained /docs 404 stream is visible (kubestellar/docs#7693 — the
 * #7692 mass-404 class was invisible to every docs_api_* alert), and that
 * value depends on the label set staying closed. `project` must only ever
 * carry a fixed ProjectId (the page falls back to "kubestellar",
 * matching its own Wrapper fallback), and `outcome` only the
 * PageRenderOutcome enum — never a raw path segment or error text.
 */
describe("docs_page_renders_total", () => {
  beforeEach(() => {
    metricsRegistry.resetMetrics()
  })

  it("exposes the counter with project and outcome labels", async () => {
    recordPageRender("kubestellar", "hit")
    recordPageRender("kubestellar", "not_found")
    recordPageRender("console", "hit")
    recordPageRender("kubestellar", "compile_fallback")

    const text = await metricsRegistry.metrics()

    expect(text).toContain("docs_page_renders_total")
    expect(text).toMatch(/docs_page_renders_total\{project="kubestellar",outcome="hit"\} 1/)
    expect(text).toMatch(/docs_page_renders_total\{project="kubestellar",outcome="not_found"\} 1/)
    expect(text).toMatch(/docs_page_renders_total\{project="console",outcome="hit"\} 1/)
    expect(text).toMatch(/docs_page_renders_total\{project="kubestellar",outcome="compile_fallback"\} 1/)
  })

  it("increments the same series when the same labels repeat", async () => {
    recordPageRender("kubestellar", "not_found")
    recordPageRender("kubestellar", "not_found")
    recordPageRender("kubestellar", "not_found")

    const text = await metricsRegistry.metrics()

    expect(text).toMatch(/docs_page_renders_total\{project="kubestellar",outcome="not_found"\} 3/)
  })

  it("keeps outcome a closed enum: every emitted outcome is a PageRenderOutcome", async () => {
    for (const project of ["kubestellar", "a2a", "kubeflex", "multi-plugin", "kubestellar-mcp", "console"]) {
      for (const outcome of PAGE_RENDER_OUTCOMES) {
        recordPageRender(project, outcome)
      }
    }

    const text = await metricsRegistry.metrics()

    const outcomeMatches = [...text.matchAll(/outcome="([^"]+)"/g)].map((m) => m[1])
    expect(outcomeMatches.length).toBeGreaterThan(0)
    for (const outcome of outcomeMatches) {
      expect(PAGE_RENDER_OUTCOMES).toContain(outcome as (typeof PAGE_RENDER_OUTCOMES)[number])
    }

    // Regression guard: no other outcome value may ever appear on the
    // series. If a refactor let an arbitrary string through (e.g. an error
    // message or a status string), cardinality would be unbounded.
    expect(text).not.toMatch(/outcome="(?!hit|not_found|compile_fallback)"/)
  })

  it("keeps project bounded: only fixed ProjectIds appear", async () => {
    recordPageRender("kubestellar", "hit")

    const text = await metricsRegistry.metrics()

    const projectMatches = [...text.matchAll(/project="([^"]+)"/g)].map((m) => m[1])
    expect(projectMatches.length).toBeGreaterThan(0)
    const knownProjects = [
      "kubestellar",
      "a2a",
      "kubeflex",
      "multi-plugin",
      "kubestellar-mcp",
      "console",
    ]
    for (const project of projectMatches) {
      expect(knownProjects).toContain(project)
    }
  })

  it("does not record the raw slug as a label value", async () => {
    // The recording helper takes only a project id and an outcome; the page
    // component derives the project from getProjectFromSlug()'s closed
    // ProjectId set. Pin that the helper's label names are exactly the two
    // bounded ones the runbook and alert rely on.
    expect(docsPageRendersTotal.labelNames).toEqual(["project", "outcome"])
  })
})
