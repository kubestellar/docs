// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  render,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";

import MarketplaceClient from "../app/[locale]/marketplace/MarketplaceClient";

/**
 * Coverage for src/app/[locale]/marketplace/MarketplaceClient.tsx.
 * The server page fetches and normalizes the registry; these tests cover the
 * interactive client view, initial states, retry server action, and analytics.
 */

const mocks = vi.hoisted(() => ({
  gtagEvent: vi.fn(),
  retryMarketplaceRegistry: vi.fn(),
}));

vi.mock("@/components/master-page/PageShell", () => ({
  default: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "page-shell" }, children),
}));

vi.mock("../app/[locale]/marketplace/components/MarketplaceCard", () => ({
  MarketplaceCard: ({ item }: { item: { id: string; name: string } }) =>
    React.createElement("div", { "data-testid": "card" }, item.name),
}));

vi.mock("@/components/GoogleAnalytics", () => ({
  gtagEvent: (...args: unknown[]) => mocks.gtagEvent(...args),
}));

vi.mock("../app/[locale]/marketplace/actions", () => ({
  retryMarketplaceRegistry: (...args: unknown[]) =>
    mocks.retryMarketplaceRegistry(...args),
}));

function makeItem(over: Record<string, unknown> = {}) {
  return {
    id: "a",
    name: "Alpha Board",
    description: "Cluster overview",
    author: "x",
    version: "1.0.0",
    downloadUrl: "https://example.test/a.json",
    tags: ["ops", "gpu"],
    cardCount: 1,
    type: "dashboard",
    ...over,
  };
}

const REGISTRY = {
  version: "9.9",
  updatedAt: "2026-01-01",
  items: [
    makeItem(),
    makeItem({
      id: "b",
      name: "Dark Theme",
      description: "Night mode",
      tags: ["ui"],
      type: "theme",
    }),
  ],
  presets: [
    makeItem({
      id: "c",
      name: "Pods Preset",
      description: "Pod cards",
      tags: ["ops"],
      type: "card-preset",
    }),
  ],
};

const NORMALIZED_REGISTRY = {
  ...REGISTRY,
  items: [...REGISTRY.items, ...REGISTRY.presets],
};

const SUCCESS_PROPS = {
  initialData: NORMALIZED_REGISTRY,
  initialError: null,
  initialOutcome: "success" as const,
};

const ERROR_PROPS = {
  initialData: null,
  initialError: "boom",
  initialOutcome: "error" as const,
};

const TIMEOUT_MESSAGE =
  "Request timed out. The marketplace registry may be temporarily unavailable.";

describe("MarketplaceClient", () => {
  beforeEach(() => {
    mocks.gtagEvent.mockClear();
    mocks.retryMarketplaceRegistry.mockReset();
    mocks.retryMarketplaceRegistry.mockResolvedValue({
      data: NORMALIZED_REGISTRY,
      error: null,
      outcome: "success",
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("renders the server-provided registry without a loading state", () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    expect(screen.queryByText("Loading marketplace...")).toBeNull();
    expect(screen.getAllByTestId("card")).toHaveLength(3);
    expect(screen.getByText(/3 items available/)).toBeTruthy();
    expect(screen.getByText(/Registry v9\.9/)).toBeTruthy();
    expect(screen.getByText("Showing 3 of 3 items")).toBeTruthy();
  });

  it("renders category counts for all, dashboard, card-preset and theme", () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    expect(screen.getByText("(3)")).toBeTruthy();
    expect(screen.getAllByText("(1)")).toHaveLength(3);
  });

  it("does not fetch the registry from the browser", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders the empty state for a normalized empty registry", () => {
    render(
      <MarketplaceClient
        initialData={{ version: "1", updatedAt: "", items: [] }}
        initialError={null}
        initialOutcome="success"
      />
    );
    expect(screen.getByText("No items match your filters.")).toBeTruthy();
    expect(screen.getByText(/0 items available/)).toBeTruthy();
  });

  it("renders an initial server error and retries successfully", async () => {
    render(<MarketplaceClient {...ERROR_PROPS} />);
    expect(screen.getByText("Failed to load marketplace")).toBeTruthy();
    expect(screen.getByText("boom")).toBeTruthy();

    fireEvent.click(screen.getByText("Retry"));

    await waitFor(() => expect(screen.getAllByTestId("card")).toHaveLength(3));
    expect(mocks.retryMarketplaceRegistry).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Failed to load marketplace")).toBeNull();
  });

  it("shows the loading state while a retry is pending", async () => {
    let resolveRetry:
      | ((value: {
          data: typeof NORMALIZED_REGISTRY;
          error: null;
          outcome: "success";
        }) => void)
      | undefined;
    mocks.retryMarketplaceRegistry.mockReturnValueOnce(
      new Promise(resolve => {
        resolveRetry = resolve;
      })
    );

    render(<MarketplaceClient {...ERROR_PROPS} />);
    fireEvent.click(screen.getByText("Retry"));

    expect(screen.getByText("Loading marketplace...")).toBeTruthy();
    expect(screen.queryByText("Failed to load marketplace")).toBeNull();

    resolveRetry?.({
      data: NORMALIZED_REGISTRY,
      error: null,
      outcome: "success",
    });
    await waitFor(() => expect(screen.getAllByTestId("card")).toHaveLength(3));
  });

  it("shows the error again when the retry fails", async () => {
    mocks.retryMarketplaceRegistry.mockResolvedValueOnce({
      data: null,
      error: "boom",
      outcome: "error",
    });
    render(<MarketplaceClient {...ERROR_PROPS} />);
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() =>
      expect(mocks.gtagEvent).toHaveBeenLastCalledWith(
        "marketplace_registry_load",
        { outcome: "error", retry: true }
      )
    );
    expect(screen.getByText("boom")).toBeTruthy();
  });

  it("shows a timeout error returned by the initial server load", () => {
    render(
      <MarketplaceClient
        initialData={null}
        initialError={TIMEOUT_MESSAGE}
        initialOutcome="timeout"
      />
    );
    expect(screen.getByText(TIMEOUT_MESSAGE)).toBeTruthy();
    expect(mocks.gtagEvent).toHaveBeenCalledWith("marketplace_registry_load", {
      outcome: "timeout",
    });
  });

  it("filters by search over name, description and tags", () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    const input = screen.getByPlaceholderText(
      "Search dashboards, presets, themes..."
    );
    fireEvent.change(input, { target: { value: "night" } });
    expect(screen.getAllByTestId("card")).toHaveLength(1);
    expect(screen.getByText(/matching "night"/)).toBeTruthy();
    fireEvent.change(input, { target: { value: "GPU" } });
    expect(screen.getByText("Alpha Board")).toBeTruthy();
    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getByText("No items match your filters.")).toBeTruthy();
  });

  it("filters by type", () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    fireEvent.click(screen.getByText("Themes"));
    expect(screen.getAllByTestId("card")).toHaveLength(1);
    expect(screen.getByText("Dark Theme")).toBeTruthy();
    fireEvent.click(screen.getByText("All"));
    expect(screen.getAllByTestId("card")).toHaveLength(3);
  });

  it("filters by tag via dropdown, then resets with All Tags", () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    fireEvent.click(screen.getByText("Tag"));
    expect(screen.getByText("All Tags")).toBeTruthy();
    fireEvent.click(screen.getByText("ops"));
    expect(screen.getAllByTestId("card")).toHaveLength(2);
    expect(screen.queryByText("All Tags")).toBeNull();

    fireEvent.click(screen.getByText("ops"));
    fireEvent.click(screen.getByText("All Tags"));
    expect(screen.getAllByTestId("card")).toHaveLength(3);
  });

  it("closes tag dropdown on outside mousedown", () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    fireEvent.click(screen.getByText("Tag"));
    expect(screen.getByText("All Tags")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByText("All Tags")).toBeNull();
  });

  it("renders contribute links to the GitHub registry", () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    expect(
      screen.getByText("View on GitHub").closest("a")?.getAttribute("href")
    ).toBe("https://github.com/kubestellar/console-marketplace");
  });

  it("fires marketplace_registry_load once with outcome=success for an initial success", async () => {
    render(<MarketplaceClient {...SUCCESS_PROPS} />);
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(1));
    expect(mocks.gtagEvent).toHaveBeenCalledWith("marketplace_registry_load", {
      outcome: "success",
    });
  });

  it("fires marketplace_registry_load with outcome=error for an initial failure", async () => {
    render(<MarketplaceClient {...ERROR_PROPS} />);
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(1));
    expect(mocks.gtagEvent).toHaveBeenCalledWith("marketplace_registry_load", {
      outcome: "error",
    });
  });

  it("fires marketplace_registry_load with outcome=timeout for an initial timeout", async () => {
    render(
      <MarketplaceClient
        initialData={null}
        initialError={TIMEOUT_MESSAGE}
        initialOutcome="timeout"
      />
    );
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(1));
    expect(mocks.gtagEvent).toHaveBeenCalledWith("marketplace_registry_load", {
      outcome: "timeout",
    });
  });

  it("fires marketplace_registry_load with retry=true on both retry endings", async () => {
    render(<MarketplaceClient {...ERROR_PROPS} />);
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(screen.getAllByTestId("card")).toHaveLength(3));
    expect(mocks.gtagEvent).toHaveBeenCalledTimes(2);
    expect(mocks.gtagEvent).toHaveBeenNthCalledWith(
      2,
      "marketplace_registry_load",
      { outcome: "success", retry: true }
    );
  });

  it("fires marketplace_registry_load with outcome=error and retry=true when the retry fails", async () => {
    mocks.retryMarketplaceRegistry.mockResolvedValueOnce({
      data: null,
      error: "boom",
      outcome: "error",
    });
    render(<MarketplaceClient {...ERROR_PROPS} />);
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(2));
    expect(mocks.gtagEvent).toHaveBeenNthCalledWith(
      2,
      "marketplace_registry_load",
      { outcome: "error", retry: true }
    );
  });

  it("fires marketplace_registry_load with outcome=timeout and retry=true when the retry times out", async () => {
    mocks.retryMarketplaceRegistry.mockResolvedValueOnce({
      data: null,
      error: TIMEOUT_MESSAGE,
      outcome: "timeout",
    });
    render(<MarketplaceClient {...ERROR_PROPS} />);
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(2));
    expect(mocks.gtagEvent).toHaveBeenNthCalledWith(
      2,
      "marketplace_registry_load",
      { outcome: "timeout", retry: true }
    );
  });

  it("never leaks error text or the registry URL into the event payload", async () => {
    render(
      <MarketplaceClient
        initialData={null}
        initialError="boom https://raw.githubusercontent.com/x/registry.json"
        initialOutcome="error"
      />
    );
    await waitFor(() => expect(mocks.gtagEvent).toHaveBeenCalledTimes(1));
    const [eventName, payload] = mocks.gtagEvent.mock.calls[0];
    expect(eventName).toBe("marketplace_registry_load");
    expect(Object.keys(payload as Record<string, unknown>)).toEqual([
      "outcome",
    ]);
    expect(JSON.stringify(payload)).not.toContain("boom");
    expect(JSON.stringify(payload)).not.toContain("raw.githubusercontent.com");
  });
});
