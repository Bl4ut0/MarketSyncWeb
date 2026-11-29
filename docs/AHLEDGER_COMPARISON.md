# AHledger comparison (2026-11-27)

What ahledger.com does that MarketSync's site does not, and which of it we can build from data we already collect. Reviewed: home page, crafting profit, the Arcanite Bar item page, and the enchants list (Forever, PvP Alliance US).

## Where AHledger is ahead

| Feature | What they show | Can we build it from what we have? |
|---|---|---|
| Sales speed | "~200 sold a day", "shelf clears in under a day", estimated from consecutive scans (they note cancellations look like sales) | **Yes.** We keep hourly snapshots per market; units that disappear between captures give the same estimate. |
| Profit per day | Recipe margin × daily sales; craft list can rank by margin or by profit a day | **Yes**, once sales speed exists. |
| Median as the trade price | Item pages lead with min buyout and median, "the one to trade on" | **Yes.** We price sales at the cheapest listing; the window median is already computed in analytics. |
| Unconfirmed prices | Recipes whose price rests on thin listings are ranked last and excluded from totals | **Partly.** Money Makers flags thin markets; the Craft view does not. |
| Every market for one item | One table: min buyout, median, units and 7-day median on all markets, plus a buy-here, sell-there route through the neutral house after its 15% cut | **Yes.** The snapshot already holds every Forever partition, including Neutral. |
| Recipes that use an item | Item page lists all recipes using it, each with its current margin, and names the best one | **Yes.** Reverse index of the recipe catalog plus the existing evaluator. |
| Best hours to buy and sell | Per item, from scan history | **Yes.** Hourly history; the addon already has "Best Buy Time". |
| Enchant costs | All 180 Forever enchants by slot, with reagent cost | **Yes.** We mark enchants "not priced"; their reagent cost can still be shown. |
| Profession summary | Per profession: recipes in profit, top recipe, top-5 profit a day | **Yes**, after sales speed. |
| Cheapest skill-up route | 1 to 300 per profession, priced | **Needs data.** The catalog builder would need each recipe's skill-up range from SkillLineAbility. |
| Economy pulse | Gold listed per market, weekly change, scan counts | **Yes**, from snapshot totals. |
| Email deals | Daily or weekly top-10 deals by email | **No** without an email service; site alerts exist. |
| Population, PvP ladder, zones, drops, talents, guides, localized names, embeds | Broad game-data site | Out of scope for a market tool. |

## Where MarketSync is ahead

- Several game versions (Forever, Classic Era, Anniversary, Classic, Retail); AHledger covers Forever only.
- Guild sync inside the game, shopping lists, purchase flow and the multi-item scan page.
- Craft routes: buy, vendor or craft each reagent, comparing every recipe (transmutes included) and reusing surplus.
- Random results shown as ranges with chances (random-yield crafts, disenchants).
- Market block map and analytics views (movers, stable staples, Money Makers).

## Forever disenchanting

AHledger's enchant list shows Forever enchanting uses materials Classic does not have (Soul Dust, Greater Astral Essence, Small Glowing Shard, Small Radiant Shard, Lesser Nether Essence). Forever's disenchant results therefore differ in materials, not just chances, and the Classic table we use is wrong for Forever. AHledger does not publish a disenchant table either.

A way to get a real table: the addon records each disenchant a player does (item, item level, quality, and the materials received), syncs those observations like scans, and the site builds Forever's table from the counts. AHledger builds its drop and vendor data the same way, from players running its addon. Until then the site labels Forever disenchant results as unreliable.

## Suggested order

1. Sales speed per item and market (unlocks profit a day, shelf time, profession summary).
2. Median as the default sale price, with thin-price flags in the Craft view.
3. Cross-market table on the item view, including the neutral-house route.
4. Recipes that use an item, with margins.
5. Enchant reagent costs.
6. Disenchant recording in the addon for Forever.
