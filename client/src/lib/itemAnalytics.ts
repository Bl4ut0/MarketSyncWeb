import {
  resolveItemMetadata,
  type FactionPartition,
  type FlavorId,
  type PriceHistoryPoint,
} from '@marketsync/shared';
import type { EnrichedAuctionRow } from './auctionRows.js';
import { CRAFT_SALE_FEE, type CraftQuotes, type RecipeCatalog } from './craftProfit.js';
import {
  DISENCHANTABLE_CLASSES,
  disenchantDrops,
  disenchantOutcomes,
  isDisenchantTableApproximate,
} from './disenchant.js';
import {
  marketLabel,
  NEUTRAL_AH_CUT_PERCENT,
  neutralRoutes,
  type ItemMarketRow,
  type NeutralRoute,
} from './itemInsights.js';
import { priceVolatilityPct } from './marketAnalytics.js';
import type { ItemMarketStats } from './marketStats.js';
import {
  BUY_LOW_MAX_PCT_OF_MEDIAN,
  ERRATIC_SPREAD,
  MIN_SIGNAL_NORMAL_PRICE,
  MIN_SIGNAL_OBSERVATIONS,
  profitRange,
  STEADY_SPREAD,
  type OpportunityOutcome,
  type ProfitRange,
} from './moneyMakers.js';

export type ItemSignalKind = 'buy' | 'sell' | 'avoid' | 'steady' | 'insufficient';

export interface ItemSignalSummary {
  kind: ItemSignalKind;
  label: string;
  reason: string;
}

export interface ItemPricingAnalytics {
  minPrice: number;
  maxPrice: number;
  spreadCopper: number;
  spreadPct: number;
  windowMedian: number;
  windowAvg: number;
  windowLow: number;
  windowHigh: number;
  /** 0..100 position of current minPrice within [windowLow, windowHigh]. */
  rangePositionPct: number;
  pctOfMedian: number;
  priceChangePct: number | null;
  priceChangeCopper: number | null;
  volatilityPct: number | null;
  volatilityCv: number;
  stabilityScore: number;
  observations: number;
}

export interface ItemThroughputAnalytics {
  source: 'hourly' | 'sampled' | 'none';
  soldPerDay: number | null;
  restockedPerDay: number | null;
  /** restockedPerDay - soldPerDay; negative means stock is draining faster than restocking. */
  netFlowPerDay: number | null;
  shelfDays: number | null;
  dailyGoldTurnover: number | null;
  dailyNetGoldTurnover: number | null;
  totalListedValue: number;
  avgQtyPerListing: number;
  presencePct: number | null;
  presenceLabel: string | null;
}

export interface ItemTradingAnalytics {
  ahCutPercent: number;
  netProceedsPerUnit: number;
  breakEvenPrice: number;
  resellAtMedianNet: number;
  resellAtMedianProfit: number;
  resellAtMedianRoi: number | null;
  estDailyFlipProfit: number | null;
  vendorSellPrice: number | null;
  vendorFlipProfit: number | null;
}

export interface ItemDisenchantMaterialRow {
  itemId: number;
  name: string;
  chance: number;
  expected: number;
  unitPrice: number | null;
  expectedValue: number;
}

export interface ItemDisenchantOutcomeRow extends OpportunityOutcome {
  name: string;
  unitPrice: number | null;
}

export interface ItemDisenchantAnalysis {
  expectedGross: number;
  expectedNet: number;
  expectedProfit: number;
  roi: number | null;
  pricedMaterials: number;
  totalMaterials: number;
  drops: ItemDisenchantMaterialRow[];
  outcomes: ItemDisenchantOutcomeRow[];
  range?: ProfitRange;
  isApproximate: boolean;
}

export interface ItemCrossMarketRow extends ItemMarketRow {
  label: string;
  isCurrent: boolean;
  diffCopper: number;
  diffPct: number | null;
  listedValue: number;
}

export interface ItemArbitrageRoute extends NeutralRoute {
  roi: number;
}

export interface ItemScanObservation {
  point: PriceHistoryPoint;
  priceDeltaCopper: number | null;
  priceDeltaPct: number | null;
  qtyDelta: number | null;
}

export interface PerItemAnalytics {
  pricing: ItemPricingAnalytics;
  signal: ItemSignalSummary;
  throughput: ItemThroughputAnalytics;
  trading: ItemTradingAnalytics;
  disenchant: ItemDisenchantAnalysis | null;
  markets: {
    rows: ItemCrossMarketRow[];
    routes: ItemArbitrageRoute[];
    cheapest: ItemCrossMarketRow | null;
    priciest: ItemCrossMarketRow | null;
  };
  scanObservations: ItemScanObservation[];
}

export interface ComputeItemAnalyticsInput {
  item: EnrichedAuctionRow;
  flavor: FlavorId;
  partitionKey: string;
  faction: FactionPartition;
  historyPoints: readonly PriceHistoryPoint[];
  stats?: ItemMarketStats | null;
  marketRows?: readonly ItemMarketRow[] | null;
  recipeCatalog?: RecipeCatalog | null;
  craftQuotes?: CraftQuotes | null;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function netAfterCut(gross: number, cutPercent: number): number {
  return Math.floor((gross * (100 - cutPercent)) / 100);
}

function resolveMaterialName(
  itemId: number,
  flavor: FlavorId,
  recipeCatalog?: RecipeCatalog | null,
  craftQuotes?: CraftQuotes | null,
): string {
  return (
    recipeCatalog?.items[itemId] ??
    craftQuotes?.[itemId]?.name ??
    resolveItemMetadata(String(itemId), flavor).name
  );
}

function inferItemClass(
  item: EnrichedAuctionRow,
  craftQuotes?: CraftQuotes | null,
): number | undefined {
  const quoteClass = craftQuotes?.[item.itemId]?.itemClass;
  if (quoteClass !== undefined) return quoteClass;
  if (item.category === 'Weapon') return 2;
  if (item.category === 'Armor') return 4;
  return undefined;
}

function computeSampledThroughput(points: readonly PriceHistoryPoint[]): {
  soldPerDay: number | null;
  restockedPerDay: number | null;
} {
  if (points.length < 2) return { soldPerDay: null, restockedPerDay: null };
  const ordered = [...points].sort((a, b) => a.timestamp - b.timestamp);
  let drops = 0;
  let restocks = 0;
  let totalHours = 0;
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1]!;
    const curr = ordered[i]!;
    const hours = (curr.timestamp - prev.timestamp) / 3600;
    if (hours <= 0 || hours > 6) continue;
    drops += Math.max(0, prev.totalQty - curr.totalQty);
    restocks += Math.max(0, curr.totalQty - prev.totalQty);
    totalHours += hours;
  }
  if (totalHours < 1) return { soldPerDay: null, restockedPerDay: null };
  return {
    soldPerDay: (drops * 24) / totalHours,
    restockedPerDay: (restocks * 24) / totalHours,
  };
}

export function computeItemAnalytics(input: ComputeItemAnalyticsInput): PerItemAnalytics {
  const {
    item,
    flavor,
    partitionKey,
    faction,
    historyPoints,
    stats,
    marketRows,
    recipeCatalog,
    craftQuotes,
  } = input;

  const ahCutPercent = faction === 'Neutral' ? NEUTRAL_AH_CUT_PERCENT : CRAFT_SALE_FEE;
  const orderedHistory = [...historyPoints]
    .filter((p) => Number.isFinite(p.timestamp) && p.minPrice > 0)
    .sort((a, b) => a.timestamp - b.timestamp);

  const prices = orderedHistory.length > 0
    ? orderedHistory.map((p) => p.minPrice)
    : [item.minPrice];

  const observations = prices.length;
  const windowMedian = Math.max(
    1,
    orderedHistory.length >= 2
      ? medianOf(prices)
      : (stats?.typicalPrice ?? item.minPrice),
  );
  const windowAvg = Math.round(prices.reduce((sum, p) => sum + p, 0) / observations);
  const windowLow = Math.min(...prices, item.minPrice);
  const windowHigh = Math.max(...prices, item.minPrice);
  const rangeSpan = windowHigh - windowLow;
  const rangePositionPct = rangeSpan > 0
    ? Math.max(0, Math.min(100, Math.round(((item.minPrice - windowLow) / rangeSpan) * 100)))
    : 50;

  const pctOfMedian = windowMedian > 0 ? Math.round((item.minPrice / windowMedian) * 100) : 100;
  const firstPoint = orderedHistory[0];
  const latestPoint = orderedHistory[orderedHistory.length - 1];
  const priceChangeCopper =
    orderedHistory.length >= 2 && firstPoint && latestPoint
      ? latestPoint.minPrice - firstPoint.minPrice
      : null;
  const priceChangePct =
    orderedHistory.length >= 2 && firstPoint && latestPoint && firstPoint.minPrice > 0
      ? Math.round(((latestPoint.minPrice - firstPoint.minPrice) / firstPoint.minPrice) * 1000) / 10
      : null;

  const volatilityPct = priceVolatilityPct(prices);
  let variance = 0;
  if (observations > 1 && windowAvg > 0) {
    for (const p of prices) {
      const diff = p - windowAvg;
      variance += diff * diff;
    }
    variance /= observations;
  }
  const volatilityCv = windowAvg > 0 ? Math.round((Math.sqrt(variance) / windowAvg) * 1000) / 1000 : 0;
  const presenceRatio = stats && stats.totalScans > 0
    ? Math.min(1, stats.observations / stats.totalScans)
    : 1;
  const stabilityScore = Math.round(
    Math.max(
      0,
      Math.min(100, (1 - Math.min(1, volatilityCv * 2.2)) * 75 + presenceRatio * 25),
    ),
  );

  const spreadCopper = Math.max(0, item.maxPrice - item.minPrice);
  const spreadPct = item.minPrice > 0
    ? Math.round((spreadCopper / item.minPrice) * 1000) / 10
    : 0;

  const pricing: ItemPricingAnalytics = {
    minPrice: item.minPrice,
    maxPrice: item.maxPrice,
    spreadCopper,
    spreadPct,
    windowMedian,
    windowAvg,
    windowLow,
    windowHigh,
    rangePositionPct,
    pctOfMedian,
    priceChangePct,
    priceChangeCopper,
    volatilityPct,
    volatilityCv,
    stabilityScore,
    observations,
  };

  let signal: ItemSignalSummary;
  if (observations < MIN_SIGNAL_OBSERVATIONS || windowMedian < MIN_SIGNAL_NORMAL_PRICE) {
    signal = {
      kind: 'insufficient',
      label: 'Monitoring',
      reason: observations < MIN_SIGNAL_OBSERVATIONS
        ? `Need at least ${MIN_SIGNAL_OBSERVATIONS} observations to classify price trend.`
        : 'Low-copper item; small copper changes cause wide percentage swings.',
    };
  } else if (volatilityCv >= ERRATIC_SPREAD) {
    signal = {
      kind: 'avoid',
      label: 'High Volatility',
      reason: 'Prices swing widely across recent scans; no dependable baseline price.',
    };
  } else if (pctOfMedian <= BUY_LOW_MAX_PCT_OF_MEDIAN && volatilityCv < STEADY_SPREAD) {
    signal = {
      kind: 'buy',
      label: 'Below Normal',
      reason: `Listed at ${pctOfMedian}% of window median on a normally steady market.`,
    };
  } else if (pctOfMedian >= 120 && (priceChangePct ?? 0) >= 10) {
    signal = {
      kind: 'sell',
      label: 'Above Normal',
      reason: `Trending up (${pctOfMedian}% of window median); favorable seller pricing.`,
    };
  } else {
    signal = {
      kind: 'steady',
      label: 'Fair Market',
      reason: `Trading near its normal median (${pctOfMedian}% of window median).`,
    };
  }

  let throughputSource: ItemThroughputAnalytics['source'] = 'none';
  let soldPerDay: number | null = null;
  let restockedPerDay: number | null = null;
  if (stats && stats.soldPerDay !== null) {
    throughputSource = 'hourly';
    soldPerDay = stats.soldPerDay;
    restockedPerDay = stats.restockedPerDay;
  } else {
    const fallback = computeSampledThroughput(orderedHistory);
    if (fallback.soldPerDay !== null) {
      throughputSource = 'sampled';
      soldPerDay = fallback.soldPerDay;
      restockedPerDay = fallback.restockedPerDay;
    }
  }

  const netFlowPerDay =
    soldPerDay !== null && restockedPerDay !== null
      ? restockedPerDay - soldPerDay
      : null;
  const shelfDays = soldPerDay !== null && soldPerDay > 0 ? item.totalQty / soldPerDay : null;
  const referencePrice = stats?.typicalPrice ?? windowMedian;
  const dailyGoldTurnover =
    soldPerDay !== null && referencePrice > 0
      ? Math.round(soldPerDay * referencePrice)
      : null;
  const dailyNetGoldTurnover =
    soldPerDay !== null && referencePrice > 0
      ? Math.round(soldPerDay * netAfterCut(referencePrice, ahCutPercent))
      : null;

  const presencePct = stats && stats.totalScans > 0
    ? Math.round((stats.observations / stats.totalScans) * 100)
    : null;
  const presenceLabel = stats && stats.totalScans > 0
    ? `${stats.observations} / ${stats.totalScans} hourly scans`
    : null;

  const throughput: ItemThroughputAnalytics = {
    source: throughputSource,
    soldPerDay,
    restockedPerDay,
    netFlowPerDay,
    shelfDays,
    dailyGoldTurnover,
    dailyNetGoldTurnover,
    totalListedValue: item.minPrice * item.totalQty,
    avgQtyPerListing: item.listings > 0 ? Math.round((item.totalQty / item.listings) * 10) / 10 : item.totalQty,
    presencePct,
    presenceLabel,
  };

  const netProceedsPerUnit = netAfterCut(item.minPrice, ahCutPercent);
  const breakEvenPrice = item.minPrice > 0
    ? Math.ceil(item.minPrice / ((100 - ahCutPercent) / 100))
    : 0;
  const resellAtMedianNet = netAfterCut(windowMedian, ahCutPercent);
  const resellAtMedianProfit = resellAtMedianNet - item.minPrice;
  const resellAtMedianRoi = item.minPrice > 0
    ? Math.round((resellAtMedianProfit / item.minPrice) * 1000) / 10
    : null;
  const estDailyFlipProfit =
    resellAtMedianProfit > 0 && soldPerDay !== null && soldPerDay > 0
      ? Math.round(resellAtMedianProfit * soldPerDay)
      : null;
  const vendorSellPrice = recipeCatalog?.sellPrices?.[item.itemId] ?? null;
  const vendorFlipProfit = vendorSellPrice !== null ? vendorSellPrice - item.minPrice : null;

  const trading: ItemTradingAnalytics = {
    ahCutPercent,
    netProceedsPerUnit,
    breakEvenPrice,
    resellAtMedianNet,
    resellAtMedianProfit,
    resellAtMedianRoi,
    estDailyFlipProfit,
    vendorSellPrice,
    vendorFlipProfit,
  };

  let disenchant: ItemDisenchantAnalysis | null = null;
  const itemClass = inferItemClass(item, craftQuotes);
  if (itemClass !== undefined && DISENCHANTABLE_CLASSES.has(itemClass) && !item.isPetCage) {
    const rawDrops = disenchantDrops(flavor, itemClass, item.quality, item.itemLevel);
    if (rawDrops.length > 0) {
      let expectedGross = 0;
      let pricedMaterials = 0;
      const drops: ItemDisenchantMaterialRow[] = rawDrops.map((drop) => {
        const unitPrice = craftQuotes?.[drop.itemId]?.price ?? null;
        const expectedValue = unitPrice !== null ? Math.round(drop.expected * unitPrice) : 0;
        if (unitPrice !== null) {
          expectedGross += drop.expected * unitPrice;
          pricedMaterials += 1;
        }
        return {
          itemId: drop.itemId,
          name: resolveMaterialName(drop.itemId, flavor, recipeCatalog, craftQuotes),
          chance: drop.chance,
          expected: drop.expected,
          unitPrice,
          expectedValue,
        };
      });

      const roundedGross = Math.round(expectedGross);
      const expectedNet = netAfterCut(roundedGross, CRAFT_SALE_FEE);
      const expectedProfit = expectedNet - item.minPrice;
      const outcomes: ItemDisenchantOutcomeRow[] = disenchantOutcomes(
        flavor,
        itemClass,
        item.quality,
        item.itemLevel,
      ).map((o) => {
        const unitPrice = craftQuotes?.[o.itemId]?.price ?? null;
        const gross = unitPrice !== null ? o.quantity * unitPrice : 0;
        return {
          ...o,
          name: resolveMaterialName(o.itemId, flavor, recipeCatalog, craftQuotes),
          unitPrice,
          profit: netAfterCut(gross, CRAFT_SALE_FEE) - item.minPrice,
        };
      });

      disenchant = {
        expectedGross: roundedGross,
        expectedNet,
        expectedProfit,
        roi: item.minPrice > 0 ? Math.round((expectedProfit / item.minPrice) * 1000) / 10 : null,
        pricedMaterials,
        totalMaterials: drops.length,
        drops,
        outcomes,
        range: pricedMaterials > 0 ? profitRange(outcomes) : undefined,
        isApproximate: isDisenchantTableApproximate(flavor),
      };
    }
  }

  const enrichedMarkets: ItemCrossMarketRow[] = (marketRows ?? [])
    .map((row) => {
      const diffCopper = row.minPrice - item.minPrice;
      const diffPct = item.minPrice > 0
        ? Math.round((diffCopper / item.minPrice) * 1000) / 10
        : null;
      return {
        ...row,
        label: marketLabel(row.partitionKey, row.faction),
        isCurrent: row.partitionKey === partitionKey && row.faction === faction,
        diffCopper,
        diffPct,
        listedValue: row.minPrice * row.totalQty,
      };
    })
    .sort((a, b) => a.minPrice - b.minPrice);

  const routes: ItemArbitrageRoute[] = (marketRows ? neutralRoutes([...marketRows], flavor) : [])
    .map((route) => ({
      ...route,
      roi: route.buyPrice > 0 ? Math.round((route.profitPerUnit / route.buyPrice) * 1000) / 10 : 0,
    }));

  const scanObservations: ItemScanObservation[] = orderedHistory.map((point, index) => {
    const prev = index > 0 ? orderedHistory[index - 1] : undefined;
    const priceDeltaCopper = prev ? point.minPrice - prev.minPrice : null;
    const priceDeltaPct =
      prev && prev.minPrice > 0
        ? Math.round(((point.minPrice - prev.minPrice) / prev.minPrice) * 1000) / 10
        : null;
    const qtyDelta = prev ? point.totalQty - prev.totalQty : null;
    return { point, priceDeltaCopper, priceDeltaPct, qtyDelta };
  });

  return {
    pricing,
    signal,
    throughput,
    trading,
    disenchant,
    markets: {
      rows: enrichedMarkets,
      routes,
      cheapest: enrichedMarkets[0] ?? null,
      priciest: enrichedMarkets.length > 0 ? enrichedMarkets[enrichedMarkets.length - 1]! : null,
    },
    scanObservations,
  };
}
