// @vitest-environment node
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchMarketplaceRegistry: vi.fn(),
}));

vi.mock("../app/[locale]/marketplace/lib/registry", () => ({
  fetchMarketplaceRegistry: mocks.fetchMarketplaceRegistry,
}));

vi.mock("@/components/master-page/PageShell", () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "page-shell" }, children),
}));

vi.mock("../app/[locale]/marketplace/components/MarketplaceCard", () => ({
  MarketplaceCard: ({ item }: { item: { id: string; name: string } }) =>
    React.createElement("article", null, item.name),
}));

vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: vi.fn(),
}));

import MarketplacePage, { revalidate } from "../app/[locale]/marketplace/page";

function makeItem(over: Record<string, unknown> = {}) {
  return {
    id: "a",
    name: "Alpha Board",
    description: "Cluster overview",
    author: "x",
    version: "1.0.0",
    downloadUrl: "https://example.test/a.json",
    tags: ["ops"],
    cardCount: 1,
    type: "dashboard",
    ...over,
  };
}

const NORMALIZED_REGISTRY = {
  version: "9.9",
  updatedAt: "2026-01-01",
  items: [
    makeItem(),
    makeItem({ id: "b", name: "Dark Theme", type: "theme" }),
    makeItem({ id: "c", name: "Pods Preset", type: "card-preset" }),
  ],
  presets: [],
};

function cleanHtml(html: string) {
  return html.replace(/<!-- -->/g, "");
}

describe("MarketplacePage server rendering", () => {
  beforeEach(() => {
    mocks.fetchMarketplaceRegistry.mockReset();
  });

  it("configures the route for 300-second revalidation", () => {
    expect(revalidate).toBe(300);
  });

  it("renders registry entries and live counts into the initial server HTML", async () => {
    mocks.fetchMarketplaceRegistry.mockResolvedValueOnce({
      data: NORMALIZED_REGISTRY,
      error: null,
      outcome: "success",
    });

    const html = cleanHtml(renderToStaticMarkup(await MarketplacePage()));

    expect(mocks.fetchMarketplaceRegistry).toHaveBeenCalledTimes(1);
    expect(html).toContain("Alpha Board");
    expect(html).toContain("Dark Theme");
    expect(html).toContain("Pods Preset");
    expect(html).toContain("3 items available");
    expect(html).toContain("Registry v9.9");
    expect(html).toContain("Showing 3 of 3 items");
    expect(html).toContain(">(3)<");
    expect(html).not.toContain("Loading marketplace...");
    expect(html).not.toContain("Failed to load marketplace");
  });

  it("renders a graceful error state instead of throwing when the upstream fetch fails", async () => {
    mocks.fetchMarketplaceRegistry.mockResolvedValueOnce({
      data: null,
      error: "Failed to fetch marketplace data",
      outcome: "error",
    });

    const html = cleanHtml(renderToStaticMarkup(await MarketplacePage()));

    expect(html).toContain("Failed to load marketplace");
    expect(html).toContain("Failed to fetch marketplace data");
    expect(html).toContain("Retry");
    expect(html).toContain("Browse on GitHub");
    expect(html).not.toContain("Loading marketplace...");
    expect(html).not.toContain("Showing ");
  });
});
