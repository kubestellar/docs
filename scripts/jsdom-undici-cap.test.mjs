/**
 * jsdom/undici cap drift test (docs#8146).
 *
 * jsdom 31.1.0+ requires undici 8: lib/api.js destructures `interceptors`
 * from require("undici") and calls `undiciInterceptors.decompress(...)` for
 * every JSDOM construction, an export that exists only in undici 8 (undici
 * 6.x exports redirect/retry/dump/dns). This repo's overrides block pins
 * undici at ^6.22.0 for the external Prow presubmit
 * pull-kubestellar-docs-test, whose image runs node:20 (undici 8 declares
 * engines.node >= 22.19.0 and destructures Node-22-only `node:zlib`
 * symbols at module load, so it cannot run on node:20 regardless of the
 * override). Any bump of jsdom to >= 31.1.0 therefore crashes all 78
 * jsdom-environment vitest workers at startup with
 * "TypeError: undiciInterceptors.decompress is not a function" and then
 * fails the coverage thresholds on the zeros.
 *
 * Two coordinated pins hold that line, and this suite fails red if either
 * drifts:
 *
 *  1. package.json devDependencies caps jsdom at the 31.0.x line
 *     (~31.0.1: patch releases only);
 *  2. .github/dependabot.yml ignores jsdom versions >= 31.1.0 for the npm
 *     ecosystem, so the weekly Monday run stops re-proposing the
 *     unmergeable bump (it proposed #8130 every week until capped).
 *
 * The durable fix - moving the Prow presubmit/postsubmit images from
 * node:20 to node:22+ - lives in the Prow cluster's job config outside
 * this repository (runbooks/prow-presubmit-slow-runner-timeouts.md, "What
 * only a Prow owner can do"). Once Prow runs Node >= 22.19, the override,
 * the cap, this ignore rule and this test can all be dropped together in
 * one change; widening any single one alone re-breaks the suite.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { load as loadYaml } from "js-yaml";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The highest jsdom minor line that runs on the Prow node:20 image. */
const CAPPED_MAJOR = 31;
const CAPPED_MINOR = 0;

/**
 * Parse a semver range and return the highest minor line it admits, or
 * null when the shape is not one this test understands (exact, ~, ^).
 * Only the shapes package.json uses are handled: an exotic range fails
 * the test with a named error rather than silently passing.
 */
function highestMinorLine(range) {
  const exact = range.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (exact) return { major: Number(exact[1]), minor: Number(exact[2]) };
  const tilde = range.match(/^~(\d+)\.(\d+)\.(\d+)$/);
  if (tilde) return { major: Number(tilde[1]), minor: Number(tilde[2]) };
  const caret = range.match(/^\^(\d+)\.(\d+)\.(\d+)$/);
  if (caret) return { major: Number(caret[1]), minor: Number(caret[2]) };
  return null;
}

describe("jsdom/undici cap (docs#8146: Prow node:20 constraint)", () => {
  it("package.json keeps the undici ^6 override that the Prow presubmit needs", () => {
    const pkg = JSON.parse(
      readFileSync(join(repoRoot, "package.json"), "utf8")
    );
    const undici = pkg.overrides?.undici;
    expect(
      undici,
      "overrides.undici must stay declared (Prow node:20, #7245/#7243)"
    ).toBeDefined();
    expect(
      String(undici).startsWith("^6."),
      "overrides.undici must stay on the 6.x line while Prow runs node:20; undici 8 declares engines.node >= 22.19.0"
    ).toBe(true);
  });

  it("jsdom devDependency is capped at the 31.0.x line (~31.0.1)", () => {
    const pkg = JSON.parse(
      readFileSync(join(repoRoot, "package.json"), "utf8")
    );
    const range = pkg.devDependencies?.jsdom;
    expect(range, "jsdom must stay a devDependency").toBeDefined();
    const line = highestMinorLine(String(range));
    expect(
      line,
      `jsdom range "${range}" must be exact/~/^ shaped so this gate can read its minor line`
    ).not.toBeNull();
    expect(
      line.major === CAPPED_MAJOR && line.minor === CAPPED_MINOR,
      `jsdom must stay capped at ${CAPPED_MAJOR}.${CAPPED_MINOR}.x (~${CAPPED_MAJOR}.${CAPPED_MINOR}.1) while the undici 6 override stands: jsdom >= 31.1.0 requires undici 8, which cannot run on the Prow node:20 image (docs#8146). Widening requires the Prow Node >= 22.19 move first, in one change with the override drop.`
    ).toBe(true);
    expect(
      String(range).startsWith("~"),
      `jsdom range "${range}" must use the ~ (patch-only) form: a ^31.0.1 range floats to 31.1.0+ on the next fresh install`
    ).toBe(true);
  });

  it("dependabot ignores jsdom >= 31.1.0 for the npm ecosystem", () => {
    const cfg = loadYaml(
      readFileSync(join(repoRoot, ".github", "dependabot.yml"), "utf8")
    );
    const npmUpdate = (cfg.updates ?? []).find(
      u => u["package-ecosystem"] === "npm" && u.directory === "/"
    );
    expect(
      npmUpdate,
      "the root npm dependabot config must stay declared"
    ).toBeDefined();
    const jsdomRules = (npmUpdate.ignore ?? []).filter(
      r => r["dependency-name"] === "jsdom"
    );
    expect(
      jsdomRules.length,
      "an ignore rule for jsdom must stay declared on the npm update entry (docs#8146): without it dependabot re-proposes the unmergeable >= 31.1.0 bump every Monday"
    ).toBeGreaterThanOrEqual(1);
    const ignored = jsdomRules
      .flatMap(r => r.versions ?? [])
      .flatMap(v => String(v).split(","));
    expect(
      ignored.some(v => v.trim() === ">=31.1.0"),
      `the jsdom ignore rule must cover >=31.1.0 (found: ${JSON.stringify(ignored)}); a narrower rule lets the 31.1.0+ bump come back`
    ).toBe(true);
  });
});
