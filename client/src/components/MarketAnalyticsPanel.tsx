import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import {
  DEFAULT_ITEM_ICON,
  getCachedWowheadTooltipMeta,
  getItemIconUrl,
  getWowheadItemUrl,
  hasCachedWowheadTooltipMeta,
  toWowheadLocale,
  type FlavorId,
} from '@marketsync/shared';
import { fmt, getActiveLanguage, t, useLanguage } from '../i18n/index.js';
import {
  formatInt,
  formatPercent,
  localizeFactionName,
} from '../i18n/format.js';
import { localizeCatalogLabel, localizeCategoryId } from '../i18n/catalogLabels.js';
import type { HistoryHours } from '../lib/priceHistory.js';
import { describeVolatility, volumeMoversRanking, type ItemAnalyticsDetails } from '../lib/marketAnalytics.js';
import { snapshotClient } from '../lib/snapshotClient.js';
import type {
  EnrichedAuctionRow,
  MarketAnalyticsItem,
  MarketAnalyticsPayload,
} from '../lib/snapshotClient.js';
import { CopperDisplay } from './CopperDisplay.js';
import { MarketTimingPanel } from './MarketTimingPanel.js';
import type { TimingReport } from '../lib/timingAnalytics.js';

export interface MarketAnalyticsPanelProps {
  variant: 'desktop' | 'mobile';
  flavor: FlavorId;
  eraLabel: string;
  marketLabel: string;
  faction: string;
  analytics: MarketAnalyticsPayload | null;
  loading: boolean;
  error?: string | null;
  windowHours: HistoryHours;
  onWindowHoursChange: (hours: HistoryHours) => void;
  activeCategory: string;
  onCategoryChange: (catId: string) => void;
  onSelectItem: (row: EnrichedAuctionRow, comparison?: ItemAnalyticsDetails) => void;
  /** Desktop "Money Makers" view; the tab is shown only when this is provided. */
  moneyMakers?: ReactNode;
  /** Analytics → Timing: the market's best buy and sell hours. The tab is shown only when this is provided. */
  timing?: { report: TimingReport | null; loaded: boolean; selectedKey?: string | null; onSelectKey?: (itemKey: string | null) => void };
}

type AnalyticsSection = 'overview' | 'movers' | 'stable' | 'volume' | 'money' | 'timing';
type MobileSection = 'map' | 'deals' | 'gainers' | 'stable' | 'volume' | 'money' | 'timing';
type Leaderboard = Exclude<MobileSection, 'map' | 'money' | 'timing'>;
type MapMetric = 'gold' | 'units';

interface TreemapRect {
  item: MarketAnalyticsItem;
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  areaPct: number;
}

const QUALITY_COLORS: Record<number, string> = {
  0: '#9d9d9d',
  1: '#f0f4fa',
  2: '#1eff00',
  3: '#4da3ff',
  4: '#c668ff',
  5: '#ff9429',
  6: '#e6cc80',
  7: '#00ccff',
};

/**
 * Bruls-Huizing-van Wijk squarified treemap layout in normalized percentage space.
 */
function computeSquarifiedTreemap(
  items: MarketAnalyticsItem[],
  metric: MapMetric,
  aspectWidth = 1000,
  aspectHeight = 540,
): TreemapRect[] {
  const weighted = items
    .map((item) => {
      const raw =
        metric === 'gold'
          ? Math.max(1, item.marketValueCopper)
          : Math.max(1, item.row.totalQty);
      // Dampened perceptual scaling (0.56 exponent) keeps major commodities dominant
      // while ensuring mid-cap movers remain legible and clickable.
      return { item, weight: Math.pow(raw, 0.56) };
    })
    .filter((d) => d.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 32);

  if (weighted.length === 0) return [];

  const totalWeight = weighted.reduce((sum, d) => sum + d.weight, 0);
  const totalArea = aspectWidth * aspectHeight;
  const nodes = weighted.map((d) => ({
    item: d.item,
    area: (d.weight / totalWeight) * totalArea,
  }));

  const rects: TreemapRect[] = [];
  let rx = 0;
  let ry = 0;
  let rw = aspectWidth;
  let rh = aspectHeight;

  const worstAspect = (row: typeof nodes, side: number): number => {
    if (row.length === 0 || side <= 0) return Number.POSITIVE_INFINITY;
    let sum = 0;
    let minA = Number.POSITIVE_INFINITY;
    let maxA = 0;
    for (const n of row) {
      sum += n.area;
      if (n.area < minA) minA = n.area;
      if (n.area > maxA) maxA = n.area;
    }
    const s2 = sum * sum;
    const w2 = side * side;
    return Math.max((w2 * maxA) / s2, s2 / (w2 * minA));
  };

  const layoutRow = (row: typeof nodes) => {
    const sum = row.reduce((acc, n) => acc + n.area, 0);
    if (sum <= 0 || rw <= 0 || rh <= 0) return;
    const horizontal = rw >= rh;
    if (horizontal) {
      const stripW = sum / rh;
      let cy = ry;
      for (const n of row) {
        const ch = n.area / stripW;
        rects.push({
          item: n.item,
          xPct: (rx / aspectWidth) * 100,
          yPct: (cy / aspectHeight) * 100,
          wPct: (stripW / aspectWidth) * 100,
          hPct: (ch / aspectHeight) * 100,
          areaPct: (n.area / totalArea) * 100,
        });
        cy += ch;
      }
      rx += stripW;
      rw = Math.max(0, rw - stripW);
    } else {
      const stripH = sum / rw;
      let cx = rx;
      for (const n of row) {
        const cw = n.area / stripH;
        rects.push({
          item: n.item,
          xPct: (cx / aspectWidth) * 100,
          yPct: (ry / aspectHeight) * 100,
          wPct: (cw / aspectWidth) * 100,
          hPct: (stripH / aspectHeight) * 100,
          areaPct: (n.area / totalArea) * 100,
        });
        cx += cw;
      }
      ry += stripH;
      rh = Math.max(0, rh - stripH);
    }
  };

  let currentRow: typeof nodes = [];
  for (const node of nodes) {
    const shortSide = Math.min(rw, rh);
    if (currentRow.length === 0) {
      currentRow.push(node);
      continue;
    }
    const candidate = [...currentRow, node];
    if (worstAspect(candidate, shortSide) <= worstAspect(currentRow, shortSide)) {
      currentRow = candidate;
    } else {
      layoutRow(currentRow);
      currentRow = [node];
    }
  }
  if (currentRow.length > 0) {
    layoutRow(currentRow);
  }

  return rects;
}

function getTileTone(pct: number, observations: number): {
  bg: string;
  border: string;
  badgeColor: string;
} {
  if (observations < 2) {
    return {
      bg: 'linear-gradient(145deg, rgba(26, 33, 48, 0.96), rgba(17, 22, 33, 0.98))',
      border: 'rgba(200, 155, 60, 0.34)',
      badgeColor: '#d7b56d',
    };
  }
  if (pct >= 18) {
    return {
      bg: 'linear-gradient(145deg, rgba(18, 86, 54, 0.95), rgba(11, 54, 34, 0.98))',
      border: 'rgba(52, 211, 153, 0.65)',
      badgeColor: '#6ee7b7',
    };
  }
  if (pct >= 3.5) {
    return {
      bg: 'linear-gradient(145deg, rgba(20, 62, 43, 0.94), rgba(13, 40, 29, 0.98))',
      border: 'rgba(34, 197, 94, 0.45)',
      badgeColor: '#86efac',
    };
  }
  if (pct <= -18) {
    return {
      bg: 'linear-gradient(145deg, rgba(96, 24, 34, 0.95), rgba(58, 14, 21, 0.98))',
      border: 'rgba(248, 113, 113, 0.65)',
      badgeColor: '#fca5a5',
    };
  }
  if (pct <= -3.5) {
    return {
      bg: 'linear-gradient(145deg, rgba(69, 24, 32, 0.94), rgba(43, 15, 21, 0.98))',
      border: 'rgba(239, 68, 68, 0.45)',
      badgeColor: '#fda4af',
    };
  }
  return {
    bg: 'linear-gradient(145deg, rgba(27, 33, 46, 0.95), rgba(17, 21, 31, 0.98))',
    border: 'rgba(200, 155, 60, 0.32)',
    badgeColor: '#cbd5e1',
  };
}

function formatSignedPct(pct: number, observations: number, lang?: Parameters<typeof formatPercent>[3]): string {
  if (observations < 2) return t('DEAL_ONE_SCAN');
  return formatPercent(pct, 1, true, lang);
}

export function MarketAnalyticsPanel({
  variant,
  flavor,
  eraLabel,
  marketLabel,
  faction,
  analytics,
  loading,
  error,
  windowHours,
  onWindowHoursChange,
  activeCategory,
  onCategoryChange,
  onSelectItem,
  moneyMakers,
  timing,
}: MarketAnalyticsPanelProps) {
  const lang = useLanguage();
  const displayRow = (row: EnrichedAuctionRow): EnrichedAuctionRow => {
    const meta = getCachedWowheadTooltipMeta(row.itemId, flavor, lang);
    if (!meta) return row;
    const preferLocalizedName = Boolean(toWowheadLocale(lang)) && hasCachedWowheadTooltipMeta(row.itemId, flavor, lang);
    if (row.isPetCage || (row.icon !== DEFAULT_ITEM_ICON && !preferLocalizedName)) return row;
    return {
      ...row,
      name: (preferLocalizedName || row.isFallback) && meta.name ? meta.name : row.name,
      quality: meta.quality ?? row.quality,
      icon: row.icon === DEFAULT_ITEM_ICON && meta.icon ? meta.icon : row.icon,
      iconUrl: row.icon === DEFAULT_ITEM_ICON && meta.icon ? getItemIconUrl(meta.icon) : row.iconUrl,
    };
  };
  const itemLink = (row: EnrichedAuctionRow, comparison: ItemAnalyticsDetails) => ({
    href: getWowheadItemUrl(row.itemId, flavor, row.petSpeciesId, row.suffixId, getActiveLanguage()),
    'data-disable-wowhead-touch-tooltip': 'true',
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      event.stopPropagation();
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onSelectItem(row, comparison);
    },
  });
  const [section, setSection] = useState<AnalyticsSection>('overview');
  const [moversView, setMoversView] = useState<'deals' | 'gainers'>('deals');
  const [mobileSection, setMobileSection] = useState<MobileSection>('map');
  const [mapMetric, setMapMetric] = useState<MapMetric>('gold');
  const [mobileCatSheet, setMobileCatSheet] = useState(false);
  const [, refreshIcons] = useState(0);

  const mapSource = useMemo(() => {
    if (!analytics) return [];
    return mapMetric === 'gold'
      ? analytics.blockMapByGold
      : analytics.blockMapByUnits;
  }, [analytics, mapMetric]);

  useEffect(() => {
    if (!analytics) return;
    const lists = {
      deals: analytics.deals,
      gainers: analytics.gainers,
      stable: analytics.stableAnchors,
      volume: analytics.volumeMovers,
      map: mapSource,
    };
    let items: MarketAnalyticsItem[];
    // Money Makers loads and hydrates its own items.
    if (variant === 'mobile') items = mobileSection === 'money' || mobileSection === 'timing' ? [] : lists[mobileSection];
    else if (section === 'overview') {
      items = [...mapSource, ...lists.deals.slice(0, 7), ...lists.gainers.slice(0, 7),
        ...lists.stable.slice(0, 7), ...lists.volume.slice(0, 7)];
    } else if (section === 'movers') items = lists[moversView];
    else if (section === 'money') items = [...lists.deals, ...lists.stable, ...lists.gainers];
    else if (section === 'timing') items = [];
    else items = lists[section];

    const needsLocalizedName = Boolean(toWowheadLocale(lang));
    const ids = [...new Set(items.map(({ row }) => row)
      .filter((row) => !row.isPetCage && row.itemId > 0 && (
        (row.icon === DEFAULT_ITEM_ICON && !getCachedWowheadTooltipMeta(row.itemId, flavor, lang))
        || (needsLocalizedName && !hasCachedWowheadTooltipMeta(row.itemId, flavor, lang))
      ))
      .map((row) => row.itemId))];
    if (ids.length === 0) return;
    let active = true;
    const hydrate = async () => {
      for (let i = 0; active && i < ids.length; i += 12) {
        const hydrated = await snapshotClient.hydrateWowheadItems(ids.slice(i, i + 12), flavor);
        if (active && Object.keys(hydrated).length > 0) refreshIcons((version) => version + 1);
      }
    };
    void hydrate().catch(() => undefined);
    return () => { active = false; };
  }, [analytics, flavor, lang, mapSource, mobileSection, moversView, section, variant]);

  const itemAnalytics = ({ row, ...metrics }: MarketAnalyticsItem, source: ItemAnalyticsDetails['source']): ItemAnalyticsDetails =>
    ({ ...metrics, hours: windowHours, source });

  const treemapRects = useMemo(
    () =>
      computeSquarifiedTreemap(
        mapSource,
        mapMetric,
        variant === 'mobile' ? 600 : 1000,
        variant === 'mobile' ? 460 : 460,
      ),
    [mapSource, mapMetric, variant],
  );

  const totalGlobalGold = useMemo(() => {
    if (!analytics) return 1;
    return Math.max(
      1,
      analytics.categories.reduce((acc, c) => acc + c.totalMarketValue, 0),
    );
  }, [analytics]);

  const activeCategoryLabel = useMemo(() => {
    if (activeCategory === 'all') return t('DEAL_ALL_SECTORS');
    const found = analytics?.categories.find((c) => c.id === activeCategory);
    return found ? localizeCategoryId(found.id, found.label) : activeCategory;
  }, [activeCategory, analytics, lang]);

  const windowLabel =
    windowHours === 24 ? t('HISTORY_RANGE_24H') : windowHours === 168 ? t('HISTORY_RANGE_7D') : t('HISTORY_RANGE_30D');

  const renderBlockMap = (isMobile: boolean) => {
    if (treemapRects.length === 0) {
      return (
        <div className="ms-an-empty">
          {t('DEAL_EMPTY_BLOCK')}
        </div>
      );
    }
    return (
      <div
        className={`ms-an-treemap ${isMobile ? 'is-mobile' : ''}`}
        role="region"
        aria-label={t('WEB_AN_BLOCK_MAP_ARIA')}
      >
        {treemapRects.map((rect) => {
          const { item } = rect;
          const row = displayRow(item.row);
          const tone = getTileTone(item.priceChangePct, item.observations);
          const qColor = QUALITY_COLORS[row.quality] ?? '#f0f4fa';
          const iconSrc =
            row.iconUrl || getItemIconUrl(row.icon ?? DEFAULT_ITEM_ICON);
          const isLarge = rect.wPct >= 16 && rect.hPct >= 20;
          const isMedium = rect.wPct >= 10 && rect.hPct >= 13;
          const isTiny = rect.wPct < 7 || rect.hPct < 10;

          return (
            <a
              key={row.itemKey}
              className="ms-an-tile"
              {...itemLink(row, itemAnalytics(item, 'block'))}
              style={{
                left: `${rect.xPct}%`,
                top: `${rect.yPct}%`,
                width: `${rect.wPct}%`,
                height: `${rect.hPct}%`,
              }}
              aria-label={fmt('WEB_AN_TILE_ARIA', { name: row.name, count: row.totalQty.toLocaleString() })}
            >
              <div
                className="ms-an-tile-inner"
                style={{
                  background: tone.bg,
                  borderColor: tone.border,
                }}
              >
                {!isTiny && (
                  <div className="ms-an-tile-head">
                    <img
                      src={iconSrc}
                      alt=""
                      className="ms-an-tile-icon"
                      style={{ borderColor: qColor }}
                      loading="lazy"
                    />
                    <span
                      className="ms-an-tile-name"
                      style={{ color: qColor }}
                    >
                      {row.name}
                    </span>
                  </div>
                )}
                {isTiny && (
                  <img
                    src={iconSrc}
                    alt={row.name}
                    className="ms-an-tile-icon is-solo"
                    style={{ borderColor: qColor }}
                    loading="lazy"
                  />
                )}
                {(isLarge || isMedium) && (
                  <div className="ms-an-tile-foot">
                    {isLarge && (
                      <span className="ms-an-tile-price">
                        <CopperDisplay copper={row.minPrice} />
                      </span>
                    )}
                    <span
                      className="ms-an-tile-delta"
                      style={{ color: tone.badgeColor }}
                    >
                      {mapMetric === 'units' && !isLarge
                        ? `x${row.totalQty.toLocaleString()}`
                        : formatSignedPct(
                            item.priceChangePct,
                            item.observations,
                          )}
                    </span>
                  </div>
                )}
              </div>
            </a>
          );
        })}
      </div>
    );
  };

  // ================================================================
  // DEDICATED MOBILE ANALYTICS VIEW
  // ================================================================
  if (variant === 'mobile') {
    const macro = analytics?.macro;
    const renderMobileRows = (
      items: MarketAnalyticsItem[],
      mode: Leaderboard,
      emptyMsg: string,
      note?: string,
    ) => {
      if (items.length === 0) {
        return <div className="ms-m-pager">{emptyMsg}</div>;
      }
      return (
        <div>
          {note && <div className="ms-m-pager ms-an-ranking-note">{note}</div>}
          {items.map((it) => {
            const row = displayRow(it.row);
            const color = QUALITY_COLORS[row.quality] ?? '#ffffff';
            const iconSrc =
              row.iconUrl || getItemIconUrl(row.icon ?? DEFAULT_ITEM_ICON);

            let badge = '';
            let badgeColor = '#cbd5e1';
            let metaLine: ReactNode = '';

            if (mode === 'deals') {
              badge = `${formatPercent(it.dealPctOfMedian, 0, false, lang)}`;
              badgeColor = '#6ee7b7';
              metaLine = `${formatSignedPct(it.priceChangePct, it.observations, lang)} · ${windowLabel} · ×${formatInt(row.totalQty, lang)}`;
            } else if (mode === 'gainers') {
              badge = formatSignedPct(it.priceChangePct, it.observations, lang);
              badgeColor = '#fca5a5';
              metaLine = `${localizeCatalogLabel(row.category, lang)} · ×${formatInt(row.totalQty, lang)}`;
            } else if (mode === 'stable') {
              badge = `${formatPercent(it.stabilityScore, 0, false, lang)} ${t('DEAL_LEGEND_STABLE')}`;
              badgeColor = '#f3d078';
              const volatility = describeVolatility(it.volatilityPct);
              metaLine = (
                <>
                  {t('AN_M_VOLATILITY')} <span style={{ color: volatility.color }}>{volatility.text}</span>
                  {` · ×${formatInt(row.totalQty, lang)}`}
                </>
              );
            } else {
              badge = `×${formatInt(row.totalQty, lang)}`;
              badgeColor = '#93c5fd';
              const deltaStr =
                it.observations >= 2 && it.qtyDelta !== 0
                  ? `${it.qtyDelta > 0 ? '+' : ''}${formatInt(it.qtyDelta, lang)} · `
                  : '';
              metaLine = `${deltaStr}${fmt('DEAL_LOTS', { count: formatInt(row.listings, lang) })}`;
            }

            return (
              <a
                key={row.itemKey}
                className="ms-m-row ms-an-item-link"
                {...itemLink(row, itemAnalytics(it, mode))}
              >
                <img
                  src={iconSrc}
                  alt=""
                  className="ms-m-icon"
                  style={{ borderColor: color }}
                  loading="lazy"
                />
                <div className="ms-m-row-mid">
                  <div className="ms-m-item-name" style={{ color }}>
                    {row.name}
                  </div>
                  <div className="ms-m-item-meta">{metaLine}</div>
                </div>
                <div className="ms-m-row-right">
                  <div className="ms-m-price">
                    <CopperDisplay copper={row.minPrice} />
                  </div>
                  <div
                    className="ms-m-qty"
                    style={{ color: badgeColor, fontWeight: 700 }}
                  >
                    {badge}
                  </div>
                </div>
              </a>
            );
          })}
        </div>
      );
    };

    return (
      <div className="ms-an-mobile-wrap" data-testid="mobile-analytics-panel">
        <div className="ms-m-search-strip">
          <div className="ms-m-chips">
            {([24, 168, 720] as const).map((hrs) => (
              <button
                key={hrs}
                type="button"
                className={`ms-m-chip ${windowHours === hrs ? 'is-active' : ''}`}
                onClick={() => onWindowHoursChange(hrs)}
              >
                {hrs === 24 ? '24h' : hrs === 168 ? '7d' : '30d'}
              </button>
            ))}
            <button
              type="button"
              className={`ms-m-chip ${activeCategory !== 'all' ? 'is-active' : ''}`}
              onClick={() => setMobileCatSheet(true)}
            >
              {activeCategoryLabel} ▾
            </button>
            {mobileSection === 'map' && (
              <button
                type="button"
                className="ms-m-chip is-active"
                onClick={() =>
                  setMapMetric((m) => (m === 'gold' ? 'units' : 'gold'))
                }
              >
                {t('WEB_AN_SIZE_LABEL')} {mapMetric === 'gold' ? t('DEAL_GOLD_CAP') : t('DEAL_UNIT_TRAFFIC')}
              </button>
            )}
          </div>

          <div className="ms-m-chips">
            {(
              [
                ['map', t('DEAL_BLOCK_MAP_TITLE').split(' ')[0] || t('WEB_AN_BLOCK_MAP_SHORT')],
                ['deals', t('DEAL_BTN_DEALS')],
                ['gainers', t('DEAL_BTN_SURGES')],
                ['stable', t('DEAL_BTN_STABLE')],
                ['volume', t('DEAL_BTN_VOLUME')],
                ...(moneyMakers ? [['money', t('MS_TAB_MONEY')] as const] : []),
                ...(timing ? [['timing', t('TIMING_TAB')] as const] : []),
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`ms-m-chip ${mobileSection === key ? 'is-active' : ''}`}
                onClick={() => setMobileSection(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {mobileSection === 'timing' && timing ? (
          <div style={{ padding: '10px 12px' }}>
            <MarketTimingPanel report={timing.report} loaded={timing.loaded} lang={lang} selectedKey={timing.selectedKey} onSelectKey={timing.onSelectKey} />
          </div>
        ) : mobileSection === 'money' && moneyMakers ? (
          <div className="ms-an-m-money">{moneyMakers}</div>
        ) : loading && !analytics ? (
          <div className="ms-m-pager">{fmt('DEAL_LOADING', { window: windowLabel })}</div>
        ) : error ? (
          <div className="ms-m-pager">{error}</div>
        ) : !analytics || !macro ? (
          <div className="ms-m-pager">{t('DEAL_NO_SNAPSHOT')}</div>
        ) : mobileSection === 'map' ? (
          <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div className="ms-an-m-kpis">
              <div className="ms-an-m-kpi">
                <span className="ms-an-kpi-lbl">{t('DEAL_COL_MARKET_CAP')}</span>
                <strong className="ms-an-kpi-val">
                  <CopperDisplay copper={macro.totalMarketValue} />
                </strong>
              </div>
              <div className="ms-an-m-kpi">
                <span className="ms-an-kpi-lbl">{t('MS_KPI_SUPPLY')}</span>
                <strong className="ms-an-kpi-val">
                  {fmt('DEAL_UNITS', { count: formatInt(macro.totalUnits, lang) })}
                </strong>
              </div>
              <div className="ms-an-m-kpi">
                <span className="ms-an-kpi-lbl">{fmt('DEAL_KPI_BREADTH', { window: windowLabel })}</span>
                <strong className="ms-an-kpi-val" style={{ fontSize: '12px' }}>
                  <span style={{ color: '#6ee7b7' }}>▲{formatInt(macro.risingCount, lang)}</span>{' '}
                  · <span style={{ color: '#94a3b8' }}>●{formatInt(macro.stableCount, lang)}</span>{' '}
                  · <span style={{ color: '#fca5a5' }}>▼{formatInt(macro.fallingCount, lang)}</span>
                </strong>
              </div>
              <div className="ms-an-m-kpi">
                <span className="ms-an-kpi-lbl">{t('AN_M_SNAPSHOTS')}</span>
                <strong className="ms-an-kpi-val">
                  {fmt(macro.sampledCaptures === 1 ? 'DEAL_CAPTURE_ONE' : 'DEAL_CAPTURE_MANY', { count: formatInt(macro.sampledCaptures, lang) })}
                </strong>
              </div>
            </div>

            {renderBlockMap(true)}

            <div className="ms-an-legend">
              <span>{t('DEAL_TIP_INSPECT')}</span>
              <span>
                <i style={{ background: '#15803d' }} /> {t('DEAL_LEGEND_SURGE')}
                <i style={{ background: '#334155', marginLeft: 8 }} /> {t('DEAL_LEGEND_STABLE')}
                <i style={{ background: '#991b1b', marginLeft: 8 }} /> {t('DEAL_LEGEND_DEAL')}
              </span>
            </div>

            <div className="ms-an-sector-card">
              <div className="ms-an-card-title">{t('MS_SECTORS')} · {t('MS_SHARE')}</div>
              {analytics.categories.slice(0, 8).map((cat) => {
                const share = Math.round(
                  (cat.totalMarketValue / totalGlobalGold) * 100,
                );
                return (
                  <button
                    key={cat.id}
                    type="button"
                    className={`ms-an-sector-row ${activeCategory === cat.id ? 'is-active' : ''}`}
                    onClick={() =>
                      onCategoryChange(activeCategory === cat.id ? 'all' : cat.id)
                    }
                  >
                    <span>{localizeCategoryId(cat.id, cat.label)}</span>
                    <span style={{ color: '#9fb0c7', fontSize: '11px' }}>
                      {fmt('DEAL_QTY', { count: formatInt(cat.totalUnits, lang) })} · {formatPercent(share, 0, false, lang)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : mobileSection === 'deals' ? (
          renderMobileRows(
            analytics.deals,
            'deals',
            macro.sampledCaptures < 2
              ? fmt('DEAL_EMPTY_DEALS_NEED', { window: windowLabel })
              : t('DEAL_EMPTY_DEALS'),
          )
        ) : mobileSection === 'gainers' ? (
          renderMobileRows(
            analytics.gainers,
            'gainers',
            macro.sampledCaptures < 2
              ? fmt('DEAL_EMPTY_SURGES_NEED', { window: windowLabel })
              : t('DEAL_EMPTY_SURGES'),
          )
        ) : mobileSection === 'stable' ? (
          renderMobileRows(
            analytics.stableAnchors,
            'stable',
            t('DEAL_EMPTY_STABLE'),
          )
        ) : (
          renderMobileRows(
            analytics.volumeMovers,
            'volume',
            t('DEAL_EMPTY_VOLUME'),
            volumeMoversRanking(),
          )
        )}

        {mobileCatSheet && analytics && (
          <div
            className="ms-m-sheet-backdrop"
            onClick={() => setMobileCatSheet(false)}
          >
            <div className="ms-m-sheet" onClick={(e) => e.stopPropagation()}>
              <div className="ms-m-sheet-header">
                <strong style={{ color: '#f3d078' }}>{t('MS_SECTORS')}</strong>
                <button
                  type="button"
                  className="ms-m-pill-btn"
                  onClick={() => setMobileCatSheet(false)}
                >
                  {t('AH_CLOSE')}
                </button>
              </div>
              <div className="ms-m-sheet-body">
                <button
                  type="button"
                  className={`ms-m-cat-item ${activeCategory === 'all' ? 'is-active' : ''}`}
                  onClick={() => {
                    onCategoryChange('all');
                    setMobileCatSheet(false);
                  }}
                >
                  <span>{t('DEAL_ALL_SECTORS')}</span>
                </button>
                {analytics.categories.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    className={`ms-m-cat-item ${activeCategory === cat.id ? 'is-active' : ''}`}
                    onClick={() => {
                      onCategoryChange(cat.id);
                      setMobileCatSheet(false);
                    }}
                  >
                    <span>{localizeCategoryId(cat.id, cat.label)}</span>
                    <span style={{ color: '#9fb0c7' }}>
                      {fmt(cat.itemCount === 1 ? 'DEAL_ITEM_ONE' : 'DEAL_ITEM_MANY', { count: formatInt(cat.itemCount, lang) })}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ================================================================
  // DESKTOP ANALYTICS WORKSPACE (AH-Style Layout + TSM / Block Map)
  // ================================================================
  const macro = analytics?.macro;

  const renderDesktopTable = (
    title: string,
    subtitle: string,
    items: MarketAnalyticsItem[],
    mode: Leaderboard,
    limit?: number,
  ) => {
    const list = limit ? items.slice(0, limit) : items;
    return (
      <section className="ms-an-card">
        <div className="ms-an-card-head">
          <div>
            <h3 className="ms-an-card-title">{title}</h3>
            <p className="ms-an-card-sub">{subtitle}</p>
          </div>
          {limit && items.length > limit && (
            <button
              type="button"
              className="ms-btn"
              onClick={() => {
                if (mode === 'deals' || mode === 'gainers') {
                  setMoversView(mode);
                  setSection('movers');
                } else setSection(mode);
              }}
            >
              {t('WEB_AN_VIEW_ALL')}
            </button>
          )}
        </div>

        {list.length === 0 ? (
          <div className="ms-an-empty-inline">
            {macro && macro.sampledCaptures < 2 &&
            (mode === 'deals' || mode === 'gainers')
              ? fmt('DEAL_EMPTY_DEALS_NEED', { window: windowLabel })
              : t('AHJ_NO_MATCH')}
          </div>
        ) : (
          <div className="ms-an-table-wrap">
            <table className={`ms-table ms-an-table${limit ? ' ms-an-table-compact' : ''}`}>
              <thead>
                <tr>
                  <th>{t('AH_COL_ITEM')}</th>
                  <th>{t('DEAL_COL_UNIT_PRICE')}</th>
                  {!limit && <th>
                    {mode === 'stable'
                      ? fmt('DEAL_COL_WINDOW_AVG', { window: windowLabel })
                      : mode === 'volume'
                        ? t('DEAL_COL_MARKET_CAP')
                        : fmt('DEAL_COL_WINDOW_MEDIAN', { window: windowLabel })}
                  </th>}
                  {!limit && <th>{t('DEAL_COL_SUPPLY')}</th>}
                  <th className="ms-an-signal">
                    {mode === 'deals'
                      ? t('DEAL_COL_PCT_MEDIAN')
                      : mode === 'gainers'
                        ? fmt('DEAL_COL_WINDOW_SURGE', { window: windowLabel })
                        : mode === 'stable'
                          ? t('DEAL_COL_STABILITY')
                          : t('DEAL_COL_UNIT_CHANGE')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((it) => {
                  const row = displayRow(it.row);
                  const details = itemAnalytics(it, mode);
                  const qColor = QUALITY_COLORS[row.quality] ?? '#ffffff';
                  const iconSrc =
                    row.iconUrl ||
                    getItemIconUrl(row.icon ?? DEFAULT_ITEM_ICON);

                  return (
                    <tr
                      key={row.itemKey}
                      className="ms-row-clickable"
                      onClick={() => onSelectItem(row, details)}
                    >
                      <td>
                        <a className="ms-an-item-cell ms-an-item-link" {...itemLink(row, details)}>
                          <img
                            src={iconSrc}
                            alt=""
                            className="ms-an-row-icon"
                            style={{ borderColor: qColor }}
                            loading="lazy"
                          />
                          <div className="ms-an-item-text">
                            <span
                              className="ms-an-item-title"
                              style={{ color: qColor }}
                            >
                              {row.name}
                            </span>
                            <span className="ms-an-item-cat">
                              {localizeCatalogLabel(row.category, lang)}
                            </span>
                          </div>
                        </a>
                      </td>
                      <td>
                        <CopperDisplay copper={row.minPrice} />
                      </td>
                      {!limit && <td>
                        <CopperDisplay
                          copper={
                            mode === 'stable'
                              ? it.windowAvgPrice
                              : mode === 'volume'
                                ? it.marketValueCopper
                                : it.windowMedianPrice
                          }
                        />
                      </td>}
                      {!limit && <td className="ms-an-supply">
                        {formatInt(row.totalQty, lang)}
                        <span className="ms-an-muted">
                          {fmt('DEAL_LOTS', { count: formatInt(row.listings, lang) })}
                        </span>
                      </td>}
                      <td className="ms-an-signal">
                        {mode === 'deals' && (
                          <span className="ms-an-value is-deal">
                            {formatPercent(it.dealPctOfMedian, 0, false, lang)}
                          </span>
                        )}
                        {mode === 'gainers' && (
                          <span className="ms-an-value is-surge">
                            {formatSignedPct(it.priceChangePct, it.observations)}
                          </span>
                        )}
                        {mode === 'stable' && (() => {
                          const volatility = describeVolatility(it.volatilityPct);
                          return (
                            <>
                              <span className="ms-an-value is-stable">
                                {formatPercent(it.stabilityScore, 0, false, lang)}
                              </span>
                              <span className="ms-an-muted" title={t('AN_INTRADAY_NOTE')}>
                                {t('AN_M_VOLATILITY')} <span style={{ color: volatility.color }}>{volatility.text}</span>
                              </span>
                            </>
                          );
                        })()}
                        {mode === 'volume' && (
                          <span className="ms-an-value is-vol">
                            {it.observations >= 2
                              ? `${it.qtyDelta > 0 ? '+' : ''}${formatInt(it.qtyDelta, lang)}`
                              : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  };

  return (
    <section
      className="ms-panel ms-an-desktop"
      aria-label={t('MS_TITLE')}
      data-testid="desktop-analytics-panel"
    >
      {/* Top Toolbar */}
      <div className="ms-an-toolbar">
        <div className="ms-an-tabs" role="tablist" aria-label={t('MS_TITLE')}>
          {(
            [
              ['overview', t('MS_TAB_OVERVIEW')],
              ['movers', t('MS_TAB_MOVERS')],
              ['stable', t('MS_TAB_STABLE')],
              ['volume', t('DEAL_VOLUME_TITLE')],
              ...(moneyMakers ? [['money', t('MS_TAB_MONEY')] as const] : []),
              ...(timing ? [['timing', t('TIMING_TAB')] as const] : []),
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={section === key}
              className={`ms-an-tab-btn ${section === key ? 'is-active' : ''}`}
              onClick={() => setSection(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="ms-an-controls">
          {section === 'overview' && <div className="ms-an-seg" role="group" aria-label={t('DEAL_BLOCK_MAP_TITLE')}>
            <button
              type="button"
              className={`ms-an-seg-btn ${mapMetric === 'gold' ? 'is-active' : ''}`}
              onClick={() => setMapMetric('gold')}
            >
              {t('DEAL_GOLD_CAP')}
            </button>
            <button
              type="button"
              className={`ms-an-seg-btn ${mapMetric === 'units' ? 'is-active' : ''}`}
              onClick={() => setMapMetric('units')}
            >
              {t('DEAL_UNIT_TRAFFIC')}
            </button>
          </div>}

          <div className="ms-an-seg" role="group" aria-label={t('MS_KPI_WINDOW')}>
            {([24, 168, 720] as const).map((hrs) => (
              <button
                key={hrs}
                type="button"
                className={`ms-an-seg-btn ${windowHours === hrs ? 'is-active' : ''}`}
                onClick={() => onWindowHoursChange(hrs)}
              >
                {hrs === 24 ? t('HISTORY_RANGE_24H') : hrs === 168 ? t('HISTORY_RANGE_7D') : t('HISTORY_RANGE_30D')}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Macro KPI Strip */}
      {macro && (
        <div className="ms-an-kpi-grid">
          <div className="ms-an-kpi-card">
            <span className="ms-an-kpi-lbl">
              {activeCategory === 'all' ? t('DEAL_KPI_TOTAL_VALUE') : fmt('DEAL_KPI_CATEGORY_VALUE', { category: activeCategoryLabel })}
            </span>
            <strong className="ms-an-kpi-val">
              <CopperDisplay copper={macro.totalMarketValue} />
            </strong>
            <span className="ms-an-kpi-sub">
              {eraLabel} · {marketLabel} · {localizeFactionName(faction)}
            </span>
            {(analytics?.excludedOutliers?.length ?? 0) > 0 && (
              <span
                className="ms-an-kpi-sub ms-an-outliers"
                data-testid="excluded-outliers"
              >
                {fmt(analytics!.excludedOutliers!.length === 1 ? 'DEAL_OUTLIER_ONE' : 'DEAL_OUTLIER_MANY', {
                  items: analytics!.excludedOutliers!.map((o) => o.name).join(', '),
                })}
              </span>
            )}
          </div>

          <div className="ms-an-kpi-card">
            <span className="ms-an-kpi-lbl">{t('MS_KPI_SUPPLY')}</span>
            <strong className="ms-an-kpi-val">
              {fmt('DEAL_UNITS', { count: formatInt(macro.totalUnits, lang) })}
            </strong>
            <span className="ms-an-kpi-sub">
              {fmt('DEAL_LISTINGS_ITEMS', {
                listings: formatInt(macro.totalListings, lang),
                items: formatInt(macro.uniqueItems, lang),
              })}
            </span>
          </div>

          <div className="ms-an-kpi-card">
            <span className="ms-an-kpi-lbl">{fmt('DEAL_KPI_BREADTH', { window: windowLabel })}</span>
            <strong className="ms-an-kpi-val">
              <span style={{ color: '#4ade80' }}>▲ {formatInt(macro.risingCount, lang)}</span>
              {'  '}
              <span style={{ color: '#94a3b8' }}>● {formatInt(macro.stableCount, lang)}</span>
              {'  '}
              <span style={{ color: '#f87171' }}>▼ {formatInt(macro.fallingCount, lang)}</span>
            </strong>
            <span className="ms-an-kpi-sub">
              {t('MS_KPI_BREADTH_SUB')}
            </span>
          </div>

          <div className="ms-an-kpi-card">
            <span className="ms-an-kpi-lbl">{t('MS_KPI_WINDOW')}</span>
            <strong className="ms-an-kpi-val">
              {fmt(macro.sampledCaptures === 1 ? 'DEAL_CAPTURE_ONE' : 'DEAL_CAPTURE_MANY', { count: formatInt(macro.sampledCaptures, lang) })}
            </strong>
            <span className="ms-an-kpi-sub">
              {fmt('DEAL_KPI_SAMPLED', { window: windowLabel })}
            </span>
          </div>
        </div>
      )}

      {/* AH-Style 2-Column Workspace: Sector Sidebar + Main Analytics */}
      <div className="ms-an-workspace">
        <aside className="ms-an-sidebar" aria-label={t('MS_SECTORS')}>
          <div className="ms-an-sidebar-head">
            <span>{t('MS_SECTORS')}</span>
            <span>{t('MS_SHARE')}</span>
          </div>
          <button
            type="button"
            className={`ms-an-cat-btn ${activeCategory === 'all' ? 'is-active' : ''}`}
            onClick={() => onCategoryChange('all')}
          >
            <div className="ms-an-cat-top">
              <span>{t('DEAL_ALL_SECTORS')}</span>
              <span>{formatPercent(100, 0, false, lang)}</span>
            </div>
          </button>

          {analytics?.categories.map((cat) => {
            const share = Math.max(
              1,
              Math.round((cat.totalMarketValue / totalGlobalGold) * 100),
            );
            return (
              <button
                key={cat.id}
                type="button"
                className={`ms-an-cat-btn ${activeCategory === cat.id ? 'is-active' : ''}`}
                onClick={() =>
                  onCategoryChange(activeCategory === cat.id ? 'all' : cat.id)
                }
              >
                <div className="ms-an-cat-top">
                  <span>{localizeCategoryId(cat.id, cat.label)}</span>
                  <span>{formatPercent(share, 0, false, lang)}</span>
                </div>
                <div className="ms-an-cat-sub">
                  <span>{fmt('DEAL_QTY', { count: formatInt(cat.totalUnits, lang) })}</span>
                  <span
                    style={{
                      color:
                        cat.avgChangePct > 2
                          ? '#4ade80'
                          : cat.avgChangePct < -2
                            ? '#f87171'
                            : '#94a3b8',
                    }}
                  >
                    {formatPercent(cat.avgChangePct, 1, true, lang)}
                  </span>
                </div>
                <div className="ms-an-cat-bar">
                  <div style={{ width: `${Math.min(100, share)}%` }} />
                </div>
              </button>
            );
          })}
        </aside>

        <div className="ms-an-content">
          {section === 'timing' && timing ? (
            <MarketTimingPanel report={timing.report} loaded={timing.loaded} lang={lang} selectedKey={timing.selectedKey} onSelectKey={timing.onSelectKey} />
          ) : section === 'money' && moneyMakers ? (
            moneyMakers
          ) : loading && !analytics ? (
            <div className="ms-an-empty">
              {fmt('DEAL_LOADING', { window: windowLabel })}
            </div>
          ) : error ? (
            <div className="ms-an-empty">{error}</div>
          ) : !analytics ? (
            <div className="ms-an-empty">{t('DEAL_NO_SNAPSHOT')}</div>
          ) : section === 'overview' ? (
            <>
              <section className="ms-an-card">
                <div className="ms-an-card-head">
                  <div>
                    <h3 className="ms-an-card-title">
                      {t('DEAL_BLOCK_MAP_TITLE')} ({activeCategoryLabel})
                    </h3>
                    <p className="ms-an-card-sub">
                      {fmt('DEAL_BLOCK_MAP_SUB', {
                        metric: mapMetric === 'gold' ? t('DEAL_SIZE_GOLD') : t('DEAL_SIZE_UNITS'),
                        window: windowLabel,
                      })}
                    </p>
                  </div>
                  <div className="ms-an-legend">
                    <span>
                      <i style={{ background: '#15803d' }} /> {t('DEAL_LEGEND_SURGE')}
                    </span>
                    <span>
                      <i style={{ background: '#334155' }} /> {t('DEAL_LEGEND_STABLE')}
                    </span>
                    <span>
                      <i style={{ background: '#7f1d1d' }} /> {t('DEAL_LEGEND_DEAL')}
                    </span>
                  </div>
                </div>
                {renderBlockMap(false)}
              </section>

              <div className="ms-an-two-col">
                {renderDesktopTable(
                  t('DEAL_DEALS_TITLE'),
                  fmt('DEAL_DEALS_SUB', { window: windowLabel }),
                  analytics.deals,
                  'deals',
                  7,
                )}
                {renderDesktopTable(
                  t('DEAL_SURGES_TITLE'),
                  fmt('DEAL_SURGES_SUB', { window: windowLabel }),
                  analytics.gainers,
                  'gainers',
                  7,
                )}
              </div>

              <div className="ms-an-two-col">
                {renderDesktopTable(
                  t('DEAL_STABLE_TITLE'),
                  t('DEAL_STABLE_SUB'),
                  analytics.stableAnchors,
                  'stable',
                  7,
                )}
                {renderDesktopTable(
                  t('DEAL_VOLUME_TITLE'),
                  volumeMoversRanking(),
                  analytics.volumeMovers,
                  'volume',
                  7,
                )}
              </div>
            </>
          ) : section === 'movers' ? (
            <>
              <div className="ms-an-movers-switch" role="group" aria-label={t('MS_TAB_MOVERS')}>
                <button type="button" className="ms-an-tab-btn" aria-pressed={moversView === 'deals'}
                  onClick={() => setMoversView('deals')}>{t('DEAL_DEALS_TITLE')}</button>
                <button type="button" className="ms-an-tab-btn" aria-pressed={moversView === 'gainers'}
                  onClick={() => setMoversView('gainers')}>{t('DEAL_SURGES_TITLE')}</button>
              </div>
              {moversView === 'deals'
                ? renderDesktopTable(t('DEAL_DEALS_TITLE'), fmt('DEAL_DEALS_SUB', { window: windowLabel }), analytics.deals, 'deals')
                : renderDesktopTable(t('DEAL_SURGES_TITLE'), fmt('DEAL_SURGES_SUB', { window: windowLabel }), analytics.gainers, 'gainers')}
            </>
          ) : section === 'stable' ? (
            renderDesktopTable(
              t('DEAL_STABLE_TITLE'),
              t('DEAL_STABLE_SUB'),
              analytics.stableAnchors,
              'stable',
            )
          ) : (
            renderDesktopTable(
              t('DEAL_VOLUME_TITLE'),
              volumeMoversRanking(),
              analytics.volumeMovers,
              'volume',
            )
          )}
        </div>
      </div>
    </section>
  );
}
