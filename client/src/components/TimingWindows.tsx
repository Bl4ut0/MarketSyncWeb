import { useEffect, useMemo, useRef, useState } from 'react';
import { foldDiacritics, type FlavorId } from '@marketsync/shared';
import { fmt, t } from '../i18n/index.js';
import { loadRecipeCatalog } from '../lib/craftProfit.js';
import { formatInt, getLocaleBcp47 } from '../i18n/format.js';
import type { LanguageCode } from '../i18n/types.js';
import {
  craftTimingFor,
  localHour,
  materialsTimingProfile,
  marketHourProfile,
  rankTiming,
  summarizeTiming,
  TIMING_DAYS_LOW,
  TIMING_MIN_BUCKET_SAMPLES,
  TIMING_WINDOW_HOURS,
  type CraftTiming,
  type ItemTimingSummary,
  type TimingConfidence,
  type TimingDay,
  type TimingItemProfile,
  type TimingRecipe,
  type TimingRecipeCatalog,
  type TimingReport,
  type TimingWindow,
} from '../lib/timingAnalytics.js';

const pad = (hour: number) => String(hour).padStart(2, '0');

/** A window in the viewer's local time, e.g. "02:00–05:00". */
export function formatTimingWindow(window: TimingWindow, timezoneOffsetMinutes: number): string {
  const start = localHour(window.startHour, timezoneOffsetMinutes);
  const end = localHour((window.startHour + TIMING_WINDOW_HOURS) % 24, timezoneOffsetMinutes);
  return `${pad(start)}:00–${pad(end)}:00`;
}

/** Weekday name for the report's UTC weekday index (0 = Sunday). */
function weekdayName(day: number, lang: LanguageCode): string {
  // 2024-01-07 was a Sunday.
  return new Intl.DateTimeFormat(getLocaleBcp47(lang), { weekday: 'long', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2024, 0, 7 + day)));
}

function levelText(confidence: TimingConfidence): string {
  if (confidence === 'high') return t('TIMING_LEVEL_HIGH');
  if (confidence === 'medium') return t('TIMING_LEVEL_MEDIUM');
  return t('TIMING_LEVEL_LOW');
}

/** Compact timing line for one item of a market report, or null when there is no clear edge. */
export function timingLineFor(report: TimingReport | null, itemKey: string, timezoneOffsetMinutes: number): string | null {
  const profile = report?.items[itemKey];
  return profile ? timingSummaryLine(summarizeTiming(profile), timezoneOffsetMinutes) : null;
}

/** One-line "Buy 02:00–05:00 · Sell 18:00–21:00" for compact rows, or null without a clear edge. */
export function timingSummaryLine(summary: ItemTimingSummary, timezoneOffsetMinutes: number): string | null {
  if (!summary.buy || !summary.sell) return null;
  return fmt('TIMING_CRAFT_SHORT', {
    buy: formatTimingWindow(summary.buy, timezoneOffsetMinutes),
    sell: formatTimingWindow(summary.sell, timezoneOffsetMinutes),
  });
}

/**
 * One-line "Materials 02:00–05:00 · Sell 18:00–21:00" for a recipe: when its materials are
 * cheapest and when its item sells highest. Null when either window is missing.
 */
export function craftTimingLineFor(
  report: TimingReport | null,
  recipe: TimingRecipe,
  vendorPrices: Record<number, number>,
  timezoneOffsetMinutes: number,
): string | null {
  const itemProfile = report?.items[String(recipe.itemId)];
  const materials = report ? materialsTimingProfile(report, recipe, vendorPrices) : null;
  if (!itemProfile || !materials) return null;
  const buy = summarizeTiming(materials).buy;
  const sell = summarizeTiming(itemProfile).sell;
  if (!buy || !sell) return null;
  return fmt('TIMING_CRAFT_LINE', {
    buy: formatTimingWindow(buy, timezoneOffsetMinutes),
    sell: formatTimingWindow(sell, timezoneOffsetMinutes),
  });
}

/** Craft timing for an item key such as "2001" or "647:5241" (the base item's recipe). */
export function craftTimingForKey(
  report: TimingReport | null,
  catalog: TimingRecipeCatalog | null,
  itemKey: string | undefined,
): CraftTiming | null {
  if (!itemKey) return null;
  return craftTimingFor(report, catalog, Number.parseInt(itemKey, 10));
}

/** Local-time order of the 24 UTC buckets: index i shows the UTC hour that is local hour i. */
function localOrder(timezoneOffsetMinutes: number): number[] {
  const offsetHours = Math.round(-timezoneOffsetMinutes / 60);
  return Array.from({ length: 24 }, (_, i) => (((i - offsetHours) % 24) + 24) % 24);
}

function TimingSlot({
  tone, label, window, day, lang, timezoneOffsetMinutes, dayKey, emptyText, testId,
}: {
  tone: 'buy' | 'sell';
  label: string;
  window: TimingWindow | null;
  day: TimingDay | null;
  lang: LanguageCode;
  timezoneOffsetMinutes: number;
  dayKey: 'TIMING_CHEAP_DAY' | 'TIMING_PRICY_DAY';
  /** Shown instead of TIMING_FLAT when there is no window. */
  emptyText?: string;
  testId?: string;
}) {
  return (
    <div className={`ms-timing-slot is-${tone}`} data-testid={testId ?? `timing-${tone}`}>
      <span className="ms-timing-slot-label">{label}</span>
      {window ? (
        <>
          <strong className="ms-timing-window">{formatTimingWindow(window, timezoneOffsetMinutes)}</strong>
          <small>{fmt('TIMING_TYPICAL', { pct: window.pct })}</small>
        </>
      ) : (
        <small className="ms-muted">{emptyText ?? t('TIMING_FLAT')}</small>
      )}
      {window && day && <small>{fmt(dayKey, { day: weekdayName(day.day, lang) })}</small>}
    </div>
  );
}

/** 24 bars in the viewer's local hours: buy window green, sell window amber, no-data faint. */
function TimingBars({ profile, summary, timezoneOffsetMinutes, lang, highlight = 'both', caption }: {
  profile: TimingItemProfile;
  summary: ItemTimingSummary;
  timezoneOffsetMinutes: number;
  lang: LanguageCode;
  /** Which window to colour: a craft colours the buy window on the materials chart only. */
  highlight?: 'both' | 'buy' | 'sell';
  caption?: string;
}) {
  const order = localOrder(timezoneOffsetMinutes);
  const values = order.map((utc) => ((profile.hourSamples[utc] ?? 0) >= TIMING_MIN_BUCKET_SAMPLES ? profile.hourPct[utc] ?? 0 : 0));
  const max = Math.max(120, ...values);
  const buyHours = new Set(summary.buy && highlight !== 'sell' ? [0, 1, 2].map((k) => (summary.buy!.startHour + k) % 24) : []);
  const sellHours = new Set(summary.sell && highlight !== 'buy' ? [0, 1, 2].map((k) => (summary.sell!.startHour + k) % 24) : []);
  const barWidth = 10;
  const height = 56;
  return (
    <figure className="ms-timing-chart">
      {caption && <figcaption className="ms-timing-chart-head">{caption}</figcaption>}
      <svg viewBox={`0 0 ${barWidth * 24} ${height}`} role="img"
        aria-label={caption ?? t('TIMING_HOUR_HEAD')} preserveAspectRatio="none">
        {order.map((utc, i) => {
          const value = values[i]!;
          const h = value > 0 ? Math.max(2, (value / max) * height) : 0;
          const tone = buyHours.has(utc) ? 'is-buy' : sellHours.has(utc) ? 'is-sell' : '';
          return (
            <rect key={utc} x={i * barWidth + 1} y={height - h} width={barWidth - 2} height={h}
              className={`ms-timing-bar ${tone}`}>
              <title>{`${pad(localHour(utc, timezoneOffsetMinutes))}:00 · ${value ? fmt('TIMING_TYPICAL', { pct: value }) : '—'} (${formatInt(profile.hourSamples[utc] ?? 0, lang)})`}</title>
            </rect>
          );
        })}
      </svg>
      <div className="ms-timing-axis">
        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span>
      </div>
    </figure>
  );
}

export interface ItemTimingCardProps {
  profile: TimingItemProfile | null;
  /** False while the market's timing report is still loading. */
  loaded: boolean;
  lang: LanguageCode;
  /** Set when a recipe makes the item: the card then shows when to buy its materials. */
  craft?: CraftTiming | null;
}

const CONFIDENCE_RANK: Record<TimingConfidence, number> = { insufficient: 0, low: 1, medium: 2, high: 3 };

function usable(summary: ItemTimingSummary | null): summary is ItemTimingSummary {
  return Boolean(summary && summary.confidence !== 'insufficient');
}

function ConfidenceBadge({ summaries }: { summaries: ItemTimingSummary[] }) {
  if (summaries.length === 0) return null;
  const weakest = summaries.reduce((a, b) => (CONFIDENCE_RANK[b.confidence] < CONFIDENCE_RANK[a.confidence] ? b : a));
  const days = Math.min(...summaries.map((s) => s.days));
  return (
    <span className={`ms-timing-level is-${weakest.confidence}`}>
      {fmt('TIMING_CONFIDENCE', { level: levelText(weakest.confidence), days })}
    </span>
  );
}

/** Each reagent's share of the cost and its own cheapest hours. */
function ReagentTimingList({ craft, timezoneOffsetMinutes }: { craft: CraftTiming; timezoneOffsetMinutes: number }) {
  return (
    <div className="ms-timing-reagents" data-testid="timing-reagents">
      <strong>{fmt('TIMING_REAGENTS_HEAD', { recipe: craft.recipe.name })}</strong>
      <ul>
        {craft.reagents.map((reagent) => {
          const window = usable(reagent.summary) ? reagent.summary.buy : null;
          return (
            <li key={reagent.itemId}>
              <span className="ms-timing-reagent-name">{reagent.name} ×{reagent.amount}</span>
              <small>{reagent.share !== null ? fmt('TIMING_REAGENT_SHARE', { pct: Math.round(reagent.share * 100) }) : '—'}</small>
              <span className="ms-timing-reagent-window">
                {reagent.vendor
                  ? t('TIMING_REAGENT_VENDOR')
                  : window
                    ? `${formatTimingWindow(window, timezoneOffsetMinutes)} · ${fmt('TIMING_TYPICAL', { pct: window.pct })}`
                    : usable(reagent.summary)
                      ? t('TIMING_REAGENT_FLAT')
                      : t('TIMING_SLOT_NO_HISTORY')}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A crafted item: buy the materials, sell the crafted item, or buy it ready-made. */
function CraftTimingBody({ profile, summary, craft, lang, timezoneOffsetMinutes }: {
  profile: TimingItemProfile | null;
  summary: ItemTimingSummary | null;
  craft: CraftTiming;
  lang: LanguageCode;
  timezoneOffsetMinutes: number;
}) {
  const materials = craft.materials;
  const materialsSummary = craft.materialsSummary;
  const itemOk = usable(summary);
  const materialsOk = usable(materialsSummary);
  const noHistory = t('TIMING_SLOT_NO_HISTORY');
  return (
    <>
      <div className="ms-timing-grid is-craft">
        <TimingSlot tone="buy" label={t('TIMING_BUY_MATERIALS')} testId="timing-buy-materials"
          window={materialsOk ? materialsSummary.buy : null} day={materialsOk ? materialsSummary.buyDay : null}
          lang={lang} timezoneOffsetMinutes={timezoneOffsetMinutes} dayKey="TIMING_CHEAP_DAY"
          emptyText={materialsOk ? undefined : materials ? noHistory : t('TIMING_MATERIALS_FIXED')} />
        <TimingSlot tone="sell" label={t('TIMING_SELL_CRAFTED')}
          window={itemOk ? summary.sell : null} day={itemOk ? summary.sellDay : null}
          lang={lang} timezoneOffsetMinutes={timezoneOffsetMinutes} dayKey="TIMING_PRICY_DAY"
          emptyText={itemOk ? undefined : noHistory} />
        <TimingSlot tone="buy" label={t('TIMING_BUY_READY')} testId="timing-buy-ready"
          window={itemOk ? summary.buy : null} day={itemOk ? summary.buyDay : null}
          lang={lang} timezoneOffsetMinutes={timezoneOffsetMinutes} dayKey="TIMING_CHEAP_DAY"
          emptyText={itemOk ? undefined : noHistory} />
      </div>
      {materials && materialsOk && (
        <TimingBars profile={materials} summary={materialsSummary} highlight="buy"
          caption={t('TIMING_MATERIALS_CHART')} timezoneOffsetMinutes={timezoneOffsetMinutes} lang={lang} />
      )}
      {profile && itemOk && (
        <TimingBars profile={profile} summary={summary} highlight="sell"
          caption={t('TIMING_ITEM_CHART')} timezoneOffsetMinutes={timezoneOffsetMinutes} lang={lang} />
      )}
      <ReagentTimingList craft={craft} timezoneOffsetMinutes={timezoneOffsetMinutes} />
      <p className="ms-timing-note">{t('TIMING_CRAFT_NOTE')} {t('TIMING_NOTE')}</p>
    </>
  );
}

/**
 * Best buy and sell hours for one item, in the viewer's local time. For a crafted item it
 * shows when to buy the materials and when to sell what they make.
 */
export function ItemTimingCard({ profile, loaded, lang, craft }: ItemTimingCardProps) {
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();
  const summary = profile ? summarizeTiming(profile) : null;
  const badge = [summary, craft?.materialsSummary ?? null].filter(usable);
  const craftHasData = Boolean(craft && (profile || craft.materials || craft.reagents.some((r) => r.summary)));
  return (
    <section className="ms-timing-card" aria-labelledby="item-timing-heading" data-testid="item-timing-card">
      <div className="ms-timing-head">
        <h3 id="item-timing-heading">{craft ? t('TIMING_CRAFT_HEAD') : t('TIMING_HEAD')}</h3>
        <ConfidenceBadge summaries={badge} />
      </div>
      {!loaded ? (
        <p className="ms-muted">{t('TIMING_LOADING')}</p>
      ) : craft && craftHasData ? (
        <CraftTimingBody profile={profile} summary={summary} craft={craft} lang={lang}
          timezoneOffsetMinutes={timezoneOffsetMinutes} />
      ) : !profile || !summary ? (
        <p className="ms-muted">{t('TIMING_NO_DATA')}</p>
      ) : summary.confidence === 'insufficient' ? (
        <p className="ms-muted">{fmt('TIMING_NOT_ENOUGH', { days: TIMING_DAYS_LOW, have: summary.days })}</p>
      ) : (
        <>
          <div className="ms-timing-grid">
            <TimingSlot tone="buy" label={t('TIMING_BUY_LABEL')} window={summary.buy} day={summary.buyDay}
              lang={lang} timezoneOffsetMinutes={timezoneOffsetMinutes} dayKey="TIMING_CHEAP_DAY" />
            <TimingSlot tone="sell" label={t('TIMING_SELL_LABEL')} window={summary.sell} day={summary.sellDay}
              lang={lang} timezoneOffsetMinutes={timezoneOffsetMinutes} dayKey="TIMING_PRICY_DAY" />
          </div>
          <TimingBars profile={profile} summary={summary} timezoneOffsetMinutes={timezoneOffsetMinutes} lang={lang} />
          <p className="ms-timing-note">{t('TIMING_NOTE')}</p>
        </>
      )}
    </section>
  );
}

function summaryDate(from: number, lang: LanguageCode): string {
  if (!from) return '—';
  return new Intl.DateTimeFormat(getLocaleBcp47(lang), { dateStyle: 'medium' }).format(new Date(from * 1000));
}

export interface TimingSearchResult {
  /** Timing report key: the base item id as a string. */
  itemKey: string;
  name: string;
  /** True when a recipe makes the item, so its materials can be timed. */
  craftable: boolean;
  /** True when the report has the item's own price pattern. */
  timed: boolean;
}

/**
 * Items and recipes matching a name or an item ID, for the timing lookup. Items in the
 * report and items a recipe makes are both found; a recipe name finds the item it makes.
 */
export function searchTimingItems(
  report: TimingReport,
  catalog: TimingRecipeCatalog | null,
  query: string,
  limit = 8,
): TimingSearchResult[] {
  const needle = foldDiacritics(query.trim());
  if (!needle) return [];
  const crafted = new Map<number, string>();
  for (const recipe of catalog?.recipes ?? []) {
    if (recipe.reagents.length > 0 && !crafted.has(recipe.itemId)) crafted.set(recipe.itemId, recipe.name);
  }
  const found = new Map<string, TimingSearchResult & { rank: number }>();
  const add = (itemKey: string, name: string, rank: number) => {
    const prior = found.get(itemKey);
    if (prior && prior.rank <= rank) return;
    const id = Number(itemKey);
    found.set(itemKey, {
      itemKey, name, rank, craftable: crafted.has(id), timed: Boolean(report.items[itemKey]),
    });
  };
  const rankOf = (name: string): number | null => {
    const folded = foldDiacritics(name);
    if (folded === needle) return 0;
    if (folded.startsWith(needle)) return 1;
    return folded.includes(needle) ? 2 : null;
  };
  const byId = /^\d{1,7}$/.test(needle) ? needle : null;
  for (const [itemKey, profile] of Object.entries(report.items)) {
    if (itemKey.includes(':')) continue;
    if (byId && itemKey === byId) add(itemKey, profile.name, 0);
    const rank = rankOf(profile.name);
    if (rank !== null) add(itemKey, profile.name, rank);
  }
  for (const [itemId, recipeName] of crafted) {
    const itemKey = String(itemId);
    const itemName = catalog?.items[itemId] ?? report.items[itemKey]?.name ?? recipeName;
    if (byId && itemKey === byId) add(itemKey, itemName, 0);
    const rank = Math.min(rankOf(itemName) ?? 9, rankOf(recipeName) ?? 9);
    if (rank < 9) add(itemKey, itemName, rank);
  }
  return [...found.values()]
    .sort((a, b) => a.rank - b.rank || Number(b.timed) - Number(a.timed) || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ rank: _rank, ...result }) => result);
}

/** Recipes for the report's flavor, loaded once the timing panel is shown. */
function useTimingRecipes(flavor: string | null): TimingRecipeCatalog | null {
  const [state, setState] = useState<{ flavor: string; catalog: TimingRecipeCatalog | null } | null>(null);
  useEffect(() => {
    if (!flavor || state?.flavor === flavor) return;
    let current = true;
    loadRecipeCatalog(flavor as FlavorId)
      .then((catalog) => { if (current) setState({ flavor, catalog }); })
      .catch(() => { if (current) setState({ flavor, catalog: null }); });
    return () => { current = false; };
  }, [flavor, state?.flavor]);
  return state?.flavor === flavor ? state.catalog : null;
}

/** Search box and result for looking up one item's or recipe's timing. */
function TimingLookup({ report, recipes, lang, selectedKey, onSelect }: {
  report: TimingReport;
  recipes: TimingRecipeCatalog | null;
  lang: LanguageCode;
  selectedKey: string | null;
  onSelect: (itemKey: string | null) => void;
}) {
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchTimingItems(report, recipes, query), [report, recipes, query]);
  const selectedName = selectedKey
    ? report.items[selectedKey]?.name ?? recipes?.items[Number(selectedKey)] ?? `#${selectedKey}`
    : null;
  const craft = selectedKey ? craftTimingForKey(report, recipes, selectedKey) : null;
  const section = useRef<HTMLElement>(null);
  // A pick from the ranked lists below brings the result into view.
  useEffect(() => {
    if (selectedKey) section.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [selectedKey]);
  return (
    <section ref={section} className="ms-an-card ms-timing-lookup" data-testid="timing-lookup">
      <label className="ms-timing-lookup-label" htmlFor="timing-lookup-input">{t('TIMING_SEARCH_LABEL')}</label>
      <input id="timing-lookup-input" type="search" className="ms-timing-lookup-input" value={query}
        placeholder={t('TIMING_SEARCH_PLACEHOLDER')} autoComplete="off"
        onChange={(event) => setQuery(event.target.value)} data-testid="timing-lookup-input" />
      {query.trim() && (
        results.length === 0 ? (
          <p className="ms-muted">{fmt('TIMING_SEARCH_NONE', { query: query.trim() })}</p>
        ) : (
          <ul className="ms-timing-results" data-testid="timing-lookup-results">
            {results.map((result) => (
              <li key={result.itemKey}>
                <button type="button" className={result.itemKey === selectedKey ? 'is-active' : ''}
                  onClick={() => { onSelect(result.itemKey); setQuery(''); }}>
                  <span className="ms-timing-list-name">{result.name}</span>
                  <small>#{result.itemKey}</small>
                  {result.craftable && <small className="ms-timing-tag">{t('TIMING_SEARCH_CRAFTABLE')}</small>}
                </button>
              </li>
            ))}
          </ul>
        )
      )}
      {selectedKey ? (
        <div className="ms-timing-lookup-result">
          <div className="ms-timing-lookup-head">
            <strong>{selectedName}</strong>
            <button type="button" className="ms-timing-lookup-clear" onClick={() => onSelect(null)}>
              {t('TIMING_SEARCH_CLEAR')}
            </button>
          </div>
          <ItemTimingCard profile={report.items[selectedKey] ?? null} loaded lang={lang} craft={craft} />
        </div>
      ) : !query.trim() && (
        <p className="ms-timing-note">{t('TIMING_SEARCH_HINT')}</p>
      )}
    </section>
  );
}

/** Analytics → Timing: an item lookup, typical price by hour across the market, and the best hours for its items. */
export function MarketTimingPanel({ report, loaded, lang }: {
  report: TimingReport | null;
  loaded: boolean;
  lang: LanguageCode;
}) {
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();
  const recipes = useTimingRecipes(report?.flavor ?? null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  if (!loaded) return <div className="ms-an-empty">{t('TIMING_LOADING')}</div>;
  if (!report) return <div className="ms-an-empty">{t('TIMING_NO_DATA')}</div>;
  const itemCount = Object.keys(report.items).length;
  const hourly = marketHourProfile(report);
  const { buy, sell } = rankTiming(report, 8);
  const order = localOrder(timezoneOffsetMinutes);
  const values = order.map((utc) => hourly.pct[utc] ?? 0);
  const max = Math.max(110, ...values);
  const height = 72;
  const barWidth = 12;
  return (
    <div className="ms-timing-market" data-testid="market-timing-panel">
      <TimingLookup report={report} recipes={recipes} lang={lang} selectedKey={selectedKey} onSelect={setSelectedKey} />
      <p className="ms-timing-note">
        {fmt('TIMING_SUMMARY', { items: formatInt(itemCount, lang), captures: formatInt(report.captures, lang), from: summaryDate(report.from, lang) })}
      </p>
      <section className="ms-an-card">
        <div className="ms-an-card-head"><strong>{t('TIMING_HOUR_HEAD')}</strong></div>
        <svg viewBox={`0 0 ${barWidth * 24} ${height}`} className="ms-timing-market-bars" role="img"
          aria-label={t('TIMING_HOUR_HEAD')} preserveAspectRatio="none">
          {order.map((utc, i) => {
            const value = values[i]!;
            const h = value > 0 ? Math.max(2, (value / max) * height) : 0;
            return (
              <rect key={utc} x={i * barWidth + 1} y={height - h} width={barWidth - 2} height={h} className="ms-timing-bar">
                <title>{`${pad(localHour(utc, timezoneOffsetMinutes))}:00 · ${value ? fmt('TIMING_TYPICAL', { pct: value }) : '—'}`}</title>
              </rect>
            );
          })}
        </svg>
        <div className="ms-timing-axis">
          <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span>
        </div>
      </section>
      <div className="ms-timing-lists">
        <section className="ms-an-card">
          <div className="ms-an-card-head"><strong>{t('TIMING_BUY_LIST')}</strong></div>
          {buy.length === 0 ? <p className="ms-muted">{t('TIMING_EMPTY_LIST')}</p> : (
            <ol className="ms-timing-list">
              {buy.map((row) => (
                <li key={row.itemKey}>
                  <button type="button" className="ms-timing-list-name ms-timing-list-pick"
                    onClick={() => setSelectedKey(row.itemKey.split(':')[0]!)}>{row.name}</button>
                  <span>{formatTimingWindow(row.summary.buy!, timezoneOffsetMinutes)}</span>
                  <small>{fmt('TIMING_TYPICAL', { pct: row.summary.buy!.pct })}</small>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="ms-an-card">
          <div className="ms-an-card-head"><strong>{t('TIMING_SELL_LIST')}</strong></div>
          {sell.length === 0 ? <p className="ms-muted">{t('TIMING_EMPTY_LIST')}</p> : (
            <ol className="ms-timing-list">
              {sell.map((row) => (
                <li key={row.itemKey}>
                  <button type="button" className="ms-timing-list-name ms-timing-list-pick"
                    onClick={() => setSelectedKey(row.itemKey.split(':')[0]!)}>{row.name}</button>
                  <span>{formatTimingWindow(row.summary.sell!, timezoneOffsetMinutes)}</span>
                  <small>{fmt('TIMING_TYPICAL', { pct: row.summary.sell!.pct })}</small>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
