import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  DEFAULT_ITEM_ICON,
  getCachedWowheadTooltipMeta,
  getItemIconUrl,
  getWowheadItemUrl,
  hasCachedWowheadTooltipMeta,
  toWowheadLocale,
  type FlavorId,
  type WowheadTooltipMeta,
} from '@marketsync/shared';
import { fmt, getActiveLanguage, t, useLanguage } from '../i18n/index.js';
import { formatInt, formatPercent } from '../i18n/format.js';
import {
  createCraftEvaluator,
  CRAFT_SALE_FEE,
  describeUnpricedRecipes,
  enchantCosts,
  ENCHANTING_PROFESSION_ID,
  loadRecipeCatalog,
  PROFESSION_ICONS,
  visibleProfessions,
  type CraftEstimate,
  type CraftMaterial,
  type CraftQuotes,
  type CraftRoute,
  type CraftStrategy,
  type RecipeCatalog,
} from '../lib/craftProfit.js';
import { snapshotClient } from '../lib/snapshotClient.js';
import {
  describeSales, describeShelfTime, THIN_LISTING_UNITS, type MarketStats,
} from '../lib/marketStats.js';
import { CopperDisplay } from './CopperDisplay.js';
import { ItemTooltip } from './ItemTooltip.js';
import { craftTimingLineFor } from './TimingWindows.js';
import type { TimingReport } from '../lib/timingAnalytics.js';

const PAGE_SIZE = 50;
const EMPTY_QUOTES: CraftQuotes = {};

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

type CraftSortKey = 'profit_desc' | 'profit_day_desc' | 'roi_desc' | 'cost_asc' | 'name_asc';
type CraftPriceMode = 'lowest' | 'typical';
type CraftSaleTarget = 'ah' | 'vendor';

/** Translated sentence with React nodes in place of {name} placeholders. */
function Rich({ id, values }: { id: Parameters<typeof fmt>[0]; values: Record<string, ReactNode> }) {
  const names = Object.keys(values);
  const marked = fmt(id, Object.fromEntries(names.map((name, i) => [name, `\u0000${i}\u0000`])));
  return <>{marked.split(/\u0000(\d+)\u0000/).map((part, i) => (i % 2 ? <Fragment key={i}>{values[names[Number(part)] ?? '']}</Fragment> : part))}</>;
}

function Amount({ value }: { value: number | null }) {
  if (value === null) return <span className="ms-muted" aria-label={t('GM_UNAVAILABLE')}>—</span>;
  return (
    <span>
      {value < 0 ? '−' : ''}
      <CopperDisplay copper={Math.abs(value)} />
    </span>
  );
}

function routeLabel(route: CraftRoute, professionName: (id: number) => string | undefined): string {
  if (route.kind === 'auction') return t('CRAFT_BUY_AH');
  if (route.kind === 'vendor') return t('CRAFT_BUY_VENDOR');
  const recipe = route.recipe!;
  const prof = professionName(recipe.profession);
  return `${recipe.name}${prof ? ` (${prof})` : ''}`;
}

/**
 * Every way to obtain an item, cheapest per unit first, so alternatives such as
 * Smelt Gold versus Transmute: Iron to Gold are visible side by side.
 */
function RoutesList({
  routes,
  professionName,
  onOpenRecipe,
  compact,
}: {
  routes: CraftRoute[];
  professionName: (id: number) => string | undefined;
  onOpenRecipe?: (recipeId: number) => void;
  compact?: boolean;
}) {
  return (
    <ul className={`ms-craft-routes ${compact ? 'is-compact' : ''}`}>
      {routes.map((route, index) => (
        <li key={route.recipe ? `r${route.recipe.id}` : `${route.kind}${index}`}
          className={`ms-craft-route ${route.best ? 'is-best' : ''}`}>
          <span className="ms-craft-route-name">
            {route.best && <span className="ms-craft-route-badge">{t('WEB_PRO_CHEAPEST')}</span>}
            {route.kind === 'craft' && onOpenRecipe ? (
              <button type="button" className="ms-craft-jump-link"
                onClick={() => onOpenRecipe(route.recipe!.id)}>
                {routeLabel(route, professionName)}
              </button>
            ) : routeLabel(route, professionName)}
            {!compact && route.kind === 'craft' && (
              <small> {fmt('WEB_PRO_ROUTE_BATCHES', {
                batches: formatInt(route.batches!),
                unit: route.batches === 1 ? t('WEB_PRO_CRAFT_SINGULAR') : t('WEB_PRO_CRAFT_PLURAL'),
                output: formatInt(route.output!),
              })}</small>
            )}
            {route.limited && (
              <small> {fmt('WEB_PRO_ROUTE_LIMITED', { count: formatInt(route.available!) })}</small>
            )}
          </span>
          <span className="ms-craft-route-cost">
            <Amount value={route.unitCost === null ? null : Math.round(route.unitCost)} />
            <small> {t('WEB_PRO_EACH')}</small>
            {!compact && <> · <Amount value={route.cost} /></>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function collectMaterialItemIds(materials: CraftMaterial[], out: Set<number>): void {
  for (const m of materials) {
    out.add(m.itemId);
    if (m.craft) collectMaterialItemIds(m.craft.materials, out);
  }
}

interface ItemVisual {
  iconUrl: string;
  quality: number;
  tooltipHtml?: string;
}

function resolveVisual(
  itemId: number,
  flavor: FlavorId,
  quotes: CraftQuotes | undefined,
  hydrated: Record<number, WowheadTooltipMeta>,
  lang?: Parameters<typeof formatInt>[1],
): ItemVisual {
  const meta = hydrated[itemId] ?? getCachedWowheadTooltipMeta(itemId, flavor, lang);
  const quote = quotes?.[itemId];
  const icon = meta?.icon ?? quote?.icon ?? DEFAULT_ITEM_ICON;
  const quality = meta?.quality ?? quote?.quality ?? 1;
  return {
    iconUrl: getItemIconUrl(icon),
    quality,
    tooltipHtml: meta?.tooltipHtml,
  };
}

function MaterialsTree({
  materials,
  catalog,
  flavor,
  quotes,
  hydrated,
  onJumpToItem,
  craftableItems,
  lang,
}: {
  materials: CraftMaterial[];
  catalog: RecipeCatalog;
  flavor: FlavorId;
  quotes: CraftQuotes | undefined;
  hydrated: Record<number, WowheadTooltipMeta>;
  onJumpToItem: (itemId: number) => void;
  craftableItems: ReadonlySet<number>;
  lang?: Parameters<typeof formatInt>[1];
}) {
  const needsLocalized = Boolean(toWowheadLocale(lang));
  return (
    <ul className="ms-craft-tree">
      {materials.map((material) => {
        const vis = resolveVisual(material.itemId, flavor, quotes, hydrated, lang);
        const qColor = QUALITY_COLORS[vis.quality] ?? QUALITY_COLORS[1];
        const canJump = craftableItems.has(material.itemId);
        const locMeta = hydrated[material.itemId] ?? getCachedWowheadTooltipMeta(material.itemId, flavor, lang);
        const displayName = (needsLocalized && locMeta?.name) ? locMeta.name : (catalog.items[material.itemId] ?? fmt('ACC_ITEM_FALLBACK_NAME', { id: material.itemId }));
        return (
          <li key={material.itemId}>
            <div className="ms-craft-material">
              <div className="ms-craft-mat-left">
                <img src={vis.iconUrl} alt="" className="ms-craft-mini-icon" style={{ borderColor: qColor }} />
                <div>
                  <a
                    href={getWowheadItemUrl(material.itemId, catalog.flavor, undefined, undefined, getActiveLanguage())}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: qColor }}
                    data-disable-wowhead-touch-tooltip="true"
                  >
                    {displayName}
                  </a>
                  <span> × {formatInt(material.quantity, lang)}</span>
                  <small>
                    {material.craft
                      ? `${t('CHR_SRC_CRAFT')} ${formatInt(material.craft.batches, lang)} × ${material.craft.name} (×${formatInt(material.craft.output, lang)})`
                      : material.source === 'vendor' ? t('CHR_SRC_VENDOR')
                        : material.source === 'surplus' ? t('CHR_SRC_SURPLUS')
                          : material.source === 'missing' ? t('CHR_UNPRICED')
                            : t('CHR_BUY_AH')}
                    {material.reused ? ` · ${formatInt(material.reused, lang)} ${t('CHR_SRC_SURPLUS')}` : ''}
                    {canJump && (
                      <>
                        {' · '}
                        <button
                          type="button"
                          className="ms-craft-jump-link"
                          onClick={() => onJumpToItem(material.itemId)}
                        >
                          →
                        </button>
                      </>
                    )}
                  </small>
                </div>
              </div>
              <Amount value={material.cost} />
            </div>
            {material.craft && (
              <MaterialsTree
                materials={material.craft.materials}
                catalog={catalog}
                flavor={flavor}
                quotes={quotes}
                hydrated={hydrated}
                onJumpToItem={onJumpToItem}
                craftableItems={craftableItems}
                lang={lang}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function CraftProfitPanel({
  flavor,
  path,
  partitionKey,
  faction,
  marketStats,
  timing,
}: {
  flavor: FlavorId;
  path: string;
  partitionKey: string;
  faction: string;
  /** Sales speed and typical prices for this market; null while loading. */
  marketStats?: MarketStats | null;
  /** Best buy and sell hours per item for this market. */
  timing?: { report: TimingReport | null; loaded: boolean; selectedKey?: string | null; onSelectKey?: (itemKey: string | null) => void };
}) {
  const lang = useLanguage();
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();
  const [catalogState, setCatalogState] = useState<{ flavor: FlavorId; catalog?: RecipeCatalog; error?: string }>();
  const [quoteState, setQuoteState] = useState<{ key: string; quotes?: CraftQuotes; error?: string }>();
  const [hydrated, setHydrated] = useState<Record<number, WowheadTooltipMeta>>({});
  const [tooltipLoadingId, setTooltipLoadingId] = useState<number | null>(null);
  const [professionId, setProfessionId] = useState(171);
  const [search, setSearch] = useState('');
  const [batches, setBatches] = useState(1);
  const [strategy, setStrategy] = useState<CraftStrategy>('buy');
  const [saleTarget, setSaleTarget] = useState<CraftSaleTarget>('ah');
  const [sortBy, setSortBy] = useState<CraftSortKey>('profit_desc');
  const [priceMode, setPriceMode] = useState<CraftPriceMode>('lowest');
  const [pricedOnly, setPricedOnly] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [selectedRecipeId, setSelectedRecipeId] = useState<number>();
  const marketKey = JSON.stringify([path, flavor, partitionKey, faction]);

  useEffect(() => {
    setHydrated({});
  }, [flavor]);

  useEffect(() => {
    let current = true;
    void loadRecipeCatalog(flavor)
      .then((catalog) => {
        if (current) setCatalogState({ flavor, catalog });
      })
      .catch((error: Error) => {
        if (current) setCatalogState({ flavor, error: error.message });
      });
    return () => {
      current = false;
    };
  }, [flavor]);

  useEffect(() => {
    if (!path) return;
    let current = true;
    void snapshotClient
      .getCraftQuotes({ flavor, path, partitionKey, faction })
      .then((quotes) => {
        if (current) setQuoteState({ key: marketKey, quotes });
      })
      .catch((error: Error) => {
        if (current) setQuoteState({ key: marketKey, error: error.message });
      });
    return () => {
      current = false;
    };
  }, [flavor, path, partitionKey, faction, marketKey]);

  const catalog = catalogState?.flavor === flavor ? catalogState.catalog : undefined;
  const quotes = !path ? EMPTY_QUOTES : quoteState?.key === marketKey ? quoteState.quotes : undefined;
  const error =
    (catalogState?.flavor === flavor ? catalogState.error : undefined) ??
    (quoteState?.key === marketKey ? quoteState.error : undefined);

  const professions = useMemo(() => (catalog ? visibleProfessions(catalog) : []), [catalog]);
  const profession =
    professions.find((entry) => entry.id === professionId) ??
    professions.find((entry) => entry.recipeCount > 0) ??
    professions[0];
  const unpricedNote = profession ? describeUnpricedRecipes(profession) : null;

  const craftableItems = useMemo(() => {
    const ids = new Set<number>();
    for (const r of catalog?.recipes ?? []) ids.add(r.itemId);
    return ids;
  }, [catalog]);

  // Sell at the lowest listing, or at the typical price (median of the lowest
  // listing over the last day), which one undercut listing cannot drag down.
  const evaluate = useMemo(
    () => (catalog && quotes
      ? createCraftEvaluator(catalog, quotes, priceMode === 'typical' && marketStats
        ? { salePrice: (itemId) => marketStats[itemId]?.typicalPrice }
        : {})
      : undefined),
    [catalog, quotes, priceMode, marketStats],
  );

  /** Profit a day if the crafter supplied everything the market buys: profit per item × sold a day. */
  const profitPerDay = (r: CraftEstimate): number | null => {
    const profit = saleTarget === 'vendor' ? r.vendorProfit : r.profit;
    const sold = marketStats?.[r.recipe.itemId]?.soldPerDay;
    if (profit === null || sold === null || sold === undefined || r.output <= 0) return null;
    return (profit / r.output) * sold;
  };
  /** The sale price rests on so few listed units that it may not hold. */
  const isUnconfirmed = (r: CraftEstimate) =>
    saleTarget === 'ah' && (quotes?.[r.recipe.itemId]?.quantity ?? 0) < THIN_LISTING_UNITS;

  const allProfessionResults = useMemo(() => {
    if (!catalog || !evaluate || !profession) return [];
    const query = search.trim().toLowerCase();
    return catalog.recipes
      .filter((recipe) => recipe.profession === profession.id)
      .filter(
        (recipe) =>
          !query ||
          recipe.name.toLowerCase().includes(query) ||
          catalog.items[recipe.itemId]?.toLowerCase().includes(query) ||
          recipe.reagents.some(([itemId]) => catalog.items[itemId]?.toLowerCase().includes(query)),
      )
      .map((recipe) => evaluate(recipe, batches, strategy));
  }, [catalog, evaluate, profession, search, batches, strategy]);

  const pricedCount = useMemo(
    () =>
      allProfessionResults.filter((r) =>
        saleTarget === 'vendor' ? r.vendorProfit !== null : r.profit !== null,
      ).length,
    [allProfessionResults, saleTarget],
  );

  const results = useMemo(() => {
    const activeProfit = (r: CraftEstimate) => (saleTarget === 'vendor' ? r.vendorProfit : r.profit);
    const activeRoi = (r: CraftEstimate) => (saleTarget === 'vendor' ? r.vendorRoi : r.roi);
    const filtered = pricedOnly
      ? allProfessionResults.filter((r) => activeProfit(r) !== null)
      : allProfessionResults;
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (sortBy === 'roi_desc') {
        return (activeRoi(b) ?? -Infinity) - (activeRoi(a) ?? -Infinity) || a.recipe.name.localeCompare(b.recipe.name);
      }
      if (sortBy === 'cost_asc') {
        return (a.cost ?? Infinity) - (b.cost ?? Infinity) || a.recipe.name.localeCompare(b.recipe.name);
      }
      if (sortBy === 'name_asc') {
        return a.recipe.name.localeCompare(b.recipe.name);
      }
      // Unconfirmed prices rank after confirmed ones, as their profit may not hold.
      const thin = Number(isUnconfirmed(a)) - Number(isUnconfirmed(b));
      if (thin) return thin;
      if (sortBy === 'profit_day_desc') {
        return (profitPerDay(b) ?? -Infinity) - (profitPerDay(a) ?? -Infinity) || a.recipe.name.localeCompare(b.recipe.name);
      }
      return (activeProfit(b) ?? -Infinity) - (activeProfit(a) ?? -Infinity) || a.recipe.name.localeCompare(b.recipe.name);
    });
    return sorted;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allProfessionResults, pricedOnly, saleTarget, sortBy, marketStats, quotes]);

  const selectedEntry: CraftEstimate | undefined = useMemo(() => {
    if (!results.length) return undefined;
    return results.find((r) => r.recipe.id === selectedRecipeId) ?? results[0];
  }, [results, selectedRecipeId]);

  const visibleSlice = useMemo(() => results.slice(0, limit), [results, limit]);

  // Hydrate icons & item tooltip metadata (and localized names) for visible recipes + selected schematic
  useEffect(() => {
    if (!catalog) return;
    const needsLocalized = Boolean(toWowheadLocale(lang));
    const needed = new Set<number>();
    for (const entry of visibleSlice.slice(0, 30)) {
      const id = entry.recipe.itemId;
      if ((!getCachedWowheadTooltipMeta(id, flavor, lang) && !quotes?.[id]?.icon)
        || (needsLocalized && !hasCachedWowheadTooltipMeta(id, flavor, lang))) {
        needed.add(id);
      }
    }
    if (selectedEntry) {
      const outId = selectedEntry.recipe.itemId;
      if (!getCachedWowheadTooltipMeta(outId, flavor, lang)?.tooltipHtml
        || (needsLocalized && !hasCachedWowheadTooltipMeta(outId, flavor, lang))) {
        needed.add(outId);
      }
      const matIds = new Set<number>();
      collectMaterialItemIds(selectedEntry.materials, matIds);
      for (const id of matIds) {
        if (!getCachedWowheadTooltipMeta(id, flavor, lang)
          || (needsLocalized && !hasCachedWowheadTooltipMeta(id, flavor, lang))) {
          needed.add(id);
        }
      }
    }
    if (needed.size === 0) return;

    let active = true;
    const targetOutId = selectedEntry?.recipe.itemId ?? null;
    if (targetOutId && needed.has(targetOutId)) setTooltipLoadingId(targetOutId);

    void snapshotClient
      .hydrateWowheadItems([...needed].slice(0, 36), flavor)
      .then((fetched) => {
        if (!active) return;
        setHydrated((prev) => ({ ...prev, ...fetched }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setTooltipLoadingId(null);
      });
    return () => {
      active = false;
    };
  }, [catalog, flavor, lang, visibleSlice, selectedEntry, quotes]);

  const jumpToCraftedItem = (itemId: number) => {
    if (!catalog) return;
    const match = catalog.recipes.find((r) => r.itemId === itemId);
    if (!match) return;
    if (match.profession !== profession?.id) {
      setProfessionId(match.profession);
      setSearch('');
      setPricedOnly(false);
    }
    setSelectedRecipeId(match.id);
  };

  // Opens a specific recipe (a route row), switching profession if needed.
  const openRecipe = (recipeId: number) => {
    if (!catalog) return;
    const match = catalog.recipes.find((r) => r.id === recipeId);
    if (!match) return;
    if (match.profession !== profession?.id) {
      setProfessionId(match.profession);
      setSearch('');
      setPricedOnly(false);
    }
    setSelectedRecipeId(match.id);
  };
  const professionName = (id: number) => catalog?.professions.find((p) => p.id === id)?.name;
  // All ways to get the selected recipe's item, and each of its reagents.
  const outputRoutes = useMemo(
    () => (evaluate && selectedEntry ? evaluate.routes(selectedEntry.recipe.itemId, selectedEntry.output) : []),
    [evaluate, selectedEntry],
  );
  const reagentRoutes = useMemo(() => {
    const byItem = new Map<number, CraftRoute[]>();
    if (evaluate && selectedEntry) {
      for (const mat of selectedEntry.materials) byItem.set(mat.itemId, evaluate.routes(mat.itemId, mat.quantity));
    }
    return byItem;
  }, [evaluate, selectedEntry]);

  const selectedOutputVisual = selectedEntry
    ? resolveVisual(selectedEntry.recipe.itemId, flavor, quotes, hydrated, lang)
    : undefined;
  const selectedOutputQuote = selectedEntry ? quotes?.[selectedEntry.recipe.itemId] : undefined;
  const hasNestedCrafts = Boolean(selectedEntry?.materials.some((m) => m.craft));
  const optimalSavings =
    selectedEntry &&
    selectedEntry.cost !== null &&
    selectedEntry.directCost != null &&
    selectedEntry.directCost > selectedEntry.cost
      ? selectedEntry.directCost - selectedEntry.cost
      : 0;

  return (
    <section className="ms-panel ms-craft-profit" aria-label={t('NAV_PROFESSIONS')}>
      <header className="ms-craft-heading-row">
        <div className="ms-craft-heading">
          <h2>{t('NAV_PROFESSIONS')}</h2>
          <p>
            {t('CHR_AH_SALE_MODE')} (−{CRAFT_SALE_FEE}%) · {t('PROF_REAGENTS')}
          </p>
        </div>
        {catalog && (
          <span className="ms-craft-build-badge">
            {formatInt(results.length, lang)} · {formatInt(pricedCount, lang)}
          </span>
        )}
      </header>

      {error ? (
        <div className="ms-alert-error" role="alert">{error}</div>
      ) : !catalog ? (
        <p role="status">{t('CHR_LOADING_RECIPES_SHORT')}</p>
      ) : (
        <>
          {/* WoW Forever Profession Skill Strip */}
          <div className="ms-prof-strip" role="tablist" aria-label={t('NAV_PROFESSIONS')}>
            {professions
              .map((entry) => {
                const active = entry.id === profession?.id;
                const iconName = PROFESSION_ICONS[entry.id] ?? DEFAULT_ITEM_ICON;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`ms-prof-pill ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      setProfessionId(entry.id);
                      setLimit(PAGE_SIZE);
                      setSelectedRecipeId(undefined);
                    }}
                  >
                    <img src={getItemIconUrl(iconName)} alt="" className="ms-prof-pill-icon" />
                    <span>{entry.name}</span>
                    <small>{formatInt(entry.recipeCount, lang)}</small>
                  </button>
                );
              })}
          </div>

          {/* Search, Strategy & Sort Toolbar */}
          <div className="ms-craft-controls">
            <label className="ms-craft-search-field">
              {t('SEARCH_LABEL')}
              <input
                className="ms-input"
                type="search"
                placeholder={t('CRAFT_RECIPE_SEARCH')}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setLimit(PAGE_SIZE);
                }}
              />
            </label>
            <label>
              {t('CRAFT_SELL_TO_LABEL')}
              <select
                className="ms-select"
                value={saleTarget}
                onChange={(event) => setSaleTarget(event.target.value as CraftSaleTarget)}
              >
                <option value="ah">{t('CHR_AH_SALE_MODE')}</option>
                <option value="vendor">{t('CHR_VENDOR_MODE')}</option>
              </select>
            </label>
            <label>
              {t('CRAFT_PRICING_LABEL')}
              <select
                className="ms-select"
                value={priceMode}
                onChange={(event) => setPriceMode(event.target.value as CraftPriceMode)}
                disabled={saleTarget === 'vendor'}
              >
                <option value="lowest">{t('CRAFT_PRICE_LOWEST')}</option>
                <option value="typical" disabled={!marketStats}>{t('CRAFT_PRICE_TYPICAL')}</option>
              </select>
            </label>
            <label>
              {t('CRAFT_STRATEGY_LABEL')}
              <select
                className="ms-select"
                value={strategy}
                onChange={(event) => setStrategy(event.target.value as CraftStrategy)}
              >
                <option value="lowest">{t('CRAFT_SUB_OPTIMAL')}</option>
                <option value="buy">{t('CRAFT_SUB_BUY_ALL')}</option>
                <option value="craft">{t('CRAFT_SUB_COMPONENTS')}</option>
              </select>
            </label>
            <label>
              {t('SORT_BY')}
              <select
                className="ms-select"
                value={sortBy}
                onChange={(event) => setSortBy(event.target.value as CraftSortKey)}
              >
                <option value="profit_desc">{t('AH_COL_ACTIONS')} ({t('CHR_AH_SALE_MODE')})</option>
                <option value="profit_day_desc" disabled={!marketStats}>{t('DETAIL_THROUGHPUT_HEAD')}</option>
                <option value="roi_desc">{t('WEB_PRO_ROI_PCT')}</option>
                <option value="cost_asc">{t('PROF_REAGENTS')}</option>
                <option value="name_asc">{t('SORT_NAME')}</option>
              </select>
            </label>
            <div className="ms-craft-filter-toggle">
              <button
                type="button"
                className={`ms-btn ${pricedOnly ? 'ms-btn-primary' : 'ms-btn-secondary'}`}
                aria-pressed={pricedOnly}
                onClick={() => setPricedOnly((v) => !v)}
              >
                {pricedOnly ? `✓ ${t('CRAFT_HIDE_UNPRICED')}` : t('CRAFT_HIDE_UNPRICED')}
              </button>
            </div>
          </div>

          {!path && <p role="status">{t('DEAL_NO_SNAPSHOT')}</p>}
          {unpricedNote && (
            <p className="ms-craft-unpriced-note" role="note" data-testid="craft-unpriced-note">
              <strong>{t('CHR_UNPRICED')}:</strong> {unpricedNote}
            </p>
          )}
          {profession?.id === ENCHANTING_PROFESSION_ID && catalog && quotes && (catalog.enchants?.length ?? 0) > 0 && (() => {
            const query = search.trim().toLowerCase();
            const costs = enchantCosts(catalog, quotes).filter((c) =>
              !query || c.enchant.name.toLowerCase().includes(query) ||
              c.enchant.reagents.some(([id]) => catalog.items[id]?.toLowerCase().includes(query)));
            const slots = [...new Set(costs.map((c) => c.slot))].sort();
            return (
              <details className="ms-enchant-costs" data-testid="enchant-costs">
                <summary>{t('CHR_SUB_CRAFT')} ({formatInt(costs.length, lang)})</summary>
                {slots.map((slot) => (
                  <div key={slot} className="ms-enchant-slot">
                    <h4>{slot}</h4>
                    <ul>
                      {costs.filter((c) => c.slot === slot).map((c) => (
                        <li key={c.enchant.id}>
                          <span className="ms-enchant-name">{c.enchant.name.replace(/^Enchant\s+.+?\s+-\s+/, '')}</span>
                          <span className="ms-enchant-reagents">
                            {c.enchant.reagents.map(([id, n]) => `${n}× ${(toWowheadLocale(lang) && getCachedWowheadTooltipMeta(id, flavor, lang)?.name) ?? catalog.items[id] ?? `#${id}`}`).join(', ')}
                          </span>
                          <span className="ms-enchant-cost">
                            {c.cost === null ? <span className="ms-muted">{t('CHR_UNPRICED')}</span> : <Amount value={c.cost} />}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </details>
            );
          })()}
          {!quotes ? (
            <p role="status">{t('CHR_LOADING_RECIPES_SHORT')}</p>
          ) : !results.length ? (
            <div className="ms-empty-box" role="status">
              {profession && profession.recipeCount === 0 ? (
                <p><strong>{fmt('CHR_NO_PRICED_PROF_RECIPES', { name: profession.name })}</strong></p>
              ) : (
                <>
                  <p><strong>{fmt('CHR_NO_PRICED_PROF_RECIPES', { name: profession?.name ?? t('NAV_PROFESSIONS') })}</strong></p>
                  <p className="ms-muted">{t('AH_CLEAR_FILTERS_HINT')}</p>
                </>
              )}
            </div>
          ) : (
            /* WoW Forever 2-Column Professions Split Workspace */
            <div className="ms-forever-prof-workspace">
              {/* LEFT PANE: Recipe Directory */}
              <aside className="ms-forever-recipe-pane" aria-label={t('NAV_PROFESSIONS')}>
                <div className="ms-forever-pane-header">
                  <span>{profession?.name}</span>
                  <small>{formatInt(results.length, lang)}</small>
                </div>
                <div className="ms-forever-recipe-scroll">
                  {visibleSlice.map((entry) => {
                    const isSelected = entry.recipe.id === selectedEntry?.recipe.id;
                    const vis = resolveVisual(entry.recipe.itemId, flavor, quotes, hydrated, lang);
                    const qColor = QUALITY_COLORS[vis.quality] ?? QUALITY_COLORS[1];
                    const locOutput = hydrated[entry.recipe.itemId] ?? getCachedWowheadTooltipMeta(entry.recipe.itemId, flavor, lang);
                    const outputTitle = (toWowheadLocale(lang) && locOutput?.name)
                      ? locOutput.name
                      : (catalog.items[entry.recipe.itemId] ?? entry.recipe.name);
                    return (
                      <button
                        key={entry.recipe.id}
                        type="button"
                        className={`ms-forever-recipe-row ${isSelected ? 'is-selected' : ''}`}
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => setSelectedRecipeId(entry.recipe.id)}
                      >
                        <span className="ms-forever-recipe-icon-wrap" style={{ borderColor: qColor }}>
                          <img src={vis.iconUrl} alt="" className="ms-forever-recipe-icon" />
                          {entry.recipe.yield > 1 && (
                            <span className="ms-forever-stack-count">{entry.recipe.yield}</span>
                          )}
                        </span>
                        <span className="ms-forever-recipe-title">
                          <strong style={{ color: qColor }}>
                            {outputTitle}
                          </strong>
                          {outputTitle !== entry.recipe.name && (
                              <small>{entry.recipe.name}</small>
                            )}
                        </span>
                        {(() => {
                          const rowProfit = saleTarget === 'vendor' ? entry.vendorProfit : entry.profit;
                          const rowRoi = saleTarget === 'vendor' ? entry.vendorRoi : entry.roi;
                          return (
                            <span
                              className={`ms-forever-recipe-profit ${
                                rowProfit === null ? 'is-muted' : rowProfit >= 0 ? 'is-profit' : 'is-loss'
                              }`}
                            >
                              <Amount value={rowProfit} />
                              {rowRoi !== null && (
                                <small>{formatPercent(Math.round(rowRoi), 0, true, lang)} {saleTarget === 'vendor' ? t('CHR_SRC_VENDOR') : t('WEB_PRO_ROI')}</small>
                              )}
                              {describeSales(marketStats?.[entry.recipe.itemId]?.soldPerDay ?? null) && (
                                <small>{describeSales(marketStats?.[entry.recipe.itemId]?.soldPerDay ?? null)}</small>
                              )}
                              {(() => {
                                const line = catalog
                                  ? craftTimingLineFor(timing?.report ?? null, entry.recipe, catalog.vendorPrices, timezoneOffsetMinutes)
                                  : null;
                                return line && <small className="ms-craft-timing">{line}</small>;
                              })()}
                              {isUnconfirmed(entry) && (
                                <small className="ms-craft-unconfirmed">!</small>
                              )}
                            </span>
                          );
                        })()}
                      </button>
                    );
                  })}
                  {limit < results.length && (
                    <button
                      type="button"
                      className="ms-btn ms-btn-secondary ms-craft-more"
                      onClick={() => setLimit((visible) => visible + PAGE_SIZE)}
                    >
                      +{formatInt(results.length - limit, lang)}
                    </button>
                  )}
                </div>
              </aside>

              {/* RIGHT PANE: WoW Forever Crafted Item & Reagent Schematic */}
              {selectedEntry && selectedOutputVisual && (
                <div className="ms-forever-schematic" aria-live="polite">
                  <div className="ms-forever-schematic-top">
                    <div className="ms-forever-item-hero">
                      <div
                        className="ms-forever-hero-icon-box"
                        style={{
                          borderColor: QUALITY_COLORS[selectedOutputVisual.quality] ?? '#f0f4fa',
                          boxShadow: `0 0 16px ${(QUALITY_COLORS[selectedOutputVisual.quality] ?? '#c89b3c')}38`,
                        }}
                      >
                        <img
                          src={selectedOutputVisual.iconUrl}
                          alt=""
                          className="ms-forever-hero-icon"
                        />
                        {selectedEntry.output > 1 && (
                          <span className="ms-forever-hero-qty">{selectedEntry.output.toLocaleString()}</span>
                        )}
                      </div>
                      <div className="ms-forever-hero-meta">
                        <span className="ms-forever-prof-kicker">
                          {profession?.name} · {fmt('WEB_PRO_YIELDS', {
                            amount: selectedEntry.recipe.yieldMin !== undefined && selectedEntry.recipe.yieldMax !== undefined
                              ? fmt('WEB_PRO_YIELD_RANDOM', { min: selectedEntry.recipe.yieldMin, max: selectedEntry.recipe.yieldMax, avg: selectedEntry.recipe.yield })
                              : selectedEntry.recipe.yield,
                          })}
                        </span>
                        <h3
                          className="ms-forever-hero-name"
                          style={{ color: QUALITY_COLORS[selectedOutputVisual.quality] ?? '#f0f4fa' }}
                        >
                          {(toWowheadLocale(lang) && (hydrated[selectedEntry.recipe.itemId] ?? getCachedWowheadTooltipMeta(selectedEntry.recipe.itemId, flavor, lang))?.name)
                            ?? catalog.items[selectedEntry.recipe.itemId]
                            ?? selectedEntry.recipe.name}
                        </h3>
                        <div className="ms-forever-hero-links">
                          <span className="ms-forever-supply-pill">
                            {selectedOutputQuote
                              ? fmt('DETAIL_AVAILABLE_COUNT', { count: formatInt(selectedOutputQuote.quantity, lang) })
                              : t('GM_NOT_ON_AH')}
                          </span>
                          {selectedEntry.vendorProfit !== null && selectedEntry.vendorProfit > 0 && (
                            <span className="ms-forever-shuffle-pill">
                              ★ {t('CHR_VENDOR_MODE')} (+<CopperDisplay copper={selectedEntry.vendorProfit} />)
                            </span>
                          )}
                          <a
                            href={getWowheadItemUrl(selectedEntry.recipe.itemId, flavor, undefined, undefined, getActiveLanguage())}
                            target="_blank"
                            rel="noreferrer"
                            data-disable-wowhead-touch-tooltip="true"
                          >
                            {t('DETAIL_WOWHEAD_LINK')}
                          </a>
                        </div>
                      </div>
                    </div>

                    {/* Quantity Stepper (Forever Craft Count) */}
                    <div className="ms-forever-qty-box">
                      <span className="ms-forever-qty-label">{t('WEB_PRO_CRAFT_BATCHES')}</span>
                      <div className="ms-forever-qty-stepper">
                        <button
                          type="button"
                          className="ms-btn ms-btn-secondary ms-btn-xs"
                          onClick={() => setBatches((b) => Math.max(1, b - 1))}
                          aria-label={t('WEB_PRO_DECREASE_BATCHES')}
                        >
                          −
                        </button>
                        <input
                          className="ms-input ms-forever-qty-input"
                          type="number"
                          min={1}
                          max={999}
                          aria-label={t('WEB_PRO_BATCHES_LABEL')}
                          value={batches}
                          onChange={(e) =>
                            setBatches(Math.max(1, Math.min(999, Math.trunc(Number(e.target.value)) || 1)))
                          }
                        />
                        <button
                          type="button"
                          className="ms-btn ms-btn-secondary ms-btn-xs"
                          onClick={() => setBatches((b) => Math.min(999, b + 1))}
                          aria-label={t('WEB_PRO_INCREASE_BATCHES')}
                        >
                          +
                        </button>
                      </div>
                      <small>
                        {selectedEntry.range
                          ? fmt('WEB_PRO_ITEMS_RANGE', {
                            min: formatInt(selectedEntry.range.outputMin, lang),
                            max: formatInt(selectedEntry.range.outputMax, lang),
                            avg: formatInt(selectedEntry.output, lang),
                          })
                          : fmt('WEB_PRO_ITEMS_TOTAL', { count: formatInt(selectedEntry.output, lang) })}
                      </small>
                    </div>
                  </div>

                  {/* Economics KPI Strip */}
                  <div className="ms-forever-kpi-grid">
                    <div className="ms-forever-kpi">
                      <small>{t('WEB_PRO_KPI_UNIT_BUYOUT')}</small>
                      <strong><Amount value={selectedEntry.unitSalePrice} /></strong>
                    </div>
                    <div className="ms-forever-kpi">
                      <small>{t('WEB_PRO_KPI_OPTIMAL_COST')}</small>
                      <strong><Amount value={selectedEntry.cost} /></strong>
                      {optimalSavings > 0 && (
                        <span className="ms-forever-savings-tag">
                          <Rich id="WEB_PRO_SAVES" values={{ amount: <CopperDisplay copper={optimalSavings} /> }} />
                        </span>
                      )}
                    </div>
                    <div className="ms-forever-kpi">
                      <small>{fmt('WEB_PRO_KPI_NET_SALE', { fee: CRAFT_SALE_FEE })}</small>
                      <strong><Amount value={selectedEntry.netSale} /></strong>
                    </div>
                    <div className="ms-forever-kpi" data-testid="craft-timing-kpi">
                      <small>{t('TIMING_KPI')}</small>
                      <strong>
                        {(catalog
                          ? craftTimingLineFor(timing?.report ?? null, selectedEntry.recipe, catalog.vendorPrices, timezoneOffsetMinutes)
                          : null)
                          ?? (timing?.loaded === false ? t('TIMING_LOADING') : t('TIMING_NO_DATA'))}
                      </strong>
                    </div>
                    {(() => {
                      const stat = marketStats?.[selectedEntry.recipe.itemId];
                      const perDay = profitPerDay(selectedEntry);
                      return (
                        <div className="ms-forever-kpi" data-testid="craft-sales-kpi">
                          <small>{t('INSIGHTS_SALES_HEAD')}</small>
                          <strong>{describeSales(stat?.soldPerDay ?? null) ?? (marketStats ? t('STATS_NOT_ENOUGH_SCANS') : '…')}</strong>
                          {describeShelfTime(stat?.shelfDays ?? null) && (
                            <span className="ms-profit-range">
                              {formatInt(stat!.listed, lang)} {t('INSIGHTS_COL_LISTED').toLowerCase()} · {describeShelfTime(stat!.shelfDays)}
                            </span>
                          )}
                          {perDay !== null && (
                            <span className="ms-profit-range">
                              <Amount value={Math.round(perDay)} /> / {fmt('STATS_SHELF_DAYS', { count: 1 }).replace(/^1\s*/, '').trim()}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                    <div
                      className={`ms-forever-kpi ${
                        selectedEntry.profit === null
                          ? ''
                          : selectedEntry.profit >= 0
                            ? 'is-profit'
                            : 'is-loss'
                      }`}
                    >
                      <small>{t('CHR_AH_SALE_MODE')}</small>
                      <strong><Amount value={selectedEntry.profit} /></strong>
                      {selectedEntry.roi !== null && (
                        <span className="ms-forever-roi-tag">
                          {formatPercent(Math.round(selectedEntry.roi), 0, true, lang)} {t('WEB_PRO_ROI')}
                        </span>
                      )}
                      {selectedEntry.range && selectedEntry.range.profitMin !== null && (
                        <span className="ms-profit-range" data-testid="craft-profit-range">
                          {t('DETAIL_RANGE_SPAN')} <Amount value={selectedEntry.range.profitMin} /> –{' '}
                          <Amount value={selectedEntry.range.profitMax} />
                          {selectedEntry.range.chanceOfProfit !== null && (
                            <> · {formatPercent(Math.round(selectedEntry.range.chanceOfProfit * 100), 0, false, lang)}</>
                          )}
                        </span>
                      )}
                    </div>
                    <div
                      className={`ms-forever-kpi ${
                        selectedEntry.vendorProfit === null
                          ? ''
                          : selectedEntry.vendorProfit >= 0
                            ? 'is-profit'
                            : 'is-loss'
                      }`}
                    >
                      <small>{t('CHR_VENDOR_MODE')}</small>
                      <strong><Amount value={selectedEntry.vendorProfit} /></strong>
                      <span className="ms-forever-roi-tag">
                        {selectedEntry.vendorSale !== null ? (
                          <>
                            <CopperDisplay copper={selectedEntry.vendorSale} />
                            {selectedEntry.vendorRoi !== null && (
                              <> ({formatPercent(Math.round(selectedEntry.vendorRoi), 0, true, lang)})</>
                            )}
                          </>
                        ) : (
                          t('CHR_UNPRICED')
                        )}
                      </span>
                    </div>
                  </div>

                  {/* Every way to get this item: AH, vendor, and each recipe (transmutes included) */}
                  {outputRoutes.length > 1 && (
                    <div className="ms-craft-routes-card" data-testid="craft-output-routes">
                      <h4>
                        {(toWowheadLocale(lang) && (hydrated[selectedEntry.recipe.itemId] ?? getCachedWowheadTooltipMeta(selectedEntry.recipe.itemId, flavor, lang))?.name)
                          ?? catalog.items[selectedEntry.recipe.itemId]
                          ?? selectedEntry.recipe.name}
                        <small> · ×{formatInt(selectedEntry.output, lang)}</small>
                      </h4>
                      <RoutesList routes={outputRoutes} professionName={professionName} onOpenRecipe={openRecipe} />
                    </div>
                  )}

                  {/* Two-Column Schematic Body: Item Tooltip Card + Reagent Slots */}
                  <div className="ms-forever-schematic-body">
                    <div className="ms-forever-item-card-section">
                      <h4>{t('DETAIL_MS_ANALYTICS')}</h4>
                      <div className="ms-forever-tooltip-card">
                        <ItemTooltip
                          html={selectedOutputVisual.tooltipHtml}
                          loading={tooltipLoadingId === selectedEntry.recipe.itemId && !selectedOutputVisual.tooltipHtml}
                        />
                      </div>
                    </div>

                    <div className="ms-forever-reagents-section">
                      <h4>{t('PROF_REAGENTS')} ({selectedEntry.materials.length})</h4>
                      <div className="ms-forever-reagent-grid">
                        {selectedEntry.materials.map((mat) => {
                          const vis = resolveVisual(mat.itemId, flavor, quotes, hydrated, lang);
                          const qColor = QUALITY_COLORS[vis.quality] ?? QUALITY_COLORS[1];
                          const canJump = craftableItems.has(mat.itemId);
                          const locMeta = hydrated[mat.itemId] ?? getCachedWowheadTooltipMeta(mat.itemId, flavor, lang);
                          const displayMatName = (toWowheadLocale(lang) && locMeta?.name)
                            ? locMeta.name
                            : (catalog.items[mat.itemId] ?? fmt('ACC_ITEM_FALLBACK_NAME', { id: mat.itemId }));
                          return (
                            <div key={mat.itemId} className="ms-forever-reagent-slot">
                              <div className="ms-forever-reagent-icon-box" style={{ borderColor: qColor }}>
                                <img src={vis.iconUrl} alt="" className="ms-forever-reagent-icon" />
                                <span className="ms-forever-reagent-qty">×{formatInt(mat.quantity, lang)}</span>
                              </div>
                              <div className="ms-forever-reagent-info">
                                <a
                                  href={getWowheadItemUrl(mat.itemId, flavor, undefined, undefined, getActiveLanguage())}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="ms-forever-reagent-name"
                                  style={{ color: qColor }}
                                  data-disable-wowhead-touch-tooltip="true"
                                >
                                  {displayMatName}
                                </a>
                                <div className="ms-forever-reagent-sub">
                                  <span className={`ms-forever-src-badge is-${mat.source}`}>
                                    {mat.craft
                                      ? `${t('CHR_SRC_CRAFT')} (${formatInt(mat.craft.batches, lang)}×)`
                                      : mat.source === 'vendor' ? t('CHR_SRC_VENDOR')
                                        : mat.source === 'surplus' ? t('CHR_SRC_SURPLUS')
                                          : mat.source === 'missing' ? t('CHR_UNPRICED')
                                            : t('CHR_BUY_AH')}
                                  </span>
                                  <Amount value={mat.cost} />
                                </div>
                                {(reagentRoutes.get(mat.itemId)?.length ?? 0) > 1 && (
                                  <RoutesList
                                    compact
                                    routes={reagentRoutes.get(mat.itemId)!}
                                    professionName={professionName}
                                    onOpenRecipe={openRecipe}
                                  />
                                )}
                                {canJump && (
                                  <button
                                    type="button"
                                    className="ms-craft-jump-link"
                                    onClick={() => jumpToCraftedItem(mat.itemId)}
                                  >
                                    →
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Multi-Tier Ground-Up Crafting Tree (when sub-crafts exist) */}
                  {hasNestedCrafts && (
                    <div className="ms-craft-breakdown">
                      <div className="ms-craft-breakdown-heading">
                        <h3>{t('CRAFT_SUB_COMPONENTS')}</h3>
                      </div>
                      <MaterialsTree
                        materials={selectedEntry.materials}
                        catalog={catalog}
                        flavor={flavor}
                        quotes={quotes}
                        hydrated={hydrated}
                        onJumpToItem={jumpToCraftedItem}
                        craftableItems={craftableItems}
                        lang={lang}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
