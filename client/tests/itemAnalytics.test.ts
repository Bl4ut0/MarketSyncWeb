import { describe, expect, it } from 'vitest';
import type { PriceHistoryPoint } from '@marketsync/shared';
import type { EnrichedAuctionRow } from '../src/lib/auctionRows.js';
import type { CraftQuotes, RecipeCatalog } from '../src/lib/craftProfit.js';
import { computeItemAnalytics } from '../src/lib/itemAnalytics.js';
import type { ItemMarketStats } from '../src/lib/marketStats.js';

const HOUR = 3600;
const BASE_TS = 1_800_000_000;

function makeRow(overrides: Partial<EnrichedAuctionRow> = {}): EnrichedAuctionRow {
  return {
    itemKey: '252594',
    itemId: 252594,
    suffixId: 0,
    isPetCage: false,
    minPrice: 18_998,
    maxPrice: 19_999,
    totalQty: 62,
    listings: 62,
    time: BASE_TS + 4 * HOUR,
    name: 'Heavy Scorpid Boots',
    quality: 2,
    category: 'Armor',
    subCategory: 'Mail',
    itemLevel: 56,
    reqLevel: 51,
    icon: 'inv_boots_05',
    iconUrl: 'https://example.com/inv_boots_05.jpg',
    isFallback: false,
    ...overrides,
  };
}

function pt(hour: number, minPrice: number, maxPrice: number, totalQty: number, listings = totalQty): PriceHistoryPoint {
  const ts = BASE_TS + hour * HOUR;
  return {
    timestamp: ts,
    isoDate: new Date(ts * 1000).toISOString(),
    minPrice,
    maxPrice,
    totalQty,
    listings,
  };
}

describe('per-item analytics computation', () => {
  it('computes pricing, throughput, trading fees, cross-market arbitrage, and Forever approximate disenchant', () => {
    const item = makeRow();
    const history: PriceHistoryPoint[] = [
      pt(0, 24_000, 25_000, 70),
      pt(1, 23_500, 24_500, 68),
      pt(2, 23_000, 24_000, 65),
      pt(3, 22_000, 23_000, 64),
      pt(4, 18_998, 19_999, 62),
    ];
    const stats: ItemMarketStats = {
      itemId: 252594,
      typicalPrice: 23_000,
      soldPerDay: 18,
      restockedPerDay: 12,
      listed: 62,
      shelfDays: 62 / 18,
      observations: 22,
      totalScans: 24,
      minPrice24h: 18_998,
      maxPrice24h: 24_000,
    };
    const quotes: CraftQuotes = {
      252594: { price: 18_998, quantity: 62, itemClass: 4, itemLevel: 56, quality: 2, name: 'Heavy Scorpid Boots' },
      16204: { price: 8_000, quantity: 100, name: 'Illusion Dust' },
      16203: { price: 35_000, quantity: 20, name: 'Greater Eternal Essence' },
      14344: { price: 60_000, quantity: 10, name: 'Large Brilliant Shard' },
    };
    const catalog: RecipeCatalog = {
      version: 1,
      flavor: 'forever',
      build: '1.60',
      professions: [{ id: 165, name: 'Leatherworking', recipeCount: 1, unsupportedCount: 0 }],
      recipes: [],
      items: {
        16204: 'Illusion Dust',
        16203: 'Greater Eternal Essence',
        14344: 'Large Brilliant Shard',
      },
      vendorPrices: {},
      sellPrices: { 252594: 11_500 },
    };

    const result = computeItemAnalytics({
      item,
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Horde',
      historyPoints: history,
      stats,
      marketRows: [
        { partitionKey: 'pvp', faction: 'Horde', minPrice: 18_998, totalQty: 62 },
        { partitionKey: 'pvp', faction: 'Alliance', minPrice: 31_999, totalQty: 13 },
        { partitionKey: 'normal', faction: 'Horde', minPrice: 22_949, totalQty: 36 },
      ],
      recipeCatalog: catalog,
      craftQuotes: quotes,
    });

    // Pricing & signal (18998 vs median 23000 = 83% -> Below Normal)
    expect(result.pricing.windowMedian).toBe(23_000);
    expect(result.pricing.windowLow).toBe(18_998);
    expect(result.pricing.windowHigh).toBe(24_000);
    expect(result.pricing.rangePositionPct).toBe(0);
    expect(result.pricing.pctOfMedian).toBe(83);
    expect(result.pricing.spreadCopper).toBe(1_001);
    expect(result.pricing.volatilityPct).not.toBeNull();
    expect(result.signal.kind).toBe('buy');

    // Throughput & liquidity
    expect(result.throughput.source).toBe('hourly');
    expect(result.throughput.soldPerDay).toBe(18);
    expect(result.throughput.restockedPerDay).toBe(12);
    expect(result.throughput.netFlowPerDay).toBe(-6);
    expect(result.throughput.dailyGoldTurnover).toBe(18 * 23_000);
    expect(result.throughput.avgQtyPerListing).toBe(1);
    expect(result.throughput.totalListedValue).toBe(18_998 * 62);
    expect(result.throughput.presencePct).toBe(92);
    expect(result.throughput.presenceLabel).toBe('22 / 24 hourly scans');

    // Trading fees (5% main AH)
    expect(result.trading.ahCutPercent).toBe(5);
    expect(result.trading.netProceedsPerUnit).toBe(Math.floor(18_998 * 0.95));
    expect(result.trading.breakEvenPrice).toBe(Math.ceil(18_998 / 0.95));
    expect(result.trading.resellAtMedianProfit).toBe(Math.floor(23_000 * 0.95) - 18_998);
    expect(result.trading.vendorSellPrice).toBe(11_500);
    expect(result.trading.vendorFlipProfit).toBe(11_500 - 18_998);

    // Disenchant for iLvl 56 Uncommon Armor (Forever approximate notice)
    expect(result.disenchant).not.toBeNull();
    expect(result.disenchant!.isApproximate).toBe(true);
    expect(result.disenchant!.drops).toHaveLength(3);
    expect(result.disenchant!.expectedGross).toBeGreaterThan(0);

    // Cross-market comparison & Neutral AH arbitrage route (PvP Horde -> PvP Alliance)
    expect(result.markets.rows[0]!.isCurrent).toBe(true);
    expect(result.markets.cheapest?.faction).toBe('Horde');
    expect(result.markets.priciest?.faction).toBe('Alliance');
    expect(result.markets.routes).toHaveLength(1);
    expect(result.markets.routes[0]!.profitPerUnit).toBe(Math.floor(31_999 * 0.85) - 18_998);

    // Scan-to-scan deltas
    expect(result.scanObservations).toHaveLength(5);
    expect(result.scanObservations[0]!.priceDeltaCopper).toBeNull();
    expect(result.scanObservations[4]!.priceDeltaCopper).toBe(18_998 - 22_000);
    expect(result.scanObservations[4]!.qtyDelta).toBe(-2);
  });

  it('uses 15% AH cut on Neutral market and falls back to sampled history throughput when hourly stats are absent', () => {
    const item = makeRow({ minPrice: 10_000, maxPrice: 10_000, totalQty: 20, listings: 4 });
    const result = computeItemAnalytics({
      item,
      flavor: 'forever',
      partitionKey: 'pvp',
      faction: 'Neutral',
      historyPoints: [pt(0, 10_000, 10_000, 30, 6), pt(2, 10_000, 10_000, 20, 4)],
    });

    expect(result.trading.ahCutPercent).toBe(15);
    expect(result.trading.netProceedsPerUnit).toBe(8_500);
    expect(result.throughput.source).toBe('sampled');
    expect(result.throughput.soldPerDay).toBe(120);
    expect(result.throughput.avgQtyPerListing).toBe(5);
  });
});
