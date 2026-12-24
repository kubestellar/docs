/**
 * Coverage for the branches of DocPage that the existing smoke test
 * (docs-page-render.test.ts) does not reach:
 *
 *  - `getProjectFromSlug` known-project branch: a leading slug segment
 *    that matches a project id (e.g. `console`, `kubestellar-mcp`) strips
 *    the segment and routes to the project-scoped content path.
 *  - `notFound()` path: an unknown slug that resolves neither via the
 *    filesystem nor via the routeMap must fall through to Next.js's
 *    `notFound()`, which throws NEXT_HTTP_ERROR_FALLBACK;NOT_FOUND.
 *  - `replaceTemplateVariables` handlebar substitution: the rendered
 *    page must actually resolve `{{ config.ks_branch }}` etc. before the
 *    MDX compile step, so no raw `{{ ... }}` markers reach the output.
 *
 * These branches all live inside async DocPage rendering, so they can only
 * be reached through the same evaluate() JSX-runtime shim as the existing
 * docs-page-render.test.ts. The mocks below are copied verbatim from that
 * file so the two behave identically.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import fs from 'fs'
import path from 'path'

vi.mock('nextra/evaluate', async () => {
  const runtime = await import('react/jsx-runtime')
  return {
    evaluate(rawJs: string, components = {}, scope: Record<string, unknown> = {}) {
      const keys = Object.keys(scope)
      const values = Object.values(scope)
      const hydrateFn = Reflect.construct(Function, ['$', ...keys, rawJs])
      return hydrateFn({ ...runtime, useMDXComponents: () => components }, ...values)
    },
  }
})

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>()
  return {
    ...actual,
    usePathname: () => '/docs/introduction',
  }
})

vi.mock('next/link', async () => {
  const { createElement: h } = await import('react')
  return {
    default: ({
      href,
      children,
      ...rest
    }: { href?: unknown; children?: ReactNode } & Record<string, unknown>) =>
      h('a', { ...rest, href: typeof href === 'string' ? href : undefined }, children),
  }
})

import { DocsProvider } from '../components/docs/DocsProvider'
import DocPage from '../app/docs/[...slug]/page'
import { metricsRegistry } from '../lib/metrics'

async function renderDocsRoute(slug: string[]): Promise<string> {
  const page = await DocPage({ params: Promise.resolve({ slug }) })
  return renderToStaticMarkup(createElement(DocsProvider, null, page))
}

// Isolated runtime for the slow known-project rendering path is ~40s
// (real filesystem read + Next.js SSR + Nextra MDX pipeline). Under
// full-suite load with 100+ concurrent worker spawns the 60s default
// is not reliable; bump to 120s for the slow paths. 120s itself proved
// marginal on a loaded runner (one full-suite coverage run timed the
// known-project render out at 120.9s while sibling runs passed at
// 110-111s), so the slow-path budget doubles to 240s — the same value
// scripts/knip-gate-membership.test.ts carries for its graph walk, and
// still far under the Prow job's 2h limit.
const RENDER_TIMEOUT_MS = 240_000

describe('docs page branch coverage', () => {
  it(
    'routes a project-scoped slug through the getProjectFromSlug known-project branch',
    async () => {
      // Pick any .md file under docs/content/console/ — its route is
      // /docs/console/<name>, and DocPage should strip the `console`
      // segment via getProjectFromSlug and read the file from the
      // console-scoped contentPath.
      const consoleContent = path.join(process.cwd(), 'docs/content/console')
      const entries = fs
        .readdirSync(consoleContent, { withFileTypes: true })
        .filter((e) => e.isFile() && /\.mdx?$/.test(e.name))
      expect(entries.length).toBeGreaterThan(0)
      const first = entries[0].name.replace(/\.mdx?$/, '')

      const html = await renderDocsRoute(['console', first])
      // The DocsLayout wrapper still fires — proves the file was found via
      // the project-scoped content path rather than falling to notFound().
      expect(html).toMatch(/<article[^>]+class="[^"]*\bprose\b[^"]*"/)
    },
    RENDER_TIMEOUT_MS,
  )

  it(
    'falls through to notFound() for an unknown slug',
    async () => {
      // notFound() throws NEXT_HTTP_ERROR_FALLBACK;NOT_FOUND when neither
      // filesystem lookup nor the routeMap yields a page.
      await expect(
        renderDocsRoute(['this-slug-does-not-exist-anywhere-xyz-123']),
      ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK|NOT_FOUND/)
    },
    RENDER_TIMEOUT_MS,
  )

  describe('docs_page_renders_total recording (kubestellar/docs#7693)', () => {
    // The counter's whole value is that the mass-404 failure class
    // (#7692) becomes a visible series; these assertions pin the
    // recording sites themselves, not just the counter definition
    // (that part is covered by metrics-page-renders.test.ts).
    beforeEach(() => {
      metricsRegistry.resetMetrics()
    })

    it(
      'records outcome="not_found" with the bounded project label on a miss',
      async () => {
        // A leading segment that matches no project: the bounded project
        // label must be the router's own fallback project ("kubestellar"),
        // never the raw slug.
        await expect(
          renderDocsRoute(['this-slug-does-not-exist-anywhere-xyz-123']),
        ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK|NOT_FOUND/)

        const text = await metricsRegistry.metrics()
        expect(text).toMatch(
          /docs_page_renders_total\{project="kubestellar",outcome="not_found"\} 1/,
        )
        // A miss must not also count as a hit.
        expect(text).not.toMatch(/outcome="hit"/)
      },
      RENDER_TIMEOUT_MS,
    )

    it(
      'records outcome="not_found" with the resolved project when the slug names one',
      async () => {
        await expect(
          renderDocsRoute(['console', 'no-such-page-anywhere-xyz-123']),
        ).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK|NOT_FOUND/)

        const text = await metricsRegistry.metrics()
        expect(text).toMatch(
          /docs_page_renders_total\{project="console",outcome="not_found"\} 1/,
        )
      },
      RENDER_TIMEOUT_MS,
    )

    it(
      'records outcome="hit" (not not_found) for a page that renders',
      async () => {
        const html = await renderDocsRoute(['introduction'])
        expect(html).toMatch(/<article[^>]+class="[^"]*\bprose\b[^"]*"/)

        const text = await metricsRegistry.metrics()
        expect(text).toMatch(
          /docs_page_renders_total\{project="kubestellar",outcome="hit"\} 1/,
        )
        expect(text).not.toMatch(/outcome="not_found"/)
      },
      RENDER_TIMEOUT_MS,
    )
  })

  describe('replaceTemplateVariables in rendered output', () => {
    let html = ''
    beforeAll(async () => {
      html = await renderDocsRoute(['introduction'])
    }, RENDER_TIMEOUT_MS)

    it('substitutes known {{ config.* }} variables before MDX compile', () => {
      // Whatever introduction.md contains, the rendered HTML must not
      // ship raw {{ config.* }} markers — replaceTemplateVariables ran and
      // either substituted them or the trailing catch-all stripped them.
      expect(html).not.toMatch(/\{\{\s*config\./)
    })
  })
})
