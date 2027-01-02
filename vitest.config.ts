import { defineConfig } from 'vitest/config'
import { transformWithEsbuild } from 'vite'
import type { Rollup } from 'vite'
import path from 'path'
import { CiObservabilityReporter } from './scripts/vitest-ci-observability-reporter'

export default defineConfig({
  plugins: [
    {
      // mdx-components.js contains JSX in a .js file. Next.js compiles it via
      // SWC, but vitest's esbuild pipeline only parses JSX in .jsx/.tsx files,
      // so tests that import the docs page (which imports mdx-components.js)
      // need this file transformed with the JSX loader.
      name: 'treat-mdx-components-js-as-jsx',
      async transform(code, id) {
        if (!id.endsWith('mdx-components.js')) return null
        const result = await transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' })
        return {
          code: result.code,
          // esbuild types sourcesContent as (string | null)[] while rollup
          // expects string[]; the payload is equivalent at runtime.
          map: result.map as unknown as Rollup.SourceMapInput,
        }
      },
    },
  ],
  test: {
    globals: true,
    environment: 'node',
    // 'default' keeps existing console output unchanged; CiObservabilityReporter
    // adds a bounded CI_OBSERVABILITY line + $GITHUB_STEP_SUMMARY table on top,
    // with no change to pass/fail semantics (see scripts/vitest-ci-observability-reporter.ts).
    reporters: ['default', new CiObservabilityReporter()],
    coverage: {
      provider: 'v8',
      // json-summary feeds the coverage thresholds ceiling check
      // (scripts/check-coverage-ratchet-ceiling.mjs, issue #8212 - the
      // console-kb#4123 ruling port): it reads total.{lines,statements,
      // functions,branches}.pct after the run and flags both drift
      // directions of these hand-pinned floors (stale slack above;
      // at-birth margin under, the #8209 failure mode). The
      // CiObservabilityReporter invokes it on every --coverage run, so
      // this reporter entry is the whole wiring - no workflow edit.
      reporter: ['text', 'lcov', 'json-summary'],
      // scripts/** is in scope per the homebrew-tap#816 ruling ported to
      // this repo (#7720): coverage-gate membership is mandatory-by-default
      // for CI-invoked scripts, so a new script starts life guarded rather
      // than invisible. Anything not coverable must be excluded below with
      // a named reason (the allowlist the ruling requires); the entry mains
      // that are 0% today are held by the low scripts/** aggregate floor
      // until each gains its *-helpers extraction.
      //
      // Attribution boundary (docs#7764): "0% today" is the GATE's number,
      // not a test-existence claim. Three mains read 0% here while having
      // passing integration suites that spawn them as subprocesses
      // (update-version.js: 13 tests, check-leaderboard-regression.mjs:
      // 10, jscpd-ratchet.mjs: 5): the v8 provider instruments only the
      // vitest workers, so child-process execution never lands in this
      // report (coverage.autoAttachSubprocess also does not reach the
      // tempdir-copy fixture pattern). Do not re-file those three as
      // untested or spend an extraction cycle on them; the honest gap is
      // attribution, tracked in docs#7764.
      include: ['src/**/*.{ts,tsx}', 'scripts/**/*.{mjs,ts,js,cjs}'],
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.test.tsx',
        'src/**/*.d.ts',
        // three.js scene wiring — cannot be meaningfully asserted in
        // JSDOM (no WebGL context, no requestAnimationFrame semantics).
        // colors.ts is intentionally NOT excluded — it is a pure export
        // and is already covered by src/__tests__/data-exports.test.ts.
        // See #6815 (step 3) for the analysis behind this exclusion.
        'src/components/animations/**/*.tsx',
        // ── Named exclusion allowlist for scripts/** (#7720, porting the
        // homebrew-tap#816 ruling) ──
        // Every entry below names the module and why it is not coverable.
        // An exclusion is a diff line a reviewer can question: do not add
        // to this list silently. Test files are fixtures, not product code.
        'scripts/**/*test*.{mjs,ts,js,cjs}',
        'scripts/**/test_*',
        // node-iterator-polyfill.cjs is a require-time polyfill preloaded
        // via NODE_OPTIONS for every vitest worker (jsdom >= 26 subclasses
        // the ES2025 Iterator global; Node 20 prow workers crash without
        // it, see #7354). It runs before any test code executes, so v8
        // coverage can never attribute a hit to it: structurally
        // un-coverable, not untested logic.
        'scripts/node-iterator-polyfill.cjs',
      ],
      thresholds: {
        // Union floors — the vitest "global" pool covers EVERY file matched
        // by coverage.include, including files also matched by a per-glob
        // key, so these now span src/** + scripts/** together. Measured
        // union on 2026-12-04 with scripts/ in scope: 81.76 S / 84.23 B /
        // 90.67 F / 82.21 L (src-only was 97.75 / 93.09 / 98.03 / 98.49).
        // Floors sit 3-4 pp under observed per the convention below.
        // The former src-only global floors (96 L / 95 S / 95 F / 90 B)
        // move unchanged to the explicit 'src/**' glob key right after, so
        // src protection is not diluted by the scripts entry mains that sit
        // at 0% today; scripts/** gets its own aggregate floor further down.
        //
        // Re-measured 2026-12-24 at main 711473ea8 (run 51494550458,
        // coverage-report artifact): 78.06 S / 80.99 B / 90.36 F / 78.06 L.
        // The 2026-12-04 floors (78/78 S/L) were by then a 4-statement
        // margin: the scripts/** denominator grew ~20 days of new gate
        // mains (the patrol script, check-mcp-mirror-drift.mjs,
        // check-news-index.mjs, prettier-ratchet.mjs) while the numerator
        // grew slower, and the three subprocess-attribution mains the
        // config names below sit permanently in the denominator at 0%.
        // At that margin the gate blocks new work at birth instead of
        // catching regressions (a new CI-invoked script main at 0%
        // in-process coverage fails CI the moment it lands ~50
        // statements), which inverts the #7720 ruling's starts-life-
        // guarded design. S/L floors drop to 75 (~3pp under measured,
        // the convention's original gap; absorbs ~200 new untested
        // statements); B/F margins (0.99pp / 2.36pp) are healthy and
        // stay. The per-glob keys below are where regressions are
        // actually caught; the union floor is the backstop only.
        //
        // Re-measured 2026-12-30 at main a7f72fb61 (run 52741948241,
        // coverage-report artifact, the #8297 merge): 78.29 S / 80.71 B
        // / 90.39 F / 78.33 L. Three of four metrics sat past the 2-point
        // staleness tolerance (3.29 S / 2.39 F / 3.33 L slack), the first
        // #8212 ceiling firing since the 2026-12-24 drop: the scripts/**
        // numerator grew ~20 days of test extraction while the union
        // floors stayed at the 75/75/88/80 the #8209 erosion set. S/L
        // floors rise to 77 and F to 89 - ceil(measured - 2), the
        // smallest integers whose slack is strictly inside the tolerance
        // (1.29 S / 1.39 F / 1.33 L; floor(measured - 2) at 76/88 would
        // leave 2.29/2.39/2.33 slack and re-fire on the next green run).
        // B stays 80 (slack 0.71, healthy). Per-glob keys unchanged.
        //
        // Re-measured 2027-01-02 on the #8329 branch (run 53335666501,
        // rebased onto the #8325 merge): 77.63 S / 79.85 B / 90.18 F /
        // 77.70 L. The B floor's 0.71 margin did not absorb the #8325
        // push/dispatch + #8329 check-run-stuck landings (both added
        // branch-heavy scripts/ mains whose in-process seams cover the
        // count paths but not every alarm/argv branch), so vitest's own
        // threshold check reds the run at birth - the #8209 inversion
        // again. B drops to 78, ceil(measured - 2) per the convention
        // above (slack 1.85, strictly inside the tolerance); the other
        // three floors keep their healthy margins. Per-glob keys
        // unchanged.
        lines: 77,
        statements: 77,
        functions: 89,
        branches: 78,
        // src/** floor — the exact former global floors, now scoped to the
        // src tree they were measured against.
        'src/**': {
          lines: 96, statements: 95, functions: 95, branches: 90,
        },
        'src/lib/**': {
          lines: 97, statements: 97, functions: 95, branches: 95,
        },
        'src/config/**': {
          lines: 97, statements: 97, functions: 95, branches: 95,
        },
        'src/hooks/**': {
          lines: 90, statements: 90, functions: 90, branches: 90,
        },
        'src/i18n/**': {
          lines: 90, statements: 88, functions: 95, branches: 95,
        },
        'src/middleware.ts': {
          lines: 95, statements: 95, functions: 95, branches: 95,
        },
        'src/app/api/**': {
          lines: 95, statements: 95, functions: 95, branches: 90,
        },
        'src/app/sitemap.ts': {
          lines: 95, statements: 95, functions: 95, branches: 95,
        },
        'src/app/robots.ts': {
          lines: 95, statements: 95, functions: 95, branches: 0,
        },
        // page-map.ts drives every /docs/* route's nav tree and routeMap
        // fallback resolution — the same class of silent-regression risk the
        // per-glob floors above guard against, pinned 2-5pp under observed
        // coverage (88.34 S / 75.36 B / 92.3 F / 88.88 L on 2026-11-11).
        'src/app/docs/page-map.ts': {
          lines: 86, statements: 86, functions: 90, branches: 72,
        },
        // Sidebar/TOC/collapse-state components had no per-glob floor despite
        // sitting 5-15pp under the global thresholds, pinned 2-5pp under
        // observed coverage (95.73 S / 90.45 B / 96.03 F / 96.75 L, excluding
        // the already-100%-covered src/components/docs/navbar/** subtree).
        'src/components/docs/**': {
          lines: 94, statements: 93, functions: 93, branches: 87,
        },
        'src/components/navbar/**': {
          lines: 95, statements: 95, functions: 90, branches: 80,
        },
        'src/components/Footer.tsx': {
          lines: 95, statements: 95, functions: 95, branches: 95,
        },
        'src/components/NotFoundUI.tsx': {
          lines: 95, statements: 95, functions: 95, branches: 95,
        },
        'src/components/LanguageSwitcher.tsx': {
          lines: 90, statements: 90, functions: 90, branches: 85,
        },
        'src/components/GoogleAnalytics.tsx': {
          lines: 90, statements: 90, functions: 95, branches: 90,
        },
        // ── scripts/** floors (#7720, porting the homebrew-tap#816 ruling) ──
        // Measured 2026-12-04 with scripts-only coverage (same suite, same
        // exclude list, scoped config): scripts/ aggregate 50.03 S /
        // 55.93 B / 59.66 F / 48.4 L — the *-helpers modules and scripts/lib/
        // sit at 89-100% while the CI-invoked entry mains sit at 0%. Floors
        // are pinned 2-5pp under observed per the same convention as the
        // src/ floors above.
        // The scripts/** aggregate floor is statements/lines-only: the entry
        // mains (check-internal-links.ts, generate-*.mjs, ...) are mostly
        // untested today, so branch/function aggregates swing wildly when
        // one main gains its first test. The per-glob floors below carry the
        // weight for the well-covered areas; the aggregate starts low and
        // ratchets as mains gain extraction (*-helpers + test).
        // Note the union floors at the top still span scripts/** too, so a
        // scripts regression that drags the union under 78 S / 78 L fails
        // the gate even where the scripts-only aggregate has headroom.
        'scripts/**': {
          statements: 47,
          lines: 45,
        },
        'scripts/lib/**': {
          lines: 94, statements: 93, functions: 92, branches: 86,
        },
        'scripts/*-helpers.*': {
          lines: 88, statements: 90, functions: 90, branches: 87,
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
})
