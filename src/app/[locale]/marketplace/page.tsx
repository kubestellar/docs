import { fetchMarketplaceRegistry } from "./lib/registry";
import MarketplaceClient from "./MarketplaceClient";

export const revalidate = 300;

export default async function MarketplacePage() {
  const initialRegistry = await fetchMarketplaceRegistry();

  return (
    <MarketplaceClient
      initialData={initialRegistry.data}
      initialError={initialRegistry.error}
      initialOutcome={initialRegistry.outcome}
    />
  );
}
