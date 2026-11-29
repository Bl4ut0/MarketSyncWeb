import { describe, expect, it } from 'vitest';
import type { RecipeCatalog } from '../src/lib/craftProfit.js';
import { marketLabel, neutralRoutes, recipesMaking, recipesUsing } from '../src/lib/itemInsights.js';

describe('item insights', () => {
  it('finds the neutral-house route within a ruleset after the 15% cut', () => {
    const routes = neutralRoutes([
      { partitionKey: 'roleplaypvp', faction: 'Alliance', minPrice: 320_000, totalQty: 18 },
      { partitionKey: 'roleplaypvp', faction: 'Horde', minPrice: 418_700, totalQty: 22 },
      { partitionKey: 'pvp', faction: 'Alliance', minPrice: 314_200, totalQty: 130 },
      { partitionKey: 'pvp', faction: 'Horde', minPrice: 359_800, totalQty: 299 }, // 0.85 × 359800 < 314200
      { partitionKey: 'pvp', faction: 'Neutral', minPrice: 1, totalQty: 1 },
    ], 'forever');
    // 418,700 × 0.85 = 355,895; minus 320,000 = 35,895 a unit (AHledger's Arcanite example).
    expect(routes).toEqual([{ partitionKey: 'roleplaypvp', buyFaction: 'Alliance', sellFaction: 'Horde',
      buyPrice: 320_000, sellPrice: 418_700, profitPerUnit: 35_895 }]);
  });

  it('has no neutral route outside Forever', () => {
    expect(neutralRoutes([
      { partitionKey: 'pvp', faction: 'Alliance', minPrice: 1, totalQty: 1 },
      { partitionKey: 'pvp', faction: 'Horde', minPrice: 100, totalQty: 1 },
    ], 'classicEra')).toEqual([]);
  });

  it('labels markets the way players name them', () => {
    expect(marketLabel('roleplaypvp', 'Horde')).toBe('RP PvP Horde');
    expect(marketLabel('dreamscythe', 'CrossFaction')).toBe('dreamscythe');
  });

  it('lists the recipes that make and use an item', () => {
    const catalog = {
      recipes: [
        { id: 1, itemId: 12360, yield: 1, profession: 171, name: 'Transmute: Arcanite', reagents: [[12363, 1], [12359, 1]] },
        { id: 2, itemId: 15000, yield: 1, profession: 164, name: 'Arcanite Rod', reagents: [[12360, 3]] },
        { id: 3, itemId: 16000, yield: 1, profession: 164, name: 'Other', reagents: [[2840, 2]] },
      ],
    } as unknown as RecipeCatalog;
    expect(recipesMaking(catalog, 12360).map((r) => r.id)).toEqual([1]);
    expect(recipesUsing(catalog, 12360)).toEqual([{ recipe: catalog.recipes[1], amount: 3 }]);
  });
});
