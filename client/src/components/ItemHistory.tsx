import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { formatCopper, type PriceHistoryPoint } from '@marketsync/shared';
import { fmt, t, useLanguage } from '../i18n/index.js';
import { formatDateTime, formatInt, formatNumber, formatPercent, getLocaleBcp47 } from '../i18n/format.js';
import { HISTORY_RANGES, HISTORY_RANGE_LABELS, type HistoryHours } from '../lib/priceHistory.js';

interface ItemHistoryProps {
  points: PriceHistoryPoint[];
  loading: boolean;
  failedCaptures: number;
  hours: HistoryHours;
  onHoursChange: (hours: HistoryHours) => void;
}

export function ItemHistory({ points, loading, failedCaptures, hours, onHoursChange }: ItemHistoryProps) {
  const lang = useLanguage();
  const locale = getLocaleBcp47(lang);
  const coinUnits = {
    gold: t('MSG_COIN_GOLD'),
    silver: t('MSG_COIN_SILVER'),
    copper: t('MSG_COIN_COPPER'),
  };
  const rangeLabel = (range: HistoryHours) => {
    if (range === 24) return t('HISTORY_RANGE_24H');
    if (range === 168) return t('HISTORY_RANGE_7D');
    if (range === 720) return t('HISTORY_RANGE_30D');
    return HISTORY_RANGE_LABELS[range];
  };
  const formatCapDate = (ms: number) =>
    formatDateTime(ms, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }, lang);
  const [metric, setMetric] = useState<'price' | 'supply'>('price');
  const [highlightedTime, setHighlightedTime] = useState<number>();
  const [width, setWidth] = useState(620);
  const plotRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const resize = () => {
      if (plot.clientWidth > 0) setWidth(plot.clientWidth);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(plot);
    return () => observer.disconnect();
  }, []);
  const first = points[0]!;
  const latest = points[points.length - 1]!;
  const valueA = (point: PriceHistoryPoint) => metric === 'price' ? point.minPrice : point.totalQty;
  const valueB = (point: PriceHistoryPoint) => metric === 'price' ? point.maxPrice : point.listings;
  const formatValue = (value: number) => metric === 'price'
    ? formatCopper(value, { compact: true, locale, coinUnits })
    : formatInt(value, lang);
  const seriesA = metric === 'price' ? t('HISTORY_LOWEST_UNIT') : t('SORT_AVAILABLE');
  const seriesB = metric === 'price' ? t('HISTORY_HIGHEST_UNIT') : t('AH_COL_LISTINGS');
  const values = points.flatMap((point) => [valueA(point), valueB(point)]);
  const upper = Math.max(...values);
  const lower = metric === 'price' ? Math.min(...values) : 0;
  const selected = points.find((point) => point.timestamp === highlightedTime) ?? latest;
  const change = points.length > 1 && first.minPrice > 0
    ? (latest.minPrice - first.minPrice) / first.minPrice
    : undefined;

  const compactChart = width < 440;
  const height = compactChart ? 204 : 190;
  const tickValues = Array.from(new Set([upper, Math.round((upper + lower) / 2), lower]));
  const formatAxis = (value: number) => {
    if (!compactChart) return formatValue(value);
    if (metric === 'price' && value >= 10000000) {
      return `${formatNumber(value / 10000, { notation: 'compact', maximumFractionDigits: 1 }, lang)}${coinUnits.gold}`;
    }
    if (metric === 'supply' && value >= 10000) {
      return formatNumber(value, { notation: 'compact', maximumFractionDigits: 1 }, lang);
    }
    return formatValue(value);
  };
  const sameShortDay =
    formatDateTime(first.timestamp * 1000, { month: 'short', day: 'numeric' }, lang) ===
    formatDateTime(latest.timestamp * 1000, { month: 'short', day: 'numeric' }, lang);
  const formatAxisDate = (ms: number) =>
    !compactChart
      ? formatCapDate(ms)
      : formatDateTime(ms, sameShortDay ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric' }, lang);
  const longestTick = Math.max(...tickValues.map((value) => formatAxis(value).length));
  const plotLeft = Math.ceil(longestTick * 7) + 12;
  const plotRight = width - 12;
  const plotTop = 16;
  const plotBottom = height - 34;
  const x = (timestamp: number) => latest.timestamp === first.timestamp
    ? (plotLeft + plotRight) / 2
    : plotLeft + (plotRight - plotLeft) * (timestamp - first.timestamp) / (latest.timestamp - first.timestamp);
  const y = (value: number) => upper === lower
    ? (plotTop + plotBottom) / 2
    : plotBottom - (plotBottom - plotTop) * (value - lower) / (upper - lower);
  const line = (value: (point: PriceHistoryPoint) => number) => points.map((point) =>
    `${x(point.timestamp).toFixed(1)},${y(value(point)).toFixed(1)}`,
  ).join(' ');
  const selectNearest = (event: PointerEvent<SVGSVGElement>) => {
    if (points.length < 2) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width === 0) return;
    const position = (event.clientX - bounds.left) * width / bounds.width;
    const nearest = points.reduce((best, point) =>
      Math.abs(x(point.timestamp) - position) < Math.abs(x(best.timestamp) - position) ? point : best);
    setHighlightedTime(nearest.timestamp);
  };

  return (
    <section className="ms-history-section" aria-label={t('HISTORY_MARKET_TITLE')}>
      <div className="ms-section-head ms-history-head">
        <h3>{t('HISTORY_MARKET_TITLE')}</h3>
        <div className="ms-history-controls">
          <div className="ms-inline-row" role="group" aria-label={t('HISTORY_MARKET_TITLE')}>
            <button type="button" className="ms-btn ms-btn-secondary ms-btn-xs" aria-pressed={metric === 'price'} onClick={() => setMetric('price')}>{t('HISTORY_PRICES_BTN')}</button>
            <button type="button" className="ms-btn ms-btn-secondary ms-btn-xs" aria-pressed={metric === 'supply'} onClick={() => setMetric('supply')}>{t('HISTORY_SUPPLY_BTN')}</button>
          </div>
          <div className="ms-inline-row" role="group" aria-label={t('AN_M_RANGE')}>
            {HISTORY_RANGES.map((range) => (
              <button key={range} type="button" className="ms-btn ms-btn-secondary ms-btn-xs"
                aria-pressed={hours === range} onClick={() => onHoursChange(range)}>
                {rangeLabel(range)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="ms-chart-frame" data-testid="price-history-chart" data-history-loading={String(loading)} aria-busy={loading}>
        <div className="ms-history-summary" role="status">
          <span>
            {loading
              ? t('HISTORY_ESTIMATING')
              : `${formatInt(points.length, lang)} · ${t('AN_M_SNAPSHOTS')} (${rangeLabel(hours)})`}
          </span>
          {!loading && metric === 'price' && change !== undefined && (
            <span>{t('HISTORY_LOWEST_UNIT')} <strong>{formatPercent(change * 100, 1, true, lang)}</strong></span>
          )}
          {failedCaptures > 0 && <span>{fmt('HISTORY_FAILED_CAPTURES', { count: formatInt(failedCaptures, lang) })}</span>}
        </div>
        <div ref={plotRef}>
          <svg viewBox={`0 0 ${width} ${height}`} className="ms-history-svg" role="img" aria-label={fmt('WEB_ITEM_HISTORY_CHART_ARIA', { a: seriesA, b: seriesB })}
            onPointerDown={selectNearest} onPointerMove={selectNearest}>
            {tickValues.map((value) => (
              <g key={value}>
                <line x1={plotLeft} y1={y(value)} x2={plotRight} y2={y(value)} className="ms-chart-grid" />
                <text x={plotLeft - 8} y={y(value)} dy=".35em" textAnchor="end" className="ms-chart-axis-text">
                  {formatAxis(value)}
                </text>
              </g>
            ))}
            {points.length > 1 && (
              <>
                <line x1={x(selected.timestamp)} y1={plotTop} x2={x(selected.timestamp)} y2={plotBottom} className="ms-chart-cursor" />
                <polyline points={line(valueA)} className="ms-chart-line-min" fill="none" />
                <polyline points={line(valueB)} className="ms-chart-line-max" fill="none" />
              </>
            )}
            {points.map((point) => {
              const left = x(point.timestamp);
              return (
                <g key={point.timestamp}>
                  <circle cx={left} cy={y(valueA(point))} r={selected === point ? 5 : 3.5} className="ms-chart-dot-min" />
                  {valueA(point) !== valueB(point) && (
                    <circle cx={left} cy={y(valueB(point))} r={selected === point ? 5 : 3.5} className="ms-chart-dot-max" />
                  )}
                  <title>{formatCapDate(point.timestamp * 1000)} · {formatValue(valueA(point))} / {formatValue(valueB(point))}</title>
                </g>
              );
            })}
            <text x={plotLeft} y={height - 10} className="ms-chart-axis-text">
              {formatAxisDate(first.timestamp * 1000)}
            </text>
            {points.length > 1 && <text x={plotRight} y={height - 10} textAnchor="end" className="ms-chart-axis-text">
              {formatAxisDate(latest.timestamp * 1000)}
            </text>}
          </svg>
        </div>
        <div className="ms-history-legend">
          <time dateTime={selected.isoDate}>{formatCapDate(selected.timestamp * 1000)}</time>
          <span><i className="ms-series-a" />{seriesA} <strong>{formatValue(valueA(selected))}</strong></span>
          <span><i className="ms-series-b" />{seriesB} <strong>{formatValue(valueB(selected))}</strong></span>
        </div>
      </div>
      {points.length > 1 && (
        <details className="ms-history-data">
          <summary>{fmt('AN_M_SNAPSHOTS')}: {formatInt(points.length, lang)}</summary>
          <table className="ms-table">
            <thead>
              <tr>
                <th scope="col">{t('AN_M_LAST_SCANNED')}</th>
                <th scope="col">{seriesA}</th>
                <th scope="col">{seriesB}</th>
                <th scope="col">Δ</th>
              </tr>
            </thead>
            <tbody>{points.map((point, index) => {
              const prev = index > 0 ? points[index - 1] : undefined;
              const delta = prev ? valueA(point) - valueA(prev) : null;
              const deltaText = delta === null
                ? '—'
                : delta === 0
                  ? '0'
                  : `${delta > 0 ? '+' : '−'}${formatValue(Math.abs(delta))}`;
              const deltaClass = delta === null || delta === 0 ? '' : delta > 0 ? 'is-up' : 'is-down';
              return (
                <tr key={point.timestamp}>
                  <td><time dateTime={point.isoDate}>{formatCapDate(point.timestamp * 1000)}</time></td>
                  <td>{formatValue(valueA(point))}</td>
                  <td>{formatValue(valueB(point))}</td>
                  <td className={`ms-mono ${deltaClass}`}>{deltaText}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </details>
      )}
    </section>
  );
}
