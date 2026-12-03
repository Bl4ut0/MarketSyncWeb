import { describe, expect, it } from 'vitest';
import type { DatasetBlockMeta } from '@marketsync/shared';
import {
  computeMarketStats, describeSales, describeShelfTime, selectRecentBlocks,
} from '../src/lib/marketStats.js';
import type { MarketObservations } from '../src/lib/marketAnalytics.js';

const HOUR = 3600;
const scan = (hour: number, exact: Record<string, [number, number]>): MarketObservations => ({
  timestamp: 1_800_000_000 + hour * HOUR, exact, grouped: {},
});

describe('market stats', () => {
  it('counts units that disappear between consecutive scans as sold', () => {
    const stats = computeMarketStats([
      scan(0, { 100: [500, 100] }),
      scan(1, { 100: [520, 80] }), // 20 gone
      scan(2, { 100: [510, 90] }), // relisted: nothing counted
      scan(3, { 100: [530, 70] }), // 20 gone
    ]);
    // 40 units over 3 paired hours: 320 a day; 10 restocked over 3 paired hours: 80 a day.
    expect(stats[100]).toMatchObject({
      soldPerDay: 320,
      restockedPerDay: 80,
      listed: 70,
      observations: 4,
      totalScans: 4,
      typicalPrice: 515,
      minPrice24h: 500,
      maxPrice24h: 530,
    });
    expect(stats[100]!.shelfDays).toBeCloseTo(70 / 320, 6);
  });

  it('folds variants of one item and breaks pairs across a missing scan', () => {
    const stats = computeMarketStats([
      scan(0, { '200': [100, 5], '200:-12': [90, 5] }),
      scan(1, { '200': [100, 4], '200:-12': [95, 5] }), // 1 gone
      scan(2, {}), // missing: no pair to 3
      scan(3, { '200': [100, 1] }),
    ]);
    // Lowest prices 90, 95, 100: typical 95. One unit gone in one paired hour.
    expect(stats[200]).toMatchObject({ listed: 1, soldPerDay: 24, typicalPrice: 95 });
  });

  it('reports no sales rate without at least an hour of paired scans', () => {
    const stats = computeMarketStats([scan(0, { 300: [10, 3] })]);
    expect(stats[300]).toMatchObject({ soldPerDay: null, shelfDays: null, typicalPrice: 10 });
  });

  it('describes sales and shelf time in plain words', () => {
    expect(describeSales(null)).toBeNull();
    expect(describeSales(0)).toBe('none sold');
    expect(describeSales(0.4)).toBe('<1 sold/day');
    expect(describeSales(199.6)).toBe('~200 sold/day');
    expect(describeShelfTime(0.3)).toBe('under a day');
    expect(describeShelfTime(2.4)).toBe('about 2 days');
    expect(describeShelfTime(30)).toBe('about 4 weeks');
  });

  it('takes every hour of the last day, newest first', () => {
    const block = (hour: number, extra: Partial<DatasetBlockMeta> = {}) => ({
      flavor: 'forever', simulated: false, timestamp: 1_800_000_000 + hour * HOUR,
      date: '2026-11-27', hour: String(hour).padStart(2, '0'), path: `p${hour}`, ...extra,
    }) as DatasetBlockMeta;
    const anchor = block(30);
    const blocks = [anchor, ...Array.from({ length: 30 }, (_, h) => block(h)), block(29, { flavor: 'retail' })];
    const picked = selectRecentBlocks(blocks, anchor, 24);
    expect(picked[0]).toBe(anchor);
    expect(picked).toHaveLength(25);
    expect(picked.every((b) => b.flavor === 'forever')).toBe(true);
    expect(picked.at(-1)!.timestamp).toBe(anchor.timestamp - 24 * HOUR);
  });
});
