import { applyVendorHotfixes } from './vendorHotfixes.js';
import { t } from '../i18n/core.js';
import type { FlavorId } from '@marketsync/shared';

export interface CraftRecipe {
  id: number;
  profession: number;
  name: string;
  itemId: number;
  /** Items per craft. For a random amount this is the average of yieldMin..yieldMax. */
  yield: number;
  /** Set when one craft makes a random amount, each count from min to max equally likely. */
  yieldMin?: number;
  yieldMax?: number;
  reagents: [itemId: number, amount: number][];
}

/** Outcome range of a recipe that makes a random amount. */
export interface YieldRange {
  outputMin: number;
  outputMax: number;
  /** Null when the item has no Auction House price. */
  profitMin: number | null;
  profitMax: number | null;
  /** Chance (0..1) that the batches make a profit after the Auction House cut. */
  chanceOfProfit: number | null;
}

export interface RecipeCatalog {
  version: 1;
  flavor: FlavorId;
  build: string;
  professions: { id: number; name: string; recipeCount: number; unsupportedCount: number }[];
  recipes: CraftRecipe[];
  items: Record<number, string>;
  vendorPrices: Record<number, number>;
  sellPrices?: Record<number, number>;
  /** Enchantments: no item to sell, so only their reagent cost is shown. */
  enchants?: CatalogEnchant[];
}

export interface CatalogEnchant {
  id: number;
  name: string;
  reagents: [itemId: number, amount: number][];
}

export interface EnchantCost {
  enchant: CatalogEnchant;
  /** "2H Weapon", "Bracer"…, from the spell name; "Other" when it has none. */
  slot: string;
  /** Total reagent cost at the lowest listing or vendor price; null when a reagent is unpriced. */
  cost: number | null;
  /** Reagents with no listing and no vendor price. */
  missing: number[];
}

/** Reagent cost of every enchant, grouped by the slot named in the spell. */
export function enchantCosts(catalog: RecipeCatalog, quotes: CraftQuotes): EnchantCost[] {
  return (catalog.enchants ?? []).map((enchant) => {
    let cost = 0;
    const missing: number[] = [];
    for (const [itemId, amount] of enchant.reagents) {
      const auction = quotes[itemId]?.price;
      const vendor = catalog.vendorPrices[itemId];
      const price = Math.min(auction ?? Infinity, vendor ?? Infinity);
      if (price === Infinity) missing.push(itemId);
      else cost += price * amount;
    }
    const slot = /^Enchant\s+(.+?)\s+-\s+/.exec(enchant.name.replace(/\s+/g, ' '))?.[1] ?? 'Other';
    return { enchant, slot, cost: missing.length ? null : cost, missing };
  });
}

export interface CraftQuote {
  price: number;
  quantity: number;
  /** Lowest bid-only listing price when separate bid-only auctions exist. */
  bidMinPrice?: number;
  /** Total quantity listed as bid-only (no buyout). */
  bidQty?: number;
  /** Number of bid-only listings (no buyout). */
  bidListings?: number;
  icon?: string;
  quality?: number;
  /** From the item catalog; used by the Money Makers view (disenchanting, names). */
  name?: string;
  itemClass?: number;
  itemLevel?: number;
}

/** Wowhead icon slugs for the profession skill-line IDs the recipe catalogs use. */
export const PROFESSION_ICONS: Record<number, string> = {
  40: 'ability_poisons',
  129: 'spell_holy_sealofsacrifice',
  164: 'trade_blacksmithing',
  165: 'inv_misc_armorkit_17',
  171: 'trade_alchemy',
  182: 'trade_herbalism',
  185: 'inv_misc_food_15',
  186: 'trade_mining',
  197: 'trade_tailoring',
  202: 'trade_engineering',
  333: 'trade_engraving',
  356: 'trade_fishing',
  393: 'inv_misc_pelt_wolf_01',
  755: 'inv_misc_gem_01',
  773: 'inv_inscription_tradeskill01',
  794: 'trade_archaeology',
};
export type CraftQuotes = Record<number, CraftQuote>;
export type CraftStrategy = 'lowest' | 'buy' | 'craft';

export interface CraftMaterial {
  itemId: number;
  quantity: number;
  cost: number | null;
  source: 'auction' | 'vendor' | 'craft' | 'surplus' | 'missing';
  reused?: number;
  craft?: { name: string; batches: number; output: number; materials: CraftMaterial[] };
}

export interface CraftEstimate {
  recipe: CraftRecipe;
  batches: number;
  output: number;
  materials: CraftMaterial[];
  cost: number | null;
  directCost?: number | null;
  unitSalePrice: number | null;
  netSale: number | null;
  profit: number | null;
  roi: number | null;
  unitVendorPrice: number | null;
  vendorSale: number | null;
  vendorProfit: number | null;
  vendorRoi: number | null;
  /** Present for recipes that make a random amount; profit above is the expected value. */
  range?: YieldRange;
}

/** Batches above this use a normal approximation for the chance of profit. */
const EXACT_DISTRIBUTION_BATCHES = 60;

/**
 * Probability that `batches` crafts, each making a whole number from min to max
 * with equal chance, make at least `needed` items in total.
 */
export function chanceOfAtLeast(min: number, max: number, batches: number, needed: number): number {
  if (needed <= min * batches) return 1;
  if (needed > max * batches) return 0;
  const sides = max - min + 1;
  if (batches <= EXACT_DISTRIBUTION_BATCHES) {
    // Exact: distribution of the sum of the extra amounts above min.
    let dist: number[] = [1];
    for (let b = 0; b < batches; b++) {
      const next: number[] = new Array<number>(dist.length + sides - 1).fill(0);
      dist.forEach((p, i) => {
        if (!p) return;
        for (let s = 0; s < sides; s++) next[i + s] = (next[i + s] ?? 0) + p / sides;
      });
      dist = next;
    }
    const offset = Math.max(0, needed - min * batches);
    const total = dist.slice(offset).reduce((sum, p) => sum + p, 0);
    return Math.min(1, total);
  }
  // Normal approximation with a continuity correction.
  const mean = batches * (min + max) / 2;
  const variance = batches * (sides * sides - 1) / 12;
  const z = (needed - 0.5 - mean) / Math.sqrt(variance);
  return 1 - normalCdf(z);
}

function normalCdf(z: number): number {
  // Abramowitz-Stegun 7.1.26 approximation of erf.
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592)
    * t * Math.exp(-(z * z) / 2);
  return 0.5 * (1 + (z >= 0 ? erf : -erf));
}

/** One way to obtain an item: buy it, or make it with a specific recipe. */
export interface CraftRoute {
  kind: 'auction' | 'vendor' | 'craft';
  /** Total for the requested quantity; null when a material has no price. */
  cost: number | null;
  /** Per unit obtained (a craft can make more than needed). */
  unitCost: number | null;
  recipe?: CraftRecipe;
  batches?: number;
  output?: number;
  materials?: CraftMaterial[];
  /** Auction House listings cannot cover the full quantity. */
  limited?: boolean;
  available?: number;
  /** Cheapest route that can supply the whole quantity. */
  best?: boolean;
}

export type CatalogProfession = RecipeCatalog['professions'][number];

/**
 * Enchanting's profession id. Its recipes mostly enchant an item instead of
 * creating one, so the catalog compiler cannot price them.
 */
export const ENCHANTING_PROFESSION_ID = 333;

/**
 * Explain the recipes the catalog compiler (MarketSyncData
 * `scripts/compile-recipes.py`) left out of a profession. They are counted in
 * `unsupportedCount` but not listed, so the UI can only report how many there
 * are and why. Returns null when every recipe is priced.
 */
export function describeUnpricedRecipes(profession: CatalogProfession): string | null {
  const count = profession.unsupportedCount;
  if (!count) return null;
  const noun = count === 1 ? 'recipe is' : 'recipes are';
  const reason = profession.id === ENCHANTING_PROFESSION_ID
    ? 'most enchants apply to gear and create no item to sell'
    : 'they create no item, several items or a random amount, have unusable reagent data, use their own output as a reagent, or reference items missing from this build';
  return `${count.toLocaleString()} ${profession.name} ${noun} not priced: ${reason}.`;
}

/** Professions to show: any with priced recipes or with recipes counted as unpriced. */
export function visibleProfessions(catalog: Pick<RecipeCatalog, 'professions'>): CatalogProfession[] {
  return catalog.professions.filter((p) => p.recipeCount > 0 || p.unsupportedCount > 0);
}

const catalogs = new Map<FlavorId, Promise<RecipeCatalog>>();

export function loadRecipeCatalog(flavor: FlavorId): Promise<RecipeCatalog> {
  const prior = catalogs.get(flavor);
  if (prior) return prior;
  const path = encodeURIComponent(`datasets/${flavor}/recipes.json`);
  const request = fetch(`/api/datasets/snapshot?path=${path}&v=2`, { signal: AbortSignal.timeout(12000) })
    .then(async (response) => {
      if (response.status === 404) throw new Error(t('WEB_MISC_ERR_NO_RECIPE_CATALOG'));
      if (!response.ok) throw new Error(t('WEB_MISC_ERR_RECIPE_CATALOG_LOAD'));
      const value = await response.json() as RecipeCatalog;
      if (value?.version !== 1 || value.flavor !== flavor || !Array.isArray(value.recipes) ||
          !Array.isArray(value.professions) || !value.items || !value.vendorPrices) {
        throw new Error(t('WEB_MISC_ERR_RECIPE_CATALOG_FORMAT'));
      }
      return value.sellPrices ? { ...value, sellPrices: applyVendorHotfixes(flavor, value.sellPrices) } : value;
    }).catch((error) => {
      catalogs.delete(flavor);
      throw error;
    });
  catalogs.set(flavor, request);
  return request;
}

interface PlanStock {
  bought: Map<number, number>;
  surplus: Map<number, number>;
}

interface MaterialPlan {
  material: CraftMaterial;
  stock: PlanStock;
}

function sumCosts(materials: CraftMaterial[]): number | null {
  return materials.every((material) => material.cost !== null)
    ? materials.reduce((sum, material) => sum + material.cost!, 0)
    : null;
}

export const CRAFT_SALE_FEE = 5;

export interface CraftEvaluatorOptions {
  /**
   * Price one crafted item sells for, before the Auction House cut. Defaults to
   * its lowest current listing; the Craft view can use the typical (median) price.
   */
  salePrice?: (itemId: number) => number | null | undefined;
}

export function createCraftEvaluator(catalog: RecipeCatalog, quotes: CraftQuotes, options: CraftEvaluatorOptions = {}) {
  const producers = new Map<number, CraftRecipe[]>();
  for (const recipe of catalog.recipes) {
    const candidates = producers.get(recipe.itemId);
    if (candidates) candidates.push(recipe);
    else producers.set(recipe.itemId, [recipe]);
  }

  function planMaterials(recipe: CraftRecipe, batches: number, strategy: CraftStrategy,
    stock: PlanStock, ancestors: ReadonlySet<number>) {
    return recipe.reagents.map(([item, amount]) => {
      const plan = planMaterial(item, amount * batches, strategy, stock, ancestors);
      stock.bought = plan.stock.bought;
      stock.surplus = plan.stock.surplus;
      return plan.material;
    });
  }

  function planMaterial(itemId: number, quantity: number, strategy: CraftStrategy,
    stock: PlanStock, ancestors: ReadonlySet<number>): MaterialPlan {
    const reused = Math.min(quantity, stock.surplus.get(itemId) ?? 0);
    const needed = quantity - reused;
    if (reused) stock.surplus.set(itemId, stock.surplus.get(itemId)! - reused);
    if (!needed) return { material: { itemId, quantity, source: 'surplus', cost: 0 }, stock };

    const quote = quotes[itemId];
    const alreadyBought = stock.bought.get(itemId) ?? 0;
    const auction = quote && quote.quantity - alreadyBought >= needed ? quote.price : Infinity;
    const vendor = catalog.vendorPrices[itemId] || Infinity;
    const price = Math.min(auction, vendor);
    const buy: CraftMaterial = {
      itemId, quantity, ...(reused ? { reused } : {}),
      source: price === Infinity ? 'missing' : vendor <= auction ? 'vendor' : 'auction',
      cost: price === Infinity ? null : price * needed,
    };

    let bestCraft: MaterialPlan | undefined;
    if (strategy !== 'buy' && !ancestors.has(itemId)) {
      const nextAncestors = new Set(ancestors).add(itemId);
      for (const recipe of producers.get(itemId) ?? []) {
        const batches = Math.ceil(needed / recipe.yield);
        const output = batches * recipe.yield;
        const trial = { bought: new Map(stock.bought), surplus: new Map(stock.surplus) };
        const materials = planMaterials(recipe, batches, strategy, trial, nextAncestors);
        const cost = sumCosts(materials);
        const previous = bestCraft?.material.cost;
        if (bestCraft && (cost === null || (previous != null && previous <= cost))) continue;
        const extra = output - needed;
        if (extra) trial.surplus.set(itemId, (trial.surplus.get(itemId) ?? 0) + extra);
        bestCraft = {
          material: {
            itemId, quantity, cost, source: 'craft', ...(reused ? { reused } : {}),
            craft: { name: recipe.name, batches, output, materials },
          },
          stock: trial,
        };
      }
    }
    if (bestCraft && (
      buy.cost === null ||
      (bestCraft.material.cost !== null && (strategy === 'craft' || bestCraft.material.cost < buy.cost))
    )) return bestCraft;
    if (buy.source === 'auction') stock.bought.set(itemId, alreadyBought + needed);
    return { material: buy, stock };
  }

  // Every way to obtain `quantity` of an item: the Auction House, a vendor, and
  // each recipe that makes it (transmutes included), each priced with its own
  // cheapest materials. Sorted cheapest per unit first; the first priced route
  // that can supply the whole quantity is marked best.
  function routes(itemId: number, quantity: number): CraftRoute[] {
    const list: CraftRoute[] = [];
    const quote = quotes[itemId];
    if (quote && quote.price > 0) {
      list.push({
        kind: 'auction', cost: quote.price * quantity, unitCost: quote.price,
        limited: quote.quantity < quantity, available: quote.quantity,
      });
    }
    const vendor = catalog.vendorPrices[itemId];
    if (vendor) list.push({ kind: 'vendor', cost: vendor * quantity, unitCost: vendor });
    for (const recipe of producers.get(itemId) ?? []) {
      const batches = Math.ceil(quantity / recipe.yield);
      const output = batches * recipe.yield;
      const materials = planMaterials(recipe, batches, 'lowest',
        { bought: new Map(), surplus: new Map() }, new Set([itemId]));
      const cost = sumCosts(materials);
      list.push({ kind: 'craft', recipe, batches, output, materials, cost,
        unitCost: cost === null ? null : cost / output });
    }
    list.sort((a, b) => (a.unitCost ?? Infinity) - (b.unitCost ?? Infinity));
    const best = list.find((route) => route.unitCost !== null && !route.limited);
    if (best) best.best = true;
    return list;
  }

  const evaluate = (recipe: CraftRecipe, batches: number, strategy: CraftStrategy): CraftEstimate => {
    const materials = planMaterials(recipe, batches, strategy,
      { bought: new Map(), surplus: new Map() }, new Set([recipe.itemId]));
    const cost = sumCosts(materials);
    const directCost = strategy === 'buy'
      ? cost
      : sumCosts(planMaterials(recipe, batches, 'buy', { bought: new Map(), surplus: new Map() }, new Set([recipe.itemId])));
    const output = recipe.yield * batches;
    const unitSalePrice = options.salePrice?.(recipe.itemId) ?? quotes[recipe.itemId]?.price ?? null;
    const netSale = unitSalePrice === null ? null : Math.floor(unitSalePrice * output * (100 - CRAFT_SALE_FEE) / 100);
    const profit = cost === null || netSale === null ? null : netSale - cost;
    const rawSell = catalog.sellPrices?.[recipe.itemId];
    const unitVendorPrice = typeof rawSell === 'number' && rawSell > 0 ? rawSell : null;
    const vendorSale = unitVendorPrice === null ? null : unitVendorPrice * output;
    const vendorProfit = cost === null || vendorSale === null ? null : vendorSale - cost;
    let range: YieldRange | undefined;
    if (recipe.yieldMin !== undefined && recipe.yieldMax !== undefined && recipe.yieldMax > recipe.yieldMin) {
      const outputMin = recipe.yieldMin * batches;
      const outputMax = recipe.yieldMax * batches;
      const net = (count: number) => unitSalePrice === null ? null
        : Math.floor(unitSalePrice * count * (100 - CRAFT_SALE_FEE) / 100);
      const saleMin = net(outputMin);
      const saleMax = net(outputMax);
      let chanceOfProfit: number | null = null;
      if (cost !== null && unitSalePrice !== null && unitSalePrice > 0) {
        // Fewest items whose sale (after the cut) covers the cost.
        const breakEven = Math.floor(cost * 100 / (unitSalePrice * (100 - CRAFT_SALE_FEE))) + 1;
        chanceOfProfit = chanceOfAtLeast(recipe.yieldMin, recipe.yieldMax, batches, breakEven);
      }
      range = {
        outputMin, outputMax,
        profitMin: cost === null || saleMin === null ? null : saleMin - cost,
        profitMax: cost === null || saleMax === null ? null : saleMax - cost,
        chanceOfProfit,
      };
    }
    return {
      ...(range ? { range } : {}),
      recipe,
      batches,
      output,
      materials,
      cost,
      directCost,
      unitSalePrice,
      netSale,
      profit,
      roi: profit !== null && cost && cost > 0 ? (100 * profit) / cost : null,
      unitVendorPrice,
      vendorSale,
      vendorProfit,
      vendorRoi: vendorProfit !== null && cost && cost > 0 ? (100 * vendorProfit) / cost : null,
    };
  };
  return Object.assign(evaluate, { routes });
}
