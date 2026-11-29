import type { FlavorId } from '@marketsync/shared';
import type { CraftRecipe, RecipeCatalog } from './craftProfit.js';

/** One market's lowest price and supply for an item (from the worker). */
export interface ItemMarketRow {
  partitionKey: string;
  faction: string;
  minPrice: number;
  totalQty: number;
}

/** Forever's neutral auction house keeps this share of a sale. */
export const NEUTRAL_AH_CUT_PERCENT = 15;

const RULESET_LABELS: Record<string, string> = {
  normal: 'Normal', pvp: 'PvP', roleplay: 'RP', roleplaypvp: 'RP PvP', hardcore: 'Hardcore',
};

export function marketLabel(partitionKey: string, faction: string): string {
  const ruleset = RULESET_LABELS[partitionKey] ?? partitionKey;
  return faction === 'CrossFaction' || faction === 'Commodities' ? ruleset : `${ruleset} ${faction}`;
}

/**
 * Buying on one faction's house and moving the item to the other faction of the
 * same ruleset through the neutral auction house, which keeps 15% of the sale.
 * Profit per unit = the other side's lowest price × 0.85 − the buy price.
 */
export interface NeutralRoute {
  partitionKey: string;
  buyFaction: string;
  sellFaction: string;
  buyPrice: number;
  sellPrice: number;
  profitPerUnit: number;
}

/** The best neutral-house route per ruleset (Forever only), most profitable first; only routes that pay. */
export function neutralRoutes(rows: ItemMarketRow[], flavor: FlavorId): NeutralRoute[] {
  if (flavor !== 'forever') return [];
  const byRuleset = new Map<string, Map<string, ItemMarketRow>>();
  for (const row of rows) {
    if (row.faction !== 'Alliance' && row.faction !== 'Horde') continue;
    const sides = byRuleset.get(row.partitionKey) ?? new Map<string, ItemMarketRow>();
    sides.set(row.faction, row);
    byRuleset.set(row.partitionKey, sides);
  }
  const routes: NeutralRoute[] = [];
  for (const [partitionKey, sides] of byRuleset) {
    const alliance = sides.get('Alliance');
    const horde = sides.get('Horde');
    if (!alliance || !horde) continue;
    const [buy, sell] = alliance.minPrice <= horde.minPrice ? [alliance, horde] : [horde, alliance];
    const profitPerUnit = Math.floor((sell.minPrice * (100 - NEUTRAL_AH_CUT_PERCENT)) / 100) - buy.minPrice;
    if (profitPerUnit <= 0) continue;
    routes.push({
      partitionKey, buyFaction: buy.faction, sellFaction: sell.faction,
      buyPrice: buy.minPrice, sellPrice: sell.minPrice, profitPerUnit,
    });
  }
  return routes.sort((a, b) => b.profitPerUnit - a.profitPerUnit);
}

/** Recipes whose result is the item. */
export function recipesMaking(catalog: RecipeCatalog, itemId: number): CraftRecipe[] {
  return catalog.recipes.filter((recipe) => recipe.itemId === itemId);
}

/** Recipes that consume the item, with how many each needs. */
export function recipesUsing(catalog: RecipeCatalog, itemId: number): { recipe: CraftRecipe; amount: number }[] {
  const out: { recipe: CraftRecipe; amount: number }[] = [];
  for (const recipe of catalog.recipes) {
    const reagent = recipe.reagents.find(([id]) => id === itemId);
    if (reagent) out.push({ recipe, amount: reagent[1] });
  }
  return out;
}
