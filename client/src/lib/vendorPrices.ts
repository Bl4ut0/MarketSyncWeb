import { applyVendorHotfixes } from './vendorHotfixes.js';
/**
 * Vendor sell prices for one edition: what an NPC vendor pays for an item, in copper.
 * Built locally with MarketSyncData scripts/build-vendor.js and stored as
 * datasets/<flavor>/vendor.json. Missing file (not built yet) means no prices.
 */
const cache = new Map<string, Promise<Record<number, number> | null>>();

export function loadVendorSellPrices(flavor: string): Promise<Record<number, number> | null> {
  const prior = cache.get(flavor);
  if (prior) return prior;
  const path = encodeURIComponent(`datasets/${flavor}/vendor.json`);
  const request = fetch(`/api/datasets/snapshot?path=${path}`, { signal: AbortSignal.timeout(12000) })
    .then(async (response) => {
      if (!response.ok) return null;
      const value = await response.json() as { sellPrices?: Record<string, number> };
      if (!value?.sellPrices || typeof value.sellPrices !== 'object') return null;
      const prices: Record<number, number> = {};
      for (const [id, copper] of Object.entries(value.sellPrices)) {
        if (Number.isSafeInteger(copper) && copper > 0) prices[Number(id)] = copper;
      }
      return applyVendorHotfixes(flavor, prices);
    })
    .catch(() => {
      cache.delete(flavor);
      return null;
    });
  cache.set(flavor, request);
  return request;
}
