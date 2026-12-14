// @vitest-environment node
import { describe, it, expect } from "vitest";

/**
 * Pins the legacy-plugin-slug redirect introduced with issue #7961: the
 * fictional plugin-catalog detail pages (`/marketplace/[slug]`, 25
 * hand-written entries with a simulated payment flow) were removed, and
 * every deep link at a slug — for any locale the site serves — must land
 * on the registry-backed marketplace list instead of 404ing.
 *
 * Red-first: without the next.config.ts redirect entries this suite fails
 * (no matching source), so a future refactor that drops them cannot ship.
 */

async function loadRedirects(): Promise<
  Array<{ source: string; destination: string; permanent: boolean }>
> {
  const { default: nextConfigFactory } = await import("../../next.config");
  const config =
    typeof nextConfigFactory === "function"
      ? nextConfigFactory("", {})
      : nextConfigFactory;
  const redirects = await (
    config as Record<string, () => Promise<Array<{ source: string; destination: string; permanent: boolean }>>>
  ).redirects();
  return redirects ?? [];
}

describe("marketplace legacy-slug redirects (issue #7961)", () => {
  it("redirects a locale-prefixed slug deep link to the locale's marketplace list", async () => {
    const redirects = await loadRedirects();
    const match = redirects.find((r) => r.source === "/:locale/marketplace/:slug");
    expect(match, "expected a /:locale/marketplace/:slug redirect entry").toBeDefined();
    expect(match.destination).toBe("/:locale/marketplace");
    expect(match.permanent).toBe(true);
  });

  it("redirects the un-prefixed slug deep link to the marketplace list", async () => {
    const redirects = await loadRedirects();
    const match = redirects.find((r) => r.source === "/marketplace/:slug");
    expect(match, "expected a /marketplace/:slug redirect entry").toBeDefined();
    expect(match.destination).toBe("/marketplace");
    expect(match.permanent).toBe(true);
  });
});
