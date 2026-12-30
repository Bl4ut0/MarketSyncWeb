import { useState, type PointerEvent as ReactPointerEvent, type ReactNode, type KeyboardEvent } from 'react';
import { getEraAuctionCategories } from '@marketsync/shared';
import { CraftProfitPanel } from '../components/CraftProfitPanel.js';
import { localizeCategoryNode } from '../i18n/catalogLabels.js';
import { formatInt } from '../i18n/format.js';
import { getActiveLanguage, t } from '../i18n/index.js';
import type { StoredShoppingList } from '../lib/shoppingListStore.js';
import type { EnrichedAuctionRow } from '../lib/snapshotClient.js';
import { CustomModule } from './CustomModule.js';
import { safeMode, type LocalModule } from './moduleV1.js';
import { Change, versusTypical } from './AuctionPage.js';
import { TrendLine, ItemName, ItemStats, PriceChart, money, useItemsByKey, useRows } from './items.js';
import {
  DV2_GRID_COLUMNS,
  DV2_MAX_LAYOUT_BYTES,
  DV2_MAX_WIDGETS,
  clampSpan,
  reorderWidgets,
  validateDv2Layout,
  type Dv2DashboardLayout,
  type Dv2WidgetConfig,
  type Dv2WidgetType,
} from './layoutSchema.js';
import type { Dv2Market } from './useDv2Market.js';

const ROW_HEIGHT = 72;
const GAP = 12;

export const MODULES = [
  ['kpi-summary', 'DV2_M_KPI', 'DV2_M_KPI_D', 12, 2],
  ['auction-table', 'DV2_M_TABLE', 'DV2_M_TABLE_D', 8, 5],
  ['price-chart', 'DV2_M_CHART', 'DV2_M_CHART_D', 6, 4],
  ['item-stat', 'DV2_M_STAT', 'DV2_M_STAT_D', 4, 4],
  ['watchlist', 'DV2_M_WATCH', 'DV2_M_WATCH_D', 4, 5],
  ['money-makers', 'DV2_M_DEALS', 'DV2_M_DEALS_D', 6, 5],
  ['market-analytics', 'DV2_M_RISERS', 'DV2_M_RISERS_D', 6, 5],
  ['bid-watch', 'DV2_M_BIDS', 'DV2_M_BIDS_D', 6, 5],
  ['craft-profit', 'DV2_M_CRAFT', 'DV2_M_CRAFT_D', 12, 7],
  ['shopping-list', 'DV2_M_LIST', 'DV2_M_LIST_D', 4, 4],
  ['volume', 'INSIGHTS_COL_LISTED', 'DV2_VOLUME_D', 4, 4],
  ['velocity', 'DV2_SOLD_DAY', 'DV2_VELOCITY_D', 4, 4],
  ['trends', 'DV2_TRENDS', 'DV2_TRENDS_D', 4, 4],
  ['note', 'DV2_M_NOTE', 'DV2_M_NOTE_D', 4, 3],
] as const;

const moduleFor = (type: Dv2WidgetType) => MODULES.find(([id]) => id === type);

function filterString(widget: Dv2WidgetConfig, key: string): string {
  const value = widget.filters?.[key];
  return typeof value === 'string' ? value : '';
}

export function widgetTitle(widget: Dv2WidgetConfig): string {
  const custom = filterString(widget, 'title');
  if (custom) return custom;
  const module = moduleFor(widget.type);
  return module ? t(module[1]) : widget.title;
}

export function addWidget(layout: Dv2DashboardLayout, type: Dv2WidgetType): Dv2DashboardLayout | null {
  const module = moduleFor(type);
  if (!module || layout.widgets.length >= DV2_MAX_WIDGETS) return null;
  const widget: Dv2WidgetConfig = {
    id: `w-${type}-${Date.now().toString(36)}`,
    type, title: type, colSpan: module[3], rowSpan: module[4],
  };
  return { ...layout, widgets: [...layout.widgets, widget] };
}

interface CellContext {
  market: Dv2Market;
  modules: LocalModule[];
  watchKeys: readonly string[];
  list: StoredShoppingList | undefined;
  onSelect: (row: EnrichedAuctionRow) => void;
}

function RowList({ rows, onSelect, value }: {
  rows: EnrichedAuctionRow[];
  onSelect: (row: EnrichedAuctionRow) => void;
  value: (row: EnrichedAuctionRow) => ReactNode;
}) {
  if (!rows.length) return <p className="ms-dv2-muted">{t('DV2_NO_ITEMS')}</p>;
  return (
    <table className="ms-dv2-table">
      <tbody>
        {rows.map((row) => (
          <tr key={row.itemKey} tabIndex={0} onClick={() => onSelect(row)} onKeyDown={(e) => { if (e.key === 'Enter') onSelect(row); }}>
            <td><ItemName row={row} /></td>
            <td className="is-num">{value(row)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** "Your own cell": a saved search over the market. */
function TableCell({ widget, market, onSelect }: CellContext & { widget: Dv2WidgetConfig }) {
  const sort = filterString(widget, 'sort');
  const { rows } = useRows(market, {
    search: filterString(widget, 'search'),
    category: filterString(widget, 'category') || 'all',
    sortBy: sort === 'cheap' || sort === 'dear' ? 'minPrice' : 'totalQty',
    sortDir: sort === 'cheap' ? 'asc' : 'desc',
    pageSize: 30,
  });
  return <RowList rows={rows} onSelect={onSelect} value={(row) => money(row.minPrice)} />;
}

/** Items priced under or over their usual level, or with bids, among the most listed ones. */
function ScanCell({ kind, market, onSelect }: CellContext & { kind: 'under' | 'over' | 'bids' }) {
  const { rows } = useRows(market, { sortBy: 'totalQty', sortDir: 'desc', pageSize: 300 });
  if (kind === 'bids') {
    return <RowList rows={rows.filter((r) => (r.bidMinPrice ?? 0) > 0).slice(0, 20)} onSelect={onSelect} value={(row) => money(row.bidMinPrice)} />;
  }
  if (!market.stats) return <p className="ms-dv2-muted">{t('HISTORY_ESTIMATING')}</p>;
  const sign = kind === 'under' ? 1 : -1;
  const picked = rows
    .map((row) => ({ row, change: versusTypical(row, market) }))
    .filter((entry) => entry.change !== null && entry.change * sign < 0)
    .sort((a, b) => (a.change! - b.change!) * sign)
    .slice(0, 20)
    .map((entry) => entry.row);
  return <RowList rows={picked} onSelect={onSelect} value={(row) => <Change value={versusTypical(row, market)} />} />;
}

function ActivityCell({ widget, market, onSelect }: CellContext & { widget: Dv2WidgetConfig }) {
  const { rows } = useRows(market, { pageSize: 200 });
  const sold = (r: EnrichedAuctionRow) => market.stats?.[r.itemId]?.soldPerDay;
  if (widget.type !== 'volume' && !market.stats) return <p>{t('HISTORY_ESTIMATING')}</p>;
  const picked = widget.type === 'velocity'
    ? rows.filter(r => sold(r) != null).sort((a, b) => sold(b)! - sold(a)!) : rows;
  return <RowList rows={picked.slice(0, 20)} onSelect={onSelect} value={r =>
    widget.type === 'trends' ? <TrendLine values={market.stats?.[r.itemId]?.trend} />
      : formatInt(widget.type === 'volume' ? r.totalQty : Math.round(sold(r)!), getActiveLanguage())} />;
}

function ItemCell({ widget, market }: CellContext & { widget: Dv2WidgetConfig }) {
  const itemKey = filterString(widget, 'itemKey');
  const chosen = useItemsByKey(market, itemKey ? [itemKey] : []);
  const fallback = useRows(market, { pageSize: 1 }).rows;
  const row = chosen[0] ?? (itemKey ? undefined : fallback[0]);
  if (!row) return <p className="ms-dv2-muted">{itemKey ? t('DV2_NO_ITEMS') : t('HISTORY_ESTIMATING')}</p>;
  return (
    <>
      <ItemName row={row} />
      {widget.type === 'price-chart' ? <PriceChart market={market} row={row} /> : <ItemStats market={market} row={row} />}
    </>
  );
}

function CellBody(context: CellContext & { widget: Dv2WidgetConfig; onNote: (text: string) => void }) {
  const { widget, market, watchKeys, list, onSelect, onNote } = context;
  const lang = getActiveLanguage();
  const watched = useItemsByKey(market, widget.type === 'watchlist' ? watchKeys : []);
  switch (widget.type) {
    case 'kpi-summary': {
      const partition = market.summary?.partitions.find((p) => p.key === market.partitionKey);
      const scanned = market.block ? new Date(market.block.timestamp * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';
      return (
        <div className="ms-dv2-kpis">
          <div><span>{t('DV2_LISTINGS')}</span><b>{partition ? formatInt(partition.entryCount, lang) : '—'}</b></div>
          <div><span>{t('DV2_LAST_SCAN')}</span><b>{scanned}</b></div>
          <div><span>{t('DV2_WATCHED')}</span><b>{formatInt(watchKeys.length, lang)}</b></div>
          <div><span>{t('NAV_SHOPPING_LISTS')}</span><b>{formatInt(list?.list.i.length ?? 0, lang)}</b></div>
        </div>
      );
    }
    case 'custom-transform': {
      const mod = context.modules.find(m => m.id === widget.filters?.localId && m.framework === widget.filters?.framework);
      if (safeMode() || !mod) return <p>{t('DV2_DISABLED')}</p>;
      return <CustomModule mod={mod} market={market} />;
    }
    case 'velocity':
    case 'volume':
    case 'trends': return <ActivityCell {...context} />;
    case 'auction-table': return <TableCell {...context} />;
    case 'money-makers': return <ScanCell {...context} kind="under" />;
    case 'market-analytics': return <ScanCell {...context} kind="over" />;
    case 'bid-watch': return <ScanCell {...context} kind="bids" />;
    case 'price-chart':
    case 'item-stat': return <ItemCell {...context} />;
    case 'watchlist':
      return watchKeys.length
        ? <RowList rows={watched} onSelect={onSelect} value={(row) => money(row.minPrice)} />
        : <p className="ms-dv2-muted">{t('DV2_WATCH_EMPTY')}</p>;
    case 'craft-profit':
      return <CraftProfitPanel flavor={market.flavor} path={market.path} partitionKey={market.partitionKey} faction={market.faction} marketStats={market.stats} />;
    case 'shopping-list':
      return list?.list.i.length ? (
        <table className="ms-dv2-table">
          <tbody>
            {list.list.i.map((item) => (
              <tr key={`${item.id}:${item.s ?? 0}`}><td>{item.q}× {item.nm ?? item.id}</td><td className="is-num">{money(item.m)}</td></tr>
            ))}
          </tbody>
        </table>
      ) : <p className="ms-dv2-muted">{t('DV2_NO_ITEMS')}</p>;
    case 'note':
      return <textarea className="ms-dv2-note" defaultValue={filterString(widget, 'text')} maxLength={500}
        aria-label={widgetTitle(widget)} onBlur={(e) => onNote(e.target.value)} />;
    default:
      return <p className="ms-dv2-muted">{widget.title}</p>;
  }
}

function CellSettings({ widget, market, onChange }: {
  widget: Dv2WidgetConfig;
  market: Dv2Market;
  onChange: (filters: Record<string, string>) => void;
}) {
  const [query, setQuery] = useState('');
  const picksItem = widget.type === 'price-chart' || widget.type === 'item-stat';
  const matches = useRows(market, { search: query, pageSize: 5 }).rows;
  return (
    <div className="ms-dv2-settings">
      <label>{t('DV2_CELL_TITLE')}
        <input defaultValue={filterString(widget, 'title')} maxLength={60} placeholder={widgetTitle(widget)} onBlur={(e) => onChange({ title: e.target.value.trim() })} />
      </label>
      {widget.type === 'auction-table' && (
        <>
          <label>{t('SEARCH_LABEL')}
            <input defaultValue={filterString(widget, 'search')} maxLength={60} onBlur={(e) => onChange({ search: e.target.value.trim() })} />
          </label>
          <select value={filterString(widget, 'category') || 'all'} aria-label={t('AHJ_ALL_CATEGORIES')} onChange={(e) => onChange({ category: e.target.value })}>
            <option value="all">{t('AHJ_ALL_CATEGORIES')}</option>
            {getEraAuctionCategories(market.flavor).map((node) => <option key={node.id} value={node.id}>{localizeCategoryNode(node).label}</option>)}
          </select>
          <select value={filterString(widget, 'sort') || 'listed'} aria-label={t('DV2_SORT')} onChange={(e) => onChange({ sort: e.target.value })}>
            <option value="listed">{t('DV2_SORT_LISTED')}</option>
            <option value="cheap">{t('DV2_SORT_PRICE')}</option>
            <option value="dear">{t('DV2_SORT_PRICE_HIGH')}</option>
          </select>
        </>
      )}
      {picksItem && (
        <>
          <label>{t('DV2_PICK_ITEM')}
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {query.trim() && matches.map((row) => (
            <button key={row.itemKey} type="button" className="ms-dv2-btn" onClick={() => { onChange({ itemKey: row.itemKey }); setQuery(''); }}>
              <ItemName row={row} />
            </button>
          ))}
        </>
      )}
    </div>
  );
}

export function Dashboard({ layout, onChange, onReset, onOpenModules, ...context }: CellContext & {
  layout: Dv2DashboardLayout;
  onChange: (layout: Dv2DashboardLayout) => void;
  onReset: (preset: 'overview' | 'flipper' | 'crafter') => void;
  onOpenModules: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [resizing, setResizing] = useState<{ id: string; colSpan: number; rowSpan: number } | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [badCode, setBadCode] = useState(false);

  const setWidgets = (widgets: Dv2WidgetConfig[]) => onChange({ ...layout, widgets });
  const patch = (id: string, next: Partial<Dv2WidgetConfig>) =>
    setWidgets(layout.widgets.map((w) => (w.id === id ? { ...w, ...next } : w)));
  const move = (index: number, delta: number) => {
    const target = layout.widgets[index + delta];
    if (target) setWidgets(reorderWidgets(layout.widgets, layout.widgets[index]!.id, target.id));
  };

  const startResize = (event: ReactPointerEvent<HTMLButtonElement>, widget: Dv2WidgetConfig) => {
    event.preventDefault();
    const cell = event.currentTarget.closest('section')!;
    const columnWidth = (cell.parentElement!.clientWidth - GAP * (DV2_GRID_COLUMNS - 1)) / DV2_GRID_COLUMNS;
    const box = cell.getBoundingClientRect();
    let next = { colSpan: widget.colSpan, rowSpan: widget.rowSpan ?? 4 };
    const onMove = (e: PointerEvent) => {
      next = clampSpan((e.clientX - box.left + GAP) / (columnWidth + GAP), (e.clientY - box.top + GAP) / (ROW_HEIGHT + GAP));
      setResizing({ id: widget.id, ...next });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setResizing(null);
      patch(widget.id, next);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const resizeByKey = (event: KeyboardEvent, widget: Dv2WidgetConfig) => {
    const dx = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const dy = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    patch(widget.id, clampSpan(widget.colSpan + dx, (widget.rowSpan ?? 4) + dy));
  };

  const applyCode = () => {
    try {
      const result = validateDv2Layout(JSON.parse(code ?? ''));
      if (result.ok) {
        onChange(result.layout);
        setCode(null);
        return;
      }
    } catch {
      // Fall through to the error message.
    }
    setBadCode(true);
  };

  return (
    <>
      <div className="ms-dv2-row ms-dv2-toolbar">
        <button type="button" className={`ms-dv2-btn ${editing ? 'is-on' : ''}`} aria-pressed={editing} data-testid="dv2-customize-btn"
          onClick={() => { setEditing(!editing); setSettingsFor(null); }}>
          {editing ? t('WEB_MISC_DONE') : t('DV2_EDIT')}
        </button>
        <button type="button" className="ms-dv2-btn" onClick={onOpenModules}>+ {t('DV2_MODULES')}</button>
        {editing && (
          <>
            <button type="button" className="ms-dv2-btn" data-testid="dv2-json-btn"
              onClick={() => { setBadCode(false); setCode(code === null ? JSON.stringify(layout, null, 2) : null); }}>
              {'{ } '}{t('DV2_CODE')}
            </button>
            <button type="button" className="ms-dv2-btn" onClick={() => {
              if (window.confirm(t('DV2_CLEAR'))) onChange({ ...layout, widgets: [] });
            }}>{t('DV2_BLANK')}</button>
            <span className="ms-dv2-muted">{t('DV2_PRESETS')}:</span>
            {(['overview', 'flipper', 'crafter'] as const).map((preset) => (
              <button key={preset} type="button" className="ms-dv2-btn" data-testid={`dv2-preset-${preset}`} onClick={() => onReset(preset)}>
                {t(preset === 'overview' ? 'DV2_P_OVERVIEW' : preset === 'flipper' ? 'DV2_P_FLIPPER' : 'DV2_P_CRAFTER')}
              </button>
            ))}
            <span className="ms-dv2-muted ms-dv2-col-wide">{t('DV2_EDIT_HINT')}</span>
          </>
        )}
      </div>

      {editing && code !== null && (
        <div className="ms-dv2-card ms-dv2-code" data-testid="dv2-json-editor">
          <textarea value={code} maxLength={DV2_MAX_LAYOUT_BYTES} spellCheck={false} aria-label={t('DV2_CODE')}
            onChange={(e) => { setCode(e.target.value); setBadCode(false); }} />
          {badCode && <p className="ms-dv2-down" role="alert">{t('DV2_BAD_CODE')}</p>}
          <button type="button" className="ms-dv2-btn is-on" onClick={applyCode}>{t('DV2_APPLY')}</button>
        </div>
      )}

      <div className="ms-dv2-grid" data-testid="dv2-widget-grid">
        {layout.widgets.map((widget, index) => {
          const size = resizing?.id === widget.id ? resizing : widget;
          return (
            <section key={widget.id} className={`ms-dv2-card ms-dv2-cell ${dragging === widget.id ? 'is-dragging' : ''}`}
              style={{ gridColumn: `span ${size.colSpan}`, gridRow: `span ${size.rowSpan ?? 4}` }}
              data-testid={`dv2-widget-${widget.type}`}
              onDragOver={(e) => { if (dragging) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (dragging) setWidgets(reorderWidgets(layout.widgets, dragging, widget.id)); setDragging(null); }}>
              <header draggable={editing} onDragStart={(e) => { e.dataTransfer.setData('text/plain', widget.id); setDragging(widget.id); }} onDragEnd={() => setDragging(null)}>
                <h3>{filterString(widget, 'title') || (widget.type === 'custom-transform'
                  ? context.modules.find(m => m.id === widget.filters?.localId)?.title : undefined) || widgetTitle(widget)}</h3>
                {editing && (
                  <span className="ms-dv2-cell-actions">
                    <button type="button" title={t('DV2_MOVE_UP')} aria-label={t('DV2_MOVE_UP')} onClick={() => move(index, -1)}>↑</button>
                    <button type="button" title={t('DV2_MOVE_DOWN')} aria-label={t('DV2_MOVE_DOWN')} onClick={() => move(index, 1)}>↓</button>
                    <button type="button" title={t('DV2_SETTINGS')} aria-label={t('DV2_SETTINGS')} aria-expanded={settingsFor === widget.id}
                      onClick={() => setSettingsFor(settingsFor === widget.id ? null : widget.id)}>⚙</button>
                    <button type="button" title={t('DEAL_TIP_REMOVE')} aria-label={t('DEAL_TIP_REMOVE')}
                      onClick={() => setWidgets(layout.widgets.filter((w) => w.id !== widget.id))}>✕</button>
                  </span>
                )}
              </header>
              <div className="ms-dv2-cell-body">
                {editing && settingsFor === widget.id && (
                  <CellSettings widget={widget} market={context.market}
                    onChange={(filters) => patch(widget.id, { filters: { ...widget.filters, ...filters } })} />
                )}
                <CellBody {...context} widget={widget} onNote={(text) => patch(widget.id, { filters: { ...widget.filters, text } })} />
              </div>
              {editing && (
                <button type="button" className="ms-dv2-grip" aria-label={t('DV2_RESIZE')} title={t('DV2_RESIZE')}
                  onPointerDown={(e) => startResize(e, widget)} onKeyDown={(e) => resizeByKey(e, widget)} />
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
