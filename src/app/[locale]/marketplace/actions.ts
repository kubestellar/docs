"use server";

import { fetchMarketplaceRegistry } from "./lib/registry";
import type { RegistryLoadResult } from "./lib/types";

export async function retryMarketplaceRegistry(): Promise<RegistryLoadResult> {
  return fetchMarketplaceRegistry({ bypassCache: true });
}
