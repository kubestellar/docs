import { describe, expect, it, vi, afterEach } from "vitest";

import { retryMarketplaceRegistry } from "../app/[locale]/marketplace/actions";
import { REGISTRY_URL } from "../app/[locale]/marketplace/lib/constants";
import {
  REGISTRY_FETCH_TIMEOUT_MS,
  REGISTRY_REVALIDATE_SECONDS,
  REGISTRY_TIMEOUT_MESSAGE,
  fetchMarketplaceRegistry,
} from "../app/[locale]/marketplace/lib/registry";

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

const REGISTRY = {
  version: "9.9",
  updatedAt: "2026-01-01",
  items: [makeItem(), makeItem({ id: "b", name: "Dark Theme", type: "theme" })],
  presets: [makeItem({ id: "c", name: "Pods Preset", type: "card-preset" })],
};

function okResponse(body: unknown) {
  return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
}

describe("fetchMarketplaceRegistry", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fetches the registry server-side with a 300s cache window and timeout signal", async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
      okResponse(REGISTRY)
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMarketplaceRegistry();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      REGISTRY_URL,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        next: { revalidate: REGISTRY_REVALIDATE_SECONDS },
      })
    );
    const fetchInit = fetchMock.mock.calls[0][1] as RequestInit;
    expect(fetchInit.cache).toBeUndefined();
    expect(REGISTRY_REVALIDATE_SECONDS).toBe(300);
    expect(result.outcome).toBe("success");
    expect(result.error).toBeNull();
    expect(result.data?.items.map(item => item.name)).toEqual([
      "Alpha Board",
      "Dark Theme",
      "Pods Preset",
    ]);
  });

  it("tolerates a registry without items/presets arrays", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => okResponse({ version: "1", updatedAt: "" }))
    );

    const result = await fetchMarketplaceRegistry();

    expect(result.outcome).toBe("success");
    expect(result.data?.items).toEqual([]);
  });

  it("returns a bounded error for a non-ok response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({ ok: false, json: () => Promise.resolve({}) })
      )
    );

    const result = await fetchMarketplaceRegistry();

    expect(result).toEqual({
      data: null,
      error: "Failed to fetch marketplace data",
      outcome: "error",
    });
  });

  it("returns an error result for a network failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("boom")))
    );

    const result = await fetchMarketplaceRegistry();

    expect(result).toEqual({ data: null, error: "boom", outcome: "error" });
  });

  it("returns an error result for invalid JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve({
          ok: true,
          json: () => Promise.reject(new Error("Unexpected token <")),
        })
      )
    );

    const result = await fetchMarketplaceRegistry();

    expect(result).toEqual({
      data: null,
      error: "Unexpected token <",
      outcome: "error",
    });
  });

  it("aborts the request after the bounded timeout and returns a timeout result", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const fetchMock = vi.fn(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal = init.signal;
          init.signal.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
          });
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    const resultPromise = fetchMarketplaceRegistry();
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(REGISTRY_FETCH_TIMEOUT_MS);
    const result = await resultPromise;

    expect(signal?.aborted).toBe(true);
    expect(result).toEqual({
      data: null,
      error: REGISTRY_TIMEOUT_MESSAGE,
      outcome: "timeout",
    });
  });

  it("maps TimeoutError rejections to the timeout outcome", async () => {
    const err = Object.assign(new Error("timed out"), {
      name: "TimeoutError",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(err))
    );

    const result = await fetchMarketplaceRegistry();

    expect(result).toEqual({
      data: null,
      error: REGISTRY_TIMEOUT_MESSAGE,
      outcome: "timeout",
    });
  });
});

describe("retryMarketplaceRegistry server action", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("bypasses the Next Data Cache and reuses the shared fetch path", async () => {
    const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
      okResponse(REGISTRY)
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await retryMarketplaceRegistry();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      REGISTRY_URL,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        cache: "no-store",
      })
    );
    const fetchInit = fetchMock.mock.calls[0][1] as RequestInit & {
      next?: unknown;
    };
    expect(fetchInit.next).toBeUndefined();
    expect(result.outcome).toBe("success");
    // Retry uses the shared normalization path (items + presets merged).
    expect(result.data?.items).toHaveLength(3);
  });

  it("returns the bounded error result when the retry fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("boom")))
    );

    const result = await retryMarketplaceRegistry();

    expect(result).toEqual({ data: null, error: "boom", outcome: "error" });
  });

  it("applies the same bounded timeout and timeout result to retries", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: { signal: AbortSignal; cache: string }) =>
          new Promise((_resolve, reject) => {
            expect(init.cache).toBe("no-store");
            signal = init.signal;
            init.signal.addEventListener("abort", () => {
              reject(
                Object.assign(new Error("aborted"), { name: "AbortError" })
              );
            });
          })
      )
    );

    const resultPromise = retryMarketplaceRegistry();
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(REGISTRY_FETCH_TIMEOUT_MS);
    const result = await resultPromise;

    expect(signal?.aborted).toBe(true);
    expect(result).toEqual({
      data: null,
      error: REGISTRY_TIMEOUT_MESSAGE,
      outcome: "timeout",
    });
  });
});
