import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  DEFAULT_ITEM_ICON,
  foldDiacritics,
  getCachedWowheadTooltipMeta,
  getItemIconUrl,
  getWowheadItemUrl,
  toWowheadLocale,
  type FlavorId,
  type WowheadTooltipMeta,
} from '@marketsync/shared';
import { fmt, getActiveLanguage, t } from '../i18n/index.js';
import { formatInt } from '../i18n/format.js';
import type { LanguageCode } from '../i18n/types.js';
import { CRAFT_SALE_FEE, loadRecipeCatalog } from '../lib/craftProfit.js';
import { snapshotClient } from '../lib/snapshotClient.js';
import {
  localHour,
  marketHourProfile,
  rankTiming,
  type CraftTiming,
  type TimingRecipeCatalog,
  type TimingReport,
} from '../lib/timingAnalytics.js';
import { CopperDisplay } from './CopperDisplay.js';
import { ItemTooltip } from './ItemTooltip.js';
import {
  craftTimingForKey,
  formatTimingWindow,
  ItemTimingCard,
  localOrder,
  summaryDate,
  usable,
} from './TimingWindows.js';

const QUALITY_COLORS: Record<number, string> = {
  0: '#9d9d9d', 1: '#f0f4fa', 2: '#1eff00', 3: '#4da3ff', 4: '#c668ff', 5: '#ff9429', 6: '#e6cc80', 7: '#00ccff',
};
const pad = (hour: number) => String(hour).padStart(2, '0');

export interface TimingSearchResult {
  /** Timing report key: the base item id as a string. */
  itemKey: string;
  name: string;
  /** True when a recipe makes the item, so its materials can be timed. */
  craftable: boolean;
  /** True when the report has the item's own price pattern. */
  timed: boolean;
  /** Name of the recipe that makes it, when craftable. */
  recipeName?: string;
  /** Profession of that recipe, when the catalog names it. */
  profession?: string;
  /** Typical price from the report; null without a price pattern. */
  typicalPrice: number | null;
}

/**
 * Items and recipes matching a name or an item ID, for the timing lookup. Items in the
 * report and items a recipe makes are both found; a recipe name finds the item it makes.
 * Best matches first: exact, then starts-with, then contains; items with a pattern first.
 */
export function searchTimingItems(
  report: TimingReport,
  catalog: TimingRecipeCatalog | null,
  query: string,
  limit = 10,
): TimingSearchResult[] {
  const needle = foldDiacritics(query.trim());
  if (!needle) return [];
  const crafted = new Map<number, { name: string; profession?: number }>();
  for (const recipe of catalog?.recipes ?? []) {
    if (recipe.reagents.length > 0 && !crafted.has(recipe.itemId)) {
      crafted.set(recipe.itemId, { name: recipe.name, profession: recipe.profession });
    }
  }
  const professionName = (id?: number) => catalog?.professions?.find((p) => p.id === id)?.name;
  const found = new Map<string, TimingSearchResult & { rank: number }>();
  const add = (itemKey: string, name: string, rank: number) => {
    const prior = found.get(itemKey);
    if (prior && prior.rank <= rank) return;
    const recipe = crafted.get(Number(itemKey));
    const profile = report.items[itemKey];
    found.set(itemKey, {
      itemKey,
      name,
      rank,
      craftable: Boolean(recipe),
      timed: Boolean(profile),
      ...(recipe ? { recipeName: recipe.name } : {}),
      ...(recipe && professionName(recipe.profession) ? { profession: professionName(recipe.profession) } : {}),
      typicalPrice: profile?.meanPrice ?? null,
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
  for (const [itemId, recipe] of crafted) {
    const itemKey = String(itemId);
    const itemName = catalog?.items[itemId] ?? report.items[itemKey]?.name ?? recipe.name;
    if (byId && itemKey === byId) add(itemKey, itemName, 0);
    const rank = Math.min(rankOf(itemName) ?? 9, rankOf(recipe.name) ?? 9);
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

/** Icons, quality, localized names and tooltips for the items on screen. */
function useItemMeta(ids: number[], flavor: FlavorId, lang: LanguageCode) {
  const [hydrated, setHydrated] = useState<Record<number, WowheadTooltipMeta>>({});
  const [loading, setLoading] = useState(false);
  const key = ids.join(',');
  useEffect(() => {
    const needed = ids.filter((id) => !hydrated[id]?.tooltipHtml && !getCachedWowheadTooltipMeta(id, flavor, lang)?.tooltipHtml);
    if (needed.length === 0) return;
    let active = true;
    setLoading(true);
    void snapshotClient.hydrateWowheadItems(needed.slice(0, 24), flavor)
      .then((fetched) => { if (active) setHydrated((prev) => ({ ...prev, ...fetched })); })
      .catch(() => undefined)
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, flavor, lang]);
  const meta = (id: number): WowheadTooltipMeta | undefined => hydrated[id] ?? getCachedWowheadTooltipMeta(id, flavor, lang) ?? undefined;
  return { meta, loading };
}

function ItemIcon({ meta, size = 'md' }: { meta: WowheadTooltipMeta | undefined; size?: 'sm' | 'md' | 'lg' }) {
  const quality = meta?.quality ?? 1;
  return (
    <img src={getItemIconUrl(meta?.icon ?? DEFAULT_ITEM_ICON)} alt="" className={`ms-tl-icon is-${size}`}
      style={{ borderColor: QUALITY_COLORS[quality] ?? QUALITY_COLORS[1] }} />
  );
}

/** The item's name in the viewer's language when the tooltip data has one. */
function displayName(fallback: string, meta: WowheadTooltipMeta | undefined, lang: LanguageCode): string {
  return toWowheadLocale(lang) && meta?.name ? meta.name : fallback;
}

/** The recipe behind a crafted item: each material's price, share and best time to buy. */
function RecipePanel({ craft, itemPrice, meta, lang, onPick }: {
  craft: CraftTiming;
  itemPrice: number | null;
  meta: (id: number) => WowheadTooltipMeta | undefined;
  lang: LanguageCode;
  onPick: (itemKey: string) => void;
}) {
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();
  const output = craft.recipe.yield ?? 1;
  const sale = itemPrice !== null ? Math.floor(itemPrice * output * (100 - CRAFT_SALE_FEE) / 100) : null;
  const margin = sale !== null && craft.materialCost !== null ? sale - Math.round(craft.materialCost) : null;
  return (
    <section className="ms-tl-recipe" data-testid="timing-lookup-recipe">
      <div className="ms-tl-recipe-head">
        <strong>{t('TIMING_LOOKUP_RECIPE')}: {craft.recipe.name}</strong>
        {output !== 1 && <small>{fmt('TIMING_LOOKUP_MAKES', { count: formatInt(Math.round(output * 10) / 10, lang) })}</small>}
      </div>
      <table className="ms-tl-mats">
        <thead>
          <tr>
            <th>{t('TIMING_LOOKUP_COL_MATERIAL')}</th>
            <th>{t('TIMING_LOOKUP_COL_PRICE')}</th>
            <th>{t('TIMING_LOOKUP_COL_SHARE')}</th>
            <th>{t('TIMING_LOOKUP_COL_BUY')}</th>
          </tr>
        </thead>
        <tbody>
          {craft.reagents.map((reagent) => {
            const m = meta(reagent.itemId);
            const window = usable(reagent.summary) ? reagent.summary.buy : null;
            const share = reagent.share !== null ? Math.round(reagent.share * 100) : null;
            return (
              <tr key={reagent.itemId}>
                <td className="ms-tl-mat-name">
                  <ItemIcon meta={m} size="sm" />
                  <button type="button" className="ms-tl-link" style={{ color: QUALITY_COLORS[m?.quality ?? 1] }}
                    title={fmt('TIMING_LOOKUP_PICK', { name: reagent.name })}
                    onClick={() => onPick(String(reagent.itemId))}>
                    {displayName(reagent.name, m, lang)}
                  </button>
                  <small>×{formatInt(reagent.amount, lang)}</small>
                </td>
                <td>{reagent.unitPrice !== null ? <CopperDisplay copper={Math.round(reagent.unitPrice)} /> : '—'}</td>
                <td>
                  {share !== null ? (
                    <span className="ms-tl-share"><span style={{ width: `${share}%` }} /><small>{share}%</small></span>
                  ) : '—'}
                </td>
                <td className="ms-tl-mat-window">
                  {reagent.vendor
                    ? t('TIMING_REAGENT_VENDOR')
                    : window
                      ? <>{formatTimingWindow(window, timezoneOffsetMinutes)} <small>{fmt('TIMING_TYPICAL', { pct: window.pct })}</small></>
                      : usable(reagent.summary) ? t('TIMING_REAGENT_FLAT') : t('TIMING_SLOT_NO_HISTORY')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="ms-tl-totals">
        <div><dt>{t('TIMING_LOOKUP_MAT_COST')}</dt><dd>{craft.materialCost !== null ? <CopperDisplay copper={Math.round(craft.materialCost)} /> : '—'}</dd></div>
        <div><dt>{fmt('TIMING_LOOKUP_SALE', { fee: CRAFT_SALE_FEE })}</dt><dd>{sale !== null ? <CopperDisplay copper={sale} /> : '—'}</dd></div>
        <div>
          <dt>{t('TIMING_LOOKUP_MARGIN')}</dt>
          <dd className={margin === null ? '' : margin >= 0 ? 'is-gain' : 'is-loss'}>
            {margin !== null ? <>{margin < 0 ? '−' : ''}<CopperDisplay copper={Math.abs(margin)} /></> : '—'}
          </dd>
        </div>
      </dl>
    </section>
  );
}

/** Autocomplete search, then the chosen item's timing, tooltip and recipe. */
function TimingLookup({ report, recipes, lang, selectedKey, onSelect }: {
  report: TimingReport;
  recipes: TimingRecipeCatalog | null;
  lang: LanguageCode;
  selectedKey: string | null;
  onSelect: (itemKey: string | null) => void;
}) {
  const flavor = report.flavor as FlavorId;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = useMemo(() => searchTimingItems(report, recipes, query), [report, recipes, query]);
  const craft = selectedKey ? craftTimingForKey(report, recipes, selectedKey) : null;
  const metaIds = useMemo(() => {
    const ids = new Set<number>();
    if (open) for (const result of results) ids.add(Number(result.itemKey));
    if (selectedKey) ids.add(Number(selectedKey));
    for (const reagent of craft?.reagents ?? []) ids.add(reagent.itemId);
    return [...ids];
  }, [open, results, selectedKey, craft]);
  const { meta, loading } = useItemMeta(metaIds, flavor, lang);
  const section = useRef<HTMLElement>(null);

  // A pick from the ranked lists or a material brings the result into view.
  useEffect(() => {
    if (selectedKey) section.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [selectedKey]);
  useEffect(() => setActive(0), [query]);

  const choose = (result: TimingSearchResult) => {
    onSelect(result.itemKey);
    setQuery(result.name);
    setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(results.length - 1, i + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (event.key === 'Enter' && open && results[active]) {
      event.preventDefault();
      choose(results[active]!);
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const groups = [
    { key: 'crafted', label: t('TIMING_LOOKUP_GROUP_CRAFTED'), rows: results.filter((r) => r.craftable) },
    { key: 'items', label: t('TIMING_LOOKUP_GROUP_ITEMS'), rows: results.filter((r) => !r.craftable) },
  ].filter((group) => group.rows.length > 0);
  const showList = open && query.trim().length > 0;
  const selectedProfile = selectedKey ? report.items[selectedKey] ?? null : null;
  const selectedMeta = selectedKey ? meta(Number(selectedKey)) : undefined;
  const selectedName = selectedKey
    ? displayName(selectedProfile?.name ?? recipes?.items[Number(selectedKey)] ?? `#${selectedKey}`, selectedMeta, lang)
    : null;
  const professionName = craft ? recipes?.professions?.find((p) => p.id === craft.recipe.profession)?.name : undefined;

  return (
    <section ref={section} className="ms-an-card ms-timing-lookup" data-testid="timing-lookup">
      <label className="ms-timing-lookup-label" htmlFor={`${listId}-input`}>{t('TIMING_SEARCH_LABEL')}</label>
      <div className="ms-tl-combo">
        <input id={`${listId}-input`} type="search" className="ms-timing-lookup-input" value={query}
          placeholder={t('TIMING_SEARCH_PLACEHOLDER')} autoComplete="off" spellCheck={false}
          role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={showList && results[active] ? `${listId}-${results[active]!.itemKey}` : undefined}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
          data-testid="timing-lookup-input" />
        {showList && (
          <div className="ms-tl-dropdown" id={listId} role="listbox" data-testid="timing-lookup-results">
            {results.length === 0 ? (
              <p className="ms-muted ms-tl-none">{fmt('TIMING_SEARCH_NONE', { query: query.trim() })}</p>
            ) : groups.map((group) => (
              <div key={group.key} role="group" aria-label={group.label}>
                <div className="ms-tl-group">{group.label}</div>
                {group.rows.map((result) => {
                  const index = results.indexOf(result);
                  const m = meta(Number(result.itemKey));
                  return (
                    <div key={result.itemKey} id={`${listId}-${result.itemKey}`} role="option"
                      aria-selected={index === active}
                      className={`ms-tl-option ${index === active ? 'is-active' : ''}`}
                      // Keep focus in the input so the click lands before blur closes the list.
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => choose(result)}>
                      <ItemIcon meta={m} />
                      <span className="ms-tl-option-text">
                        <span className="ms-tl-option-name" style={{ color: QUALITY_COLORS[m?.quality ?? 1] }}>
                          {displayName(result.name, m, lang)}
                        </span>
                        <small>
                          #{result.itemKey}
                          {result.profession ? ` · ${result.profession}` : result.recipeName && result.recipeName !== result.name ? ` · ${result.recipeName}` : ''}
                          {!result.timed ? ` · ${t('TIMING_LOOKUP_NO_PATTERN')}` : ''}
                        </small>
                      </span>
                      {result.typicalPrice !== null && <CopperDisplay copper={result.typicalPrice} className="ms-tl-option-price" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>

      {selectedKey ? (
        <div className="ms-tl-selected" data-testid="timing-lookup-selected">
          <div className="ms-tl-top">
            <div className="ms-tl-summary">
              <header className="ms-tl-head">
                <ItemIcon meta={selectedMeta} size="lg" />
                <div className="ms-tl-head-text">
                  <a href={getWowheadItemUrl(Number(selectedKey), flavor, undefined, undefined, getActiveLanguage())}
                    target="_blank" rel="noreferrer" data-disable-wowhead-touch-tooltip="true"
                    style={{ color: QUALITY_COLORS[selectedMeta?.quality ?? 1] }} className="ms-tl-head-name">
                    {selectedName}
                  </a>
                  <small>
                    #{selectedKey}
                    {craft ? ` · ${t('TIMING_SEARCH_CRAFTABLE')}${professionName ? ` (${professionName})` : ''}` : ''}
                  </small>
                </div>
                <button type="button" className="ms-timing-lookup-clear" onClick={() => { onSelect(null); setQuery(''); }}>
                  {t('TIMING_SEARCH_CLEAR')}
                </button>
              </header>
              <dl className="ms-tl-facts">
                <div>
                  <dt>{t('TIMING_LOOKUP_COL_PRICE')}</dt>
                  <dd>{selectedProfile ? <CopperDisplay copper={selectedProfile.meanPrice} /> : '—'}</dd>
                </div>
                {craft && (
                  <div>
                    <dt>{t('TIMING_LOOKUP_MAT_COST')}</dt>
                    <dd>{craft.materialCost !== null ? <CopperDisplay copper={Math.round(craft.materialCost)} /> : '—'}</dd>
                  </div>
                )}
                {craft && (
                  <div>
                    <dt>{t('TIMING_LOOKUP_RECIPE')}</dt>
                    <dd>{craft.recipe.name}</dd>
                  </div>
                )}
              </dl>
            </div>
            <aside className="ms-tl-aside">
              <h4>{t('WEB_ITEM_TOOLTIP_HEAD')}</h4>
              <ItemTooltip html={selectedMeta?.tooltipHtml} loading={loading && !selectedMeta?.tooltipHtml} />
            </aside>
          </div>
          <ItemTimingCard profile={selectedProfile} loaded lang={lang} craft={craft} showReagents={false} />
          {craft && (
            <RecipePanel craft={craft} itemPrice={selectedProfile?.meanPrice ?? null} meta={meta} lang={lang}
              onPick={(itemKey) => { onSelect(itemKey); setQuery(''); }} />
          )}
        </div>
      ) : (
        <p className="ms-timing-note">{t('TIMING_SEARCH_HINT')}</p>
      )}
    </section>
  );
}

/** Analytics → Timing: an item lookup, typical price by hour across the market, and the best hours for its items. */
export function MarketTimingPanel({ report, loaded, lang, selectedKey: controlledKey, onSelectKey }: {
  report: TimingReport | null;
  loaded: boolean;
  lang: LanguageCode;
  /** The item in focus. When the parent passes it, the address bar can carry it (see App). */
  selectedKey?: string | null;
  onSelectKey?: (itemKey: string | null) => void;
}) {
  const timezoneOffsetMinutes = new Date().getTimezoneOffset();
  const recipes = useTimingRecipes(report?.flavor ?? null);
  const [localKey, setLocalKey] = useState<string | null>(null);
  const selectedKey = controlledKey !== undefined ? controlledKey : localKey;
  const setSelectedKey = onSelectKey ?? setLocalKey;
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
  const pick = (itemKey: string) => setSelectedKey(itemKey.split(':')[0]!);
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
        {([['buy', t('TIMING_BUY_LIST'), buy], ['sell', t('TIMING_SELL_LIST'), sell]] as const).map(([kind, label, rows]) => (
          <section className="ms-an-card" key={kind}>
            <div className="ms-an-card-head"><strong>{label}</strong></div>
            {rows.length === 0 ? <p className="ms-muted">{t('TIMING_EMPTY_LIST')}</p> : (
              <ol className="ms-timing-list">
                {rows.map((row) => {
                  const window = kind === 'buy' ? row.summary.buy! : row.summary.sell!;
                  return (
                    <li key={row.itemKey}>
                      <button type="button" className="ms-timing-list-name ms-timing-list-pick" onClick={() => pick(row.itemKey)}>
                        {row.name}
                      </button>
                      <span>{formatTimingWindow(window, timezoneOffsetMinutes)}</span>
                      <small>{fmt('TIMING_TYPICAL', { pct: window.pct })}</small>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
