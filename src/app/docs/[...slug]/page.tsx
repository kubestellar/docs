import { compileMdx } from 'nextra/compile'
import { Callout, Mermaid, Tabs } from 'nextra/components'
import { evaluate } from 'nextra/evaluate'
import { useMDXComponents as getMDXComponents } from '../../../../mdx-components'
import { convertHtmlScriptsToJsxComments } from '@/lib/transformMdx'
import { sanitizeHtmlForMdx, removeCommentPatterns } from '@/lib/sanitizeHtml'
import { rewriteRelativeImagePaths } from '@/lib/rewriteImagePaths'
import { readFileWithinRoot } from '@/lib/safeFsRead'
import { buildPageMap, docsContentPath, getContentPath } from '../page-map'
import { CURRENT_VERSION, PROJECTS, type ProjectId } from '@/config/versions'
import { logger } from '@/lib/logger'
import { recordPageRender } from '@/lib/metrics'
import fs from 'fs'
import path from 'path'
import { notFound } from 'next/navigation'

type Props = {
  params: Promise<{ slug: string[] }>
}

// Replace template variables with actual values
function replaceTemplateVariables(content: string): string {
  // Use CURRENT_VERSION from config to support versioned documentation
  // When a version branch is created, CURRENT_VERSION is updated to that version
  const version = CURRENT_VERSION as string
  const versionBranch = version === '0.29.0' ? 'main' : `release-${version}`
  const versionTag = version === '0.29.0' ? 'latest' : `v${version}`

  const vars: Record<string, string> = {
    'config.ks_branch': versionBranch,
    'config.ks_tag': versionTag,
    'config.ks_latest_release': CURRENT_VERSION,
    'config.ks_latest_regular_release': CURRENT_VERSION,
    'config.docs_url': 'https://docs.kubestellar.io',
    'config.repo_url': 'https://github.com/kubestellar/kubestellar',
    'config.site_url': 'https://docs.kubestellar.io'
  }
  
  let result = content
  for (const [key, value] of Object.entries(vars)) {
    result = result.replace(new RegExp(`\\{\\{\\s*${key.replace('.', '\\.')}\\s*\\}\\}`, 'g'), value)
  }
  
  // Remove any remaining template variables
  result = result.replace(/\{\{[^}]+\}\}/g, '')
  
  return result
}

function readLocalFile(filePath: string, contentPath: string = docsContentPath): string | null {
  // Try the project-specific content path first
  try {
    const content = readFileWithinRoot(contentPath, filePath)
    if (content !== null) return content
  } catch {
    // File doesn't exist in content directory
  }

  // If not found in project directory, try main KubeStellar content path
  // This is needed for general sections (Contributing, Community, News) on non-KubeStellar projects
  if (contentPath !== docsContentPath) {
    try {
      const content = readFileWithinRoot(docsContentPath, filePath)
      if (content !== null) return content
    } catch {
      // File doesn't exist in KubeStellar directory either
    }
  }

  // If not found in content directories, try repository root
  try {
    const content = readFileWithinRoot(process.cwd(), filePath)
    if (content !== null) return content
  } catch {
    // File doesn't exist in repository root
  }

  return null
}

type PageContent = {
  content: string
  // Path of the resolved source file, relative to the content directory.
  // Used by the DocsLayout wrapper to build "edit this page" links.
  filePath: string
}

async function getPageContent(slug: string[], projectId?: ProjectId): Promise<PageContent | null> {
  const mdPath = slug.join('/') + '.md'

  const contentPath = projectId
    ? getContentPath(projectId)
    : docsContentPath

  // Try .md first, then .mdx
  let content = readLocalFile(mdPath, contentPath)
  if (content) return { content, filePath: mdPath }

  const mdxPath = slug.join('/') + '.mdx'
  content = readLocalFile(mdxPath, contentPath)
  if (content) return { content, filePath: mdxPath }

  // If direct lookup failed, consult the routeMap for nav-generated routes
  const mapProjectId = projectId || 'kubestellar'
  const { routeMap } = buildPageMap(mapProjectId)
  const routeKey = slug.join('/')
  const mappedFile = routeMap[routeKey]
  if (mappedFile) {
    content = readLocalFile(mappedFile, contentPath)
    if (!content) {
      // Also try in the default docs content path (for general sections)
      content = readLocalFile(mappedFile, docsContentPath)
    }
    if (content) return { content, filePath: mappedFile }
  }

  return null
}

// Rewrite relative image paths in Markdown content to absolute /docs-images/ API paths.
// Relative paths like `images/foo.png` or `./images/foo.png` fail to load when served
// from a docs route because the browser resolves them against the page URL instead of
// the filesystem location of the source file.  The /docs-images/* rewrite rule
// (next.config.ts) proxies `/docs-images/<path>` → `/api/docs-image/<path>` which
// serves files from docs/content/.  We compute the directory of the source file
// relative to docs/content/ and use it as the base for the rewritten URL.
function rewriteImagePaths(content: string, filePath: string, projectId: ProjectId | undefined): string {
  // The content root for this project (e.g. docs/content/console for projectId='console').
  const contentRoot = projectId ? getContentPath(projectId) : docsContentPath

  // Prefix from docs/content/ to the content root (e.g. 'console', 'a2a', or '').
  const contentPrefix = path.relative(docsContentPath, contentRoot).replace(/\\/g, '/')

  // Directory of the source file, relative to docs/content/.
  const fullRelPath = contentPrefix ? `${contentPrefix}/${filePath}` : filePath
  const fileDir = path.posix.dirname(fullRelPath)
  const baseDir = fileDir === '.' ? '' : fileDir

  return rewriteRelativeImagePaths(content, baseDir)
}

async function buildContent(slug: string[], projectId?: ProjectId): Promise<PageContent | null> {
  const page = await getPageContent(slug, projectId)

  if (!page) return null

  let content = page.content
  content = replaceTemplateVariables(content)
  content = rewriteImagePaths(content, page.filePath, projectId)
  content = removeCommentPatterns(content)
  content = sanitizeHtmlForMdx(content)

  return { content, filePath: page.filePath }
}

function getProjectFromSlug(slug: string[]): { projectId: ProjectId | undefined; docSlug: string[] } {
  // Derived from PROJECTS (src/config/versions/lookup.ts) so adding a project to
  // the registry automatically teaches this route to accept its slug — and so
  // ids removed from PROJECTS can no longer slip through here as dead strings
  // (which would then 500 the handler via getContentPath). See #7171, #7037.
  const knownProjects = Object.keys(PROJECTS)

  if (slug.length > 0 && knownProjects.includes(slug[0])) {
    return {
      projectId: slug[0] as ProjectId,
      docSlug: slug.slice(1)
    }
  }
  
  return { projectId: undefined, docSlug: slug }
}

export default async function DocPage({ params }: Props) {
  const { slug } = await params
  const { projectId, docSlug } = getProjectFromSlug(slug)
  // Bounded label for docs_page_renders_total: a fixed ProjectId — never
  // the raw slug. Matches the Wrapper's own fallback below: kubestellar is
  // the router's fallback project whenever no other matches (its
  // pathPrefixes entry is empty by design, see src/config/versions).
  const renderProject = projectId ?? 'kubestellar'

  const page = await buildContent(docSlug, projectId)

  if (!page) {
    // Record before the throw: notFound() raises NEXT_HTTP_ERROR_FALLBACK,
    // so a finally-style recording after it would never run. A sustained
    // non-zero not_found rate is the mass-404 signal (see runbooks/
    // page-render-404s.md); /api/healthz stays 200 through this whole
    // failure class because the content tree and nav files are intact.
    recordPageRender(renderProject, 'not_found')
    notFound()
  }


  const { content, filePath } = page

  // Extract the layout wrapper (DocsLayout: prose typography, table of
  // contents, edit-page actions) so it can be rendered explicitly around the
  // MDX output. nextra's evaluate() does not apply the wrapper component
  // itself — without this the page renders as unstyled markup.
  const { wrapper: Wrapper, ...components } = getMDXComponents({
    Callout,
    Tabs,
    Mermaid,
    convertHtmlScriptsToJsxComments
  })

  let evaluated: ReturnType<typeof evaluate> | null = null
  let compilationFailed = false
  try {
    const compiled = await compileMdx(content, {
      mdxOptions: {
        remarkPlugins: [],
        rehypePlugins: []
      }
    })

    evaluated = evaluate(compiled, components)
  } catch (error) {
    // If MDX compilation fails, fall back to plain text rendering. Without
    // this log line the fallback was silent: a broken doc page renders as
    // unstyled plain text (see the `compilationFailed` branch below) with no
    // signal anywhere that content compilation regressed.
    compilationFailed = true
    logger.error('mdx compilation failed, falling back to plain text', {
      route: 'docs-page',
      filePath,
      error: error instanceof Error ? error.message : String(error),
    })
  }

  const MDXContent = evaluated?.default

  recordPageRender(
    renderProject,
    compilationFailed || !MDXContent ? 'compile_fallback' : 'hit'
  )

  return (
    <Wrapper
      toc={evaluated?.toc ?? []}
      metadata={evaluated?.metadata}
      filePath={filePath}
      projectId={projectId ?? 'kubestellar'}
    >
      {compilationFailed || !MDXContent ? <pre>{content}</pre> : <MDXContent />}
    </Wrapper>
  )
}

export async function generateStaticParams(): Promise<Array<{ slug: string[] }>> {
  const allParams: Array<{ slug: string[] }> = []
  
  function collectParams(dir: string, prefix: string[] = []) {
    if (!fs.existsSync(dir)) return
    
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.isDirectory()) {
        collectParams(path.join(dir, entry.name), [...prefix, entry.name])
      } else if (entry.name.endsWith('.md') || entry.name.endsWith('.mdx')) {
        const slug = [...prefix, entry.name.replace(/\.mdx?$/, '')]
        allParams.push({ slug })
      }
    }
  }
  
  collectParams(docsContentPath)

  return allParams
}
