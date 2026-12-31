import { REGISTRY_URL } from "./constants";
import type { RegistryData, RegistryLoadResult } from "./types";

/**
 * The registry is fetched on the server for the marketplace's initial HTML.
 * Keep the data cache fresh for 5 minutes; item downloads and clipboard
 * actions remain client-side in the interactive marketplace UI.
 */
export const REGISTRY_REVALIDATE_SECONDS = 300;
export const REGISTRY_FETCH_TIMEOUT_MS = 10_000;

export const REGISTRY_TIMEOUT_MESSAGE =
  "Request timed out. The marketplace registry may be temporarily unavailable.";

export interface FetchMarketplaceRegistryOptions {
  /**
   * Explicit retries must bypass Next's Data Cache so they make a fresh
   * upstream request instead of replaying a cached response.
   */
  bypassCache?: boolean;
}

function normalizeRegistry(d: RegistryData): RegistryData {
  const allItems = [...(d.items || []), ...(d.presets || [])];
  return { ...d, items: allItems };
}

export async function fetchMarketplaceRegistry({
  bypassCache = false,
}: FetchMarketplaceRegistryOptions = {}): Promise<RegistryLoadResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REGISTRY_FETCH_TIMEOUT_MS);
  const cacheOptions = bypassCache
    ? { cache: "no-store" as const }
    : { next: { revalidate: REGISTRY_REVALIDATE_SECONDS } };

  try {
    const res = await fetch(REGISTRY_URL, {
      signal: controller.signal,
      ...cacheOptions,
    });
    if (!res.ok) {
      return {
        data: null,
        error: "Failed to fetch marketplace data",
        outcome: "error",
      };
    }

    const d = (await res.json()) as RegistryData;
    return {
      data: normalizeRegistry(d),
      error: null,
      outcome: "success",
    };
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e));
    const isTimeout =
      err.name === "AbortError" ||
      err.name === "TimeoutError" ||
      controller.signal.aborted;
    return {
      data: null,
      error: isTimeout ? REGISTRY_TIMEOUT_MESSAGE : err.message,
      outcome: isTimeout ? "timeout" : "error",
    };
  } finally {
    clearTimeout(timer);
  }
}
