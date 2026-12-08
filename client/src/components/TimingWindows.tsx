import { fmt, t } from '../i18n/index.js';
import { formatInt, getLocaleBcp47 } from '../i18n/format.js';
import type { LanguageCode } from '../i18n/types.js';
import {
  localHour,
  marketHourProfile,
  rankTiming,
  summarizeTiming,
  TIMING_DAYS_LOW,
  TIMING_MIN_BUCKET_SAMPLES,
  TIMING_WINDOW_HOURS,
  type ItemTimingSummary,
  type TimingConfidence,
  type TimingDay,
  type TimingItemProfile,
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

/** Local-time order of the 24 UTC buckets: index i shows the UTC hour that is local hour i. */
function localOrder(timezoneOffsetMinutes: number): number[] {
  const offsetHours = Math.round(-timezoneOffsetMinutes / 60);
  return Array.from({ length: 24 }, (_, i) => (((i - offsetHours) % 24) + 24) % 24);
}

function TimingSlot({
  tone, label, window, day, lang, timezoneOffsetMinutes, dayKey,
}: {
  tone: 'buy' | 'sell';
  label: string;
  window: TimingWindow | null;
  day: TimingDay | null;
  lang: LanguageCode;
  timezoneOffsetMinutes: number;
  dayKey: 'TIMING_CHEAP_DAY' | 'TIMING_PRICY_DAY';
}) {
  return (
    <div className={`ms-timing-slot is-${tone}`} data-testid={`timing-${tone}`}>
      <span className="ms-timing-slot-label">{label}</span>
      {window ? (
        <>
          <strong className="ms-timing-window">{formatTimingWindow(window, timezoneOffsetMinutes)}</strong>
          <small>{fmt('TIMING_TYPICAL', { pct: window.pct })}</small>
        </>
      ) : (
        <small className="ms-muted">{t('TIMING_FLAT')}</small>
      )}
      {window && day && <small>{fmt(dayKey, { day: weekdayName(day.day, lang) })}</small>}
    </div>
  );
}

/** 24 bars in the viewer's local hours: buy window green, sell window amber, no-data faint. */
function TimingBars({ profile, summary, timezoneOffsetMinutes, lang }: {
  profile: TimingItemProfile;
  summary: ItemTimingSummary;
  timezoneOffsetMinutes: number;
  lang: LanguageCode;
}) {
  const order = localOrder(timezoneOffsetMinutes);
  const values = order.map((utc) => ((profile.hourSamples[utc] ?? 0) >= TIMING_MIN_BUCKET_SAMPLES ? profile.hourPct[utc] ?? 0 : 0));
  const max = Math.max(120, ...values);
  const buyHours = new Set(summary.buy ? [0, 1, 2].map((k) => (summary.buy!.startHour + k) % 24) : []);
  const sellHours = new Set(summary.sell ? [0, 1, 2].map((k) => (summary.sell!.startHour + k) % 24) : []);
  const barWidth = 10;
  const height = 56;
  return (
    <figure className="ms-timing-chart">
      <svg viewBox={`0 0 ${barWidth * 24} ${height}`} role="img"
        aria-label={`${t('TIMING_HOUR_HEAD')}`} preserveAspectRatio="none">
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
      <figcaption className="ms-timing-axis">
        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>23:00</span>
      </figcaption>
    </figure>
  );
}

export interface ItemTimingCardProps {
  profile: TimingItemProfile | null;
  /** False while the market's timing report is still loading. */
  loaded: boolean;
  lang: LanguageCode;
}

/** Best buy and sell hours for one item, in the viewer's local time. */
export function ItemTimingCard({ profile, loaded, lang }: ItemTimingCardProps) {
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();
  const summary = profile ? summarizeTiming(profile) : null;
  return (
    <section className="ms-timing-card" aria-labelledby="item-timing-heading" data-testid="item-timing-card">
      <div className="ms-timing-head">
        <h3 id="item-timing-heading">{t('TIMING_HEAD')}</h3>
        {summary && summary.confidence !== 'insufficient' && (
          <span className={`ms-timing-level is-${summary.confidence}`}>
            {fmt('TIMING_CONFIDENCE', { level: levelText(summary.confidence), days: summary.days })}
          </span>
        )}
      </div>
      {!loaded ? (
        <p className="ms-muted">{t('TIMING_LOADING')}</p>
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

/** Analytics → Timing: typical price by hour across the market, and the best hours for its items. */
export function MarketTimingPanel({ report, loaded, lang }: {
  report: TimingReport | null;
  loaded: boolean;
  lang: LanguageCode;
}) {
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();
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
                  <span className="ms-timing-list-name">{row.name}</span>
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
                  <span className="ms-timing-list-name">{row.name}</span>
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
