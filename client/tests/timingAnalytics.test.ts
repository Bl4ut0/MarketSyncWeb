import { describe, expect, it } from 'vitest';
import {
  TIMING_MIN_CAPTURES,
  TimingAccumulator,
  localHour,
  marketHourProfile,
  rankTiming,
  summarizeTiming,
  timingConfidence,
  type TimingItemProfile,
} from '../src/lib/timingAnalytics.js';

const DAY = 86_400;
// 2026-11-23 00:00 UTC was a Monday (weekday 1).
const MONDAY_MIDNIGHT = Date.UTC(2026, 10, 23) / 1000;

function hourTimestamp(dayOffset: number, hour: number): number {
  return MONDAY_MIDNIGHT + dayOffset * DAY + hour * 3600;
}

/** Feeds one item at a fixed price for each capture, with a cheap hour and an expensive hour. */
function feedPattern(acc: TimingAccumulator, days: number, cheapHour: number, dearHour: number): void {
  for (let day = 0; day < days; day += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const price = hour === cheapHour ? 800 : hour === dearHour ? 1200 : 1000;
      acc.addCapture(hourTimestamp(day, hour), [{ itemKey: '1001', minPrice: price }], () => 'Test Herb');
    }
  }
}

describe('TimingAccumulator', () => {
  it('reports the cheap and dear hours of an item as percent of its mean', () => {
    const acc = new TimingAccumulator();
    feedPattern(acc, 10, 3, 18);
    const report = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
    const profile = report.items['1001']!;
    expect(profile.name).toBe('Test Herb');
    expect(profile.captures).toBe(240);
    expect(profile.days).toBe(10);
    expect(profile.hourPct[3]).toBeLessThan(profile.hourPct[10]!);
    expect(profile.hourPct[18]).toBeGreaterThan(profile.hourPct[10]!);
    expect(profile.hourSamples.every((n) => n === 10)).toBe(true);
    expect(report.captures).toBe(240);
  });

  it('drops items that have fewer captures than the minimum', () => {
    const acc = new TimingAccumulator();
    for (let i = 0; i < TIMING_MIN_CAPTURES - 1; i += 1) {
      acc.addCapture(hourTimestamp(0, i % 24) + i, [{ itemKey: 'rare', minPrice: 500 }], () => 'Rare');
    }
    const report = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
    expect(report.items.rare).toBeUndefined();
  });

  it('ignores a repeated timestamp and skips unpriced entries', () => {
    const acc = new TimingAccumulator();
    acc.addCapture(hourTimestamp(0, 1), [{ itemKey: 'a', minPrice: 0 }], () => 'A');
    acc.addCapture(hourTimestamp(0, 1), [{ itemKey: 'a', minPrice: 100 }], () => 'A');
    acc.addCapture(hourTimestamp(0, 1), [{ itemKey: 'a', minPrice: 100 }], () => 'A');
    expect(acc.captureCount).toBe(1);
  });
});

describe('summarizeTiming', () => {
  it('finds a three-hour buy window around the cheap hour and a sell window around the dear hour', () => {
    const acc = new TimingAccumulator();
    feedPattern(acc, 12, 3, 18);
    const profile = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 }).items['1001']!;
    const summary = summarizeTiming(profile);
    expect(summary.confidence).toBe('high');
    expect(summary.hasEdge).toBe(true);
    expect(summary.buy).not.toBeNull();
    expect(summary.buy!.startHour).toBeLessThanOrEqual(3);
    expect(summary.buy!.startHour + 2).toBeGreaterThanOrEqual(3);
    expect(summary.sell!.startHour).toBeLessThanOrEqual(18);
    expect(summary.sell!.startHour + 2).toBeGreaterThanOrEqual(18);
    expect(summary.buy!.pct).toBeLessThan(summary.sell!.pct);
  });

  it('shows no windows for a flat item', () => {
    const acc = new TimingAccumulator();
    for (let day = 0; day < 12; day += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        acc.addCapture(hourTimestamp(day, hour), [{ itemKey: 'flat', minPrice: 1000 + (hour % 2) }], () => 'Flat');
      }
    }
    const profile = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 }).items.flat!;
    const summary = summarizeTiming(profile);
    expect(summary.hasEdge).toBe(false);
    expect(summary.buy).toBeNull();
    expect(summary.sell).toBeNull();
  });

  it('reports insufficient confidence until the archive covers enough days', () => {
    expect(timingConfidence(4, 100)).toBe('insufficient');
    expect(timingConfidence(5, 100)).toBe('low');
    expect(timingConfidence(9, 100)).toBe('medium');
    expect(timingConfidence(12, 100)).toBe('high');
    expect(timingConfidence(12, 10)).toBe('insufficient');
  });

  it('names the cheapest weekday to buy from', () => {
    const profile: TimingItemProfile = {
      name: 'Day Herb',
      captures: 60,
      days: 12,
      meanPrice: 1000,
      hourPct: new Array(24).fill(100),
      hourSamples: new Array(24).fill(3),
      dayPct: [110, 100, 90, 100, 100, 100, 120],
      daySamples: [5, 5, 5, 5, 5, 5, 5],
    };
    const summary = summarizeTiming(profile);
    expect(summary.buyDay).toEqual({ day: 2, pct: 90, samples: 5 });
    expect(summary.sellDay).toEqual({ day: 6, pct: 120, samples: 5 });
  });
});

describe('market views', () => {
  it('ranks items with a confident window and leaves out low-confidence ones', () => {
    const acc = new TimingAccumulator();
    feedPattern(acc, 12, 3, 18);
    const report = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
    const ranked = rankTiming(report, 5);
    expect(ranked.buy[0]?.itemKey).toBe('1001');
    expect(ranked.sell[0]?.itemKey).toBe('1001');

    const short = new TimingAccumulator();
    feedPattern(short, 3, 3, 18);
    const shortReport = short.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
    expect(rankTiming(shortReport, 5).buy).toEqual([]);
  });

  it('returns the median item percent per UTC hour', () => {
    const acc = new TimingAccumulator();
    feedPattern(acc, 12, 3, 18);
    const report = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
    const { pct, items } = marketHourProfile(report);
    expect(items[3]).toBe(1);
    expect(pct[3]!).toBeLessThan(pct[10]!);
    expect(pct[18]!).toBeGreaterThan(pct[10]!);
  });

  it('converts UTC hours to the viewer local hour using getTimezoneOffset sign', () => {
    // Pacific (UTC-8) has getTimezoneOffset() === 480.
    expect(localHour(3, 480)).toBe(19);
    // Central Europe (UTC+1) has getTimezoneOffset() === -60.
    expect(localHour(23, -60)).toBe(0);
    expect(localHour(0, 0)).toBe(0);
  });
});

describe('extreme prices', () => {
  it('caps a stray 1-copper listing and a joke price so they barely move their hours', () => {
    const acc = new TimingAccumulator();
    for (let day = 0; day < 12; day += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        let price = 10_000;
        if (day === 2 && hour === 5) price = 1;
        if (day === 4 && hour === 20) price = 50_000_000;
        acc.addCapture(hourTimestamp(day, hour), [{ itemKey: 'odd', minPrice: price }], () => 'Odd');
      }
    }
    const profile = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 }).items.odd!;
    // One capture of twelve at half (the floor) and one at double (the cap).
    expect(profile.hourPct[5]).toBe(96);
    expect(profile.hourPct[20]).toBe(108);
    expect(profile.meanPrice).toBe(10_000);
    expect(Math.min(...profile.hourPct)).toBeGreaterThanOrEqual(50);
    expect(Math.max(...profile.hourPct)).toBeLessThanOrEqual(200);
  });

  it('leaves out days with too few captures of the item', () => {
    const acc = new TimingAccumulator();
    for (let day = 0; day < 12; day += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        const entries = [{ itemKey: 'busy', minPrice: 500 }];
        if (hour < 2) entries.push({ itemKey: 'sparse', minPrice: 500 });
        acc.addCapture(hourTimestamp(day, hour), entries, (key) => key);
      }
    }
    const report = acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 });
    expect(report.items.busy?.captures).toBe(288);
    expect(report.items.sparse).toBeUndefined();
  });

  it('keeps items under a silver out of the ranked lists', () => {
    const acc = new TimingAccumulator();
    for (let day = 0; day < 12; day += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        acc.addCapture(hourTimestamp(day, hour), [
          { itemKey: 'shot', minPrice: hour === 3 ? 1 : 2 },
          { itemKey: 'herb', minPrice: hour === 3 ? 800 : 1000 },
        ], (key) => key);
      }
    }
    const ranked = rankTiming(acc.build({ flavor: 'forever', partition: 'pvp', faction: 'Horde', generatedAt: 1 }), 5);
    expect(ranked.buy.map((row) => row.itemKey)).toEqual(['herb']);
  });
});
