import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import sitemap from '@/app/sitemap'
import { buildPageMap } from '@/app/docs/page-map'
import { PROJECTS, type ProjectId } from '@/config/versions'

/**
 * Regression guard for kubestellar/docs#7692: the sitemap advertised 52
 * URLs that 404ed on the live site because src/app/sitemap.ts derived
 * routes from raw file paths (filePathToRoute) instead of the routes the
 * router actually serves. The /docs/[...slug] page resolves a URL in two
 * steps — a direct filesystem lookup of the slug against the matched
 * project's contentPath (after getProjectFromSlug strips a leading
 * PROJECTS id segment), then the buildPageMap() routeMap — and a URL that
 * neither step serves is a 404 the search engines then crawl.
 *
 * This suite runs the real sitemap() against the real repo tree and
 * re-implements the router's resolution exactly, asserting every emitted
 * /docs URL resolves. It is the check that would have failed before the
 * #7692 fix (all 48 /docs/kubestellar/* URLs plus 4 folder-index
 * collapses plus /docs/a2a/getting-started).
 */

const SITE_URL = 'https://kubestellar.io'

const cwd = process.cwd()
const contentRoot = path.join(cwd, 'docs', 'content')
const projectIds = Object.keys(PROJECTS) as ProjectId[]

// buildPageMap() once per project; the router rebuilds it per request, but
// the file tree does not change mid-test.
const pageMaps = new Map<string, ReturnType<typeof buildPageMap>>()
for (const pid of projectIds) pageMaps.set(pid, buildPageMap(pid))

/**
 * Re-implements getPageContent + getProjectFromSlug from
 * src/app/docs/[...slug]/page.tsx: returns 'direct'/'direct-root' when the
 * slug maps straight onto a file, 'routemap'/'routemap-root' when only the
 * nav-derived routeMap resolves it, 'project-root' for the bare project
 * bases (Netlify 302s those to a served page), and null when the router
 * would 404.
 */
function routerResolution(route: string): string | null {
  if (route === '/docs') return 'docs-landing'
  const segs = route.slice('/docs/'.length).split('/')
  let projectId: ProjectId | undefined
  let docSlug: string[]
  if (projectIds.includes(segs[0] as ProjectId)) {
    projectId = segs[0] as ProjectId
    docSlug = segs.slice(1)
  } else {
    docSlug = segs
  }
  if (docSlug.length === 0) return 'project-root'
  const contentPath = projectId
    ? path.join(cwd, PROJECTS[projectId].contentPath)
    : contentRoot
  for (const ext of ['.md', '.mdx']) {
    const f = docSlug.join('/') + ext
    if (fs.existsSync(path.join(contentPath, f))) return 'direct'
    if (fs.existsSync(path.join(contentRoot, f))) return 'direct-root'
  }
  const { routeMap } = pageMaps.get(projectId ?? 'kubestellar')!
  const mapped = routeMap[docSlug.join('/')]
  if (mapped) {
    if (fs.existsSync(path.join(contentPath, mapped))) return 'routemap'
    if (fs.existsSync(path.join(contentRoot, mapped))) return 'routemap-root'
  }
  return null
}

describe('sitemap() docs URLs all resolve to routes the router serves', () => {
  const entries = sitemap()
  const docsRoutes = [
    ...new Set(
      entries
        .filter((e) => e.url.startsWith(`${SITE_URL}/docs`))
        .map((e) => e.url.slice(SITE_URL.length)),
    ),
  ].sort()

  it('emits docs routes at all (guard against an empty assertion set)', () => {
    expect(docsRoutes.length).toBeGreaterThan(100)
  })

  it('resolves every emitted /docs URL through the router (no 404s)', () => {
    const broken = docsRoutes.filter((r) => routerResolution(r) === null)
    expect(
      broken,
      `sitemap URLs the router would 404 (see #7692):\n${broken.join('\n')}`,
    ).toEqual([])
  })

  it('no longer advertises the #7692 shadowed /docs/kubestellar/* family', () => {
    // Files under docs/content/kubestellar/ route via nav sections
    // (/docs/overview/..., /docs/user-guide/...); a /docs/kubestellar/x URL
    // strips `kubestellar` as the project id and then cannot find x at the
    // content root.
    const shadowed = docsRoutes.filter(
      (r) => r.startsWith('/docs/kubestellar/') && !r.startsWith('/docs/kubestellar-mcp/'),
    )
    expect(shadowed).toEqual([])
  })

  it('no longer advertises folder-index collapses (/x for /x/index.md)', () => {
    // The direct lookup serves /docs/community/index, never /docs/community.
    for (const collapsed of ['/docs/community', '/docs/contributing', '/docs/news', '/docs/a2a/getting-started']) {
      expect(docsRoutes, `${collapsed} must not be advertised`).not.toContain(collapsed)
    }
  })

  it('advertises the nav routes the sidebar links to (spot checks)', () => {
    // The canonical routes the site's own sidebar uses for the files that
    // used to be advertised as dead /docs/kubestellar/* URLs.
    for (const canonical of [
      '/docs/overview/architecture',
      '/docs/getting-started/quick-start',
      '/docs/user-guide/usage/example-scenarios',
      '/docs/community/community-meetings',
      '/docs/contributing/overview',
    ]) {
      expect(docsRoutes, `${canonical} should be advertised`).toContain(canonical)
    }
  })
})
