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

  const professionName = (id: number) => recipeCatalog?.professions.find((p) => p.id === id)?.name ?? '';
  const sales = describeSales(stats?.soldPerDay ?? null);
  const shelf = describeShelfTime(stats?.shelfDays ?? null);
  const sortedRows = rows ? [...rows].sort((a, b) => a.minPrice - b.minPrice) : null;

  return (
    <section className="ms-item-insights" aria-label="Market details" data-testid="item-market-insights">
      <div className="ms-item-insights-sales">
        <h3>Sales on this market</h3>
        {stats ? (
          <p>
            <strong>{sales ?? 'not enough scans yet'}</strong>
            {stats.typicalPrice !== null && <> · typical price <Money value={stats.typicalPrice} /></>}
            {shelf && <> · {stats.listed.toLocaleString()} listed clear in {shelf}</>}
          </p>
        ) : <p className="ms-muted">Loading the last day of scans…</p>}
        <p className="ms-muted ms-item-insights-note">
          Estimated from units that disappear between hourly scans; cancelled listings look like sales.
        </p>
      </div>

      {sortedRows && sortedRows.length > 1 && (
        <div className="ms-item-insights-markets">
          <h3>Every market</h3>
          <table className="ms-insights-table">
            <thead><tr><th>Market</th><th>Lowest</th><th>Listed</th></tr></thead>
            <tbody>
              {sortedRows.map((row) => (
                <tr key={`${row.partitionKey}:${row.faction}`}
                  className={row.partitionKey === partitionKey && row.faction === faction ? 'is-current' : ''}>
                  <td>{marketLabel(row.partitionKey, row.faction)}</td>
                  <td><Money value={row.minPrice} /></td>
                  <td>{row.totalQty.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {routes.length > 0 && (
            <p className="ms-item-insights-route" data-testid="neutral-route">
              Buy on {marketLabel(routes[0]!.partitionKey, routes[0]!.buyFaction)} at <Money value={routes[0]!.buyPrice} />,
              {' '}sell to {routes[0]!.sellFaction} through the neutral house at <Money value={routes[0]!.sellPrice} />:
              {' '}<strong>+<Money value={routes[0]!.profitPerUnit} /></strong> a unit after its {NEUTRAL_AH_CUT_PERCENT}% cut.
            </p>
          )}
        </div>
      )}

      {recipes && recipes.making.length > 0 && (
        <div className="ms-item-insights-recipes">
          <h3>Made by</h3>
          <ul>
            {recipes.making.map((e) => (
              <li key={e.recipe.id}>
                <span>{e.recipe.name} <small>({professionName(e.recipe.profession)})</small></span>
                <span>{e.cost === null ? <span className="ms-muted">unpriced</span> : <>cost <Money value={e.cost} /></>}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {recipes && recipes.using.length > 0 && (
        <div className="ms-item-insights-recipes">
          <h3>Used in {recipes.using.length} recipe{recipes.using.length === 1 ? '' : 's'}</h3>
          <ul>
            {recipes.using.slice(0, USED_IN_SHOWN).map(({ amount, estimate }) => (
              <li key={estimate.recipe.id}>
                <span>
                  {amount}× · {recipeCatalog?.items[estimate.recipe.itemId] ?? estimate.recipe.name}
                  {' '}<small>({professionName(estimate.recipe.profession)})</small>
                </span>
                <span className={estimate.profit === null ? 'ms-muted' : estimate.profit >= 0 ? 'is-up' : 'is-down'}>
                  {estimate.profit === null ? 'unpriced' : <>{estimate.profit >= 0 ? '+' : ''}<Money value={estimate.profit} /></>}
                </span>
              </li>
            ))}
          </ul>
          <p className="ms-muted ms-item-insights-note">
            Margin per craft at the lowest listings, after the {CRAFT_SALE_FEE}% cut, buying every reagent.
            {recipes.using.length > USED_IN_SHOWN && ` Best ${USED_IN_SHOWN} shown.`}
          </p>
        </div>
      )}
    </section>
  );
}
