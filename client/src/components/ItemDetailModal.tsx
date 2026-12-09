import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  DEFAULT_ITEM_ICON,
  getItemIconUrl,
  getWowheadItemUrl,
  type FactionPartition,
  type FlavorId,
  type PriceHistoryPoint,
} from '@marketsync/shared';
import type { EnrichedAuctionRow } from '../lib/snapshotClient.js';
import { CopperDisplay } from './CopperDisplay.js';
import { ItemBadge } from './ItemBadge.js';
import { ItemHistory } from './ItemHistory.js';
import { ItemMarketInsights } from './ItemMarketInsights.js';
import { ItemTimingCard } from './TimingWindows.js';
import type { CraftTiming, TimingItemProfile } from '../lib/timingAnalytics.js';
import type { MarketStats } from '../lib/marketStats.js';
import { ItemTooltip, useItemTooltip } from './ItemTooltip.js';
import { HISTORY_RANGE_LABELS, type HistoryHours } from '../lib/priceHistory.js';
import { describeVolatility, type ItemAnalyticsDetails } from '../lib/marketAnalytics.js';
import { fmt, getActiveLanguage, t, useLanguage } from '../i18n/index.js';
import {
  formatInt,
  formatPercent,
  localizeFactionName,
  localizeFlavorShort,
  localizePartitionLabel,
} from '../i18n/format.js';
import { localizeCatalogLabel } from '../i18n/catalogLabels.js';

interface ItemDetailModalProps {
  item: EnrichedAuctionRow | null;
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
  headerBottom?: number;
  onClose: () => void;
  mobile: boolean;
  returnLabel: string;
  comparison?: ItemAnalyticsDetails;
  onViewVariant?: (item: EnrichedAuctionRow) => void;
  onViewParent?: () => void;
  onAddToShoppingList?: (item: EnrichedAuctionRow, qty: number, maxPriceCopper?: number) => void;
  showAnalyticsTitle?: boolean;
  canCreateAlert: boolean;
  onQuickAlert?: (item: EnrichedAuctionRow, maxPriceCopper: number) => void;
  /** Current snapshot, for the every-market table and recipe margins. */
  snapshotPath?: string;
  marketStats?: MarketStats | null;
  /** Expands the compact popup into the full-page per-item analytics view. */
  onExpandFullPage?: () => void;
  /** Shareable link for the current item (latest or archive). */
  directLinkUrl?: string;
  /** Best buy and sell hours for this item; null when the market has no timing data for it. */
  timingProfile?: TimingItemProfile | null;
  timingLoaded?: boolean;
  /** When to buy the materials, when a recipe makes this item. */
  timingCraft?: CraftTiming | null;
  /** What a vendor pays for this item (copper); null when no vendor buys it or prices are not built. */
  vendorSellPrice?: number | null;
}

export function ItemDetailModal({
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
  headerBottom,
  onClose,
  mobile,
  returnLabel,
  comparison,
  onViewVariant,
  onViewParent,
  onAddToShoppingList,
  showAnalyticsTitle,
  canCreateAlert,
  onQuickAlert,
  snapshotPath,
  marketStats,
  onExpandFullPage,
  directLinkUrl,
  timingProfile,
  timingLoaded = false,
  timingCraft = null,
  vendorSellPrice = null,
}: ItemDetailModalProps) {
  const lang = useLanguage();
  const [qty, setQty] = useState(1);
  const [addedFeedback, setAddedFeedback] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const mobileBack = useRef<HTMLButtonElement>(null);
  const tooltipSection = useRef<HTMLElement>(null);
  const itemKey = item?.itemKey;
  const isOpen = Boolean(item);
  const tooltip = useItemTooltip(mobile ? item : null, flavor);

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!mobile || !isOpen || !sheet) return;
    sheet.showModal();
    return () => {
      if (sheet.open) sheet.close();
    };
  }, [isOpen, mobile]);

  useLayoutEffect(() => {
    if (!mobile || !itemKey) return;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    mobileBack.current?.focus({ preventScroll: true });
  }, [mobile, itemKey]);

  useEffect(() => {
    setQty(1);
    setAddedFeedback(false);
    setCopiedLink(false);
  }, [itemKey, item?.variants]);

  useEffect(() => {
    if (mobile || !itemKey || !showAnalyticsTitle) return;
    const previousFocus = document.activeElement;
    closeButton.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [mobile, itemKey, showAnalyticsTitle]);

  useEffect(() => {
    if (mobile || !isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobile, isOpen, onClose]);

  if (!item) return null;

  const timestamp = captureTimestamp ?? item.time;
  const observedPrice: PriceHistoryPoint = {
    timestamp,
    isoDate: new Date(timestamp * 1000).toISOString(),
    minPrice: item.minPrice,
    maxPrice: item.maxPrice,
    totalQty: item.totalQty,
    listings: item.listings,
  };
  const tooltipIcon = item.icon === DEFAULT_ITEM_ICON ? tooltip.icon : undefined;
  const volatility = describeVolatility(comparison?.volatilityPct);

  const body = (
    <div className="ms-detail-body" ref={bodyRef}>
      <div className="ms-modal-header">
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
            {showAnalyticsTitle && <div id="item-analytics-label" className="ms-detail-analytics-label">{t('DETAIL_MS_ANALYTICS')}</div>}
            <h2
              id="item-detail-title"
              className={`ms-detail-title ms-quality-text-${item.quality}`}
            >
              {item.name}
            </h2>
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
              <span>•</span>
              <span>
                {localizeFlavorShort(flavor)} / {localizePartitionLabel(partitionLabel || partitionKey)} / {localizeFactionName(faction)}
              </span>
              <a className="ms-wowhead-link" href={getWowheadItemUrl(item.itemId, flavor, item.petSpeciesId, item.suffixId, getActiveLanguage())}
                target="_blank" rel="noreferrer" data-disable-wowhead-tooltip="true">
                {t('DETAIL_WOWHEAD_LINK')}
              </a>
            </div>
            {mobile && (
              <button type="button" className="ms-btn ms-btn-ghost ms-detail-tooltip-jump"
                onClick={() => tooltipSection.current?.scrollIntoView({ block: 'start' })}>
                {t('DETAIL_MS_ANALYTICS')} ↓
              </button>
            )}
          </div>
        </div>
        {!mobile && (
          <div className="ms-detail-header-actions">
            {onExpandFullPage && (
              <button
                type="button"
                className="ms-btn ms-btn-secondary ms-btn-xs"
                data-testid="expand-item-analytics-btn"
                onClick={onExpandFullPage}
                title={t('DETAIL_EXPAND_ANALYTICS')}
              >
                {t('NAV_ANALYTICS')} ⤢
              </button>
            )}
            {directLinkUrl && (
              <button
                type="button"
                className="ms-btn ms-btn-ghost ms-btn-xs"
                data-testid="copy-item-link-btn"
                onClick={() => {
                  const absolute = `${window.location.origin}${directLinkUrl}`;
                  if (navigator.clipboard?.writeText) {
                    void navigator.clipboard.writeText(absolute).then(() => {
                      setCopiedLink(true);
                      window.setTimeout(() => setCopiedLink(false), 1800);
                    }).catch(() => undefined);
                  }
                }}
                title={t('DETAIL_COPY_LINK')}
              >
                {copiedLink ? t('DETAIL_COPIED_LINK') : t('DETAIL_COPY_LINK')}
              </button>
            )}
            <button
              ref={closeButton}
              type="button"
              className="ms-btn ms-btn-ghost"
              onClick={onClose}
              aria-label={t('DETAIL_CLOSE_ARIA')}
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {!mobile && onViewParent && (
        <button type="button" className="ms-btn ms-btn-secondary ms-detail-back" onClick={onViewParent}>
          {t('DETAIL_BACK_TO_ITEM')}
        </button>
      )}

      {comparison && (
        <section className="ms-detail-comparison" aria-label={t('DETAIL_MS_ANALYTICS')}>
          <div>
            <h3>{fmt('DETAIL_ITEM_ANALYTICS_HEAD', { range: HISTORY_RANGE_LABELS[comparison.hours] })}</h3>
            <span>{formatInt(comparison.observations, lang)} {t('AN_M_SNAPSHOTS').toLowerCase()}</span>
          </div>
          <dl className="ms-detail-analytics-metrics">
            <div>
              <dt>{t('DEAL_COL_UNIT_PRICE')}</dt>
              <dd>{comparison.observations > 1 ? formatPercent(comparison.priceChangePct, 1, true, lang) : '—'}</dd>
            </div>
            <div>
              <dt>{t('DEAL_COL_WINDOW_MEDIAN')}</dt>
              <dd>{comparison.observations > 1 ? <CopperDisplay copper={comparison.baselinePrice} /> : '—'}</dd>
            </div>
            <div>
              <dt>{t('DEAL_COL_WINDOW_MEDIAN')}</dt>
              <dd><CopperDisplay copper={comparison.windowMedianPrice} /></dd>
            </div>
            {comparison.source === 'deals' && (
              <div><dt>{t('DEAL_COL_PCT_MEDIAN')}</dt><dd>{formatPercent(comparison.dealPctOfMedian, 0, false, lang)}</dd></div>
            )}
            {comparison.source === 'stable' && (
              <>
                <div><dt>{t('DEAL_COL_STABILITY')}</dt><dd>{formatPercent(comparison.stabilityScore, 0, false, lang)}</dd></div>
                <div>
                  <dt>{t('AN_M_VOLATILITY')}</dt>
                  <dd style={{ color: volatility.color }}>{volatility.text}</dd>
                </div>
                <div><dt>CV</dt><dd>{formatPercent(comparison.volatilityCv * 100, 1, false, lang)}</dd></div>
                <div><dt>{t('DEAL_COL_WINDOW_AVG')}</dt><dd><CopperDisplay copper={comparison.windowAvgPrice} /></dd></div>
              </>
            )}
            {comparison.source === 'volume' && (
              <>
                <div><dt>{t('DETAIL_LISTED_VALUE')}</dt><dd><CopperDisplay copper={comparison.marketValueCopper} /></dd></div>
                <div>
                  <dt>{t('DETAIL_SUPPLY_CHANGE')}</dt>
                  <dd>{comparison.observations > 1
                    ? `${comparison.qtyDelta > 0 ? '+' : ''}${formatInt(comparison.qtyDelta, lang)} (${formatPercent(comparison.qtyChangePct, 1, true, lang)})`
                    : '—'}</dd>
                </div>
                <div><dt>{t('DETAIL_EARLIER_MEDIAN_SUPPLY')}</dt><dd>{comparison.observations > 1 ? formatInt(comparison.baselineQty, lang) : '—'}</dd></div>
              </>
            )}
          </dl>
          <p>{comparison.observations > 1
            ? t(comparison.source === 'block' ? 'WEB_ITEM_BLOCK_COMPARE' : 'WEB_ITEM_PRICE_COMPARE')
            : t('AHJ_NEED_3_POINTS')}</p>
          {comparison.source === 'deals' && (
            <p><strong>{formatPercent(comparison.dealPctOfMedian, 0, false, lang)}</strong></p>
          )}
          {comparison.source === 'stable' && <p>{t('AN_INTRADAY_NOTE')}</p>}
          {comparison.source === 'volume' && <p>{t('INSIGHTS_SALES_NOTE')}</p>}
        </section>
      )}

      <div className="ms-detail-stats-grid">
        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('HISTORY_LOWEST_UNIT')}</span>
          <strong className="ms-stat-value">
            <CopperDisplay copper={item.minPrice} />
          </strong>
        </div>
        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('HISTORY_HIGHEST_UNIT')}</span>
          <strong className="ms-stat-value">
            <CopperDisplay copper={item.maxPrice} />
          </strong>
        </div>
        {vendorSellPrice ? (
          <div className="ms-stat-card" data-testid="vendor-pays">
            <span className="ms-stat-label">{t('VENDOR_PAYS')}</span>
            <strong className="ms-stat-value">
              <CopperDisplay copper={vendorSellPrice} />
            </strong>
          </div>
        ) : null}
        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('AH_COL_QUANTITY')}</span>
          <strong className="ms-stat-value">
            {formatInt(item.totalQty, lang)}
          </strong>
        </div>
        <div className="ms-stat-card">
          <span className="ms-stat-label">{t('AH_COL_LISTINGS')}</span>
          <strong className="ms-stat-value">
            {formatInt(item.listings, lang)}
          </strong>
        </div>
      </div>

      <ItemHistory
        key={item.variants ? `group-${item.itemKey}` : item.itemKey}
        points={historyPoints.length ? historyPoints : [observedPrice]}
        loading={historyLoading}
        failedCaptures={historyFailures}
        hours={historyHours}
        onHoursChange={onHistoryHoursChange}
      />

      {snapshotPath && (
        <ItemMarketInsights
          itemId={item.itemId}
          flavor={flavor}
          path={snapshotPath}
          partitionKey={partitionKey}
          faction={faction}
          stats={marketStats?.[item.itemId] ?? null}
        />
      )}

      <ItemTimingCard profile={timingProfile ?? null} loaded={timingLoaded} lang={lang} craft={timingCraft} />

      {mobile && (
        <section ref={tooltipSection} className="ms-detail-tooltip" aria-labelledby="item-tooltip-heading">
          <h3 id="item-tooltip-heading">{t('WEB_ITEM_TOOLTIP_HEAD')}</h3>
          <ItemTooltip html={tooltip.html} loading={tooltip.loading} />
        </section>
      )}

      {item.variants && onViewVariant && (
        <details className="ms-detail-variants" open={!mobile ? true : undefined}>
          <summary>{fmt('DETAIL_LISTINGS_BY_VARIANT', { count: item.variants.length })}</summary>
          {item.variants.map((variant) => (
            <button
              key={variant.itemKey}
              type="button"
              className="ms-btn ms-btn-secondary ms-detail-variant"
              onClick={() => onViewVariant(variant)}
            >
              <span>{variant.suffixId ? fmt('DETAIL_VARIANT_NUM', { id: variant.suffixId }) : t('DETAIL_BASE_ITEM')}</span>
              <span><CopperDisplay copper={variant.minPrice} /> · {fmt('DETAIL_AVAILABLE_COUNT', { count: formatInt(variant.totalQty, lang) })}</span>
            </button>
          ))}
        </details>
      )}

      {!item.variants && onAddToShoppingList && <div className="ms-detail-actions">
        <div className="ms-inline-field">
          <label htmlFor="detail-add-qty">{t('DEAL_COL_QTY')}</label>
          <input
            id="detail-add-qty"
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
      </div>}
    </div>
  );

  if (mobile) {
    return (
      <dialog
        ref={sheetRef}
        className="ms-detail-sheet"
        aria-labelledby="item-detail-title"
        onCancel={(event) => { event.preventDefault(); onClose(); }}
      >
        <div className="ms-detail-sheet-nav">
          <button type="button" ref={mobileBack} className="ms-btn ms-btn-ghost" onClick={onViewParent ?? onClose}>
            <span aria-hidden="true">←</span> {onViewParent ? t('DETAIL_BACK_TO_ITEM').replace(/^←\s*/, '') : returnLabel}
          </button>
          {onViewParent && (
            <button type="button" className="ms-btn ms-btn-ghost" onClick={onClose} aria-label={t('DETAIL_CLOSE_ARIA')}>✕</button>
          )}
        </div>
        {body}
      </dialog>
    );
  }

  return (
    <div
      className="ms-modal-backdrop ms-detail-backdrop"
      role="dialog"
      style={{ top: headerBottom }}
      aria-modal={showAnalyticsTitle || undefined}
      aria-labelledby={showAnalyticsTitle ? 'item-analytics-label item-detail-title' : 'item-detail-title'}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="ms-modal ms-detail-modal">{body}</div>
    </div>
  );
}
