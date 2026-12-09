import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_ITEM_ICON,
  FLAVORS,
  getItemIconUrl,
  getWowheadItemUrl,
  type FactionPartition,
  type FlavorId,
  type PriceHistoryPoint,
} from '@marketsync/shared';
import { CopperDisplay } from './CopperDisplay.js';
import { ItemBadge } from './ItemBadge.js';
import { ItemHistory } from './ItemHistory.js';
import { ItemTooltip, useItemTooltip } from './ItemTooltip.js';
import {
  CRAFT_SALE_FEE,
  createCraftEvaluator,
  loadRecipeCatalog,
  type CraftQuotes,
  type RecipeCatalog,
} from '../lib/craftProfit.js';
import { ForeverDisenchantBetaNotice, useForeverDisenchantBeta } from './ForeverDisenchantBeta.js';
import { computeItemAnalytics } from '../lib/itemAnalytics.js';
import {
  marketLabel,
  NEUTRAL_AH_CUT_PERCENT,
  recipesMaking,
  recipesUsing,
  type ItemMarketRow,
} from '../lib/itemInsights.js';
import { describeVolatility, type ItemAnalyticsDetails } from '../lib/marketAnalytics.js';
import { describeSales, describeShelfTime, type MarketStats } from '../lib/marketStats.js';
import { ItemTimingCard } from './TimingWindows.js';
import type { CraftTiming, TimingItemProfile } from '../lib/timingAnalytics.js';
import { HISTORY_RANGE_LABELS, type HistoryHours } from '../lib/priceHistory.js';
import { snapshotClient, type EnrichedAuctionRow } from '../lib/snapshotClient.js';
import { fmt, getActiveLanguage, t, useLanguage } from '../i18n/index.js';
import {
  formatCaptureDate,
  formatInt,
  formatNumber,
  formatPercent,
  localizeFactionName,
  localizeFlavorShort,
  localizeMarketLabel,
  localizePartitionLabel,
} from '../i18n/format.js';
import { localizeCatalogLabel } from '../i18n/catalogLabels.js';

function SignedMoney({ value }: { value: number }) {
  const rounded = Math.round(value);
  return (
    <span className={rounded > 0 ? 'is-up' : rounded < 0 ? 'is-down' : undefined}>
      {rounded > 0 ? '+' : rounded < 0 ? '−' : ''}
      <CopperDisplay copper={Math.abs(rounded)} />
    </span>
  );
}

function Money({ value }: { value: number }) {
  return (
    <span>
      {value < 0 ? '−' : ''}
      <CopperDisplay copper={Math.abs(Math.round(value))} />
    </span>
  );
}

export interface ItemAnalyticsPageProps {
  item: EnrichedAuctionRow;
  flavor: FlavorId;
  partitionKey: string;
  partitionLabel: string;
  faction: FactionPartition;
  historyPoints: PriceHistoryPoint[];
  historyLoading: boolean;
  historyFailures: number;
  historyHours: HistoryHours;
  onHistoryHoursChange: (hours: HistoryHours) => void;
  captureTimestamp?: number;
  isArchive?: boolean;
  returnLabel: string;
  onBack: () => void;
  onCollapseToModal: () => void;
  detailsUrl: string;
  comparison?: ItemAnalyticsDetails;
  onViewVariant?: (item: EnrichedAuctionRow) => void;
  onViewParent?: () => void;
  onAddToShoppingList?: (item: EnrichedAuctionRow, qty: number, maxPriceCopper?: number) => void;
  canCreateAlert: boolean;
  onQuickAlert?: (item: EnrichedAuctionRow, maxPriceCopper: number) => void;
  onSwitchMarket?: (partitionKey: string, faction: FactionPartition) => void;
  snapshotPath?: string;
  marketStats?: MarketStats | null;
  /** Best buy and sell hours for this item; null when the market has no timing data for it. */
  timingProfile?: TimingItemProfile | null;
  timingLoaded?: boolean;
  /** When to buy the materials, when a recipe makes this item. */
  timingCraft?: CraftTiming | null;
  /** What a vendor pays for this item (copper); null when none. */
  vendorSellPrice?: number | null;
}

export function ItemAnalyticsPage({
  item,
  flavor,
  partitionKey,
  partitionLabel,
  faction,
  historyPoints,
  historyLoading,
  historyFailures,
  historyHours,
  onHistoryHoursChange,
  captureTimestamp,
  isArchive,
  returnLabel,
  onBack,
  onCollapseToModal,
  detailsUrl,
  onViewVariant,
  onViewParent,
  onAddToShoppingList,
  canCreateAlert,
  onQuickAlert,
  onSwitchMarket,
  snapshotPath,
  marketStats,
  timingProfile,
  timingLoaded = false,
  timingCraft = null,
  vendorSellPrice = null,
}: ItemAnalyticsPageProps) {
  const lang = useLanguage();
  const [qty, setQty] = useState(1);
  const [deBeta, setDeBeta] = useForeverDisenchantBeta();
  const [addedFeedback, setAddedFeedback] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showAllUsedIn, setShowAllUsedIn] = useState(false);
  const [markets, setMarkets] = useState<{ key: string; rows: ItemMarketRow[] }>();
  const [catalog, setCatalog] = useState<{ flavor: FlavorId; value: RecipeCatalog }>();
  const [quotes, setQuotes] = useState<{ key: string; value: CraftQuotes }>();

  const tooltip = useItemTooltip(item, flavor);
  const marketsKey = `${snapshotPath ?? ''}|${item.itemId}`;
  const quotesKey = `${snapshotPath ?? ''}|${partitionKey}|${faction}`;

  useEffect(() => {
    setQty(1);
    setAddedFeedback(false);
    setShowAllUsedIn(false);
  }, [item.itemKey, item.variants]);

  useEffect(() => {
    if (!snapshotPath) return;
    let current = true;
    void snapshotClient
      .getItemMarkets({ path: snapshotPath, flavor, itemId: item.itemId })
      .then((rows) => {
        if (current) setMarkets({ key: marketsKey, rows });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [snapshotPath, flavor, item.itemId, marketsKey]);

  useEffect(() => {
    let current = true;
    void loadRecipeCatalog(flavor)
      .then((value) => {
        if (current) setCatalog({ flavor, value });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [flavor]);

  useEffect(() => {
    if (!snapshotPath) return;
    let current = true;
    void snapshotClient
      .getCraftQuotes({ flavor, path: snapshotPath, partitionKey, faction })
      .then((value) => {
        if (current) setQuotes({ key: quotesKey, value });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [flavor, snapshotPath, partitionKey, faction, quotesKey]);

  const marketRows = markets?.key === marketsKey ? markets.rows : null;
  const recipeCatalog = catalog?.flavor === flavor ? catalog.value : null;
  const craftQuotes = quotes?.key === quotesKey ? quotes.value : null;
  const itemStats = marketStats?.[item.itemId] ?? null;

  const timestamp = captureTimestamp ?? item.time;
  const observedPrice: PriceHistoryPoint = useMemo(
    () => ({
      timestamp,
      isoDate: new Date(timestamp * 1000).toISOString(),
      minPrice: item.minPrice,
      maxPrice: item.maxPrice,
      totalQty: item.totalQty,
      listings: item.listings,
    }),
    [timestamp, item.minPrice, item.maxPrice, item.totalQty, item.listings],
  );

  const effectiveHistory = historyPoints.length > 0 ? historyPoints : [observedPrice];

  const analytics = useMemo(
    () =>
      computeItemAnalytics({
        item,
        flavor,
        partitionKey,
        faction,
        historyPoints: effectiveHistory,
        stats: itemStats,
        marketRows,
        recipeCatalog,
        craftQuotes,
      }),
    [item, flavor, partitionKey, faction, effectiveHistory, itemStats, marketRows, recipeCatalog, craftQuotes],
  );

  const recipes = useMemo(() => {
    if (!recipeCatalog || !craftQuotes) return null;
    const evaluate = createCraftEvaluator(recipeCatalog, craftQuotes);
    const making = recipesMaking(recipeCatalog, item.itemId).map((recipe) => evaluate(recipe, 1, 'buy'));
    const using = recipesUsing(recipeCatalog, item.itemId)
      .map(({ recipe, amount }) => ({ amount, estimate: evaluate(recipe, 1, 'buy') }))
      .sort((a, b) => (b.estimate.profit ?? -Infinity) - (a.estimate.profit ?? -Infinity));
    return { making, using };
  }, [recipeCatalog, craftQuotes, item.itemId]);

  const tooltipIcon = item.icon === DEFAULT_ITEM_ICON ? tooltip.icon : undefined;
  const volatility = describeVolatility(analytics.pricing.volatilityPct);
  const salesText = describeSales(analytics.throughput.soldPerDay);
  const shelfText = describeShelfTime(analytics.throughput.shelfDays);
  const professionName = (id: number) => recipeCatalog?.professions.find((p) => p.id === id)?.name ?? '';
  const reagentName = (id: number) =>
    recipeCatalog?.items[id] ?? craftQuotes?.[id]?.name ?? fmt('WEB_ITEM_ITEM_NUMBER', { id });

  const copyDirectLink = () => {
    const absolute = `${window.location.origin}${detailsUrl}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(absolute).then(() => {
        setCopiedLink(true);
        window.setTimeout(() => setCopiedLink(false), 1800);
      }).catch(() => undefined);
    }
  };

  const netFlow = analytics.throughput.netFlowPerDay;
  const netFlowText =
    netFlow === null
      ? '—'
      : Math.abs(netFlow) < 0.5
        ? t('DEAL_LEGEND_STABLE')
        : `${netFlow > 0 ? '+' : ''}${formatInt(netFlow, lang)}/${fmt('STATS_SHELF_DAYS', { count: 1 }).replace(/^1\s*/, '').trim()}`;
  const netFlowClass =
    netFlow === null || Math.abs(netFlow) < 0.5 ? '' : netFlow < 0 ? 'is-up' : 'is-down';

  const usedInShown = showAllUsedIn ? recipes?.using ?? [] : (recipes?.using ?? []).slice(0, 12);

  return (
    <section
      className="ms-item-page"
      aria-labelledby="item-detail-title"
      data-testid="item-analytics-page"
    >
      {/* Top Navigation Bar */}
      <div className="ms-panel ms-item-page-bar">
        <div className="ms-item-page-nav">
          <button
            type="button"
            className="ms-btn ms-btn-secondary"
            data-testid="item-page-back-btn"
            onClick={onBack}
          >
            ← {returnLabel}
          </button>
          <button
            type="button"
            className="ms-btn ms-btn-ghost"
            data-testid="item-page-collapse-btn"
            onClick={onCollapseToModal}
            title={t('DETAIL_COLLAPSE_BTN')}
          >
            {t('DETAIL_COLLAPSE_BTN')}
          </button>
          {onViewParent && (
            <button
              type="button"
              className="ms-btn ms-btn-ghost"
              onClick={onViewParent}
            >
              {t('DETAIL_BACK_TO_ITEM')}
            </button>
          )}
          <button
            type="button"
            className="ms-btn ms-btn-ghost"
            data-testid="item-page-copy-link"
            onClick={copyDirectLink}
          >
            {copiedLink ? t('DETAIL_COPIED_LINK') : t('DETAIL_COPY_LINK')}
          </button>
        </div>

        <div className="ms-item-page-context">
          <span className="ms-item-context-pill">
            {localizeFlavorShort(flavor)} · {localizePartitionLabel(partitionLabel || partitionKey)} · {localizeFactionName(faction)}
          </span>
          <span className="ms-capture-time">
            {isArchive ? t('AN_MODE_DATE') : t('AHJ_LATEST')}{' '}
            <time dateTime={new Date(timestamp * 1000).toISOString()}>
              {formatCaptureDate(timestamp * 1000, lang)}
            </time>
          </span>
        </div>
      </div>

      {/* Hero Header */}
      <div className="ms-panel ms-item-page-hero">
        <div className="ms-detail-title-wrap">
          <ItemBadge
            quality={item.quality}
            category={item.category}
            isPetCage={item.isPetCage}
            icon={tooltipIcon ?? item.icon}
            iconUrl={tooltipIcon ? getItemIconUrl(tooltipIcon) : item.iconUrl}
            size="lg"
          />
          <div>
            <div className="ms-item-hero-title-row">
              <h2
                id="item-detail-title"
                className={`ms-detail-title ms-quality-text-${item.quality}`}
              >
                {item.name}
              </h2>
              <span
                className={`ms-signal-pill is-${analytics.signal.kind}`}
                title={analytics.signal.reason}
              >
                {analytics.signal.label}
              </span>
            </div>
            <div className="ms-detail-meta">
              <span>{fmt('AHJ_TT_KEY', { key: item.itemKey })}</span>
              <span>•</span>
              <span>
                {localizeCatalogLabel(item.category, lang)}
                {item.subCategory ? ` (${localizeCatalogLabel(item.subCategory, lang)})` : ''}
              </span>
              {item.itemLevel !== undefined && (
                <>
                  <span>•</span>
                  <span>{t('AH_COL_ILVL')} {item.itemLevel}</span>
                </>
              )}
              {item.reqLevel !== undefined && (
                <>
                  <span>•</span>
                  <span>{fmt('AHJ_TT_REQ_LEVEL', { level: item.reqLevel })}</span>
                </>
              )}
              <a
                className="ms-wowhead-link"
                href={getWowheadItemUrl(item.itemId, flavor, item.petSpeciesId, item.suffixId, getActiveLanguage())}
                target="_blank"
                rel="noreferrer"
                data-disable-wowhead-tooltip="true"
              >
                {t('DETAIL_WOWHEAD_LINK')}
              </a>
            </div>
            <p className="ms-muted ms-item-signal-reason">{analytics.signal.reason}</p>
          </div>
        </div>

        {!item.variants && onAddToShoppingList && (
          <div className="ms-item-page-actions">
            <div className="ms-inline-field">
              <label htmlFor="page-add-qty">{t('DEAL_COL_QTY')}</label>
              <input
                id="page-add-qty"
                type="number"
                min={1}
                max={9999}
                value={qty}
                onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
                className="ms-input ms-input-sm"
              />
            </div>
            <button
              type="button"
              className="ms-btn ms-btn-primary"
              data-testid="add-to-list-btn"
              onClick={() => {
                onAddToShoppingList(item, qty, item.minPrice);
                setAddedFeedback(true);
              }}
            >
              {addedFeedback ? t('DETAIL_ADDED_LIST_OK') : t('DETAIL_ADD_LIST_BTN')}
            </button>
            {canCreateAlert && onQuickAlert && (
              <button
                type="button"
                className="ms-btn ms-btn-secondary"
                onClick={() => onQuickAlert(item, item.minPrice)}
              >
                {t('DEAL_BTN_ALERT')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Primary KPI Strip */}
      <div className="ms-item-page-kpis">
        {vendorSellPrice ? (
          <div className="ms-stat-card" data-testid="vendor-pays">
            <span className="ms-stat-label">{t('VENDOR_PAYS')}</span>
            <strong className="ms-stat-value">
              <CopperDisplay copper={vendorSellPrice} />
            </strong>
          </div>
        ) : null}
        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('HISTORY_LOWEST_UNIT')}</span>
          <strong className="ms-stat-value">
            <CopperDisplay copper={item.minPrice} />
          </strong>
          <span className="ms-stat-sub">
            {formatPercent(analytics.pricing.pctOfMedian, 0, false, lang)}
            {analytics.pricing.spreadPct > 0 ? ` · +${formatPercent(analytics.pricing.spreadPct, 0, false, lang)}` : ''}
          </span>
        </div>

        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('DEAL_COL_WINDOW_MEDIAN')} ({HISTORY_RANGE_LABELS[historyHours]})</span>
          <strong className="ms-stat-value">
            <CopperDisplay copper={analytics.pricing.windowMedian} />
          </strong>
          <span className="ms-stat-sub">
            {t('DETAIL_WINDOW_AVG')} <CopperDisplay copper={analytics.pricing.windowAvg} />
            {analytics.pricing.priceChangePct !== null && (
              <>
                {' '}·{' '}
                <span className={analytics.pricing.priceChangePct > 0 ? 'is-up' : analytics.pricing.priceChangePct < 0 ? 'is-down' : undefined}>
                  {formatPercent(analytics.pricing.priceChangePct, 1, true, lang)}
                </span>
              </>
            )}
          </span>
        </div>

        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('DETAIL_THROUGHPUT_HEAD')}</span>
          <strong className="ms-stat-value">
            {salesText ?? (marketStats ? t('STATS_NOT_ENOUGH_SCANS') : t('MSG_LOADING'))}
          </strong>
          <span className="ms-stat-sub">
            {shelfText
              ? `${formatInt(item.totalQty, lang)} · ${shelfText}`
              : analytics.throughput.presenceLabel ?? t('INSIGHTS_SALES_NOTE')}
          </span>
        </div>

        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('DEAL_VOL')}</span>
          <strong className="ms-stat-value">
            {analytics.throughput.dailyGoldTurnover !== null
              ? <CopperDisplay copper={analytics.throughput.dailyGoldTurnover} />
              : marketStats ? '—' : t('MSG_LOADING')}
          </strong>
          <span className="ms-stat-sub">
            {analytics.throughput.dailyNetGoldTurnover !== null ? (
              <>−{analytics.trading.ahCutPercent}%: <CopperDisplay copper={analytics.throughput.dailyNetGoldTurnover} /></>
            ) : (
              <>{t('DETAIL_LISTED_VALUE')} <CopperDisplay copper={analytics.throughput.totalListedValue} /></>
            )}
          </span>
        </div>

        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('AN_M_VOLATILITY')}</span>
          <strong className="ms-stat-value" style={{ color: volatility.color }}>
            {volatility.text}
          </strong>
          <span className="ms-stat-sub">
            {t('DEAL_COL_STABILITY')} {formatPercent(analytics.pricing.stabilityScore, 0, false, lang)} · CV {formatPercent(analytics.pricing.volatilityCv * 100, 1, false, lang)}
          </span>
        </div>

        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('AH_COL_QUANTITY')}</span>
          <strong className="ms-stat-value">
            {formatInt(item.totalQty, lang)} · {formatInt(item.listings, lang)} {t('AH_COL_LISTINGS').toLowerCase()}
          </strong>
          <span className="ms-stat-sub">
            {analytics.throughput.avgQtyPerListing} / {t('AH_COL_LISTINGS').toLowerCase()} · {t('AH_COL_HIGH_PRICE')} <CopperDisplay copper={item.maxPrice} />
          </span>
        </div>
      </div>

      {/* Main 2-Column Analytics Workspace */}
      <div className="ms-item-page-grid">
        {/* Left Primary Column */}
        <div className="ms-item-page-main">
          <div className="ms-panel ms-item-section-card">
            <ItemHistory
              key={item.variants ? `group-${item.itemKey}` : item.itemKey}
              points={effectiveHistory}
              loading={historyLoading}
              failedCaptures={historyFailures}
              hours={historyHours}
              onHoursChange={onHistoryHoursChange}
            />
          </div>

          {/* Best buy and sell hours */}
          <div className="ms-panel ms-item-section-card">
            <ItemTimingCard profile={timingProfile ?? null} loaded={timingLoaded} lang={lang} craft={timingCraft} />
          </div>

          {/* Throughput, Liquidity & Trading Calculator */}
          <div className="ms-panel ms-item-section-card">
            <div className="ms-section-head">
              <h3>{t('DETAIL_THROUGHPUT_HEAD')}</h3>
              <span className="ms-muted ms-item-section-sub">
                {analytics.trading.ahCutPercent}% {faction === 'Neutral' ? t('MSG_FACTION_NEUTRAL') : t('NAV_AUCTION_HOUSE')}
              </span>
            </div>

            {/* Visual Price Position Bar */}
            <div className="ms-range-bar-card">
              <div className="ms-range-bar-head">
                <span>{t('AN_M_RANGE')}: <CopperDisplay copper={analytics.pricing.windowLow} /></span>
                <span><strong>{formatPercent(analytics.pricing.rangePositionPct, 0, false, lang)}</strong></span>
                <span><CopperDisplay copper={analytics.pricing.windowHigh} /></span>
              </div>
              <div className="ms-range-track" aria-hidden="true">
                <div
                  className="ms-range-fill"
                  style={{ width: `${analytics.pricing.rangePositionPct}%` }}
                />
                <div
                  className="ms-range-marker"
                  style={{ left: `${analytics.pricing.rangePositionPct}%` }}
                  title={t('HISTORY_LOWEST_UNIT')}
                />
              </div>
            </div>

            <div className="ms-item-split-metrics">
              <div>
                <h4 className="ms-subhead">{t('DETAIL_THROUGHPUT_HEAD')}</h4>
                <dl className="ms-metric-list">
                  <div>
                    <dt>{t('INSIGHTS_SALES_HEAD')}</dt>
                    <dd>{salesText ?? (marketStats ? t('STATS_NOT_ENOUGH_SCANS') : t('MSG_LOADING'))}</dd>
                  </div>
                  <div>
                    <dt>{t('DEAL_COL_UNIT_CHANGE')}</dt>
                    <dd>
                      {analytics.throughput.restockedPerDay !== null
                        ? `+${formatInt(Math.round(analytics.throughput.restockedPerDay), lang)}`
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('DETAIL_SUPPLY_CHANGE')}</dt>
                    <dd className={netFlowClass}>{netFlowText}</dd>
                  </div>
                  <div>
                    <dt>{t('DETAIL_RANGE_SPAN')}</dt>
                    <dd>{shelfText ?? '—'}</dd>
                  </div>
                  <div>
                    <dt>{t('DETAIL_LISTED_VALUE')}</dt>
                    <dd><CopperDisplay copper={analytics.throughput.totalListedValue} /></dd>
                  </div>
                  <div>
                    <dt>{t('WEB_ITEM_LISTING_SPREAD')}</dt>
                    <dd>
                      <CopperDisplay copper={analytics.pricing.spreadCopper} />
                      {' '}({analytics.pricing.spreadPct}%)
                    </dd>
                  </div>
                  <div>
                    <dt>{t('WEB_ITEM_AVAILABILITY_24H')}</dt>
                    <dd>
                      {analytics.throughput.presencePct !== null
                        ? `${analytics.throughput.presencePct}% (${analytics.throughput.presenceLabel})`
                        : marketStats ? '—' : t('WEB_ITEM_LOADING_ELLIPSIS')}
                    </dd>
                  </div>
                </dl>
                <p className="ms-muted ms-item-insights-note">
                  {t('WEB_ITEM_SALES_ESTIMATE_NOTE')}
                </p>
              </div>

              <div>
                <h4 className="ms-subhead">{t('WEB_ITEM_FLIP_HEAD')}</h4>
                <dl className="ms-metric-list">
                  <div>
                    <dt>{t('WEB_ITEM_NET_PROCEEDS')}</dt>
                    <dd><CopperDisplay copper={analytics.trading.netProceedsPerUnit} /></dd>
                  </div>
                  <div>
                    <dt>{t('WEB_ITEM_BREAK_EVEN')}</dt>
                    <dd><CopperDisplay copper={analytics.trading.breakEvenPrice} /></dd>
                  </div>
                  <div>
                    <dt>{t('WEB_ITEM_RESELL_MEDIAN_NET')}</dt>
                    <dd><CopperDisplay copper={analytics.trading.resellAtMedianNet} /></dd>
                  </div>
                  <div>
                    <dt>{t('WEB_ITEM_MEAN_REVERSION')}</dt>
                    <dd>
                      <SignedMoney value={analytics.trading.resellAtMedianProfit} />
                      {analytics.trading.resellAtMedianRoi !== null && (
                        <span className="ms-muted"> {fmt('WEB_ITEM_ROI', { roi: `${analytics.trading.resellAtMedianRoi > 0 ? '+' : ''}${analytics.trading.resellAtMedianRoi}` })}</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('WEB_ITEM_DAILY_FLIP')}</dt>
                    <dd>
                      {analytics.trading.estDailyFlipProfit !== null
                        ? <SignedMoney value={analytics.trading.estDailyFlipProfit} />
                        : '—'}
                    </dd>
                  </div>
                  {analytics.trading.vendorSellPrice !== null && (
                    <div>
                      <dt>{t('WEB_ITEM_VENDOR_SELL')}</dt>
                      <dd>
                        <CopperDisplay copper={analytics.trading.vendorSellPrice} />
                        {analytics.trading.vendorFlipProfit !== null && analytics.trading.vendorFlipProfit > 0 && (
                          <span className="ms-vendor-flip-tag">
                            {' '}{t('DEAL_KIND_VENDOR_FLIP')} +<CopperDisplay copper={analytics.trading.vendorFlipProfit} />
                          </span>
                        )}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </div>
          </div>

          {/* Cross-Market Comparison & Neutral Arbitrage */}
          <div className="ms-panel ms-item-section-card" data-testid="item-market-insights">
            <div className="ms-section-head">
              <h3>{t('WEB_ITEM_EVERY_MARKET_COMPARE')}</h3>
              {analytics.markets.cheapest && analytics.markets.priciest && analytics.markets.rows.length > 1 && (
                <span className="ms-muted ms-item-section-sub">
                  {fmt('WEB_ITEM_CHEAPEST_HIGHEST', { cheapest: analytics.markets.cheapest.label, highest: analytics.markets.priciest.label })}
                </span>
              )}
            </div>

            {analytics.markets.rows.length === 0 ? (
              <p className="ms-muted">{t('WEB_ITEM_LOADING_MARKETS')}</p>
            ) : (
              <div className="ms-table-wrap">
                <table className="ms-insights-table ms-item-markets-table">
                  <thead>
                    <tr>
                      <th>{t('INSIGHTS_COL_MARKET')}</th>
                      <th>{t('INSIGHTS_COL_LOWEST')}</th>
                      <th>{t('WEB_ITEM_VS_CURRENT')}</th>
                      <th>{t('INSIGHTS_COL_LISTED')}</th>
                      <th>{t('DETAIL_LISTED_VALUE')}</th>
                      {onSwitchMarket && <th>{t('AH_COL_ACTIONS')}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.markets.rows.map((row) => (
                      <tr
                        key={`${row.partitionKey}:${row.faction}`}
                        className={row.isCurrent ? 'is-current' : ''}
                      >
                        <td>{localizeMarketLabel(row.label)}</td>
                        <td><Money value={row.minPrice} /></td>
                        <td>
                          {row.isCurrent ? (
                            <span className="ms-muted">{t('HISTORY_CURRENT')}</span>
                          ) : row.diffPct !== null ? (
                            <span className={row.diffCopper < 0 ? 'is-up' : row.diffCopper > 0 ? 'is-down' : undefined}>
                              {formatPercent(row.diffPct, 0, true, lang)}
                            </span>
                          ) : '—'}
                        </td>
                        <td>{formatInt(row.totalQty, lang)}</td>
                        <td><Money value={row.listedValue} /></td>
                        {onSwitchMarket && (
                          <td>
                            {row.isCurrent ? (
                              <span className="ms-muted">{t('HISTORY_CURRENT')}</span>
                            ) : (
                              <button
                                type="button"
                                className="ms-btn ms-btn-ghost ms-btn-xs"
                                onClick={() => onSwitchMarket(row.partitionKey, row.faction as FactionPartition)}
                              >
                                {t('AN_SEARCH_AH')} →
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {analytics.markets.routes.length > 0 && (
              <div className="ms-item-routes-wrap" data-testid="neutral-route">
                <h4 className="ms-subhead">{t('DETAIL_FLIP_HEAD')} (−{NEUTRAL_AH_CUT_PERCENT}%)</h4>
                <ul className="ms-item-routes-list">
                  {analytics.markets.routes.map((route) => (
                    <li key={`${route.partitionKey}:${route.buyFaction}:${route.sellFaction}`} className="ms-item-insights-route">
                      <span>
                        <strong>{localizeMarketLabel(marketLabel(route.partitionKey, route.buyFaction))}</strong> (<Money value={route.buyPrice} />) → <strong>{localizeMarketLabel(route.sellFaction)}</strong> (<Money value={route.sellPrice} />)
                      </span>
                      <span className="is-up">
                        <strong>+<Money value={route.profitPerUnit} /></strong> {fmt('WEB_ITEM_PER_UNIT_ROI', { roi: route.roi })}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>

        {/* Right Contextual Column */}
        <aside className="ms-item-page-side" aria-label={t('WEB_ITEM_SIDE_ARIA')}>
          {/* In-Game Tooltip */}
          <div className="ms-panel ms-item-section-card">
            <div className="ms-section-head">
              <h3>{t('WEB_ITEM_IN_GAME_TOOLTIP')}</h3>
            </div>
            <ItemTooltip html={tooltip.html} loading={tooltip.loading} />
          </div>

          {/* Disenchant Valuation (Armor / Weapons) */}
          {analytics.disenchant && (
            <div className="ms-panel ms-item-section-card" data-testid="item-disenchant-card">
              <div className="ms-section-head">
                <h3>{t('WEB_ITEM_DISENCHANT_VALUE')}</h3>
                {!(analytics.disenchant.isApproximate && !deBeta) && analytics.disenchant.pricedMaterials > 0 && (
                  <span className={analytics.disenchant.expectedProfit >= 0 ? 'is-up' : 'is-down'}>
                    <SignedMoney value={analytics.disenchant.expectedProfit} />
                    {analytics.disenchant.roi !== null && ` (${analytics.disenchant.roi > 0 ? '+' : ''}${analytics.disenchant.roi}%)`}
                  </span>
                )}
              </div>

              {/* Forever disenchant values are Beta: hidden until the viewer turns them on. */}
              {analytics.disenchant.isApproximate && (
                <ForeverDisenchantBetaNotice enabled={deBeta} onToggle={setDeBeta} />
              )}

              {!(analytics.disenchant.isApproximate && !deBeta) && (<>
              <dl className="ms-metric-list ms-metric-list-compact">
                <div>
                  <dt>{t('WEB_ITEM_DE_GROSS')}</dt>
                  <dd><CopperDisplay copper={analytics.disenchant.expectedGross} /></dd>
                </div>
                <div>
                  <dt>{fmt('WEB_ITEM_DE_NET', { fee: CRAFT_SALE_FEE })}</dt>
                  <dd><CopperDisplay copper={analytics.disenchant.expectedNet} /></dd>
                </div>
                {analytics.disenchant.range && (
                  <>
                    <div>
                      <dt>{t('WEB_ITEM_CHANCE_PROFIT')}</dt>
                      <dd>{Math.round(analytics.disenchant.range.chanceOfProfit * 100)}%</dd>
                    </div>
                    <div>
                      <dt>{t('WEB_ITEM_OUTCOME_RANGE')}</dt>
                      <dd>
                        <SignedMoney value={analytics.disenchant.range.min} /> {t('WEB_ITEM_RANGE_TO')}{' '}
                        <SignedMoney value={analytics.disenchant.range.max} />
                      </dd>
                    </div>
                  </>
                )}
              </dl>

              <table className="ms-insights-table">
                <thead>
                  <tr>
                    <th>{t('WEB_ITEM_MATERIAL')}</th>
                    <th>{t('WEB_ITEM_CHANCE')}</th>
                    <th>{t('WEB_ITEM_AVG_QTY')}</th>
                    <th>{t('WEB_ITEM_PRICE')}</th>
                  </tr>
                </thead>
                <tbody>
                  {analytics.disenchant.drops.map((drop) => (
                    <tr key={drop.itemId}>
                      <td>{drop.name}</td>
                      <td>{Math.round(drop.chance * 100)}%</td>
                      <td>{drop.expected.toFixed(2)}</td>
                      <td>{drop.unitPrice !== null ? <Money value={drop.unitPrice} /> : <span className="ms-muted">{t('WEB_ITEM_UNLISTED')}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </>)}
            </div>
          )}

          {/* Crafting & Profession Recipes */}
          {recipes && (recipes.making.length > 0 || recipes.using.length > 0) && (
            <div className="ms-panel ms-item-section-card">
              <div className="ms-section-head">
                <h3>{t('NAV_PROFESSIONS')}</h3>
              </div>

              {recipes.making.length > 0 && (
                <div className="ms-item-craft-block">
                  <h4 className="ms-subhead">{t('DETAIL_CRAFT_HEAD')}</h4>
                  {recipes.making.map((est) => {
                    const roi = est.cost && est.cost > 0 && est.profit !== null
                      ? Math.round((est.profit / est.cost) * 1000) / 10
                      : null;
                    const dailyCraftProfit =
                      est.profit !== null && est.profit > 0 && analytics.throughput.soldPerDay
                        ? Math.round(est.profit * analytics.throughput.soldPerDay)
                        : null;
                    return (
                      <div key={est.recipe.id} className="ms-item-recipe-card">
                        <div className="ms-item-recipe-head">
                          <strong>{est.recipe.name}</strong>
                          <small className="ms-muted">{professionName(est.recipe.profession)}</small>
                        </div>
                        <dl className="ms-metric-list ms-metric-list-compact">
                          <div>
                            <dt>{t('PROF_REAGENTS')}</dt>
                            <dd>{est.cost !== null ? <Money value={est.cost} /> : <span className="ms-muted">{t('CHR_UNPRICED')}</span>}</dd>
                          </div>
                          <div>
                            <dt>{t('DETAIL_CRAFT_HEAD')} (−{CRAFT_SALE_FEE}%)</dt>
                            <dd>
                              {est.profit !== null ? (
                                <>
                                  <SignedMoney value={est.profit} />
                                  {roi !== null && <span className="ms-muted"> ({formatPercent(roi, 1, true, lang)})</span>}
                                </>
                              ) : <span className="ms-muted">{t('CHR_UNPRICED')}</span>}
                            </dd>
                          </div>
                          {dailyCraftProfit !== null && (
                            <div>
                              <dt>{t('DETAIL_THROUGHPUT_HEAD')}</dt>
                              <dd><SignedMoney value={dailyCraftProfit} /></dd>
                            </div>
                          )}
                        </dl>
                        {est.materials.length > 0 && (
                          <ul className="ms-item-reagent-list">
                            {est.materials.map((mat) => (
                              <li key={mat.itemId}>
                                <span>{mat.quantity}× {reagentName(mat.itemId)}</span>
                                <span>
                                  {mat.cost !== null ? <Money value={mat.cost} /> : <span className="ms-muted">{t('CHR_UNPRICED')}</span>}
                                  {mat.source === 'vendor' && <small className="ms-muted"> ({t('CHR_SRC_VENDOR')})</small>}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {recipes.using.length > 0 && (
                <div className="ms-item-insights-recipes">
                  <h4 className="ms-subhead">
                    {fmt('DETAIL_USED_IN_HEAD', { count: formatInt(recipes.using.length, lang) })}
                  </h4>
                  <ul>
                    {usedInShown.map(({ amount, estimate }) => (
                      <li key={estimate.recipe.id}>
                        <span>
                          {amount}× · {recipeCatalog?.items[estimate.recipe.itemId] ?? estimate.recipe.name}
                          {' '}<small>({professionName(estimate.recipe.profession)})</small>
                        </span>
                        <span className={estimate.profit === null ? 'ms-muted' : estimate.profit >= 0 ? 'is-up' : 'is-down'}>
                          {estimate.profit === null ? t('CHR_UNPRICED') : <SignedMoney value={estimate.profit} />}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {recipes.using.length > 12 && (
                    <button
                      type="button"
                      className="ms-btn ms-btn-ghost ms-btn-xs ms-item-show-more"
                      onClick={() => setShowAllUsedIn((v) => !v)}
                    >
                      {showAllUsedIn ? '12' : fmt('DETAIL_SHOW_ALL_RECIPES', { count: formatInt(recipes.using.length, lang) })}
                    </button>
                  )}
                  <p className="ms-muted ms-item-insights-note">
                    {t('CHR_AH_SALE_MODE')} (−{CRAFT_SALE_FEE}%)
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Random-Suffix Variants */}
          {item.variants && item.variants.length > 1 && onViewVariant && (
            <div className="ms-panel ms-item-section-card">
              <div className="ms-section-head">
                <h3>{fmt('DETAIL_LISTINGS_BY_VARIANT', { count: item.variants.length })}</h3>
              </div>
              <div className="ms-item-variant-list">
                {item.variants.map((variant) => (
                  <button
                    key={variant.itemKey}
                    type="button"
                    className="ms-btn ms-btn-secondary ms-detail-variant"
                    onClick={() => onViewVariant(variant)}
                  >
                    <span>{variant.suffixId ? fmt('DETAIL_VARIANT_NUM', { id: variant.suffixId }) : t('DETAIL_BASE_ITEM')}</span>
                    <span>
                      <CopperDisplay copper={variant.minPrice} /> · {fmt('DETAIL_AVAILABLE_COUNT', { count: formatInt(variant.totalQty, lang) })}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
