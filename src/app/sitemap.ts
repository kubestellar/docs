import type { MetadataRoute } from 'next'
import fs from 'fs'
import path from 'path'
import { PROJECTS, type ProjectId } from '@/config/versions'
import { GENERAL_SECTIONS, type NavItem, loadNavFile } from '@/lib/nav'
import { logger } from '@/lib/logger'

const SITE_URL = 'https://kubestellar.io'

/** Weekly update frequency for docs content */
const DOCS_CHANGE_FREQ = 'weekly' as const
/** Monthly update frequency for marketing pages */
const MARKETING_CHANGE_FREQ = 'monthly' as const

/** Priority for the homepage */
const HOMEPAGE_PRIORITY = 1.0
/** Priority for top-level marketing pages */
const MARKETING_PRIORITY = 0.8
/** Priority for docs landing / project root pages */
const DOCS_ROOT_PRIORITY = 0.9
/** Priority for individual docs pages */
const DOCS_PAGE_PRIORITY = 0.7

/**
 * Recursively find all .md and .mdx files in a directory.
 * Returns paths relative to the given base directory.
 */
function findMarkdownFiles(dir: string, baseDir: string = dir): string[] {
  const files: string[] = []

  if (!fs.existsSync(dir)) {
    return files
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true })

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      // Skip hidden directories, node_modules, common-subs (partials), and images
      if (
        !entry.name.startsWith('.') &&
        !entry.name.startsWith('_') &&
        entry.name !== 'node_modules' &&
        entry.name !== 'common-subs' &&
        entry.name !== 'images'
      ) {
        files.push(...findMarkdownFiles(fullPath, baseDir))
      }
    } else if (
      entry.isFile() &&
      (entry.name.endsWith('.md') || entry.name.endsWith('.mdx')) &&
      !entry.name.startsWith('_')
    ) {
      const relativePath = path.relative(baseDir, fullPath).replace(/\\/g, '/')
      files.push(relativePath)
    }
  }

  return files
}

/**
 * Get the last modified date for a file, falling back to current date.
 */
function getLastModified(filePath: string): Date {
  try {
    const stats = fs.statSync(filePath)
    return stats.mtime
  } catch {
    return new Date()
  }
}

// ---------------------------------------------------------------------------
// Docs routes: derived from the router's own resolution, not raw file paths.
//
// The /docs/[...slug] page resolves a URL in two steps
// (src/app/docs/[...slug]/page.tsx):
//   1. getProjectFromSlug strips the first slug segment when it is a
//      registered PROJECTS id, then getPageContent looks the remaining slug
//      up directly against that project's contentPath (and the root content
//      path), and
//   2. consults buildPageMap()'s routeMap, whose nav walk maps nav.yaml
//      titles to section slugs (see src/app/docs/page-map.ts).
//
// Deriving sitemap URLs from raw file paths (the old filePathToRoute)
// advertised routes neither step serves: a file at
// docs/content/kubestellar/architecture.md was advertised as
// /docs/kubestellar/architecture, but the router strips the leading
// `kubestellar` segment as the project id and looks for
// docs/content/architecture.md, which does not exist, so the URL 404s.
// All 48 /docs/kubestellar/* URLs plus the collapsed folder indexes
// 404ed this way on the live site (#7692).
//
// The two route families below replicate the router's resolution exactly:
//
//   A. Nav routes: every `Title: file.md` entry in a nav.yaml is served at
//      /<base>/<sectionSlug>/<titleSlug> (buildNavNodes's title->slug rule),
//      where <base> is `docs/<project basePath>` for project sections and
//      plain `docs` for the GENERAL_SECTIONS cross-project sections.
//   B. Flat routes: every remaining file under docs/content/** is served at
//      /docs/<rel-without-extension> by the direct lookup (and, for files
//      the nav walk already routed, by the routeMap fallback loop at the
//      bottom of buildPageMap). The only exceptions are routes the router
//      provably cannot serve: a route whose first segment is a PROJECTS id
//      while the file lives OUTSIDE that project's contentPath (the #7692
//      shadowing class), and folder-index collapses (/x/index.md ->
//      /x), which the direct lookup never resolves (it would need
//      /x/index, and Next.js already redirects /x/ to /x).
// ---------------------------------------------------------------------------

/** Same title->slug rule as buildPageMap() in src/app/docs/page-map.ts. */
function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

type DocsRoute = { route: string; file: string }

/**
 * Extract every nav-route/file pair from one parsed nav.yaml, replicating
 * buildPageMap's buildNavNodes: section title -> section slug, entry title
 * -> entry slug, nested folder titles join into the parent slug chain.
 * Files under a GENERAL_SECTIONS directory route under plain `docs`
 * regardless of which project's nav references them (isGeneralSectionFile).
 */
function navRoutesFromFile(
  sections: { title: string; items: NavItem[] }[],
  projectBasePath: string,
): DocsRoute[] {
  const routes: DocsRoute[] = []

  // parentSlug is always non-empty: the top-level walk starts from a
  // section's slug, so nested joins can always use the `${a}/${b}` form.
  const walk = (items: NavItem[], parentSlug: string) => {
    for (const item of items) {
      if (typeof item === 'string') continue
      for (const [title, value] of Object.entries(item)) {
        if (Array.isArray(value)) {
          walk(value, `${parentSlug}/${slugify(title)}`)
        } else if (
          typeof value === 'string' &&
          !value.startsWith('http') &&
          !value.startsWith('/')
        ) {
          const route = `/${projectBasePath}/${parentSlug}/${slugify(title)}`
          routes.push({ route, file: value })
        }
      }
    }
  }

  for (const section of sections) {
    walk(section.items, slugify(section.title))
  }

  return routes
}

/**
 * Build the full set of docs routes the router serves, each mapped to the
 * content file it resolves to (relative to the project content path whose
 * nav references it, or docs/content for general sections).
 */
export function buildDocsRoutes(): DocsRoute[] {
  const contentRoot = path.join(process.cwd(), 'docs', 'content')
  const routes: DocsRoute[] = []

  // (A) Nav routes from every project nav + the general-section navs.
  const projectIds = Object.keys(PROJECTS) as ProjectId[]
  for (const projectId of projectIds) {
    const project = PROJECTS[projectId]
    const basePathForRoute = project.basePath ? `docs/${project.basePath}` : 'docs'
    let sections: { title: string; items: NavItem[] }[]
    try {
      sections = loadNavFile(path.join(process.cwd(), project.navPath))
    } catch {
      // A missing/malformed nav fails the build and /api/healthz already;
      // the sitemap must not also throw at build time.
      continue
    }
    for (const { route, file } of navRoutesFromFile(sections, basePathForRoute)) {
      // General-section files referenced from any project's nav route under
      // plain /docs (isGeneralSectionFile in page-map.ts).
      const isGeneral = GENERAL_SECTIONS.some(section => file.startsWith(`${section}/`))
      const routeFixed = isGeneral && project.basePath
        ? route.replace(`/${basePathForRoute}/`, '/docs/')
        : route
      routes.push({ route: routeFixed, file })
    }
    // General sections navs route under plain /docs for every project, but
    // they are the same pages: emit them once (from the kubestellar pass,
    // whose base is already plain `docs`).
    if (!project.basePath) {
      for (const section of GENERAL_SECTIONS) {
        try {
          const generalSections = loadNavFile(path.join(contentRoot, section, 'nav.yaml'))
          routes.push(...navRoutesFromFile(generalSections, 'docs'))
        } catch {
          continue
        }
      }
    }
  }

  // (B) Flat routes for files not already covered by a nav route.
  const projectIdsSet = new Set<string>(projectIds)
  const projectSubDirs = new Set<string>(
    Object.values(PROJECTS)
      .map((p) => p.basePath)
      .filter((b) => b.length > 0),
  )
  // Nav file keys are relative to each project's content path ('intro.md'
  // for a2a), while the flat walks below key from the content root
  // ('a2a/intro.md'). Collect them in the content-root form per project so
  // the membership tests actually match project files that have a nav
  // entry — otherwise every such file is also emitted as a flat twin
  // (duplicate-URL canonicalization noise, kubestellar/docs#7706).
  const navFiles = new Set<string>(routes.map(r => r.file))
  const projectNavFiles = new Map<string, Set<string>>()
  for (const projectId of projectIds) {
    const base = PROJECTS[projectId].basePath
    if (!base) continue
    const files = new Set<string>()
    let sections: { title: string; items: NavItem[] }[]
    try {
      sections = loadNavFile(path.join(process.cwd(), PROJECTS[projectId].navPath))
    } catch {
      projectNavFiles.set(projectId, files)
      continue
    }
    for (const { file } of navRoutesFromFile(sections, 'docs')) {
      // General-section files keep their content-root-relative key from
      // any project's nav; only the project's own files are re-keyed.
      const isGeneral = GENERAL_SECTIONS.some(section => file.startsWith(`${section}/`))
      if (isGeneral) continue
      files.add(`${base}/${file}`)
    }
    projectNavFiles.set(projectId, files)
  }
  const hasNavEntry = (file: string): boolean => {
    if (navFiles.has(file)) return true
    for (const files of projectNavFiles.values()) {
      if (files.has(file)) return true
    }
    return false
  }
  const rootFiles = findMarkdownFiles(contentRoot)
  for (const file of rootFiles) {
    if (hasNavEntry(file)) continue
    const noExt = file.replace(/\.(md|mdx)$/i, '')
    // Skip the #7692 shadowing class: a file whose route starts with a
    // registered project id while the file lives OUTSIDE that project's
    // content directory. The router strips the leading segment as the
    // project id and then looks for the file at that project's contentPath
    // (for the kubestellar project, the content root), so the natural
    // single-prefixed URL 404s. Such files are unreachable through the
    // sidebar (no nav entry) and their only served URL is an awkward
    // doubled path (/docs/kubestellar/kubestellar/x), so they are not
    // advertised; add them to a nav.yaml to make one canonical.
    const firstSeg = noExt.split('/')[0]
    if (projectIdsSet.has(firstSeg) && !projectSubDirs.has(firstSeg)) continue
    routes.push({ route: `/docs/${noExt}`, file })
  }

  // Also emit project-subdir files not in any nav (e.g. a project page the
  // nav does not list) under the project base, where the direct lookup
  // serves them.
  for (const projectId of projectIds.filter(id => id !== 'kubestellar')) {
    const basePath = PROJECTS[projectId].basePath
    const dir = path.join(contentRoot, basePath)
    for (const file of findMarkdownFiles(dir)) {
      if (hasNavEntry(file)) continue
      const noExt = file.replace(/\.(md|mdx)$/i, '')
      routes.push({ route: `/docs/${basePath}/${noExt}`, file })
    }
  }

  return routes
}

export default function sitemap(): MetadataRoute.Sitemap {
  const entries: MetadataRoute.Sitemap = []

  // --- Homepage ---
  entries.push({
    url: SITE_URL,
    lastModified: new Date(),
    changeFrequency: MARKETING_CHANGE_FREQ,
    priority: HOMEPAGE_PRIORITY,
  })

  // --- Marketing / locale pages ---
  const marketingPages = [
    '/en',
    '/en/products',
    '/en/partners',
    '/en/programs',
    '/en/leaderboard',
    '/en/marketplace',
    '/en/quick-installation',
    '/en/contribute-handbook',
    '/en/ladder',
    '/en/playground',
  ]

  for (const page of marketingPages) {
    entries.push({
      url: `${SITE_URL}${page}`,
      lastModified: new Date(),
      changeFrequency: MARKETING_CHANGE_FREQ,
      priority: MARKETING_PRIORITY,
    })
  }

  // --- Contributor profile pages ---
  const leaderboardDataPath = path.join(process.cwd(), 'public', 'data', 'leaderboard.json')
  if (fs.existsSync(leaderboardDataPath)) {
    try {
      const leaderboardData = JSON.parse(fs.readFileSync(leaderboardDataPath, 'utf-8'))
      for (const entry of leaderboardData.entries || []) {
        entries.push({
          url: `${SITE_URL}/en/leaderboard/${entry.login}`,
          lastModified: new Date(leaderboardData.generated_at || new Date()),
          changeFrequency: MARKETING_CHANGE_FREQ,
          priority: DOCS_PAGE_PRIORITY,
        })
      }
    } catch (error) {
      // Skip if leaderboard data is malformed — but record it. Before this,
      // a corrupt/truncated leaderboard.json silently dropped every
      // contributor profile page from the sitemap with zero signal (same
      // "discards failures with no console record" gap class as #7134/
      // #7136/#7137/#7138), leaving the regression to surface only as an
      // unexplained drop in indexed profile pages.
      logger.error('sitemap: failed to parse leaderboard.json', {
        route: 'sitemap',
        filePath: 'public/data/leaderboard.json',
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  // --- Docs landing page ---
  entries.push({
    url: `${SITE_URL}/docs`,
    lastModified: new Date(),
    changeFrequency: DOCS_CHANGE_FREQ,
    priority: DOCS_ROOT_PRIORITY,
  })

  // --- Docs pages ---
  // Routes come from buildDocsRoutes(), which replicates the router's own
  // resolution (nav.yaml routes + flat direct-lookup routes), so every
  // advertised URL is one the site actually serves. See #7692 for the
  // 52-URL 404 storm the old file-path derivation shipped.
  const contentRoot = path.join(process.cwd(), 'docs', 'content')
  const docsRoutes = buildDocsRoutes()
  const seenRoutes = new Set<string>()

  for (const { route, file } of docsRoutes) {
    if (seenRoutes.has(route)) continue
    seenRoutes.add(route)

    // The file recorded by a nav entry is relative to the content path of
    // the project whose nav referenced it; general-section files (and any
    // root-walk file) are relative to docs/content. Resolve against the
    // root, then fall back to each project content path.
    let fullPath = path.join(contentRoot, file)
    if (!fs.existsSync(fullPath)) {
      for (const projectId of Object.keys(PROJECTS) as ProjectId[]) {
        const candidate = path.join(contentRoot, PROJECTS[projectId].basePath, file)
        if (fs.existsSync(candidate)) {
          fullPath = candidate
          break
        }
      }
    }

    entries.push({
      url: `${SITE_URL}${route}`,
      lastModified: getLastModified(fullPath),
      changeFrequency: DOCS_CHANGE_FREQ,
      priority: DOCS_PAGE_PRIORITY,
    })
  }

  // --- Project root pages ---
  // /docs/<project> itself is a Netlify 302 to the project's first content
  // page (netlify.toml), so it stays advertised; crawlers follow the
  // redirect to a served route.
  const projectIds = (Object.keys(PROJECTS) as ProjectId[]).filter(
    (id) => id !== 'kubestellar',
  )

  for (const projectId of projectIds) {
    entries.push({
      url: `${SITE_URL}/docs/${PROJECTS[projectId].basePath}`,
      lastModified: new Date(),
      changeFrequency: DOCS_CHANGE_FREQ,
      priority: DOCS_ROOT_PRIORITY,
    })
  }

  return entries
}
