/**
 * Drift guard for the vitest coverage gate's scripts/** membership
 * (#7720, porting the accepted homebrew-tap#816 ruling to this repo).
 *
 * Before #7720 the gate's coverage.include was src-only (no scripts glob),
 * so every file under scripts/ was invisible to the coverage thresholds:
 * a new CI-invoked script started life unguarded, and regressions were
 * caught only after the fact (the #7586 jscpd-ratchet and #7543
 * contributor-profiles instances both shipped at 0% before anyone
 * noticed). The ruling's polarity is mandatory-by-default membership with
 * an explicit, named exclusion allowlist as the only escape hatch.
 *
 * This test pins the three properties that make the port real, so a
 * future edit cannot quietly revert to opt-in membership:
 *
 *   1. MEMBERSHIP: coverage.include contains a scripts/** glob. If this
 *      fails, scripts/ was dropped from the gate and every script is
 *      unguarded again — restore the glob (and the floors) in the same
 *      change.
 *   2. ALLOWLIST: every scripts/** exclusion names the module it excludes.
 *      A bare wildcard that swallows product scripts (for example
 *      a scripts product wildcard) would make the gate opt-in again
 *      through the back door; only the test-fixture patterns and the
 *      individually named node-iterator-polyfill.cjs may appear.
 *   3. FLOORS: the scripts/** per-glob thresholds exist. Membership
 *      without floors is a no-op gate: v8 measures scripts/ at ~50% S /
 *      48% L today, so an aggregate floor well under that value plus
 *      per-glob floors for the well-covered areas (scripts/lib/**,
 *      scripts/*-helpers.*) is what actually catches a regression.
 *
 * The config is a TypeScript module evaluated by vite, so this test reads
 * the source text and asserts on the literal configuration the way the
 * netlify-freshness-doc-drift test pins workflow YAML claims: pure
 * filesystem reads, no network, no vitest self-run.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = join(__dirname, "..", "..", "vitest.config.ts");

const config = readFileSync(CONFIG_PATH, "utf-8");

describe("vitest coverage gate: scripts/** membership (#7720)", () => {
  it("includes a scripts/** glob in coverage.include", () => {
    // Property 1: mandatory-by-default membership. The include array must
    // carry a scripts glob covering the CI-invoked script extensions used
    // in this repo (.mjs, .ts). A revert to src-only membership fails here.
    expect(config).toMatch(/include:\s*\[[^\]]*'scripts\/\*\*/);
  });

  it("keeps src/** in coverage.include (the port adds, it does not replace)", () => {
    // The port must be additive: src/** stays a member alongside scripts/**.
    expect(config).toMatch(/include:\s*\[[^\]]*'src\/\*\*/);
  });

  it("excludes scripts test fixtures but no product-script wildcard", () => {
    // Property 2: the only scripts/** exclusions are the test-fixture
    // patterns and individually named modules. Collect every exclude
    // entry that starts with scripts/ and require each to either match
    // the fixture patterns or be the named polyfill.
    const excludeBlock = config.match(/exclude:\s*\[([\s\S]*?)\]\s*,\s*thresholds/s);
    expect(excludeBlock).not.toBeNull();

    const entries = [...excludeBlock![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const scriptEntries = entries.filter((e) => e.startsWith("scripts/"));

    // Some exclusions must exist (the fixture patterns), otherwise the
    // allowlist was deleted rather than maintained.
    expect(scriptEntries.length).toBeGreaterThan(0);

    const allowed = new Set([
      // test fixtures, not product code
      "scripts/**/*test*.{mjs,ts,js,cjs}",
      "scripts/**/test_*",
      // require-time polyfill preloaded via NODE_OPTIONS before any test
      // runs (#7354): structurally un-coverable, named per the ruling.
      "scripts/node-iterator-polyfill.cjs",
    ]);
    const disallowed = scriptEntries.filter((e) => !allowed.has(e));
    expect(
      disallowed,
      `scripts/** exclusions must be named entries, found unlisted: ${disallowed.join(", ")}`
    ).toEqual([]);
  });

  it("names the polyfill exclusion with its reason (allowlist is reviewable)", () => {
    // The ruling asks for module name + short reason. The polyfill is the
    // one named exclusion; its comment must still say why.
    const polyfillIndex = config.indexOf("'scripts/node-iterator-polyfill.cjs'");
    expect(polyfillIndex).toBeGreaterThan(-1);
    const context = config.slice(Math.max(0, polyfillIndex - 600), polyfillIndex);
    expect(context).toMatch(/polyfill/i);
  });

  it("pins a scripts/** aggregate floor plus per-glob floors", () => {
    // Property 3: floors make membership a gate. Without a scripts/**
    // threshold, including the glob changes no CI outcome.
    expect(config).toMatch(/'scripts\/\*\*':\s*\{/);
    expect(config).toMatch(/'scripts\/lib\/\*\*':\s*\{/);
    expect(config).toMatch(/'scripts\/\*-helpers\.\*':\s*\{/);
  });

  it("aggregate scripts floor sits under the measured 2026-12-04 baseline", () => {
    // Measured 2026-12-04: scripts/ aggregate 50.03 S / 48.4 L with the
    // entry mains at 0%. The aggregate floor must stay at or under those
    // values or the gate fails the moment it lands; raising it above the
    // mains' ratchet progress is a deliberate change that belongs in the
    // same review as the extraction work, not a silent floor bump.
    const scriptsBlock = config.match(
      /'scripts\/\*\*':\s*\{([\s\S]*?)\}/
    );
    expect(scriptsBlock).not.toBeNull();
    const body = scriptsBlock![1];
    const statements = Number(body.match(/statements:\s*(\d+)/)?.[1]);
    const lines = Number(body.match(/lines:\s*(\d+)/)?.[1]);
    expect(Number.isFinite(statements)).toBe(true);
    expect(Number.isFinite(lines)).toBe(true);
    expect(statements).toBeLessThanOrEqual(50);
    expect(lines).toBeLessThanOrEqual(48);
  });
});
