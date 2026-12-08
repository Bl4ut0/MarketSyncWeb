/**
 * Best time to buy and sell, from the whole hourly archive of one market.
 *
 * The data engine feeds every live capture through TimingAccumulator once, in time order.
 * Each capture's lowest listing is compared with the item's median for that UTC day, and
 * each day's median with the median of its week, so one stray listing (a 1-copper
 * undercut, a joke price) moves an hour by at most TIMING_RATIO_MIN..TIMING_RATIO_MAX.
 * A low hour is a buy window; a high hour is a sell window. The result is a historical
 * pattern, not a forecast.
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
/** A capture counts at no less than half and no more than double its day's median. */
export const TIMING_RATIO_MIN = 0.5;
export const TIMING_RATIO_MAX = 2;
/** Captures of an item in a UTC day needed before that day counts toward its hours. */
export const TIMING_MIN_DAY_CAPTURES = 3;
/** Ranked lists leave out items whose typical price is below this (copper): 1c steps there are noise. */
export const TIMING_RANK_MIN_PRICE = 100;

export type TimingConfidence = 'insufficient' | 'low' | 'medium' | 'high';

/** One item's packed profile as written to the timing report. */
export interface TimingItemProfile {
  name: string;
  /** Captures that listed the item. */
  captures: number;
  /** Distinct UTC days with at least one capture of the item. */
  days: number;
  /** Typical lowest listing: the mean of the item's daily medians, in copper. */
  meanPrice: number;
  /**
   * Per UTC hour 0–23: the mean of each capture's lowest listing as a percent of its day's
   * median, capped to TIMING_RATIO_MIN..MAX (100 = typical). 0 = no captures.
   */
  hourPct: number[];
  hourSamples: number[];
  /** Per UTC weekday 0–6 (Sunday first): each day's median as a percent of its week's median, capped the same way. */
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
  /** Captures that counted: those in days with at least TIMING_MIN_DAY_CAPTURES of the item. */
  captures: number;
  /** Sum and count of daily medians, for meanPrice. */
  medianSum: number;
  medianDays: number;
  hourSum: number[];
  hourN: number[];
  daySum: number[];
  dayN: number[];
  dayKeys: Set<number>;
  /** The current UTC day's prices and hours, until the day is complete. */
  today: { price: number; hour: number }[];
  /** The current week's daily medians by weekday, until the week is complete. */
  week: { weekday: number; median: number }[];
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

/** Weeks run Monday to Sunday (day 0, 1970-01-01, was a Thursday). */
function weekNumber(dayNumber: number): number {
  return Math.floor((dayNumber + 3) / WEEKDAYS);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function cappedRatio(value: number, reference: number): number {
  return Math.min(TIMING_RATIO_MAX, Math.max(TIMING_RATIO_MIN, value / reference));
}

export interface TimingEntry {
  itemKey: string;
  minPrice: number;
}

/**
 * Adds captures one at a time, so a backfill over the archive can stream them without
 * holding more than one day of prices per item. Captures must come in time order; each
 * item's day is settled when a capture from a later day arrives, and in build().
 */
export class TimingAccumulator {
  private readonly items = new Map<string, Accumulator>();
  private readonly timestamps = new Set<number>();
  private currentDay: number | null = null;
  private currentWeek: number | null = null;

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
    const dayNumber = utcDayNumber(timestamp);
    if (this.currentDay !== null && dayNumber !== this.currentDay) this.settleDay();
    const week = weekNumber(dayNumber);
    if (this.currentWeek !== null && week !== this.currentWeek) this.settleWeek();
    this.currentDay = dayNumber;
    this.currentWeek = week;
    const hour = utcHour(timestamp);
    for (const entry of entries) {
      if (!(entry.minPrice > 0) || !Number.isFinite(entry.minPrice)) continue;
      let acc = this.items.get(entry.itemKey);
      if (!acc) {
        acc = {
          name: nameOf(entry.itemKey),
          captures: 0,
          medianSum: 0,
          medianDays: 0,
          hourSum: emptyBuckets(HOURS),
          hourN: emptyBuckets(HOURS),
          daySum: emptyBuckets(WEEKDAYS),
          dayN: emptyBuckets(WEEKDAYS),
          dayKeys: new Set<number>(),
          today: [],
          week: [],
        };
        this.items.set(entry.itemKey, acc);
      }
      acc.today.push({ price: entry.minPrice, hour });
    }
  }

  /** Each item's captures today, as capped ratios to the item's median for the day. */
  private settleDay(): void {
    const dayNumber = this.currentDay;
    if (dayNumber === null) return;
    const weekday = utcWeekday(dayNumber * DAY_SECONDS);
    for (const acc of this.items.values()) {
      const today = acc.today;
      if (today.length === 0) continue;
      acc.today = [];
      if (today.length < TIMING_MIN_DAY_CAPTURES) continue;
      const dayMedian = median(today.map((capture) => capture.price));
      if (!(dayMedian > 0)) continue;
      for (const { price, hour } of today) {
        acc.hourSum[hour]! += cappedRatio(price, dayMedian);
        acc.hourN[hour]! += 1;
      }
      acc.captures += today.length;
      acc.medianSum += dayMedian;
      acc.medianDays += 1;
      acc.dayKeys.add(dayNumber);
      acc.week.push({ weekday, median: dayMedian });
    }
    this.currentDay = null;
  }

  /** Each item's daily medians this week, as capped ratios to the week's median. */
  private settleWeek(): void {
    for (const acc of this.items.values()) {
      const week = acc.week;
      if (week.length === 0) continue;
      acc.week = [];
      if (week.length < 2) continue;
      const weekMedian = median(week.map((day) => day.median));
      for (const { weekday, median: dayMedian } of week) {
        acc.daySum[weekday]! += cappedRatio(dayMedian, weekMedian);
        acc.dayN[weekday]! += 1;
      }
    }
    this.currentWeek = null;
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
    this.settleDay();
    this.settleWeek();
    const ordered = [...this.timestamps].sort((a, b) => a - b);
    const items: Record<string, TimingItemProfile> = {};
    const pctOf = (sum: number, n: number) => (n > 0 ? Math.round((sum / n) * 100) : 0);
    for (const [itemKey, acc] of this.items) {
      if (acc.captures < TIMING_MIN_CAPTURES || acc.medianDays === 0) continue;
      items[itemKey] = {
        name: acc.name,
        captures: acc.captures,
        days: acc.dayKeys.size,
        meanPrice: Math.round(acc.medianSum / acc.medianDays),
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
    if (profile.meanPrice < TIMING_RANK_MIN_PRICE) continue;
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

/** The parts of a recipe the craft timing needs (structurally a CraftRecipe). */
export interface TimingRecipe {
  id: number;
  name: string;
  itemId: number;
  /** Profession id, as in the recipe catalog. */
  profession?: number;
  /** Items per craft (average for a random amount). */
  yield?: number;
  reagents: [itemId: number, amount: number][];
}

/** The parts of the recipe catalog the craft timing needs (structurally a RecipeCatalog). */
export interface TimingRecipeCatalog {
  professions?: { id: number; name: string }[];
  recipes: TimingRecipe[];
  items: Record<number, string>;
  vendorPrices: Record<number, number>;
}

export interface CraftReagentTiming {
  itemId: number;
  name: string;
  amount: number;
  /** Share (0..1) of the typical material cost; null when the reagent has no price. */
  share: number | null;
  /** True when the reagent is only priced at its vendor price, which does not move by hour. */
  vendor: boolean;
  /** Typical unit price: the report's typical price, else the vendor price; null when unpriced. */
  unitPrice: number | null;
  /** The reagent's own timing; null without Auction House timing data. */
  summary: ItemTimingSummary | null;
}

export interface CraftTiming {
  recipe: TimingRecipe;
  /** Typical cost of one craft's materials; null when a reagent has no price. */
  materialCost: number | null;
  /** The reagents combined, weighted by their share of the cost; null when none is timed. */
  materials: TimingItemProfile | null;
  materialsSummary: ItemTimingSummary | null;
  reagents: CraftReagentTiming[];
}

/**
 * The whole recipe's material cost by hour and weekday, as one profile: each hour is the
 * cost-weighted mean of the reagents' percent of typical. Vendor-only reagents count at
 * 100% every hour. An hour counts only when every timed reagent has enough samples there.
 */
export function materialsTimingProfile(
  report: TimingReport,
  recipe: TimingRecipe,
  vendorPrices: Record<number, number>,
): TimingItemProfile | null {
  const timed: { profile: TimingItemProfile; weight: number }[] = [];
  let fixedWeight = 0;
  for (const [itemId, amount] of recipe.reagents) {
    const profile = report.items[String(itemId)];
    if (profile && profile.meanPrice > 0) {
      timed.push({ profile, weight: amount * profile.meanPrice });
    } else if ((vendorPrices[itemId] ?? 0) > 0) {
      fixedWeight += amount * vendorPrices[itemId]!;
    }
  }
  if (timed.length === 0) return null;
  const totalWeight = fixedWeight + timed.reduce((sum, entry) => sum + entry.weight, 0);
  const combine = (size: number, pctOf: (p: TimingItemProfile) => number[], samplesOf: (p: TimingItemProfile) => number[]) => {
    const pct = emptyBuckets(size);
    const samples = emptyBuckets(size);
    for (let i = 0; i < size; i += 1) {
      let weighted = fixedWeight * 100;
      let fewest = Number.POSITIVE_INFINITY;
      for (const { profile, weight } of timed) {
        const value = pctOf(profile)[i] ?? 0;
        const n = samplesOf(profile)[i] ?? 0;
        if (!value || n < TIMING_MIN_BUCKET_SAMPLES) {
          fewest = 0;
          break;
        }
        weighted += weight * value;
        fewest = Math.min(fewest, n);
      }
      if (fewest > 0) {
        pct[i] = Math.round(weighted / totalWeight);
        samples[i] = fewest;
      }
    }
    return { pct, samples };
  };
  const hours = combine(HOURS, (p) => p.hourPct, (p) => p.hourSamples);
  const days = combine(WEEKDAYS, (p) => p.dayPct, (p) => p.daySamples);
  return {
    name: recipe.name,
    captures: Math.min(...timed.map((entry) => entry.profile.captures)),
    days: Math.min(...timed.map((entry) => entry.profile.days)),
    meanPrice: Math.round(totalWeight),
    hourPct: hours.pct,
    hourSamples: hours.samples,
    dayPct: days.pct,
    daySamples: days.samples,
  };
}

/** Typical material cost of a recipe from the report's mean prices and vendor prices. */
function typicalMaterialCost(report: TimingReport, recipe: TimingRecipe, vendorPrices: Record<number, number>): number | null {
  let cost = 0;
  for (const [itemId, amount] of recipe.reagents) {
    const unit = report.items[String(itemId)]?.meanPrice || vendorPrices[itemId] || 0;
    if (!unit) return null;
    cost += unit * amount;
  }
  return cost;
}

/**
 * Timing for crafting an item: when its materials are cheapest, per reagent and combined.
 * Null when no recipe makes the item. With several recipes, the one with the lowest
 * typical material cost is used.
 */
export function craftTimingFor(
  report: TimingReport | null,
  catalog: TimingRecipeCatalog | null,
  itemId: number,
): CraftTiming | null {
  if (!report || !catalog || !Number.isFinite(itemId)) return null;
  const recipes = catalog.recipes.filter((recipe) => recipe.itemId === itemId && recipe.reagents.length > 0);
  if (recipes.length === 0) return null;
  const recipe = recipes
    .map((entry) => ({ entry, cost: typicalMaterialCost(report, entry, catalog.vendorPrices) ?? Number.POSITIVE_INFINITY }))
    .sort((a, b) => a.cost - b.cost || a.entry.id - b.entry.id)[0]!.entry;
  const materials = materialsTimingProfile(report, recipe, catalog.vendorPrices);
  const total = typicalMaterialCost(report, recipe, catalog.vendorPrices);
  const reagents = recipe.reagents.map(([reagentId, amount]): CraftReagentTiming => {
    const profile = report.items[String(reagentId)];
    const unit = profile?.meanPrice || catalog.vendorPrices[reagentId] || 0;
    return {
      itemId: reagentId,
      name: catalog.items[reagentId] ?? profile?.name ?? `#${reagentId}`,
      amount,
      share: total && unit ? (unit * amount) / total : null,
      vendor: !profile && unit > 0,
      unitPrice: unit > 0 ? unit : null,
      summary: profile ? summarizeTiming(profile) : null,
    };
  });
  return {
    recipe,
    materialCost: total,
    materials,
    materialsSummary: materials ? summarizeTiming(materials) : null,
    reagents,
  };
}
