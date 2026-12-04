import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import sitemap from '@/app/sitemap'

const errorSpy = { calls: [] as unknown[][] }

vi.mock('@/lib/logger', () => ({
  logger: {
    error: (...args: unknown[]) => {
      errorSpy.calls.push(args)
    },
    info: () => {},
  },
}))

const SITE_URL = 'https://kubestellar.io'

function mkTmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-test-'))
}

function write(root: string, rel: string, body = 'x') {
  const abs = path.join(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, body)
  return abs
}

describe('sitemap()', () => {
  let root: string
  let cwdSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    root = mkTmpRoot()
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(root)
    errorSpy.calls = []
  })

  afterEach(() => {
    cwdSpy.mockRestore()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('includes the homepage with priority 1.0 and monthly frequency', () => {
    const entries = sitemap()
    const home = entries.find((e) => e.url === SITE_URL)
    expect(home).toBeDefined()
    expect(home?.priority).toBe(1.0)
    expect(home?.changeFrequency).toBe('monthly')
  })

  it('includes all fixed marketing pages with priority 0.8', () => {
    const entries = sitemap()
    const expected = [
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
    for (const p of expected) {
      const e = entries.find((x) => x.url === `${SITE_URL}${p}`)
      expect(e, `missing ${p}`).toBeDefined()
      expect(e?.priority).toBe(0.8)
      expect(e?.changeFrequency).toBe('monthly')
    }
  })

  it('includes the /docs landing page at priority 0.9 (weekly)', () => {
    const entries = sitemap()
    const docs = entries.find((e) => e.url === `${SITE_URL}/docs`)
    expect(docs).toBeDefined()
    expect(docs?.priority).toBe(0.9)
    expect(docs?.changeFrequency).toBe('weekly')
  })

  it('adds a root entry for every project (a2a, kubeflex, multi-plugin, kubestellar-mcp, console) at priority 0.9', () => {
    const entries = sitemap()
    for (const p of ['a2a', 'kubeflex', 'multi-plugin', 'kubestellar-mcp', 'console']) {
      const e = entries.find((x) => x.url === `${SITE_URL}/docs/${p}`)
      expect(e, `missing project root ${p}`).toBeDefined()
      expect(e?.priority).toBe(0.9)
      expect(e?.changeFrequency).toBe('weekly')
    }
  })

  it('walks docs/content and emits an entry for every .md/.mdx page the router serves (KubeStellar root)', () => {
    write(root, 'docs/content/getting-started.md')
    write(root, 'docs/content/kubestellar/architecture.mdx')
    write(root, 'docs/content/community/index.md')

    const entries = sitemap()
    const urls = entries.map((e) => e.url)

    expect(urls).toContain(`${SITE_URL}/docs/getting-started`)
    // A raw file path under kubestellar/ with no nav.yaml entry is NOT
    // advertised: the router strips `kubestellar` as the project id and
    // 404s the natural single-prefixed URL, and the only served route is
    // the awkward doubled path, so the file is left out until it gets a
    // nav entry (#7692).
    expect(urls).not.toContain(`${SITE_URL}/docs/kubestellar/architecture`)
    expect(urls.every((u) => !u.includes('kubestellar/'))).toBe(true)
    // /index files are advertised at their served route (/x/index), not the
    // collapsed folder route the router cannot resolve.
    expect(urls).toContain(`${SITE_URL}/docs/community/index`)
    expect(urls).not.toContain(`${SITE_URL}/docs/community`)
  })

  it('scopes project sub-directory files under /docs/<basePath>/…', () => {
    write(root, 'docs/content/a2a/overview.md')
    write(root, 'docs/content/kubeflex/install/quickstart.mdx')

    const urls = sitemap().map((e) => e.url)
    expect(urls).toContain(`${SITE_URL}/docs/a2a/overview`)
    expect(urls).toContain(`${SITE_URL}/docs/kubeflex/install/quickstart`)
  })

  it('does not emit a flat twin for a project file that has a nav entry (#7706)', () => {
    // Nav file keys are project-relative ('intro.md' for a2a) while the
    // flat walks key from the content root ('a2a/intro.md'); before the
    // normalization the membership test never matched, so every project
    // file with a nav entry was ALSO emitted as a flat duplicate-URL twin.
    write(root, 'docs/content/a2a/nav.yaml', [
      '- title: Overview',
      '  items:',
      '    - Introduction: intro.md',
    ].join('\n'))
    write(root, 'docs/content/a2a/intro.md')
    write(root, 'docs/content/a2a/unlisted.md')

    const urls = sitemap().map((e) => e.url)
    // The nav route for the listed file.
    expect(urls).toContain(`${SITE_URL}/docs/a2a/overview/introduction`)
    // ...and NO flat twin for the same file (the duplicate-URL noise).
    expect(urls).not.toContain(`${SITE_URL}/docs/a2a/intro`)
    // A file with no nav entry still gets its flat project route.
    expect(urls).toContain(`${SITE_URL}/docs/a2a/unlisted`)
  })

  it('does not suppress a project flat route that merely shares a name with a root nav file (#7706)', () => {
    // The normalization re-keys only each project's OWN nav files; a
    // root-nav file (content-root-relative key) must not shadow a
    // different project file that happens to share its name.
    write(root, 'docs/content/nav.yaml', [
      '- title: Overview',
      '  items:',
      '    - Glossary: glossary.md',
    ].join('\n'))
    write(root, 'docs/content/glossary.md')
    write(root, 'docs/content/a2a/glossary.md')

    const urls = sitemap().map((e) => e.url)
    expect(urls).toContain(`${SITE_URL}/docs/overview/glossary`)
    // The a2a file is a different file: it keeps its flat project route.
    expect(urls).toContain(`${SITE_URL}/docs/a2a/glossary`)
  })

  it('derives nav.yaml entries into section routes the router serves', () => {
    // The #7692 fix: routes come from the nav structure (title->slug), the
    // same data the router's buildPageMap uses, not raw file paths.
    write(root, 'docs/content/nav.yaml', [
      '- title: Overview',
      '  items:',
      '    - Architecture: kubestellar/architecture.md',
      '    - Glossary: glossary.md',
    ].join('\n'))
    write(root, 'docs/content/kubestellar/architecture.md')
    write(root, 'docs/content/glossary.md')

    const urls = sitemap().map((e) => e.url)
    expect(urls).toContain(`${SITE_URL}/docs/overview/architecture`)
    expect(urls).toContain(`${SITE_URL}/docs/overview/glossary`)
    // The nav route replaces the dead file-path route for the same file.
    expect(urls).not.toContain(`${SITE_URL}/docs/kubestellar/architecture`)
  })

  it('skips underscore-prefixed files, hidden dirs, node_modules, common-subs, and images', () => {
    write(root, 'docs/content/_partial.md')
    write(root, 'docs/content/.hidden/skip.md')
    write(root, 'docs/content/node_modules/pkg/skip.md')
    write(root, 'docs/content/common-subs/frag.md')
    write(root, 'docs/content/images/README.md')
    // one valid file so we still have entries
    write(root, 'docs/content/keep.md')

    const urls = sitemap().map((e) => e.url)
    expect(urls).toContain(`${SITE_URL}/docs/keep`)
    expect(urls.some((u) => u.includes('_partial'))).toBe(false)
    expect(urls.some((u) => u.includes('/hidden'))).toBe(false)
    expect(urls.some((u) => u.includes('/pkg/skip'))).toBe(false)
    expect(urls.some((u) => u.includes('/common-subs'))).toBe(false)
    expect(urls.some((u) => u.includes('/images'))).toBe(false)
  })

  it('ignores non-markdown files entirely', () => {
    write(root, 'docs/content/readme.txt')
    write(root, 'docs/content/image.png')
    const urls = sitemap().map((e) => e.url)
    expect(urls.some((u) => u.endsWith('readme'))).toBe(false)
    expect(urls.some((u) => u.endsWith('image'))).toBe(false)
  })

  it('does NOT double-count project files under the root KubeStellar walk', () => {
    write(root, 'docs/content/a2a/only-a2a.md')
    const urls = sitemap().map((e) => e.url)
    // Present under the a2a project scope
    expect(urls).toContain(`${SITE_URL}/docs/a2a/only-a2a`)
    // Never emitted as a root KubeStellar page
    expect(urls).not.toContain(`${SITE_URL}/docs/a2a/only-a2a`.replace('/docs/a2a/', '/docs/'))
  })

  it('sets docs page priority to 0.7 and weekly changeFrequency', () => {
    const file = write(root, 'docs/content/guide.md')
    const stats = fs.statSync(file)
    const entries = sitemap()
    const e = entries.find((x) => x.url === `${SITE_URL}/docs/guide`)
    expect(e?.priority).toBe(0.7)
    expect(e?.changeFrequency).toBe('weekly')
    // lastModified comes from file mtime
    expect((e?.lastModified as Date).getTime()).toBe(stats.mtime.getTime())
  })

  it('adds contributor profile pages from public/data/leaderboard.json', () => {
    write(
      root,
      'public/data/leaderboard.json',
      JSON.stringify({
        generated_at: '2025-01-15T00:00:00Z',
        entries: [{ login: 'alice' }, { login: 'bob' }],
      })
    )
    const entries = sitemap()
    const alice = entries.find((e) => e.url === `${SITE_URL}/en/leaderboard/alice`)
    const bob = entries.find((e) => e.url === `${SITE_URL}/en/leaderboard/bob`)
    expect(alice).toBeDefined()
    expect(bob).toBeDefined()
    expect(alice?.priority).toBe(0.7)
    expect(alice?.changeFrequency).toBe('monthly')
    expect((alice?.lastModified as Date).toISOString()).toBe('2025-01-15T00:00:00.000Z')
  })

  it('skips the leaderboard section and logs an error when the JSON is malformed', () => {
    write(root, 'public/data/leaderboard.json', '{not json')
    expect(() => sitemap()).not.toThrow()
    const urls = sitemap().map((e) => e.url)
    expect(urls.some((u) => u.startsWith(`${SITE_URL}/en/leaderboard/`))).toBe(false)
    // Must not be silent: a corrupt leaderboard.json is a real condition an
    // operator needs visibility into (see src/app/sitemap.ts's catch block).
    expect(errorSpy.calls.length).toBeGreaterThan(0)
    const [message, fields] = errorSpy.calls[0] as [string, Record<string, unknown>]
    expect(message).toMatch(/leaderboard\.json/)
    expect(fields.route).toBe('sitemap')
  })

  it('handles an empty entries array in leaderboard.json without emitting profile URLs', () => {
    write(root, 'public/data/leaderboard.json', JSON.stringify({ entries: [] }))
    const urls = sitemap().map((e) => e.url)
    expect(urls.some((u) => u.startsWith(`${SITE_URL}/en/leaderboard/`))).toBe(false)
  })

  it('falls back to current time for lastModified when generated_at is missing from leaderboard.json', () => {
    // Exercises the `leaderboardData.generated_at || new Date()` fallback
    // branch in src/app/sitemap.ts (line 136). Without generated_at,
    // contributor profile URLs must still be emitted with a valid Date
    // (roughly "now"), not silently dropped or set to Invalid Date.
    write(
      root,
      'public/data/leaderboard.json',
      JSON.stringify({ entries: [{ login: 'carol' }] })
    )
    const before = Date.now()
    const carol = sitemap().find(
      (e) => e.url === `${SITE_URL}/en/leaderboard/carol`
    )
    const after = Date.now()
    expect(carol).toBeDefined()
    const ts = (carol?.lastModified as Date).getTime()
    expect(Number.isNaN(ts)).toBe(false)
    // Fallback uses `new Date()` at build time, so it must land inside
    // the wall-clock window of this test.
    expect(ts).toBeGreaterThanOrEqual(before)
    expect(ts).toBeLessThanOrEqual(after)
  })

  it('falls back to an empty entries list when leaderboard.json omits the entries key', () => {
    // Exercises the `leaderboardData.entries || []` fallback branch in
    // src/app/sitemap.ts (line 133). With the key absent, the code must
    // treat it as an empty iterable rather than throwing on `for..of` of
    // undefined.
    write(
      root,
      'public/data/leaderboard.json',
      JSON.stringify({ generated_at: '2025-02-01T00:00:00Z' })
    )
    expect(() => sitemap()).not.toThrow()
    const urls = sitemap().map((e) => e.url)
    expect(urls.some((u) => u.startsWith(`${SITE_URL}/en/leaderboard/`))).toBe(false)
  })

  it('returns a valid sitemap even when docs/content does not exist', () => {
    // no docs/content at all
    const entries = sitemap()
    // homepage + 10 marketing + /docs + 5 project roots = 17
    expect(entries.length).toBeGreaterThanOrEqual(17)
    expect(entries.find((e) => e.url === SITE_URL)).toBeDefined()
  })
})

describe('sitemap() — buildDocsRoutes branch coverage', () => {
  let root: string
  let cwdSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    root = mkTmpRoot()
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(root)
  })

  afterEach(() => {
    cwdSpy.mockRestore()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('skips bare-string nav items (no title to derive a route from)', () => {
    // A nav.yaml may contain a bare `- path.md` item; buildPageMap's
    // buildNavNodes skips them (no title -> no slug), and so must the
    // sitemap's nav walk.
    write(
      root,
      'docs/content/nav.yaml',
      ['- title: Overview', '  items:', '    - readme.md', '    - Glossary: glossary.md'].join('\n'),
    )
    write(root, 'docs/content/readme.md')
    write(root, 'docs/content/glossary.md')

    const urls = sitemap().map((e) => e.url)
    // The titled entry gets a nav route; the bare one contributes none.
    expect(urls).toContain(`${SITE_URL}/docs/overview/glossary`)
    expect(urls).not.toContain(`${SITE_URL}/docs/overview/readme`)
  })

  it('covers every findMarkdownFiles skip condition plus the missing-dir arm', () => {
    // One directory per skip rule so each condition's skip arm is taken,
    // plus a normal subdirectory so the recurse arm is taken too.
    write(root, 'docs/content/_partials/skip.md')
    write(root, 'docs/content/.hidden/skip.md')
    write(root, 'docs/content/node_modules/pkg/skip.md')
    write(root, 'docs/content/common-subs/skip.md')
    write(root, 'docs/content/images/skip.md')
    write(root, 'docs/content/normal/keep.md')
    write(root, 'docs/content/_underscore-prefixed-file.md')
    write(root, 'docs/content/notes.txt')

    const urls = sitemap().map((e) => e.url)
    expect(urls).toContain(`${SITE_URL}/docs/normal/keep`)
    for (const skipped of ['_partials', 'hidden', 'pkg', 'common-subs', 'images', 'underscore']) {
      expect(urls.some((u) => u.includes(skipped)), `${skipped} must be skipped`).toBe(false)
    }
    expect(urls.some((u) => u.endsWith('notes'))).toBe(false)
  })

  it('handles a nav.yaml whose titles need trailing-dash trimming in slugify', () => {
    // slugify trims leading/trailing dashes produced by punctuation-only
    // edges (e.g. a title ending in '!?'), which buildPageMap also does.
    write(
      root,
      'docs/content/nav.yaml',
      ['- title: Overview!', '  items:', '    - What is KubeStellar?: readme.md'].join('\n'),
    )
    write(root, 'docs/content/readme.md')
    const urls = sitemap().map((e) => e.url)
    expect(urls).toContain(`${SITE_URL}/docs/overview/what-is-kubestellar`)
  })
})

describe('sitemap() — nav route derivation edge cases', () => {
  let root: string
  let cwdSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    root = mkTmpRoot()
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(root)
  })

  afterEach(() => {
    cwdSpy.mockRestore()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('skips nav values that are external URLs or root-absolute paths', () => {
    // buildPageMap passes http(s) and /-absolute values through as link
    // nodes, not doc pages; the sitemap's nav walk must not derive a
    // section route for them.
    write(
      root,
      'docs/content/nav.yaml',
      [
        '- title: Overview',
        '  items:',
        '    - Website: https://example.com',
        '    - Docs Home: /docs',
        '    - Glossary: glossary.md',
      ].join('\n'),
    )
    write(root, 'docs/content/glossary.md')

    const urls = sitemap().map((e) => e.url)
    expect(urls).toContain(`${SITE_URL}/docs/overview/glossary`)
    expect(urls).not.toContain(`${SITE_URL}/docs/overview/website`)
    expect(urls).not.toContain(`${SITE_URL}/docs/overview/docs-home`)
  })

  it('routes a general-section file referenced from a project nav under plain /docs', () => {
    // page-map.ts's isGeneralSectionFile branch: contributing/, community/
    // and news/ files referenced from any project's nav route under
    // /docs/<section>/... rather than /docs/<project>/...
    write(
      root,
      'docs/content/a2a/nav.yaml',
      ['- title: Overview', '  items:', '    - Get Involved: community/get-involved.md'].join('\n'),
    )
    write(root, 'docs/content/community/get-involved.md')

    const urls = sitemap().map((e) => e.url)
    // page-map.ts routes a general-section file under plain /docs, with
    // the nav section chain (not the file's own directory) as the slug.
    expect(urls).toContain(`${SITE_URL}/docs/overview/get-involved`)
    expect(urls).not.toContain(`${SITE_URL}/docs/a2a/overview/get-involved`)
  })

  it('logs and skips the leaderboard section when parsing throws a non-Error', () => {
    // JSON.parse can raise non-Error values in pathological cases; the
    // catch must still record a string message rather than crash.
    write(root, 'public/data/leaderboard.json', '{bad')
    const original = JSON.parse
    JSON.parse = () => {
      throw 'raw string failure'
    }
    try {
      expect(() => sitemap()).not.toThrow()
      const urls = sitemap().map((e) => e.url)
      expect(urls.some((u) => u.startsWith(`${SITE_URL}/en/leaderboard/`))).toBe(false)
    } finally {
      JSON.parse = original
    }
  })
})
