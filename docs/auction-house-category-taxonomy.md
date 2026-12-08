# Auction House category taxonomy

The website browse sidebar uses the flavor-specific category tree in `shared/src/items.ts`. Weapon subclass groups now expand to the same item-type children used by the in-game MarketSync browser in `../../MarketSync/MarketSync/UI_Browse.lua`.

The website catalog carries Blizzard `itemClass` and `itemSubclass` IDs. For weapons (`itemClass === 2`), those subclass IDs populate a stable detail filter (`weapon-<subclass ID>`), while the existing `ahSubcategory` keeps the broader One-Handed, Two-Handed, Ranged, or Miscellaneous selection. The snapshot worker counts both levels and accepts either level as a filter.

Current weapon grouping follows the in-game browser:

- One-Handed: Axe (0), Mace (4), Sword (7), Fist Weapon (13), Dagger (15)
- Two-Handed: Two-Handed Axe (1), Two-Handed Mace (5), Polearm (6), Two-Handed Sword (8), Staff (10)
- Ranged: Bow (2), Gun (3), Thrown (16), Crossbow (18), Wand (19)
- Miscellaneous: Miscellaneous (14), Fishing Pole (20)

Each flavor shares these weapon subclasses; item availability and counts still come from that flavor's catalog and active auction snapshot. Subclass labels use the website's catalog-label localization where a translation is available.
