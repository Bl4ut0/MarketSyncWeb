import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_ITEM_ICON, getWowheadItemUrl } from '@marketsync/shared';
import { CopperDisplay } from '../components/CopperDisplay.js';
import { ItemBadge } from '../components/ItemBadge.js';
import { ItemTooltip, useItemTooltip } from '../components/ItemTooltip.js';
import { formatInt } from '../i18n/format.js';
import { getActiveLanguage, t } from '../i18n/index.js';
import { HISTORY_RANGES, HISTORY_RANGE_LABELS, selectHistoryBlocks, type HistoryHours } from '../lib/priceHistory.js';
import { snapshotClient, type EnrichedAuctionRow, type SortDir, type SortField } from '../lib/snapshotClient.js';
import type { PriceHistoryPoint } from '@marketsync/shared';
import type { Dv2Market } from './useDv2Market.js';

export function money(copper: number | null | undefined): ReactNode {
  return copper && copper > 0 ? <CopperDisplay copper={copper} /> : <span className="ms-dv2-muted">—</span>;
}

export interface HoveredItem {
  row: EnrichedAuctionRow;
  anchor: DOMRect;
}

export const ItemHoverContext = createContext<(hovered: HoveredItem | null) => void>(() => undefined);

export function ItemName({ row }: { row: EnrichedAuctionRow }) {
  const hover = useContext(ItemHoverContext);
  // A row can leave the page under the pointer (paging, filtering), which fires no leave event.
  useEffect(() => () => hover(null), [hover, row.itemKey]);
  return (
    <span className="ms-dv2-item"
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') hover({ row, anchor: e.currentTarget.getBoundingClientRect() }); }}
      onPointerLeave={() => hover(null)}>
      <ItemBadge quality={row.quality} category={row.category} isPetCage={row.isPetCage} icon={row.icon} iconUrl={row.iconUrl} size="sm" />
      <span className={`ms-dv2-q${row.quality}`}>{row.name}</span>
    </span>
  );
}

export interface RowQuery {
  search?: string;
  category?: string;
  subcategory?: string;
  quality?: string;
  minLevel?: number;
  maxLevel?: number;
  sortBy?: SortField;
  sortDir?: SortDir;
  page?: number;
  pageSize?: number;
}

/** Rows of the current market, queried in the snapshot worker. */
export function useRows(market: Dv2Market, query: RowQuery, catalogOnly = false) {
  const { path, flavor, partitionKey, faction, ready } = market;
  const { search = '', category = 'all', subcategory = 'all', quality = 'all', minLevel, maxLevel,
    sortBy = 'totalQty', sortDir = 'desc', page = 1, pageSize = 50 } = query;
  const key = JSON.stringify([path, partitionKey, faction, search, category, subcategory, quality, minLevel, maxLevel, sortBy, sortDir, page, pageSize]);
  const [result, setResult] = useState<{
    key: string; rows: EnrichedAuctionRow[]; total: number; pages: number; counts: Record<string, number>;
  }>();
  const [hydrated, setHydrated] = useState(0);

  useEffect(() => {
    if (!ready) return;
    let active = true;
    void snapshotClient.queryEntries({
      path, flavor, partitionKey, faction, search: search.trim(), quality, ahCategory: category, ahSubcategory: subcategory,
      ...(minLevel ? { minLevel } : {}), ...(maxLevel ? { maxLevel } : {}),
      sortBy, sortDir, page, pageSize,
    }).then((res) => {
      if (!active) return;
      setResult({ key, rows: res.rows, total: res.totalCount, pages: res.totalPages, counts: res.categoryCounts });
    }).catch(() => {
      if (active) setResult({ key, rows: [], total: 0, pages: 1, counts: {} });
    });
    return () => { active = false; };
  }, [ready, key, flavor, hydrated]);

  // Fetch names and icons the built-in catalog does not have yet.
  useEffect(() => {
    if (catalogOnly) return;
    const missing = (result?.rows ?? []).filter((r) => (r.isFallback || r.icon === DEFAULT_ITEM_ICON) && !r.isPetCage && r.itemId > 0).map((r) => r.itemId);
    if (!missing.length) return;
    let active = true;
    void snapshotClient.hydrateWowheadItems([...new Set(missing)], flavor, getActiveLanguage())
      .then((found) => { if (active && Object.keys(found).length) setHydrated((v) => v + 1); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [result, flavor, catalogOnly]);

  return {
    rows: result?.rows ?? [],
    total: result?.total ?? 0,
    pages: result?.pages ?? 1,
    counts: result?.counts ?? {},
    loading: result?.key !== key,
  };
}

/** The current market's rows for specific item keys, in the order given. */
export function useItemsByKey(market: Dv2Market, keys: readonly string[]) {
  const { path, flavor, partitionKey, faction, ready } = market;
  const [rows, setRows] = useState<EnrichedAuctionRow[]>([]);
  const joined = keys.join(',');
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void Promise.all(joined.split(',').filter(Boolean).map((itemKey) =>
      snapshotClient.getItemEntry({ path, flavor, partitionKey, faction, itemKey })
        .then((res) => res.item)
        .catch(() => null),
    )).then((found) => {
      if (active) setRows(found.filter((row): row is EnrichedAuctionRow => row !== null));
    });
    return () => { active = false; };
  }, [ready, path, flavor, partitionKey, faction, joined]);
  return rows;
}

function trendColor(first: number, last: number): string {
  return last < first ? 'var(--dv2-down)' : last > first ? 'var(--dv2-up)' : 'var(--text-muted)';
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <p className="ms-dv2-muted">{t('DV2_NO_HISTORY')}</p>;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const line = values.map((v, i) => `${((i * 300) / (values.length - 1)).toFixed(1)},${(76 - ((v - min) / span) * 72).toFixed(1)}`).join(' ');
  const color = trendColor(values[0]!, values[values.length - 1]!);
  return (
    <>
      <svg className="ms-dv2-spark" viewBox="0 0 300 80" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`0,80 ${line} 300,80`} fill={color} opacity="0.12" />
        <polyline points={line} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="ms-dv2-between ms-dv2-muted">
        <span>{money(min)}</span>
        <span>{money(min + span)}</span>
      </div>
    </>
  );
}

/** The last day of a row's lowest price, small enough for a table cell. */
export function TrendLine({ values }: { values: number[] | undefined }) {
  if (!values || values.length < 2) return <span className="ms-dv2-muted">—</span>;
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const line = values.map((v, i) => `${((i * 64) / (values.length - 1)).toFixed(1)},${(span ? 18 - ((v - min) / span) * 16 : 10).toFixed(1)}`).join(' ');
  return (
    <svg className="ms-dv2-trend" viewBox="0 0 64 20" aria-hidden="true">
      <polyline points={line} fill="none" strokeWidth="1.5"
        stroke={trendColor(values[0]!, values[values.length - 1]!)} />
    </svg>
  );
}

export function PriceChart({ market, row }: { market: Dv2Market; row: EnrichedAuctionRow }) {
  const [hours, setHours] = useState<HistoryHours>(24);
  const [history, setHistory] = useState<{ key: string; points: PriceHistoryPoint[] }>();
  const { block, blocks, partitionKey, faction, region } = market;
  const key = `${block?.path}|${partitionKey}|${faction}|${row.itemKey}|${hours}`;

  const statsTrend = hours === 24 ? market.stats?.[row.itemId]?.trend : undefined;
  const useStatsTrend = Boolean(statsTrend && statsTrend.length >= 2);

  useEffect(() => {
    if (!block || useStatsTrend) return;
    const controller = new AbortController();
    void snapshotClient.getItemHistory({
      blocks: selectHistoryBlocks(blocks, block, hours).map((b) => ({ path: b.path, flavor: b.flavor })),
      partitionKey, faction, region, itemKey: row.itemKey,
      groupedItemId: row.variants ? row.itemId : undefined,
    }, controller.signal)
      .then(({ points }) => { if (!controller.signal.aborted) setHistory({ key, points }); })
      .catch(() => { if (!controller.signal.aborted) setHistory({ key, points: [] }); });
    return () => controller.abort();
  }, [key, useStatsTrend]);

  const chartValues = useStatsTrend
    ? statsTrend!
    : history?.key === key
      ? [...history.points].sort((a, b) => a.timestamp - b.timestamp).map((p) => p.minPrice).filter((v) => v > 0)
      : null;

  return (
    <div className="ms-dv2-chart">
      <div className="ms-dv2-seg">
        {HISTORY_RANGES.map((range) => (
          <button key={range} type="button" className={range === hours ? 'is-on' : ''} aria-pressed={range === hours} onClick={() => setHours(range)}>
            {HISTORY_RANGE_LABELS[range]}
          </button>
        ))}
      </div>
      {chartValues ? <Sparkline values={chartValues} /> : <p className="ms-dv2-muted">{t('HISTORY_ESTIMATING')}</p>}
    </div>
  );
}

export function ItemStats({ market, row }: { market: Dv2Market; row: EnrichedAuctionRow }) {
  const stats = market.stats?.[row.itemId];
  const lang = getActiveLanguage();
  return (
    <dl className="ms-dv2-stats">
      <dt>{t('AH_BUYOUT')}</dt><dd>{money(row.minPrice)}</dd>
      <dt>{t('AH_BID')}</dt><dd>{money(row.bidMinPrice)}</dd>
      <dt>{t('INSIGHTS_COL_LISTED')}</dt><dd>{formatInt(row.totalQty, lang)}</dd>
      <dt>{t('TIMING_LOOKUP_COL_PRICE')}</dt><dd>{money(stats?.typicalPrice)}</dd>
      <dt>{t('DV2_SOLD_DAY')}</dt><dd>{stats?.soldPerDay != null ? formatInt(Math.round(stats.soldPerDay), lang) : '—'}</dd>
    </dl>
  );
}

export function TooltipCard({ market, row }: { market: Dv2Market; row: EnrichedAuctionRow }) {
  const tooltip = useItemTooltip(row, market.flavor);
  return (
    <div className="ms-dv2-tooltip">
      <ItemTooltip html={tooltip.html} loading={tooltip.loading} />
    </div>
  );
}

/** The game tooltip beside the item under the pointer, with its market prices. */
export function HoverTooltip({ market, hovered }: { market: Dv2Market; hovered: HoveredItem }) {
  const { row, anchor } = hovered;
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: anchor.right + 12, top: anchor.top });
  // The tooltip text arrives after the box appears, so keep it on screen as it grows.
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const fit = () => setPlace({
      left: Math.max(8, Math.min(anchor.right + 12, window.innerWidth - box.offsetWidth - 8)),
      top: Math.max(8, Math.min(anchor.top, window.innerHeight - box.offsetHeight - 8)),
    });
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(box);
    return () => observer.disconnect();
  }, [anchor]);

  return (
    <div ref={ref} className="ms-dv2-hover" style={place} role="tooltip" data-testid="dv2-hover-tooltip">
      <TooltipCard market={market} row={row} />
      <dl className="ms-dv2-stats">
        <dt>{t('AH_BUYOUT')}</dt><dd>{money(row.minPrice)}</dd>
        <dt>{t('AH_BID')}</dt><dd>{money(row.bidMinPrice)}</dd>
        <dt>{t('INSIGHTS_COL_LISTED')}</dt><dd>{formatInt(row.totalQty, getActiveLanguage())}</dd>
      </dl>
    </div>
  );
}

export interface ItemActions {
  isWatched: (row: EnrichedAuctionRow) => boolean;
  toggleWatch: (row: EnrichedAuctionRow) => void;
  addToList: (row: EnrichedAuctionRow) => void;
  addAlert: (row: EnrichedAuctionRow) => void;
}

export function ItemButtons({ market, row, actions }: { market: Dv2Market; row: EnrichedAuctionRow; actions: ItemActions }) {
  const watched = actions.isWatched(row);
  return (
    <div className="ms-dv2-row">
      <button type="button" className={`ms-dv2-btn ${watched ? 'is-on' : ''}`} aria-pressed={watched} onClick={() => actions.toggleWatch(row)}>
        {watched ? '★' : '☆'} {t('DV2_WATCH')}
      </button>
      <button type="button" className="ms-dv2-btn" onClick={() => actions.addToList(row)}>+ {t('NAV_SHOPPING_LISTS')}</button>
      <button type="button" className="ms-dv2-btn" onClick={() => actions.addAlert(row)}>+ {t('NAV_ALERTS')}</button>
      <a className="ms-dv2-btn" href={getWowheadItemUrl(row.itemId, market.flavor, row.petSpeciesId)} target="_blank" rel="noreferrer">Wowhead ↗</a>
    </div>
  );
}
