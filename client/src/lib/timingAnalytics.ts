/**
 * Best time to buy and sell, from the whole hourly archive of one market.
 *
 * The data engine feeds every live capture through TimingAccumulator once. For each
 * item it keeps the mean lowest listing per UTC hour of day and per UTC weekday,
 * compared with that item's own mean. A low hour is a buy window; a high hour is a
 * sell window. The result is a historical pattern, not a forecast.
 */

/** Timestamps are Unix seconds; hours and weekdays are UTC (0 = Sunday for weekdays). */
export const TIMING_REPORT_VERSION = 1;
/** Captures an item needs in the archive before any timing is shown. */
export const TIMING_MIN_CAPTURES = 24;
/** Captures a single hour (or weekday) bucket needs before it counts. */
export const TIMING_MIN_BUCKET_SAMPLES = 2;
/** A buy or sell window is this many consecutive hours. */
export const TIMING_WINDOW_HOURS = 3;
/** Below this swing (percent of the item's mean price) the item has no timing edge. */
export const TIMING_MIN_SWING_PCT = 4;
/** Distinct UTC days of captures needed for each confidence level. */
export const TIMING_DAYS_LOW = 5;
export const TIMING_DAYS_MEDIUM = 9;
export const TIMING_DAYS_HIGH = 12;

export type TimingConfidence = 'insufficient' | 'low' | 'medium' | 'high';

/** One item's packed profile as written to the timing report. */
export interface TimingItemProfile {
  name: string;
  /** Captures that listed the item. */
  captures: number;
  /** Distinct UTC days with at least one capture of the item. */
  days: number;
  /** Mean lowest listing across the captures, in copper. */
  meanPrice: number;
  /** Per UTC hour 0–23: mean lowest listing as a percent of meanPrice (100 = typical). 0 = no captures. */
  hourPct: number[];
  hourSamples: number[];
  /** Per UTC weekday 0–6 (Sunday first): same as hourPct. */
  dayPct: number[];
  daySamples: number[];
}

export interface TimingReport {
  version: typeof TIMING_REPORT_VERSION;
  flavor: string;
  partition: string;
  faction: string;
  generatedAt: number;
  /** First and last capture timestamps the report covers. */
  from: number;
  to: number;
  /** Captures of this market that were read. */
  captures: number;
  items: Record<string, TimingItemProfile>;
}

export interface TimingWindow {
  /** UTC hour the window starts; it covers TIMING_WINDOW_HOURS hours. */
  startHour: number;
  /** Mean percent of the item's typical price across the window. */
  pct: number;
  /** Captures behind the least-sampled hour in the window. */
  samples: number;
}

export interface TimingDay {
  day: number;
  pct: number;
  samples: number;
}

export interface ItemTimingSummary {
  confidence: TimingConfidence;
  days: number;
  captures: number;
  /** Max minus min of the hourly pattern, in percentage points; null without data. */
  swingPct: number | null;
  /** False when the swing is too small to act on. Windows are still reported. */
  hasEdge: boolean;
  buy: TimingWindow | null;
  sell: TimingWindow | null;
  buyDay: TimingDay | null;
  sellDay: TimingDay | null;
}

interface Accumulator {
  name: string;
  captures: number;
  sum: number;
  hourSum: number[];
  hourN: number[];
  daySum: number[];
  dayN: number[];
  dayKeys: Set<number>;
}

const HOURS = 24;
const WEEKDAYS = 7;
const DAY_SECONDS = 86_400;

function emptyBuckets(size: number): number[] {
  return new Array<number>(size).fill(0);
}

function utcHour(timestamp: number): number {
  return Math.floor((((timestamp % DAY_SECONDS) + DAY_SECONDS) % DAY_SECONDS) / 3600);
}

/** 1970-01-01 was a Thursday (4). */
function utcWeekday(timestamp: number): number {
  return (Math.floor(timestamp / DAY_SECONDS) + 4) % WEEKDAYS;
}

function utcDayNumber(timestamp: number): number {
  return Math.floor(timestamp / DAY_SECONDS);
}

export interface TimingEntry {
  itemKey: string;
  minPrice: number;
}

/**
 * Adds captures one at a time, so a backfill over the archive can stream them
 * without holding more than one capture in memory.
 */
export class TimingAccumulator {
  private readonly items = new Map<string, Accumulator>();
  private readonly timestamps = new Set<number>();

  /**
   * `nameOf` is only called the first time an item is seen, so it can do the
   * catalog lookup without paying for it on every capture.
   */
  addCapture(
    timestamp: number,
    entries: Iterable<TimingEntry>,
    nameOf: (itemKey: string) => string,
  ): void {
    if (this.timestamps.has(timestamp)) return;
    this.timestamps.add(timestamp);
    const hour = utcHour(timestamp);
    const weekday = utcWeekday(timestamp);
    const dayNumber = utcDayNumber(timestamp);
    for (const entry of entries) {
      if (!(entry.minPrice > 0) || !Number.isFinite(entry.minPrice)) continue;
      let acc = this.items.get(entry.itemKey);
      if (!acc) {
        acc = {
          name: nameOf(entry.itemKey),
          captures: 0,
          sum: 0,
          hourSum: emptyBuckets(HOURS),
          hourN: emptyBuckets(HOURS),
          daySum: emptyBuckets(WEEKDAYS),
          dayN: emptyBuckets(WEEKDAYS),
          dayKeys: new Set<number>(),
        };
        this.items.set(entry.itemKey, acc);
      }
      acc.captures += 1;
      acc.sum += entry.minPrice;
      acc.hourSum[hour]! += entry.minPrice;
      acc.hourN[hour]! += 1;
      acc.daySum[weekday]! += entry.minPrice;
      acc.dayN[weekday]! += 1;
      acc.dayKeys.add(dayNumber);
    }
  }

  get captureCount(): number {
    return this.timestamps.size;
  }

  /** Items with fewer captures than TIMING_MIN_CAPTURES are left out of the report. */
  build(meta: {
    flavor: string;
    partition: string;
    faction: string;
    generatedAt: number;
  }): TimingReport {
    const ordered = [...this.timestamps].sort((a, b) => a - b);
    const items: Record<string, TimingItemProfile> = {};
    for (const [itemKey, acc] of this.items) {
      if (acc.captures < TIMING_MIN_CAPTURES) continue;
      const meanPrice = Math.round(acc.sum / acc.captures);
      const pctOf = (sum: number, n: number) => (n > 0 && meanPrice > 0
        ? Math.round(((sum / n) / meanPrice) * 100)
        : 0);
      items[itemKey] = {
        name: acc.name,
        captures: acc.captures,
        days: acc.dayKeys.size,
        meanPrice,
        hourPct: acc.hourSum.map((sum, h) => pctOf(sum, acc.hourN[h]!)),
        hourSamples: acc.hourN.slice(),
        dayPct: acc.daySum.map((sum, d) => pctOf(sum, acc.dayN[d]!)),
        daySamples: acc.dayN.slice(),
      };
    }
    return {
      version: TIMING_REPORT_VERSION,
      flavor: meta.flavor,
      partition: meta.partition,
      faction: meta.faction,
      generatedAt: meta.generatedAt,
      from: ordered[0] ?? 0,
      to: ordered[ordered.length - 1] ?? 0,
      captures: ordered.length,
      items,
    };
  }
}

export function timingConfidence(days: number, captures: number): TimingConfidence {
  if (captures < TIMING_MIN_CAPTURES || days < TIMING_DAYS_LOW) return 'insufficient';
  if (days >= TIMING_DAYS_HIGH) return 'high';
  if (days >= TIMING_DAYS_MEDIUM) return 'medium';
  return 'low';
}

/** Best contiguous window by average percent; `pick` chooses min (buy) or max (sell). */
function bestWindow(profile: TimingItemProfile, pick: 'min' | 'max'): TimingWindow | null {
  let best: TimingWindow | null = null;
  for (let start = 0; start < HOURS; start += 1) {
    let total = 0;
    let fewest = Number.POSITIVE_INFINITY;
    let covered = true;
    for (let offset = 0; offset < TIMING_WINDOW_HOURS; offset += 1) {
      const hour = (start + offset) % HOURS;
      const samples = profile.hourSamples[hour] ?? 0;
      if (samples < TIMING_MIN_BUCKET_SAMPLES || !(profile.hourPct[hour] ?? 0)) {
        covered = false;
        break;
      }
      total += profile.hourPct[hour]!;
      fewest = Math.min(fewest, samples);
    }
    if (!covered) continue;
    const pct = Math.round(total / TIMING_WINDOW_HOURS);
    const candidate: TimingWindow = { startHour: start, pct, samples: fewest };
    if (!best || (pick === 'min' ? pct < best.pct : pct > best.pct)) best = candidate;
  }
  return best;
}

function bestDay(profile: TimingItemProfile, pick: 'min' | 'max'): TimingDay | null {
  let best: TimingDay | null = null;
  for (let day = 0; day < WEEKDAYS; day += 1) {
    const samples = profile.daySamples[day] ?? 0;
    const pct = profile.dayPct[day] ?? 0;
    if (samples < TIMING_MIN_BUCKET_SAMPLES || !pct) continue;
    if (!best || (pick === 'min' ? pct < best.pct : pct > best.pct)) best = { day, pct, samples };
  }
  return best;
}

export function summarizeTiming(profile: TimingItemProfile): ItemTimingSummary {
  const confidence = timingConfidence(profile.days, profile.captures);
  const observed = profile.hourPct.filter((pct, h) => pct > 0 && (profile.hourSamples[h] ?? 0) >= TIMING_MIN_BUCKET_SAMPLES);
  const swingPct = observed.length >= 2 ? Math.max(...observed) - Math.min(...observed) : null;
  const hasEdge = swingPct !== null && swingPct >= TIMING_MIN_SWING_PCT;
  const usable = confidence !== 'insufficient';
  return {
    confidence,
    days: profile.days,
    captures: profile.captures,
    swingPct,
    hasEdge,
    buy: usable && hasEdge ? bestWindow(profile, 'min') : null,
    sell: usable && hasEdge ? bestWindow(profile, 'max') : null,
    buyDay: usable ? bestDay(profile, 'min') : null,
    sellDay: usable ? bestDay(profile, 'max') : null,
  };
}

/** Local hour (0–23) for a UTC hour, given the viewer's offset in minutes from UTC (JS getTimezoneOffset sign). */
export function localHour(utcHourValue: number, timezoneOffsetMinutes: number): number {
  const offsetHours = Math.round(-timezoneOffsetMinutes / 60);
  return ((utcHourValue + offsetHours) % HOURS + HOURS) % HOURS;
}

/** Market-wide typical price by hour: the median item's percent of its own mean, per UTC hour. */
export function marketHourProfile(report: TimingReport): { pct: (number | null)[]; items: number[] } {
  const perHour: number[][] = Array.from({ length: HOURS }, () => []);
  for (const profile of Object.values(report.items)) {
    for (let h = 0; h < HOURS; h += 1) {
      if ((profile.hourSamples[h] ?? 0) >= TIMING_MIN_BUCKET_SAMPLES && profile.hourPct[h]) {
        perHour[h]!.push(profile.hourPct[h]!);
      }
    }
  }
  const pct = perHour.map((values) => {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
  });
  return { pct, items: perHour.map((values) => values.length) };
}

export interface TimingRankRow {
  itemKey: string;
  name: string;
  summary: ItemTimingSummary;
}

/** Items with a clear, reasonably confident window, for the Analytics timing lists. */
export function rankTiming(report: TimingReport, limit: number): { buy: TimingRankRow[]; sell: TimingRankRow[] } {
  const rows: TimingRankRow[] = [];
  for (const [itemKey, profile] of Object.entries(report.items)) {
    const summary = summarizeTiming(profile);
    if (!summary.hasEdge || (summary.confidence !== 'medium' && summary.confidence !== 'high')) continue;
    rows.push({ itemKey, name: profile.name, summary });
  }
  const buy = rows
    .filter((row) => row.summary.buy)
    .sort((a, b) => a.summary.buy!.pct - b.summary.buy!.pct || b.summary.captures - a.summary.captures)
    .slice(0, limit);
  const sell = rows
    .filter((row) => row.summary.sell)
    .sort((a, b) => b.summary.sell!.pct - a.summary.sell!.pct || b.summary.captures - a.summary.captures)
    .slice(0, limit);
  return { buy, sell };
}
