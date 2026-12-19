import { useEffect, useMemo, useState, type ReactNode } from 'react';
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
import { formatInt, formatPercent } from '../i18n/format.js';
import {
  CRAFT_SALE_FEE,
  loadRecipeCatalog,
  PROFESSION_ICONS,
  type CraftQuotes,
  type RecipeCatalog,
} from '../lib/craftProfit.js';
import type { EnrichedAuctionRow } from '../lib/auctionRows.js';
import type { MarketAnalyticsPayload } from '../lib/marketAnalytics.js';
import {
  auctionToVendorFlips,
  bestOverall,
  buyLowDeals,
  craftForAuction,
  disenchantFlips,
  evaluateAllRecipes,
  isThinMarket,
  marketSignals,
  vendorCrafts,
  type MarketSignal,
  type Opportunity,
  type OpportunityKind,
} from '../lib/moneyMakers.js';
import { approximateDisenchantNotice, areDisenchantValuesShown, isDisenchantTableApproximate } from '../lib/disenchant.js';
import { ForeverDisenchantBetaNotice, useForeverDisenchantBeta } from './ForeverDisenchantBeta.js';
import { describeSales, describeShelfTime, type MarketStats } from '../lib/marketStats.js';
import { snapshotClient } from '../lib/snapshotClient.js';
import { CopperDisplay } from './CopperDisplay.js';

type Section = 'best' | 'craft' | 'vendorCraft' | 'vendorFlip' | 'disenchant' | 'buyLow' | 'signals';

/** Revenue and cost captions for an opportunity card. Read at render time so they follow the language. */
function revenueLabel(kind: OpportunityKind): string {
  switch (kind) {
    case 'craft': return fmt('WEB_MM_REV_CRAFT', { fee: CRAFT_SALE_FEE });
    case 'vendorCraft':
    case 'vendorFlip': return t('WEB_MM_REV_VENDOR');
    case 'disenchant': return fmt('WEB_MM_REV_DISENCHANT', { fee: CRAFT_SALE_FEE });
    case 'buyLow': return fmt('WEB_MM_REV_BUY_LOW', { fee: CRAFT_SALE_FEE });
  }
}

function costLabel(kind: OpportunityKind): string {
  switch (kind) {
    case 'craft':
    case 'vendorCraft': return t('PROF_REAGENTS');
    case 'vendorFlip':
    case 'buyLow': return t('WEB_MM_COST_BUY');
    case 'disenchant': return t('WEB_MM_COST_BUY_ITEM');
  }
}

function signalLabel(kind: MarketSignal['kind']): string {
  if (kind === 'buy') return t('WEB_MM_SIGNAL_BUY');
  if (kind === 'sell') return t('WEB_MM_SIGNAL_SELL');
  return t('WEB_MM_SIGNAL_AVOID');
}

const QUALITY_COLORS: Record<number, string> = {
  0: '#9d9d9d', 1: '#f0f4fa', 2: '#1eff00', 3: '#4da3ff', 4: '#c668ff', 5: '#ff9429', 6: '#e6cc80', 7: '#00ccff',
};

const PAGE = 60;
const EMPTY_QUOTES: CraftQuotes = {};

export interface MoneyMakersPanelProps {
  flavor: FlavorId;
  path: string;
  partitionKey: string;
  faction: string;
  analytics: MarketAnalyticsPayload | null;
  windowLabel: string;
  onSelectItem: (row: EnrichedAuctionRow) => void;
  /** Sales speed for this market (last 24h); null while loading. */
  marketStats?: MarketStats | null;
}

function Money({ value }: { value: number }) {
  return (
    <span>
      {value < 0 ? '−' : ''}
      <CopperDisplay copper={Math.abs(Math.round(value))} />
    </span>
  );
}

function iconFor(flavor: FlavorId, itemId: number, icon?: string, iconUrl?: string, lang?: Parameters<typeof getCachedWowheadTooltipMeta>[2]): string {
  const cached = getCachedWowheadTooltipMeta(itemId, flavor, lang)?.icon;
  if (iconUrl && !iconUrl.includes(DEFAULT_ITEM_ICON)) return iconUrl;
  return getItemIconUrl(icon ?? cached ?? DEFAULT_ITEM_ICON);
}

export function MoneyMakersPanel({
  flavor, path, partitionKey, faction, analytics, windowLabel, onSelectItem, marketStats,
}: MoneyMakersPanelProps) {
  const lang = useLanguage();
  const localizedSections = useMemo(() => ([
    { id: 'best' as const, label: t('WEB_MM_TAB_BEST'), blurb: t('WEB_MM_BLURB_BEST') },
    { id: 'craft' as const, label: t('DEAL_KIND_CRAFT'), blurb: fmt('WEB_MM_BLURB_CRAFT', { fee: CRAFT_SALE_FEE }) },
    { id: 'vendorCraft' as const, label: t('DEAL_KIND_VENDOR_SHUFFLE'), blurb: t('WEB_MM_BLURB_VENDOR_CRAFT') },
    { id: 'vendorFlip' as const, label: t('DEAL_KIND_VENDOR_FLIP'), blurb: t('WEB_MM_BLURB_VENDOR_FLIP') },
    { id: 'disenchant' as const, label: t('DEAL_KIND_DISENCHANT'), blurb: fmt('WEB_MM_BLURB_DISENCHANT', { fee: CRAFT_SALE_FEE }) },
    { id: 'buyLow' as const, label: t('DEAL_KIND_UNDERPRICED'), blurb: fmt('WEB_MM_BLURB_BUY_LOW', { fee: CRAFT_SALE_FEE }) },
    { id: 'signals' as const, label: t('DEAL_COL_SIGNAL'), blurb: t('WEB_MM_BLURB_SIGNALS') },
  ]), [lang]);
  const [section, setSection] = useState<Section>('best');
  const [profession, setProfession] = useState<number | 'all'>('all');
  const [limit, setLimit] = useState(PAGE);
  const [catalogState, setCatalogState] = useState<{ flavor: FlavorId; catalog?: RecipeCatalog; error?: string }>();
  const [quoteState, setQuoteState] = useState<{ key: string; quotes?: CraftQuotes; error?: string }>();
  const marketKey = `${flavor}|${path}|${partitionKey}|${faction}`;

  useEffect(() => {
    let current = true;
    void loadRecipeCatalog(flavor)
      .then((catalog) => { if (current) setCatalogState({ flavor, catalog }); })
      .catch((error: Error) => { if (current) setCatalogState({ flavor, error: error.message }); });
    return () => { current = false; };
  }, [flavor]);

  useEffect(() => {
    if (!path) return;
    let current = true;
    void snapshotClient
      .getCraftQuotes({ flavor, path, partitionKey, faction })
      .then((quotes) => { if (current) setQuoteState({ key: marketKey, quotes }); })
      .catch((error: Error) => { if (current) setQuoteState({ key: marketKey, error: error.message }); });
    return () => { current = false; };
  }, [flavor, path, partitionKey, faction, marketKey]);

  useEffect(() => { setLimit(PAGE); }, [section, profession, marketKey]);
  useEffect(() => { setProfession('all'); }, [flavor]);

  const catalog = catalogState?.flavor === flavor ? catalogState.catalog : undefined;
  const catalogError = catalogState?.flavor === flavor ? catalogState.error : undefined;
  const quotes = !path ? EMPTY_QUOTES : quoteState?.key === marketKey ? quoteState.quotes : undefined;
  const quoteError = quoteState?.key === marketKey ? quoteState.error : undefined;

  const estimates = useMemo(
    () => (catalog && quotes ? evaluateAllRecipes(catalog, quotes) : []),
    [catalog, quotes],
  );
  const [deBeta, setDeBeta] = useForeverDisenchantBeta();
  const showDisenchant = areDisenchantValuesShown(flavor, deBeta);
  const lists = useMemo(() => {
    const craft = catalog && quotes ? craftForAuction(catalog, quotes, estimates) : [];
    const vendorCraft = catalog && quotes ? vendorCrafts(catalog, quotes, estimates) : [];
    const vendorFlip = catalog && quotes ? auctionToVendorFlips(catalog, quotes) : [];
    // Forever disenchant flips are Beta: left out until the viewer turns them on.
    const disenchant = quotes && showDisenchant ? disenchantFlips(flavor, quotes) : [];
    const buyLow = buyLowDeals(analytics);
    return { craft, vendorCraft, vendorFlip, disenchant, buyLow,
      best: bestOverall([craft, vendorCraft, vendorFlip, disenchant, buyLow]) };
  }, [catalog, quotes, estimates, flavor, analytics, showDisenchant]);
  const signals = useMemo(() => marketSignals(analytics), [analytics]);

  const professionNames = useMemo(
    () => new Map((catalog?.professions ?? []).map((p) => [p.id, p.name])),
    [catalog],
  );
  const usesProfessions = section === 'craft' || section === 'vendorCraft';
  const professionChips = useMemo(() => {
    if (!usesProfessions) return [];
    const counts = new Map<number, number>();
    for (const o of lists[section as 'craft' | 'vendorCraft']) {
      if (o.profession !== undefined) counts.set(o.profession, (counts.get(o.profession) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([id, count]) => ({ id, count, name: professionNames.get(id) ?? fmt('WEB_MM_PROFESSION_ID', { id }) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [usesProfessions, lists, section, professionNames, lang]);

  const visible: Opportunity[] = useMemo(() => {
    if (section === 'signals') return [];
    const list = lists[section];
    return usesProfessions && profession !== 'all' ? list.filter((o) => o.profession === profession) : list;
  }, [lists, section, usesProfessions, profession]);

  // Load Wowhead icons & localized item names for visible items
  const [, refreshIcons] = useState(0);
  const needsLocalizedName = Boolean(toWowheadLocale(lang));
  const visibleIconIds = useMemo(() => {
    const items = section === 'signals'
      ? signals.slice(0, limit).map((s) => ({ itemId: s.item.row.itemId, icon: undefined, iconUrl: s.item.row.iconUrl }))
      : visible.slice(0, limit);
    const ids = new Set<number>();
    for (const o of items) {
      const usesDefault = o.iconUrl ? o.iconUrl.includes(DEFAULT_ITEM_ICON) : !o.icon;
      if ((usesDefault && !getCachedWowheadTooltipMeta(o.itemId, flavor, lang))
        || (needsLocalizedName && !hasCachedWowheadTooltipMeta(o.itemId, flavor, lang))) {
        ids.add(o.itemId);
      }
    }
    for (const o of visible.slice(0, limit)) {
      for (const d of o.drops ?? []) {
        if (!getCachedWowheadTooltipMeta(d.itemId, flavor, lang)
          || (needsLocalizedName && !hasCachedWowheadTooltipMeta(d.itemId, flavor, lang))) {
          ids.add(d.itemId);
        }
      }
    }
    return [...ids];
  }, [section, signals, visible, limit, flavor, lang, needsLocalizedName]);
  useEffect(() => {
    if (visibleIconIds.length === 0) return;
    let active = true;
    void (async () => {
      for (let i = 0; active && i < visibleIconIds.length; i += 12) {
        const hydrated = await snapshotClient.hydrateWowheadItems(visibleIconIds.slice(i, i + 12), flavor);
        if (active && Object.keys(hydrated).length > 0) refreshIcons((n) => n + 1);
      }
    })().catch(() => undefined);
    return () => { active = false; };
  }, [visibleIconIds, flavor]);

  const loadingPrices = Boolean(path) && !quotes && !quoteError;
  const needsCatalog = section === 'craft' || section === 'vendorCraft' || section === 'vendorFlip';
  const needsAnalytics = section === 'buyLow' || section === 'signals';

  const materialName = (id: number) =>
    (needsLocalizedName && getCachedWowheadTooltipMeta(id, flavor, lang)?.name)
    ?? catalog?.items[id]
    ?? quotes?.[id]?.name
    ?? fmt('ACC_ITEM_FALLBACK_NAME', { id });

  const renderCard = (o: Opportunity) => {
    const color = QUALITY_COLORS[o.quality ?? 1] ?? QUALITY_COLORS[1];
    const openable = Boolean(o.analytics);
    const displayName = (needsLocalizedName && getCachedWowheadTooltipMeta(o.itemId, flavor, lang)?.name) || o.name;
    return (
      <article key={o.key} className="ms-mm-card" data-kind={o.kind}>
        <header className="ms-mm-card-head">
          <img className="ms-mm-icon" src={iconFor(flavor, o.itemId, o.icon, o.iconUrl, lang)} alt="" width={32} height={32} />
          <div className="ms-mm-title">
            {openable ? (
              <button type="button" className="ms-mm-name" style={{ color }}
                onClick={() => onSelectItem(o.analytics!.row)}>
                {displayName}
              </button>
            ) : (
              <a className="ms-mm-name" style={{ color }} href={getWowheadItemUrl(o.itemId, flavor, undefined, undefined, getActiveLanguage())}
                target="_blank" rel="noopener noreferrer">
                {displayName}
              </a>
            )}
            <span className="ms-mm-sub">
              {section === 'best' && (
                <span className="ms-mm-kind">
                  {o.kind === 'craft' ? t('DEAL_KIND_CRAFT')
                    : o.kind === 'vendorCraft' ? t('DEAL_KIND_VENDOR_SHUFFLE')
                      : o.kind === 'vendorFlip' ? t('DEAL_KIND_VENDOR_FLIP')
                        : o.kind === 'disenchant' ? t('DEAL_KIND_DISENCHANT')
                          : t('DEAL_KIND_UNDERPRICED')}
                </span>
              )}
              {o.profession !== undefined && (
                <span className="ms-mm-prof">
                  {PROFESSION_ICONS[o.profession] && (
                    <img src={getItemIconUrl(PROFESSION_ICONS[o.profession]!, 'small')} alt="" width={14} height={14} />
                  )}
                  {professionNames.get(o.profession) ?? ''}
                </span>
              )}
            </span>
          </div>
        </header>
        <div className="ms-mm-profit">
          <span className="ms-mm-profit-value">+<Money value={o.profit} /></span>
          <span className="ms-mm-roi">
            {fmt('DEAL_ROI', { roi: formatInt(Math.round(o.roi), lang) }).replace(/^\+/, '')}
          </span>
        </div>
        {o.range && (
          <div className="ms-mm-range" data-testid="mm-profit-range">
            <span>
              {t('AHJ_PRICE_MIN')} <Money value={o.range.min} /> · {t('AHJ_PRICE_HIGH')} <Money value={o.range.max} />
            </span>
            <span className={o.range.chanceOfProfit >= 0.5 ? 'is-up' : 'is-down'}>
              {formatPercent(Math.round(o.range.chanceOfProfit * 100), 0, false, lang)}
            </span>
          </div>
        )}
        {o.kind === 'disenchant' && isDisenchantTableApproximate(flavor) && (
          <span className="ms-mm-thin" title={approximateDisenchantNotice()}>
            {t('WEB_DE_BETA_BADGE')}
          </span>
        )}
        {isThinMarket(o) && (
          <span className="ms-mm-thin">
            {formatInt(o.supply ?? 0, lang)} {t('INSIGHTS_COL_LISTED').toLowerCase()}
          </span>
        )}
        <dl className="ms-mm-facts">
          <div><dt>{costLabel(o.kind)}</dt><dd><Money value={o.cost} /></dd></div>
          <div><dt>{revenueLabel(o.kind)}</dt><dd><Money value={o.revenue} /></dd></div>
          {o.supply !== undefined && <div><dt>{t('INSIGHTS_COL_LISTED')}</dt><dd>{formatInt(o.supply, lang)}</dd></div>}
          {o.bidMinPrice !== undefined && o.bidMinPrice > 0 && (
            <div>
              <dt>{t('AH_BID')}</dt>
              <dd><Money value={o.bidMinPrice} />{o.bidQty ? ` (${formatInt(o.bidQty, lang)})` : ''}</dd>
            </div>
          )}
          {(() => {
            const stat = marketStats?.[o.itemId];
            const sales = describeSales(stat?.soldPerDay ?? null);
            if (!sales) return null;
            const shelf = describeShelfTime(stat?.shelfDays ?? null);
            const perDay = o.estimate && o.estimate.output > 0 && stat?.soldPerDay
              ? (o.profit / o.estimate.output) * stat.soldPerDay : null;
            return (
              <>
                <div><dt>{t('INSIGHTS_SALES_HEAD')}</dt><dd>{sales}{shelf ? ` · ${shelf}` : ''}</dd></div>
                {perDay !== null && <div><dt>{t('DETAIL_THROUGHPUT_HEAD')}</dt><dd><Money value={perDay} /></dd></div>}
              </>
            );
          })()}
          {o.estimate && o.estimate.output > 1 && (
            <div><dt>{t('WEB_MM_YIELD')}</dt><dd>
              {o.estimate.range
                ? fmt('WEB_MM_YIELD_RANGE', { min: o.estimate.range.outputMin, max: o.estimate.range.outputMax, avg: o.estimate.output })
                : formatInt(o.estimate.output, lang)}
            </dd></div>
          )}
        </dl>
        {o.outcomes && o.outcomes.length > 0 ? (
          <table className="ms-mm-outcomes" data-testid="mm-disenchant-outcomes">
            <thead>
              <tr><th>%</th><th>{t('AH_COL_ITEM')}</th><th>{t('WEB_MM_COL_PROFIT')}</th></tr>
            </thead>
            <tbody>
              {o.outcomes.map((x, i) => (
                <tr key={`${x.itemId}:${x.quantity}:${i}`}>
                  <td>{formatPercent(x.probability * 100, x.probability * 100 % 1 ? 1 : 0, false, lang)}</td>
                  <td>
                    {x.quantity}× {materialName(x.itemId)}
                    {o.drops?.find((d) => d.itemId === x.itemId)?.price == null && (
                      <span className="ms-muted"> ({t('CHR_UNPRICED')})</span>
                    )}
                  </td>
                  <td className={x.profit > 0 ? 'is-up' : 'is-down'}>
                    {x.profit > 0 ? '+' : ''}<Money value={x.profit} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : o.drops && (
          <ul className="ms-mm-drops">
            {o.drops.map((d) => (
              <li key={d.itemId}>
                <span>{d.expected.toFixed(2)}× {materialName(d.itemId)}</span>
                <span>{d.price === null ? <span className="ms-muted">{t('CHR_UNPRICED')}</span> : <Money value={d.price} />}</span>
              </li>
            ))}
          </ul>
        )}
      </article>
    );
  };

  const renderSignal = (s: MarketSignal) => {
    const { row } = s.item;
    const color = QUALITY_COLORS[row.quality ?? 1] ?? QUALITY_COLORS[1];
    return (
      <article key={row.itemKey} className="ms-mm-card" data-signal={s.kind}>
        <header className="ms-mm-card-head">
          <img className="ms-mm-icon" src={iconFor(flavor, row.itemId, undefined, row.iconUrl, lang)} alt="" width={32} height={32} />
          <div className="ms-mm-title">
            <button type="button" className="ms-mm-name" style={{ color }} onClick={() => onSelectItem(row)}>
              {(needsLocalizedName && getCachedWowheadTooltipMeta(row.itemId, flavor, lang)?.name) || row.name}
            </button>
            <span className={`ms-mm-signal is-${s.kind}`}>{signalLabel(s.kind).toUpperCase()}</span>
          </div>
        </header>
        <p className="ms-mm-reason">{s.reason}</p>
        <dl className="ms-mm-facts">
          <div><dt>{t('DEAL_CHIP_NOW')}</dt><dd><Money value={row.minPrice} /></dd></div>
          <div><dt>{t('DEAL_COL_WINDOW_MEDIAN')}</dt><dd><Money value={s.normalPrice} /></dd></div>
          <div><dt>{t('DEAL_COL_PCT_MEDIAN')}</dt><dd>{formatPercent(Math.round(s.pctOfNormal), 0, false, lang)}</dd></div>
          <div>
            <dt>{t('DEAL_COL_UNIT_PRICE')}</dt>
            <dd className={s.moveToNormalPct >= 0 ? 'is-up' : 'is-down'}>
              {formatPercent(Math.round(s.moveToNormalPct), 0, true, lang)}
            </dd>
          </div>
        </dl>
      </article>
    );
  };

  let body: ReactNode;
  if (needsCatalog && catalogError) {
    body = <div className="ms-an-empty">{catalogError}</div>;
  } else if (quoteError && !needsAnalytics) {
    body = <div className="ms-an-empty">{quoteError}</div>;
  } else if ((loadingPrices || (needsCatalog && !catalog)) && !needsAnalytics) {
    body = <div className="ms-an-empty">{t('CHR_LOADING_RECIPES_SHORT')}</div>;
  } else if (needsAnalytics && !analytics) {
    body = <div className="ms-an-empty">{fmt('DEAL_LOADING', { window: windowLabel })}</div>;
  } else if (section === 'signals') {
    body = signals.length === 0
      ? <div className="ms-an-empty">{t('DEAL_EMPTY_DEALS')}</div>
      : <div className="ms-mm-grid">{signals.slice(0, limit).map(renderSignal)}</div>;
  } else if (visible.length === 0) {
    body = <div className="ms-an-empty">{t('DEAL_MONEY_EMPTY')}</div>;
  } else {
    body = <div className="ms-mm-grid">{visible.slice(0, limit).map(renderCard)}</div>;
  }
  const total = section === 'signals' ? signals.length : visible.length;

  return (
    <section className="ms-an-card ms-mm" aria-label={t('MS_TAB_MONEY')} data-testid="money-makers">
      <div className="ms-mm-tabs" role="tablist" aria-label={t('MS_TAB_MONEY')}>
        {localizedSections.map((s) => {
          const count = s.id === 'signals' ? signals.length : lists[s.id].length;
          return (
            <button key={s.id} type="button" role="tab" aria-selected={section === s.id}
              className={`ms-an-seg-btn ${section === s.id ? 'is-active' : ''}`}
              onClick={() => setSection(s.id)}>
              {s.label}
              {count > 0 && <span className="ms-mm-count">{formatInt(count, lang)}</span>}
            </button>
          );
        })}
      </div>
      <p className="ms-mm-blurb">{localizedSections.find((s) => s.id === section)?.blurb}</p>
      {(section === 'disenchant' || section === 'best') && isDisenchantTableApproximate(flavor) && (
        <ForeverDisenchantBetaNotice enabled={deBeta} onToggle={setDeBeta} testId="mm-approx-disenchant" />
      )}

      {usesProfessions && professionChips.length > 0 && (
        <div className="ms-mm-profs" role="group" aria-label={t('NAV_PROFESSIONS')}>
          <button type="button" className={`ms-mm-chip ${profession === 'all' ? 'is-active' : ''}`}
            onClick={() => setProfession('all')}>
            {t('AH_ALL')} <span className="ms-mm-count">{formatInt(lists[section as 'craft' | 'vendorCraft'].length, lang)}</span>
          </button>
          {professionChips.map((p) => (
            <button key={p.id} type="button" className={`ms-mm-chip ${profession === p.id ? 'is-active' : ''}`}
              onClick={() => setProfession(p.id)}>
              {PROFESSION_ICONS[p.id] && (
                <img src={getItemIconUrl(PROFESSION_ICONS[p.id]!, 'small')} alt="" width={16} height={16} />
              )}
              {p.name} <span className="ms-mm-count">{formatInt(p.count, lang)}</span>
            </button>
          ))}
        </div>
      )}

      {body}

      {total > limit && (
        <button type="button" className="ms-btn ms-btn-ghost ms-mm-more" onClick={() => setLimit((n) => n + PAGE)}>
          +{formatInt(total - limit, lang)}
        </button>
      )}
      <p className="ms-mm-note">
        {t('INSIGHTS_SALES_NOTE')}
      </p>
    </section>
  );
}
