import { Fragment, useEffect, useMemo, useState } from 'react';
import { getEraAuctionCategories } from '@marketsync/shared';
import { localizeCategoryNode } from '../i18n/catalogLabels.js';
import { formatInt } from '../i18n/format.js';
import { fmt, getActiveLanguage, t } from '../i18n/index.js';
import type { EnrichedAuctionRow, SortDir, SortField } from '../lib/snapshotClient.js';
import { ItemName, TrendLine, money, useRows } from './items.js';
import type { Dv2Market } from './useDv2Market.js';

const SORTS: Array<[string, SortField, SortDir, 'DV2_SORT_LISTED' | 'DV2_SORT_PRICE' | 'DV2_SORT_PRICE_HIGH' | 'AH_COL_ITEM']> = [
  ['listed', 'totalQty', 'desc', 'DV2_SORT_LISTED'],
  ['cheap', 'minPrice', 'asc', 'DV2_SORT_PRICE'],
  ['dear', 'minPrice', 'desc', 'DV2_SORT_PRICE_HIGH'],
  ['name', 'name', 'asc', 'AH_COL_ITEM'],
];
const QUALITIES = [
  ['all', 'RARITY_ALL'], ['0', 'RARITY_POOR'], ['1', 'RARITY_COMMON'], ['2', 'RARITY_UNCOMMON'],
  ['3', 'RARITY_RARE'], ['4', 'RARITY_EPIC'], ['5', 'RARITY_LEGENDARY'],
] as const;

/** Current lowest buyout against the usual (24h median) one. */
export function versusTypical(row: EnrichedAuctionRow, market: Dv2Market): number | null {
  const typical = market.stats?.[row.itemId]?.typicalPrice;
  if (!typical || !row.minPrice) return null;
  return Math.round((row.minPrice / typical - 1) * 1000) / 10;
}

export function Change({ value }: { value: number | null }) {
  if (value === null) return <span className="ms-dv2-muted">—</span>;
  return <span className={value < 0 ? 'ms-dv2-down' : value > 0 ? 'ms-dv2-up' : 'ms-dv2-muted'}>{value > 0 ? '+' : ''}{value}%</span>;
}

export function AuctionPage({ market, selectedKey, onSelect }: {
  market: Dv2Market;
  selectedKey: string | null;
  onSelect: (row: EnrichedAuctionRow) => void;
}) {
  const lang = getActiveLanguage();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [subcategory, setSubcategory] = useState('all');
  const [flyout, setFlyout] = useState<string | null>(null);
  const [quality, setQuality] = useState('all');
  const [minLevel, setMinLevel] = useState('');
  const [maxLevel, setMaxLevel] = useState('');
  const [sort, setSort] = useState('listed');
  const [page, setPage] = useState(1);
  const [, sortBy, sortDir] = SORTS.find(([id]) => id === sort)!;
  const { rows, total, pages, counts, loading } = useRows(market, {
    search, category, subcategory, quality, sortBy, sortDir, page,
    minLevel: Number(minLevel) || undefined, maxLevel: Number(maxLevel) || undefined,
  });
  const categories = useMemo(
    () => getEraAuctionCategories(market.flavor).map((node) => localizeCategoryNode(node)),
    [market.flavor, lang],
  );

  const pick = (nextCategory: string, nextSubcategory = 'all') => {
    setCategory(nextCategory);
    setSubcategory(nextSubcategory);
  };
  const countLabel = (id: string) => (counts[id] ? formatInt(counts[id]!, lang) : '');

  useEffect(() => { setPage(1); }, [search, category, subcategory, quality, minLevel, maxLevel, sort, market.path, market.partitionKey, market.faction]);
  useEffect(() => { pick('all'); setFlyout(null); }, [market.flavor]);
  // The breakout floats over the list, so a click elsewhere or Escape puts it away.
  useEffect(() => {
    if (!flyout) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !(event.target as Element).closest('.ms-dv2-cats')) setFlyout(null);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [flyout]);

  return (
    <>
      <div className="ms-dv2-row ms-dv2-filters">
        <input type="search" className="ms-dv2-search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder={t('SEARCH_LABEL')} aria-label={t('SEARCH_LABEL')} data-testid="dv2-search-input" />
        <select value={`${category}|${subcategory}`} className="ms-dv2-cat-select" aria-label={t('AHJ_ALL_CATEGORIES')}
          onChange={(e) => { const [nextCategory = 'all', nextSubcategory] = e.target.value.split('|'); pick(nextCategory, nextSubcategory); }}>
          <option value="all|all">{t('AHJ_ALL_CATEGORIES')}</option>
          {categories.map((node) => (
            <optgroup key={node.id} label={node.label}>
              <option value={`${node.id}|all`}>{node.label}</option>
              {node.subCategories?.flatMap((sub) => [sub, ...(sub.children ?? [])]).map((sub) => (
                <option key={sub.id} value={`${node.id}|${sub.id}`}>{node.label} › {sub.label}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <select value={quality} onChange={(e) => setQuality(e.target.value)} aria-label={t('RARITY')}>
          {QUALITIES.map(([id, label]) => <option key={id} value={id}>{t(label)}</option>)}
        </select>
        <input type="number" min="0" className="ms-dv2-level" value={minLevel} onChange={(e) => setMinLevel(e.target.value)} placeholder={t('LEVEL_MIN')} aria-label={t('LEVEL_MIN')} />
        <input type="number" min="0" className="ms-dv2-level" value={maxLevel} onChange={(e) => setMaxLevel(e.target.value)} placeholder={t('LEVEL_MAX')} aria-label={t('LEVEL_MAX')} />
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label={t('DV2_SORT')}>
          {SORTS.map(([id, , , label]) => <option key={id} value={id}>{t(label)}</option>)}
        </select>
      </div>

      <div className="ms-dv2-ah">
        <nav className="ms-dv2-cats" aria-label={t('AHJ_ALL_CATEGORIES')}>
          <button type="button" className={category === 'all' ? 'is-on' : ''} onClick={() => { pick('all'); setFlyout(null); }}>
            <span>{t('AH_ALL')}</span>
          </button>
          {categories.map((node) => {
            const subs = node.subCategories ?? [];
            const open = flyout === node.id;
            const choose = (id: string) => { pick(node.id, id); setFlyout(null); };
            const chosen = category === node.id
              ? subs.flatMap((sub) => [sub, ...(sub.children ?? [])]).find((sub) => sub.id === subcategory)
              : undefined;
            const option = (id: string, label: string, countKey: string, level = '') => (
              <button key={id} type="button" className={`${level} ${category === node.id && subcategory === id ? 'is-on' : ''}`} onClick={() => choose(id)}>
                <span>{label}</span>
                <span>{countLabel(countKey)}</span>
              </button>
            );
            return (
              <div key={node.id} className="ms-dv2-cat">
                <button type="button" className={category === node.id ? 'is-on' : ''} aria-expanded={subs.length ? open : undefined}
                  onClick={() => { pick(node.id); setFlyout(subs.length && !open ? node.id : null); }}>
                  <span>{node.label}{chosen && <small>{chosen.label}</small>}</span>
                  <span>{countLabel(node.id)}{subs.length ? ' ›' : ''}</span>
                </button>
                {open && (
                  <div className="ms-dv2-flyout">
                    {option('all', t('AH_ALL'), node.id)}
                    {subs.map((sub) => (
                      <Fragment key={sub.id}>
                        {option(sub.id, sub.label, `${node.id}:${sub.id}`)}
                        {sub.children?.map((child) => option(child.id, child.label, `${node.id}:${child.id}`, 'is-detail'))}
                      </Fragment>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="ms-dv2-card ms-dv2-table-wrap">
          <table className="ms-dv2-table ms-dv2-ah-table" data-testid="dv2-auction-table">
            <thead>
              <tr>
                <th>{t('AH_COL_ITEM')}</th>
                <th className="is-num">{t('AH_BUYOUT')}</th>
                <th className="is-num ms-dv2-col-wide">{t('AH_BID')}</th>
                <th className="is-num ms-dv2-col-wide">{t('INSIGHTS_COL_LISTED')}</th>
                <th className="is-num ms-dv2-col-mid">{t('DV2_VS_TYPICAL')}</th>
                <th className="is-num ms-dv2-col-wide">{t('DV2_SOLD_DAY')}</th>
                <th className="is-num ms-dv2-col-mid">{t('DV2_TREND')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const sold = market.stats?.[row.itemId]?.soldPerDay;
                return (
                  <tr key={row.itemKey} tabIndex={0} className={row.itemKey === selectedKey ? 'is-picked' : ''}
                    onClick={() => onSelect(row)} onKeyDown={(e) => { if (e.key === 'Enter') onSelect(row); }}>
                    <td><ItemName row={row} /></td>
                    <td className="is-num">{money(row.minPrice)}</td>
                    <td className="is-num ms-dv2-col-wide">{money(row.bidMinPrice)}</td>
                    <td className="is-num ms-dv2-col-wide">{formatInt(row.totalQty, lang)}</td>
                    <td className="is-num ms-dv2-col-mid"><Change value={versusTypical(row, market)} /></td>
                    <td className="is-num ms-dv2-col-wide">{sold != null ? formatInt(Math.round(sold), lang) : '—'}</td>
                    <td className="is-num ms-dv2-col-mid"><TrendLine values={market.stats?.[row.itemId]?.trend} /></td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={7} className="ms-dv2-muted">{loading || !market.ready ? t('AH_LOADING_LISTINGS') : t('DV2_NO_ITEMS')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ms-dv2-between ms-dv2-pager">
        <span className="ms-dv2-muted">
          {fmt('AH_PAGINATION_SUMMARY', { page, totalPages: pages, totalItems: formatInt(total, lang) })}
        </span>
        <span className="ms-dv2-row">
          <button type="button" className="ms-dv2-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t('AH_PREV')}</button>
          <button type="button" className="ms-dv2-btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t('AH_NEXT')}</button>
        </span>
      </div>
    </>
  );
}
