import { describe, expect, it } from 'vitest';
import {
  createCraftEvaluator, describeUnpricedRecipes, enchantCosts, visibleProfessions, type CraftRecipe, type RecipeCatalog,
} from '../src/lib/craftProfit.js';

const recipe = (id: number, itemId: number, count: number, reagents: [number, number][]): CraftRecipe => ({
  id, itemId, yield: count, reagents, profession: 164, name: `Recipe ${id}`,
});

const catalog = (recipes: CraftRecipe[], vendorPrices = {}): RecipeCatalog => ({
  version: 1, flavor: 'forever', build: '1.60.1.71037', professions: [],
  items: {}, recipes, vendorPrices,
});

describe('craft profitability', () => {
  it('prices a multi-level chain, rounds batches up and subtracts the auction fee', () => {
    const armor = recipe(1, 10, 1, [[20, 3], [40, 1]]);
    const bars = recipe(2, 20, 2, [[30, 2]]);
    const parts = recipe(3, 30, 1, [[50, 1]]);
    const estimate = createCraftEvaluator(catalog([armor, bars, parts], { 40: 10 }), {
      10: { price: 1000, quantity: 3 }, 20: { price: 100, quantity: 8 },
      50: { price: 5, quantity: 10 },
    });
    expect(estimate(armor, 1, 'lowest')).toMatchObject({
      cost: 30, netSale: 950, profit: 920,
      materials: [
        { itemId: 20, source: 'craft', craft: { batches: 2, output: 4,
          materials: [{ itemId: 30, source: 'craft', craft: { materials: [{ itemId: 50, cost: 20 }] } }] } },
        { itemId: 40, source: 'vendor', cost: 10 },
      ],
    });
    expect(estimate(armor, 1, 'buy')).toMatchObject({ cost: 310, profit: 640 });
  });

  it('counts auction supply across branches and refuses to value missing inputs as free', () => {
    const final = recipe(1, 10, 1, [[20, 1], [30, 1]]);
    const first = recipe(2, 20, 1, [[40, 2]]);
    const second = recipe(3, 30, 1, [[40, 2]]);
    const cycle = recipe(4, 40, 1, [[10, 1]]);
    const estimate = createCraftEvaluator(catalog([final, first, second, cycle]), {
      40: { price: 5, quantity: 3 },
    });
    expect(estimate(final, 1, 'lowest')).toMatchObject({ cost: null, netSale: null, profit: null });
  });

  it('calculates vendor profit for bulk crafts without an auction sale quote or fee', () => {
    const product = recipe(1, 10, 2, [[20, 3]]);
    const data = { ...catalog([product]), sellPrices: { 10: 200 } };
    const available = createCraftEvaluator(data, { 20: { price: 20, quantity: 150 } });
    expect(available(product, 50, 'lowest')).toMatchObject({
      output: 100, cost: 3000, netSale: null, profit: null,
      vendorSale: 20000, vendorProfit: 17000,
    });
    const missing = createCraftEvaluator(data, {});
    expect(missing(product, 1, 'lowest')).toMatchObject({
      cost: null, vendorSale: 400, vendorProfit: null,
    });
  });
});

describe('unpriced recipes', () => {
  const professions = [
    { id: 171, name: 'Alchemy', recipeCount: 181, unsupportedCount: 15 },
    { id: 333, name: 'Enchanting', recipeCount: 29, unsupportedCount: 233 },
    { id: 129, name: 'First Aid', recipeCount: 32, unsupportedCount: 0 },
    { id: 755, name: 'Jewelcrafting', recipeCount: 0, unsupportedCount: 4 },
    { id: 794, name: 'Archaeology', recipeCount: 0, unsupportedCount: 0 },
  ];

  it('keeps professions whose recipes are all unpriced and drops empty ones', () => {
    expect(visibleProfessions({ professions }).map((p) => p.name))
      .toEqual(['Alchemy', 'Enchanting', 'First Aid', 'Jewelcrafting']);
  });

  it('explains why recipes are not priced', () => {
    expect(describeUnpricedRecipes(professions[2]!)).toBeNull();
    expect(describeUnpricedRecipes(professions[1]!)).toBe(
      '233 Enchanting recipes are not priced: most enchants apply to gear and create no item to sell.',
    );
    expect(describeUnpricedRecipes(professions[0]!)).toMatch(/^15 Alchemy recipes are not priced: they create no item/);
    expect(describeUnpricedRecipes({ ...professions[3]!, unsupportedCount: 1 })).toMatch(/^1 Jewelcrafting recipe is not priced/);
  });
});

describe('routes to an item', () => {
  // Gold Bar (20) from Smelt Gold (ore 30) or Transmute: Iron to Gold (iron bar 40).
  const smelt = recipe(1, 20, 1, [[30, 1]]);
  const transmute = recipe(2, 20, 1, [[40, 1]]);
  const bolt = recipe(3, 50, 2, [[60, 3]]); // makes 2 per craft

  it('lists the auction house, the vendor and every recipe, cheapest per unit first', () => {
    const { routes } = createCraftEvaluator(catalog([smelt, transmute], { 20: 900 }), {
      20: { price: 600, quantity: 50 }, 30: { price: 250, quantity: 50 }, 40: { price: 400, quantity: 50 },
    });
    const list = routes(20, 4);
    expect(list.map((r) => r.kind === 'craft' ? r.recipe!.id : r.kind)).toEqual([1, 2, 'auction', 'vendor']);
    expect(list[0]).toMatchObject({ kind: 'craft', cost: 1000, unitCost: 250, best: true });
    expect(list[1]).toMatchObject({ cost: 1600, unitCost: 400 });
    expect(list.filter((r) => r.best)).toHaveLength(1);
  });

  it('prices multi-unit crafts per unit made, rounding crafts up', () => {
    const { routes } = createCraftEvaluator(catalog([bolt]), { 60: { price: 10, quantity: 100 } });
    const [craft] = routes(50, 3);
    // 3 needed, 2 per craft: 2 crafts make 4 for 6 reagents.
    expect(craft).toMatchObject({ kind: 'craft', batches: 2, output: 4, cost: 60, unitCost: 15 });
  });

  it('does not call thin auction supply the cheapest route', () => {
    const { routes } = createCraftEvaluator(catalog([smelt]), {
      20: { price: 100, quantity: 2 }, 30: { price: 250, quantity: 50 },
    });
    const list = routes(20, 5);
    expect(list[0]).toMatchObject({ kind: 'auction', limited: true, available: 2 });
    expect(list[0].best).toBeUndefined();
    expect(list[1]).toMatchObject({ kind: 'craft', best: true });
  });
});

describe('random-yield recipes', () => {
  it('gives the yield range, profit range and chance of profit', () => {
    const dynamite = { ...recipe(9, 70, 3, [[80, 1]]), yieldMin: 1, yieldMax: 5 };
    const evaluate = createCraftEvaluator(catalog([dynamite]), {
      70: { price: 100, quantity: 50 }, 80: { price: 200, quantity: 50 },
    });
    const e = evaluate(dynamite, 1, 'buy');
    // Sells 95 each after the cut; costs 200: profit needs 3+ of 1..5, a 3 in 5 chance.
    expect(e.range).toMatchObject({ outputMin: 1, outputMax: 5, profitMin: -105, profitMax: 275 });
    expect(e.range!.chanceOfProfit).toBeCloseTo(0.6, 5);
  });
});

describe('enchant costs', () => {
  it('prices each enchant from its reagents and reads the slot from its name', () => {
    const cat = {
      ...catalog([], { 10940: 0 }),
      vendorPrices: { 6217: 100 },
      enchants: [
        { id: 1, name: 'Enchant 2H Weapon - Agility', reagents: [[16203, 2], [6217, 1]] },
        { id: 2, name: 'Enchant  Bracer -  Minor Health', reagents: [[10940, 1], [99999, 1]] },
        { id: 3, name: 'Accord of Critical Strike', reagents: [[16203, 1]] },
      ],
    } as unknown as RecipeCatalog;
    const costs = enchantCosts(cat, { 16203: { price: 5000, quantity: 10 }, 10940: { price: 50, quantity: 99 } });
    expect(costs.map((c) => [c.slot, c.cost, c.missing])).toEqual([
      ['2H Weapon', 10_100, []],
      ['Bracer', null, [99999]],
      ['Other', 5000, []],
    ]);
  });
});
