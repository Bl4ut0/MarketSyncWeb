import { useEffect, useMemo, useState } from 'react';
import type { FlavorId } from '@marketsync/shared';
import { CopperDisplay } from './CopperDisplay.js';
import { snapshotClient } from '../lib/snapshotClient.js';
import {
  createCraftEvaluator, CRAFT_SALE_FEE, loadRecipeCatalog, type CraftQuotes, type RecipeCatalog,
} from '../lib/craftProfit.js';
import {
  marketLabel, NEUTRAL_AH_CUT_PERCENT, neutralRoutes, recipesMaking, recipesUsing, type ItemMarketRow,
} from '../lib/itemInsights.js';
import { describeSales, describeShelfTime, type ItemMarketStats } from '../lib/marketStats.js';
import { fmt, t, useLanguage } from '../i18n/index.js';
import { formatInt, localizeMarketLabel } from '../i18n/format.js';

const USED_IN_SHOWN = 12;

function Money({ value }: { value: number }) {
  return <span>{value < 0 ? '−' : ''}<CopperDisplay copper={Math.abs(Math.round(value))} /></span>;
}

/**
 * Item view extras: how fast it sells here, its price on every market (with the
 * neutral-house route on Forever), and the recipes that make or use it.
 */
export function ItemMarketInsights({
  itemId, flavor, path, partitionKey, faction, stats,
}: {
  itemId: number;
  flavor: FlavorId;
  /** Current snapshot path. */
  path: string;
  partitionKey: string;
  faction: string;
  stats?: ItemMarketStats | null;
}) {
  const [markets, setMarkets] = useState<{ key: string; rows: ItemMarketRow[] }>();
  const [catalog, setCatalog] = useState<{ flavor: FlavorId; value: RecipeCatalog }>();
  const [quotes, setQuotes] = useState<{ key: string; value: CraftQuotes }>();
  const marketsKey = `${path}|${itemId}`;
  const quotesKey = `${path}|${partitionKey}|${faction}`;

  useEffect(() => {
    if (!path) return;
    let current = true;
    void snapshotClient.getItemMarkets({ path, flavor, itemId })
      .then((rows) => { if (current) setMarkets({ key: marketsKey, rows }); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [path, flavor, itemId, marketsKey]);

  useEffect(() => {
    let current = true;
    void loadRecipeCatalog(flavor)
      .then((value) => { if (current) setCatalog({ flavor, value }); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [flavor]);

  useEffect(() => {
    if (!path) return;
    let current = true;
    void snapshotClient.getCraftQuotes({ flavor, path, partitionKey, faction })
      .then((value) => { if (current) setQuotes({ key: quotesKey, value }); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [flavor, path, partitionKey, faction, quotesKey]);

  const rows = markets?.key === marketsKey ? markets.rows : null;
  const recipeCatalog = catalog?.flavor === flavor ? catalog.value : null;
  const marketQuotes = quotes?.key === quotesKey ? quotes.value : null;
  const routes = useMemo(() => (rows ? neutralRoutes(rows, flavor) : []), [rows, flavor]);

  // Margin of each recipe that makes or uses the item, buying every reagent.
  const recipes = useMemo(() => {
    if (!recipeCatalog || !marketQuotes) return null;
    const evaluate = createCraftEvaluator(recipeCatalog, marketQuotes);
    const making = recipesMaking(recipeCatalog, itemId).map((recipe) => evaluate(recipe, 1, 'buy'));
    const using = recipesUsing(recipeCatalog, itemId)
      .map(({ recipe, amount }) => ({ amount, estimate: evaluate(recipe, 1, 'buy') }))
      .sort((a, b) => (b.estimate.profit ?? -Infinity) - (a.estimate.profit ?? -Infinity));
    return { making, using };
  }, [recipeCatalog, marketQuotes, itemId]);

  const lang = useLanguage();
  const professionName = (id: number) => recipeCatalog?.professions.find((p) => p.id === id)?.name ?? '';
  const sales = describeSales(stats?.soldPerDay ?? null);
  const shelf = describeShelfTime(stats?.shelfDays ?? null);
  const sortedRows = rows ? [...rows].sort((a, b) => a.minPrice - b.minPrice) : null;

  return (
    <section className="ms-item-insights" aria-label={t('INSIGHTS_EVERY_MARKET')} data-testid="item-market-insights">
      <div className="ms-item-insights-sales">
        <h3>{t('INSIGHTS_SALES_HEAD')}</h3>
        {stats ? (
          <p>
            <strong>{sales ?? t('STATS_NOT_ENOUGH_SCANS')}</strong>
            {stats.typicalPrice !== null && <> · <Money value={stats.typicalPrice} /></>}
            {shelf && <> · {formatInt(stats.listed, lang)} {t('INSIGHTS_COL_LISTED').toLowerCase()} · {shelf}</>}
          </p>
        ) : <p className="ms-muted">{t('MSG_LOADING')}</p>}
        <p className="ms-muted ms-item-insights-note">
          {t('INSIGHTS_SALES_NOTE')}
        </p>
      </div>

      {sortedRows && sortedRows.length > 1 && (
        <div className="ms-item-insights-markets">
          <h3>{t('INSIGHTS_EVERY_MARKET')}</h3>
          <table className="ms-insights-table">
            <thead><tr><th>{t('INSIGHTS_COL_MARKET')}</th><th>{t('INSIGHTS_COL_LOWEST')}</th><th>{t('INSIGHTS_COL_LISTED')}</th></tr></thead>
            <tbody>
              {sortedRows.map((row) => (
                <tr key={`${row.partitionKey}:${row.faction}`}
                  className={row.partitionKey === partitionKey && row.faction === faction ? 'is-current' : ''}>
                  <td>{localizeMarketLabel(marketLabel(row.partitionKey, row.faction))}</td>
                  <td><Money value={row.minPrice} /></td>
                  <td>{formatInt(row.totalQty, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {routes.length > 0 && (
            <p className="ms-item-insights-route" data-testid="neutral-route">
              {localizeMarketLabel(marketLabel(routes[0]!.partitionKey, routes[0]!.buyFaction))} (<Money value={routes[0]!.buyPrice} />)
              {' → '}
              {localizeMarketLabel(routes[0]!.sellFaction)} (<Money value={routes[0]!.sellPrice} />):
              {' '}<strong>+<Money value={routes[0]!.profitPerUnit} /></strong> (−{NEUTRAL_AH_CUT_PERCENT}%)
            </p>
          )}
        </div>
      )}

      {recipes && recipes.making.length > 0 && (
        <div className="ms-item-insights-recipes">
          <h3>{t('WEB_ITEM_MADE_BY')}</h3>
          <ul>
            {recipes.making.map((e) => (
              <li key={e.recipe.id}>
                <span>{e.recipe.name} <small>({professionName(e.recipe.profession)})</small></span>
                <span>{e.cost === null ? <span className="ms-muted">{t('WEB_ITEM_UNPRICED')}</span> : <>{t('WEB_ITEM_COST')} <Money value={e.cost} /></>}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {recipes && recipes.using.length > 0 && (
        <div className="ms-item-insights-recipes">
          <h3>{recipes.using.length === 1 ? fmt('WEB_ITEM_USED_IN_ONE', { count: recipes.using.length }) : fmt('WEB_ITEM_USED_IN_MANY', { count: recipes.using.length })}</h3>
          <ul>
            {recipes.using.slice(0, USED_IN_SHOWN).map(({ amount, estimate }) => (
              <li key={estimate.recipe.id}>
                <span>
                  {amount}× · {recipeCatalog?.items[estimate.recipe.itemId] ?? estimate.recipe.name}
                  {' '}<small>({professionName(estimate.recipe.profession)})</small>
                </span>
                <span className={estimate.profit === null ? 'ms-muted' : estimate.profit >= 0 ? 'is-up' : 'is-down'}>
                  {estimate.profit === null ? t('WEB_ITEM_UNPRICED') : <>{estimate.profit >= 0 ? '+' : ''}<Money value={estimate.profit} /></>}
                </span>
              </li>
            ))}
          </ul>
          <p className="ms-muted ms-item-insights-note">
            {fmt('WEB_ITEM_MARGIN_NOTE', { fee: CRAFT_SALE_FEE })}
            {recipes.using.length > USED_IN_SHOWN && ` ${fmt('WEB_ITEM_BEST_SHOWN', { count: USED_IN_SHOWN })}`}
          </p>
        </div>
      )}
    </section>
  );
}
