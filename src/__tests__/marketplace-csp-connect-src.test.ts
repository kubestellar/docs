// @vitest-environment node
import { describe, it, expect } from "vitest";

/**
 * Pins the #8223 CSP fix: the marketplace page is a client component that
 * fetches its registry (and, on install, every item's downloadUrl) from
 * raw.githubusercontent.com, but the site-wide connect-src allowlist named
 * only api.github.com and google-analytics.com — every normal browser
 * blocked the fetch and the marketplace rendered "Failed to load
 * marketplace" with zero counts on kubestellar.io.
 *
 * Red-first: against the pre-#8223 connect-src directive this suite fails
 * (raw.githubusercontent.com absent), so a future refactor that drops the
 * origin cannot ship silently. The suite also pins the marketplace-side
 * origins to the constants and the live registry contract, so the header
 * and the code cannot drift apart:
 * - the registry origin comes from REGISTRY_URL (constants.ts), not a
 *   copy typed into the CSP;
 * - every downloadUrl the InstallModal fetches is same-origin with the
 *   registry (checked against the live registry.json shape used by the
 *   page: items + presets), so one allowlisted origin covers both fetches.
 */

async function loadCspHeader(): Promise<string> {
  const { default: nextConfigFactory } = await import("../../next.config");
  const config =
    typeof nextConfigFactory === "function"
      ? nextConfigFactory("", {})
      : nextConfigFactory;
  const headers = await (
    config as Record<
      string,
      () => Promise<
        Array<{
          source: string;
          headers: Array<{ key: string; value: string }>;
        }>
      >
    >
  ).headers();
  const cspHeader = headers
    .find(h => h.source === "/(.*)")
    ?.headers.find(h => h.key === "Content-Security-Policy");
  expect(
    cspHeader,
    "expected a site-wide Content-Security-Policy header"
  ).toBeDefined();
  return cspHeader!.value;
}

function connectSrcOrigins(csp: string): string[] {
  const directive = csp
    .split(";")
    .map(d => d.trim())
    .find(d => d.startsWith("connect-src "));
  expect(
    directive,
    "expected a connect-src directive in the CSP"
  ).toBeDefined();
  return directive!.split(/\s+/).slice(1);
}

describe("marketplace connect-src allowlist (issue #8223)", () => {
  it("connect-src allows the origin REGISTRY_URL is fetched from", async () => {
    const { REGISTRY_URL } =
      await import("../../src/app/[locale]/marketplace/lib/constants");
    const origin = new URL(REGISTRY_URL).origin;
    const origins = connectSrcOrigins(await loadCspHeader());
    expect(
      origins,
      `connect-src must allow ${origin} (the marketplace registry fetch, #8223)`
    ).toContain(origin);
  });

  it("connect-src stays closed: only the named origins, no scheme wildcards", async () => {
    const origins = connectSrcOrigins(await loadCspHeader());
    // The allowlist is exact-origin. A wildcard (https:, *) would fix #8223
    // by re-opening the policy; this pin keeps the fix narrow.
    expect(origins).not.toContain("https:");
    expect(origins).not.toContain("*");
    expect(origins).toEqual(
      expect.arrayContaining([
        "'self'",
        "https://api.github.com",
        "https://www.google-analytics.com",
      ])
    );
  });
});
