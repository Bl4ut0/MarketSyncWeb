import type { DatasetBlockMeta } from '@marketsync/shared';
import { fmt, t } from '../i18n/index.js';
import { formatInt } from '../i18n/format.js';
import type { MarketObservations } from './marketAnalytics.js';

/**
 * Per-item market statistics from consecutive hourly snapshots of one market:
 * how fast an item sells and what it usually costs. Used for profit a day and
 * shelf time (Craft, Money Makers) and the typical sale price.
 *
 * Sales are estimated the way any scan-based tool must: units that disappear
 * between two consecutive scans are counted as sold. Cancelled or expired
 * auctions look like sales and relisting between scans hides some, so the
 * figure is a guide, not a count of completed sales.
 */
export interface ItemMarketStats {
  itemId: number;
  /** Median of the lowest listing across the scans; null without any listing. */
  typicalPrice: number | null;
  /** Estimated units sold per day; null with less than an hour of paired scans. */
  soldPerDay: number | null;
  /** Estimated units added/restocked per day across consecutive scans. */
  restockedPerDay: number | null;
  /** Units listed in the newest scan that has the item. */
  listed: number;
  /** Days until the current listings would sell at that rate. */
  shelfDays: number | null;
  /** Scans that listed the item. */
  observations: number;
  /** Total consecutive scans inspected in this 24h window. */
  totalScans: number;
  /** Lowest unit price seen across the 24h scan window. */
  minPrice24h: number | null;
  /** Highest lowest-unit-price seen across the 24h scan window. */
  maxPrice24h: number | null;
  /** Lowest unit price in each of those scans, oldest first; draws the 24h trend. */
  trend: number[];
}

export type MarketStats = Record<number, ItemMarketStats>;

/** Hours of consecutive snapshots used for the statistics. */
export const MARKET_STATS_HOURS = 24;

/** Recipes whose sale price rests on this few listed units are flagged as unconfirmed. */
export const THIN_LISTING_UNITS = 3;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

/** Lowest price and total units per item id in one scan (variants and suffixes folded together). */
function byItem(sample: MarketObservations): Map<number, [price: number, qty: number]> {
  const out = new Map<number, [number, number]>();
  for (const [key, [price, qty]] of Object.entries(sample.exact)) {
    const itemId = Number.parseInt(key, 10);
    if (!Number.isFinite(itemId)) continue;
    const row = out.get(itemId);
    if (!row) out.set(itemId, [price > 0 ? price : Infinity, qty]);
    else {
      if (price > 0) row[0] = Math.min(row[0], price);
      row[1] += qty;
    }
  }
  return out;
}

export function computeMarketStats(samples: Iterable<MarketObservations>): MarketStats {
  const unique = new Map<number, MarketObservations>();
  for (const sample of samples) if (!unique.has(sample.timestamp)) unique.set(sample.timestamp, sample);
  const ordered = [...unique.values()].sort((a, b) => a.timestamp - b.timestamp);
  const scans = ordered.map((sample) => ({ timestamp: sample.timestamp, items: byItem(sample) }));

  const ids = new Set<number>();
  for (const scan of scans) for (const id of scan.items.keys()) ids.add(id);

  const stats: MarketStats = {};
  const totalScans = scans.length;
  for (const itemId of ids) {
    const prices: number[] = [];
    let drops = 0;
    let restocks = 0;
    let pairedHours = 0;
    let listed = 0;
    let previous: { timestamp: number; qty: number } | undefined;
    for (const scan of scans) {
      const row = scan.items.get(itemId);
      if (!row) {
        // A scan without the item ends the pair: it may have sold out or been missed.
        previous = undefined;
        continue;
      }
      const [price, qty] = row;
      if (Number.isFinite(price)) prices.push(price);
      listed = qty;
      if (previous) {
        drops += Math.max(0, previous.qty - qty);
        restocks += Math.max(0, qty - previous.qty);
        pairedHours += (scan.timestamp - previous.timestamp) / 3600;
      }
      previous = { timestamp: scan.timestamp, qty };
    }
    const soldPerDay = pairedHours >= 1 ? (drops * 24) / pairedHours : null;
    const restockedPerDay = pairedHours >= 1 ? (restocks * 24) / pairedHours : null;
    stats[itemId] = {
      itemId,
      typicalPrice: median(prices),
      soldPerDay,
      restockedPerDay,
      listed,
      shelfDays: soldPerDay && soldPerDay > 0 ? listed / soldPerDay : null,
      observations: prices.length,
      totalScans,
      minPrice24h: prices.length > 0 ? Math.min(...prices) : null,
      maxPrice24h: prices.length > 0 ? Math.max(...prices) : null,
      trend: prices,
    };
  }
  return stats;
}

/**
 * The newest scan of each hour from `anchor` back over `hours`, newest first,
 * without the sampling that history charts use: sales need consecutive scans.
 */
export function selectRecentBlocks(
  blocks: readonly DatasetBlockMeta[],
  anchor: DatasetBlockMeta,
  hours = MARKET_STATS_HOURS,
): DatasetBlockMeta[] {
  const earliest = anchor.timestamp - hours * 3600;
  const byHour = new Map<string, DatasetBlockMeta>([[`${anchor.date}/${anchor.hour}`, anchor]]);
  for (const block of blocks) {
    if (block.flavor !== anchor.flavor || block.simulated !== anchor.simulated) continue;
    if (block.timestamp < earliest || block.timestamp > anchor.timestamp) continue;
    const hour = `${block.date}/${block.hour}`;
    const existing = byHour.get(hour);
    if (!existing || (existing !== anchor && existing.isLegacyPath && !block.isLegacyPath)) byHour.set(hour, block);
  }
  return [...byHour.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, hours + 1);
}

/** "under a day", "about 2 days", "about 3 weeks" */
export function describeShelfTime(days: number | null): string | null {
  if (days === null || !Number.isFinite(days)) return null;
  if (days < 1) return t('STATS_SHELF_LESS_DAY');
  const rounded = Math.round(days);
  if (rounded < 14) return fmt('STATS_SHELF_DAYS', { count: rounded });
  return fmt('STATS_SHELF_WEEKS', { count: Math.round(days / 7) });
}

/** "~200 sold/day", "<1 sold/day", "none sold" */
export function describeSales(soldPerDay: number | null): string | null {
  if (soldPerDay === null) return null;
  if (soldPerDay === 0) return '0';
  if (soldPerDay < 1) return '<1';
  return fmt('STATS_SOLD_PER_DAY', { count: formatInt(Math.round(soldPerDay)) });
}
