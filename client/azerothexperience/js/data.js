/* ==========================================================================
   DATA MODULE: Static WoW Textures, Flavors, Factions, Action Bar Spells & Catalog
   Swap catalog/recipe loaders here later to wire live MarketSync /api/* endpoints.
   ========================================================================== */
import { getItemIconUrl } from "@marketsync/shared";

export const TEX = "https://raw.githubusercontent.com/Bl4ut0/wow-ui-textures/classic";
export const LOCAL_CLASSIC = "/azerothexperience/assets/classic";

// Serve inventory defaults with the app so the bag can render without a GitHub request.
const BUNDLED_ITEM_ICONS = new Set([
  "INV_Ingot_Thorium.PNG",
  "INV_MISC_BAG_10_BLUE.PNG",
  "INV_MISC_DUST_06.PNG",
  "INV_MISC_RUNE_01.PNG",
  "INV_Misc_Bag_10.PNG",
  "INV_Misc_Bag_17.PNG",
  "INV_Misc_Bag_EnchantedRunecloth.PNG",
  "INV_Misc_Fish_02.PNG",
  "INV_Misc_Herb_BlackLotus.PNG",
  "INV_Misc_Herb_DreamFoil.PNG",
  "INV_Misc_LeatherScrap_03.PNG",
  "INV_Ore_Arcanite_01.PNG",
  "INV_Potion_41.PNG",
  "INV_Potion_76.PNG",
  "INV_Sword_39.PNG",
]);

export const ICON = (name) => `${BUNDLED_ITEM_ICONS.has(name) ? LOCAL_CLASSIC : TEX}/ICONS/${name}`;
export const COIN = {
  g: `${LOCAL_CLASSIC}/MONEYFRAME/UI-GoldIcon.PNG`,
  s: `${LOCAL_CLASSIC}/MONEYFRAME/UI-SilverIcon.PNG`,
  c: `${LOCAL_CLASSIC}/MONEYFRAME/UI-CopperIcon.PNG`,
};

export const TAB_ART = {
  browse: {
    tl: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-BROWSE-TOPLEFT.PNG`,
    t:  `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-BROWSE-TOP.PNG`,
    tr: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-BROWSE-TOPRIGHT.PNG`,
    bl: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-BROWSE-BOTLEFT.PNG`,
    b:  `${TEX}/AUCTIONFRAME/UI-AuctionFrame-Browse-Bot.PNG`,
    br: `${TEX}/AUCTIONFRAME/UI-AuctionFrame-Browse-BotRight.PNG`,
  },
  bids: {
    tl: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-BID-TOPLEFT.PNG`,
    t:  `${TEX}/AUCTIONFRAME/UI-AuctionFrame-Bid-Top.PNG`,
    tr: `${TEX}/AUCTIONFRAME/UI-AuctionFrame-Bid-TopRight.PNG`,
    bl: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-BID-BOTLEFT.PNG`,
    b:  `${TEX}/AUCTIONFRAME/UI-AuctionFrame-Bid-Bot.PNG`,
    br: `${TEX}/AUCTIONFRAME/UI-AuctionFrame-Bid-BotRight.PNG`,
  },
  auctions: {
    tl: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-AUCTION-TOPLEFT.PNG`,
    t:  `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-AUCTION-TOP.PNG`,
    tr: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-AUCTION-TOPRIGHT.PNG`,
    bl: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-AUCTION-BOTLEFT.PNG`,
    b:  `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-AUCTION-BOT.PNG`,
    br: `${TEX}/AUCTIONFRAME/UI-AUCTIONFRAME-AUCTION-BOTRIGHT.PNG`,
  },
};

export const GAME_FLAVORS = [
  {
    id: "forever",
    name: "WoW: Forever",
    short: "Forever",
    era: "Forever Ruleset Realms",
    emblem: "/assets/blizzard-trademarks/forever-logo.png",
    fallbackEmblem: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/bltc6dba3e7eef81c85/6a9bc2941deff3b5a94390dd/camelot-logo.png",
    fitClass: "logo-crest",
    priceMult: 0.84,
    realms: [
      { id: "pvp", label: "PvP · Forever", mult: 1.0 },
      { id: "normal", label: "Normal · Forever", mult: 0.94 },
      { id: "roleplay", label: "Roleplay · Forever", mult: 0.91 },
      { id: "roleplaypvp", label: "Roleplay PvP", mult: 0.96 },
    ],
  },
  {
    id: "classicEra",
    name: "WoW Classic Era",
    short: "Classic Era",
    era: "1.15.x Era",
    emblem: "/assets/blizzard-trademarks/classicEra-logo.png",
    fallbackEmblem: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/blt8b3f311b12c5b391/6a9222612437ed42f9d486c2/wow-classic.png",
    fitClass: "logo-wide",
    priceMult: 1.38,
    realms: [
      { id: "whitemane", label: "Whitemane · PvP", mult: 1.0 },
      { id: "mankrik", label: "Mankrik · PvE", mult: 0.88 },
      { id: "firemaw", label: "Firemaw · EU", mult: 1.05 },
    ],
  },
  {
    id: "anniversary",
    name: "WoW Classic Anniversary",
    short: "Anniversary",
    era: "20th Anniversary",
    emblem: "/assets/blizzard-trademarks/anniversary-logo.png",
    fallbackEmblem: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/blte4c0e27d03065f99/6a8921ab1deff340d1438f68/classic-bcc-logo.png",
    fitClass: "logo-tall",
    priceMult: 1.0,
    realms: [
      { id: "nightslayer", label: "Nightslayer · PvP", mult: 1.0 },
      { id: "dreamscythe", label: "Dreamscythe · Normal", mult: 0.91 },
      { id: "maladath", label: "Maladath (AU)", mult: 0.95 },
      { id: "doomhowl", label: "Doomhowl (Hardcore)", mult: 1.12 },
    ],
  },
  {
    id: "classic",
    name: "Mists of Pandaria Classic",
    short: "Classic Progression",
    era: "Progression",
    emblem: "/assets/blizzard-trademarks/classic-logo.png",
    fallbackEmblem: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/blt18ffd520906ba5e0/6a89224a2c0580a337273b2c/classic-mop-logo.png",
    fitClass: "logo-tall",
    priceMult: 1.16,
    realms: [
      { id: "benediction", label: "Benediction · PvP", mult: 1.0 },
      { id: "faerlina", label: "Faerlina · PvP", mult: 1.04 },
      { id: "pagle", label: "Pagle · PvE", mult: 0.92 },
    ],
  },
  {
    id: "retail",
    name: "World of Warcraft: Midnight",
    short: "Retail",
    era: "Modern / Mainline",
    emblem: "/assets/blizzard-trademarks/retail-logo.png",
    fallbackEmblem: "https://blz-contentstack-images.akamaized.net/v3/assets/blt9c12f249ac15c7ec/blt72d80cd6c38f4fb6/6a9224dc9b942e1a81f741e5/midnight-logo-homepage.png",
    fitClass: "logo-crest",
    priceMult: 2.45,
    realms: [
      { id: "region", label: "Region-Wide", mult: 1.0 },
      { id: "area52", label: "Area 52 · US", mult: 0.96 },
      { id: "stormrage", label: "Stormrage · US", mult: 1.02 },
    ],
  },
];

export const FACTION_META = {
  alliance: {
    city: "Stormwind Auction House",
    zone: "Stormwind AH",
    npc: "Auctioneer Jaxon",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-HUMAN.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Human.PNG`,
    priceMult: 1.0,
    sellers: ["Bankalt", "Thaldris", "Varianvault", "Ironbanker", "Elwynnherb", "Mithrilsmith", "Goldshire", "Aelindra"],
    tradeChat: "[2. Trade] [Thaldris]: WTB [Black Lotus] 82g each COD or Trade District!",
  },
  horde: {
    city: "Orgrimmar Auction House",
    zone: "Orgrimmar AH",
    npc: "Auctioneer Thathung",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-ORC.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    priceMult: 1.07,
    sellers: ["Grombank", "Zugmart", "Kargath", "Durotarherbs", "Rokhan", "Saurtrade", "Bainebox", "Vexel"],
    tradeChat: "[2. Trade] [Zugmart]: WTS [Flask of Supreme Power] 165g Valley of Strength!",
  },
  neutral: {
    city: "Booty Bay Auction House",
    zone: "Booty Bay AH",
    npc: "Auctioneer O'reely",
    portrait: `${TEX}/CHARACTERFRAME/TemporaryPortrait-Male-Goblin.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    priceMult: 1.24,
    sellers: ["Gazlowe", "Krazz", "Fizziwink", "Noggenfog", "Smugglebob", "Blingtron", "Rixx"],
    tradeChat: "[2. Trade] [Gazlowe]: Cross-faction transfer specials open in Booty Bay — 15% Goblin cut!",
  },
};

export const QUALITY_COLOR = {
  0: "#9d9d9d", 1: "#ffffff", 2: "#1eff00", 3: "#0070dd", 4: "#a335ee", 5: "#ff8000",
};

export const QUALITY_NAME = {
  "-1": "All", 0: "Poor", 1: "Common", 2: "Uncommon", 3: "Rare", 4: "Epic", 5: "Legendary",
};

export const DURATION_RANK = { Short: 1, Medium: 2, Long: 3, "Very Long": 4 };
export const DURATION_TOOLTIP = {
  Short: "Less than 30 minutes", Medium: "30 minutes to 2 hours", Long: "2 hours to 12 hours", "Very Long": "12 hours to 48 hours",
};

export const CATEGORIES = [
  { id: "Weapons", label: "Weapons", subs: ["One-Handed Swords", "Two-Handed Swords", "Staves", "Bows & Wands"] },
  { id: "Armor", label: "Armor", subs: ["Plate", "Shields", "Rings & Trinkets"] },
  { id: "Containers", label: "Containers", subs: ["Bags", "Profession Bags"] },
  { id: "Consumables", label: "Consumables", subs: ["Flasks & Potions", "Food & Scroll"] },
  { id: "Trade Goods", label: "Trade Goods", subs: ["Herbs", "Metal & Stone", "Enchanting", "Gems & Leather"] },
  { id: "Recipes", label: "Recipes", subs: ["Patterns & Plans"] },
  { id: "Miscellaneous", label: "Miscellaneous", subs: ["Mounts"] },
];

// Exact pixel-measured stone socket X coords across Band 3 (1-6) & Band 2 (7-12) — uniform 42px pitch!
export const SPELL_SOCKET_X = [8, 50, 92, 134, 176, 218, 260, 302, 344, 386, 428, 470];
export const SPELL_HOTKEYS  = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="];

export const AUCTION_MARKET_SPELLS = {
  marketHorde: { id: "marketHorde", market: "Horde", tag: "Horde", iconUrl: `${TEX}/WorldStateFrame/HordeIcon.PNG`, name: "Horde Auction House", cast: "Select market", desc: "Browse Horde Auction House listings." },
  marketAlliance: { id: "marketAlliance", market: "Alliance", tag: "Alliance", iconUrl: `${TEX}/WorldStateFrame/AllianceIcon.PNG`, name: "Alliance Auction House", cast: "Select market", desc: "Browse Alliance Auction House listings." },
  marketNeutral: { id: "marketNeutral", market: "Neutral", tag: "Neutral", iconUrl: ICON("INV_Misc_Coin_02.PNG"), name: "Neutral Auction House", cast: "Select market", desc: "Browse Neutral Auction House listings." },
};

// Set any slot to `null` for an authentic empty Classic stone gryphon socket!
export const ACTION_BAR_PAGES = [
  // Page 1: Core streamlined MarketSync navigation + 3 open blank sockets ready to customize
  [
    { id: "ah",        tag: "AH",    icon: "INV_Misc_Coin_02.PNG",             name: "Auction House",              cast: "Instant · Window",   desc: "Open or focus the Classic Auction House browser to search listings, bid, and buy out items." },
    { id: "prof",      tag: "Craft", icon: "Trade_BlackSmithing.PNG",          name: "Professions & Craft Profit", cast: "Instant · Window",   desc: "Open the Classic TradeSkill window with live Alchemy, Blacksmithing, Enchanting, Tailoring & Cooking profit margins." },
    { id: "analytics", tag: "Chart", icon: "INV_Misc_Spyglass_03.PNG",         name: "Analytics (Historiography)", cast: "Instant · Tab",      desc: "Open the MarketSync Analytics tab on the Auction House: historical price trends, Events/Date/Week/Time filters, data confidence & intraday volatility." },
    { id: "deals",     tag: "Intel", icon: "INV_Misc_Gem_Diamond_01.PNG",      name: "MarketSync Window",          cast: "Instant · Window",   desc: "Open the standalone MarketSync Advanced Analytics window: Commodity Block Map, Sector Share, Deals & Surges, Stable Staples, Volume & Money Makers." },
    { id: "bids",      tag: "Bids",  icon: "INV_Letter_02.PNG",                name: "Bids & Watchlist",           cast: "Instant · Tab",      desc: "Review your active bids and completed auction wins from this session." },
    AUCTION_MARKET_SPELLS.marketHorde,
    AUCTION_MARKET_SPELLS.marketAlliance,
    AUCTION_MARKET_SPELLS.marketNeutral,
    null,
    null,
    null,
    { id: "hearth",    tag: "View",  icon: "INV_MISC_RUNE_01.PNG",             name: "Clear HUD / Admire Hall",    cast: "Instant · Toggle",   desc: "Toggle open windows off so you can view the full Auction House hall behind the interface." },
  ],
  // Page 2: Utility shortcuts + open blank sockets
  [
    { id: "quickSearch",  tag: "Find",  icon: "INV_Misc_Spyglass_02.PNG",  name: "Quick Search",            cast: "Instant · Shortcut", desc: "Open the Auction House Browse tab and jump straight into the item search box." },
    { id: "resetFilters", tag: "Reset", icon: "SPELL_HOLY_DISPELMAGIC.PNG",name: "Dispel Search Filters",   cast: "Instant · Utility",  desc: "Clear all active name, level, rarity, and category filters on the Auction House." },
    { id: "sfx",          tag: "SFX",   icon: "INV_Misc_Bell_01.PNG",      name: "Toggle UI Sound Effects", cast: "Instant · Toggle",   desc: "Enable or mute classic button click and gold coin audio cues." },
    { id: "worldMap", tag: "Map",   icon: "INV_Misc_Map_01.PNG",       name: "World Map of Azeroth",   cast: "Instant · Travel",   desc: "Open the Azeroth World Map [M] to travel between Alliance capitals, Horde capitals, and Neutral Goblin Auction Houses." },
    null, null, null, null, null, null, null, null,
  ],
];

export const BASE_CATALOG = [
  { id: 13468, name: "Black Lotus", quality: 2, level: 1, stack: 1, category: "Trade Goods", sub: "Herbs", icon: "INV_Misc_Herb_BlackLotus.PNG", bid: 780000, buyout: 845000, vendor: 1000, duration: "Long", usable: true, supply: 24, trend: -8.4, slot: "Crafting Reagent", stats: ["Used by Master Alchemists to brew raid flasks."], flavor: "\"Rare bloom harvested only in the highest-level zones of Azeroth.\"" },
  { id: 1346802, name: "Black Lotus", quality: 2, level: 1, stack: 5, category: "Trade Goods", sub: "Herbs", icon: "INV_Misc_Herb_BlackLotus.PNG", bid: 3950000, buyout: 4180000, vendor: 1000, duration: "Very Long", usable: true, supply: 24, trend: 6.4, slot: "Crafting Reagent", stats: ["Used by Master Alchemists to brew raid flasks."], flavor: "\"Rare bloom harvested only in the highest-level zones of Azeroth.\"" },
  { id: 12360, name: "Arcanite Bar", quality: 2, level: 1, stack: 5, category: "Trade Goods", sub: "Metal & Stone", icon: "INV_Ore_Arcanite_01.PNG", bid: 2950000, buyout: 3150000, vendor: 25000, duration: "Very Long", usable: true, supply: 38, trend: 3.1, slot: "Crafting Reagent", stats: ["Transmuted from Thorium Bar and Arcane Crystal."] },
  { id: 1236002, name: "Arcanite Bar", quality: 2, level: 1, stack: 1, category: "Trade Goods", sub: "Metal & Stone", icon: "INV_Ore_Arcanite_01.PNG", bid: 590000, buyout: 625000, vendor: 25000, duration: "Medium", usable: true, supply: 38, trend: -6.2, slot: "Crafting Reagent", stats: ["Transmuted from Thorium Bar and Arcane Crystal."] },
  { id: 14551, name: "Edgemaster's Handguards", quality: 4, level: 44, stack: 1, category: "Armor", sub: "Plate", icon: "INV_Chest_Plate02.PNG", bid: 36500000, buyout: 39500000, vendor: 19245, duration: "Very Long", usable: true, supply: 2, trend: 11.2, slot: "Hands", armor: "201 Armor", subtype: "Mail", stats: ["Binds when equipped"], equip: ["Equip: Increased Daggers +7.", "Equip: Increased Axes +7.", "Equip: Increased Swords +7."] },
  { id: 12640, name: "Lionheart Helm", quality: 4, level: 56, stack: 1, category: "Armor", sub: "Plate", icon: "INV_Helmet_03.PNG", bid: 9800000, buyout: 10950000, vendor: 31200, duration: "Long", usable: true, supply: 4, trend: -2.4, slot: "Head", armor: "565 Armor", subtype: "Plate", stats: ["Binds when equipped", "+18 Strength"], equip: ["Equip: Improves your chance to get a critical strike by 2%.", "Equip: Improves your chance to hit by 2%."] },
  { id: 2244, name: "Krol Blade", quality: 4, level: 51, stack: 1, category: "Weapons", sub: "One-Handed Swords", icon: "INV_Sword_39.PNG", bid: 4950000, buyout: 5450000, vendor: 42180, duration: "Long", usable: true, supply: 5, trend: -12.6, slot: "Main Hand", subtype: "Sword", dmg: "80 - 149 Damage (Speed 2.80)", dps: "(40.9 damage per second)", stats: ["Binds when equipped", "+7 Strength", "+5 Stamina"], equip: ["Equip: Improves your chance to get a critical strike by 1%."] },
  { id: 1728, name: "Teebu's Blazing Longsword", quality: 4, level: 60, stack: 1, category: "Weapons", sub: "One-Handed Swords", icon: "INV_Sword_48.PNG", bid: 64000000, buyout: 72000000, vendor: 68400, duration: "Very Long", usable: true, supply: 1, trend: 8.7, slot: "Main Hand", subtype: "Sword", dmg: "96 - 178 Damage (Speed 2.90)", dps: "(47.2 damage per second)", stats: ["Binds when equipped"], equip: ["Chance on hit: Blasts a target for 150 to 250 Fire damage."], flavor: "\"The blade flickers with living flame.\"" },
  { id: 13512, name: "Flask of Supreme Power", quality: 1, level: 50, stack: 1, category: "Consumables", sub: "Flasks & Potions", icon: "INV_Potion_41.PNG", bid: 1420000, buyout: 1550000, vendor: 2500, duration: "Long", usable: true, supply: 19, trend: 4.8, slot: "Consumable", use: "Use: Increases spell damage by up to 150 for 2 hrs. Persists through death." },
  { id: 13510, name: "Flask of the Titans", quality: 1, level: 50, stack: 1, category: "Consumables", sub: "Flasks & Potions", icon: "INV_Potion_97.PNG", bid: 1380000, buyout: 1490000, vendor: 2500, duration: "Medium", usable: true, supply: 16, trend: 2.2, slot: "Consumable", use: "Use: Increases maximum health by 1200 for 2 hrs. Persists through death." },
  { id: 13446, name: "Major Healing Potion", quality: 1, level: 45, stack: 5, category: "Consumables", sub: "Flasks & Potions", icon: "INV_Potion_54.PNG", bid: 58000, buyout: 64500, vendor: 500, duration: "Short", usable: true, supply: 145, trend: -1.8, slot: "Consumable", use: "Use: Restores 1050 to 1750 health. (2 Min Cooldown)" },
  { id: 13444, name: "Major Mana Potion", quality: 1, level: 49, stack: 5, category: "Consumables", sub: "Flasks & Potions", icon: "INV_Potion_76.PNG", bid: 155000, buyout: 172000, vendor: 1200, duration: "Medium", usable: true, supply: 94, trend: 5.5, slot: "Consumable", use: "Use: Restores 1350 to 2250 mana. (2 Min Cooldown)" },
  { id: 13463, name: "Dreamfoil", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Herbs", icon: "INV_Misc_Herb_DreamFoil.PNG", bid: 240000, buyout: 265000, vendor: 100, duration: "Long", usable: true, supply: 312, trend: 1.9, slot: "Herb", stats: ["Crafting Reagent"] },
  { id: 13465, name: "Mountain Silversage", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Herbs", icon: "INV_Misc_Herb_MountainSilverSage.PNG", bid: 275000, buyout: 298000, vendor: 100, duration: "Medium", usable: true, supply: 218, trend: 3.7, slot: "Herb", stats: ["Crafting Reagent"] },
  { id: 13466, name: "Plaguebloom", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Herbs", icon: "INV_Misc_Herb_PlagueBloom.PNG", bid: 360000, buyout: 392000, vendor: 100, duration: "Short", usable: true, supply: 114, trend: 7.4, slot: "Herb", stats: ["Crafting Reagent"] },
  { id: 12359, name: "Thorium Bar", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Metal & Stone", icon: "INV_Ingot_Thorium.PNG", bid: 64000, buyout: 72000, vendor: 600, duration: "Long", usable: true, supply: 480, trend: -0.9, slot: "Metal & Stone", stats: ["Crafting Reagent"] },
  { id: 10620, name: "Thorium Ore", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Metal & Stone", icon: "INV_Ore_Thorium_02.PNG", bid: 58000, buyout: 66000, vendor: 500, duration: "Very Long", usable: true, supply: 390, trend: -1.4, slot: "Metal & Stone", stats: ["Crafting Reagent"] },
  { id: 3860, name: "Mithril Bar", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Metal & Stone", icon: "INV_Ingot_Mithril.PNG", bid: 42000, buyout: 48500, vendor: 400, duration: "Long", usable: true, supply: 265, trend: 0.6, slot: "Metal & Stone", stats: ["Crafting Reagent"] },
  { id: 12363, name: "Arcane Crystal", quality: 2, level: 1, stack: 1, category: "Trade Goods", sub: "Gems & Leather", icon: "INV_Misc_Gem_Diamond_01.PNG", bid: 510000, buyout: 548000, vendor: 10000, duration: "Short", usable: true, supply: 41, trend: -9.8, slot: "Gem", stats: ["Crafting Reagent — Transmuted into Arcanite Bars."] },
  { id: 12361, name: "Blue Sapphire", quality: 2, level: 1, stack: 1, category: "Trade Goods", sub: "Gems & Leather", icon: "INV_Misc_Gem_Sapphire_01.PNG", bid: 165000, buyout: 185000, vendor: 6000, duration: "Long", usable: true, supply: 29, trend: -3.2, slot: "Gem", stats: ["Crafting Reagent"] },
  { id: 7910, name: "Star Ruby", quality: 2, level: 1, stack: 3, category: "Trade Goods", sub: "Gems & Leather", icon: "INV_Misc_Gem_Ruby_01.PNG", bid: 112000, buyout: 126000, vendor: 4500, duration: "Medium", usable: true, supply: 64, trend: 0.4, slot: "Gem", stats: ["Crafting Reagent"] },
  { id: 13926, name: "Golden Pearl", quality: 2, level: 1, stack: 1, category: "Trade Goods", sub: "Gems & Leather", icon: "INV_Misc_Gem_Pearl_06.PNG", bid: 245000, buyout: 268000, vendor: 3000, duration: "Very Long", usable: true, supply: 18, trend: 5.1, slot: "Trade Good", stats: ["Used in Robe of the Archmage & Runed Arcanite Rod."] },
  { id: 16204, name: "Illusion Dust", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Enchanting", icon: "INV_MISC_DUST_06.PNG", bid: 31000, buyout: 35500, vendor: 0, duration: "Long", usable: true, supply: 510, trend: -2.1, slot: "Enchanting Material", stats: ["Obtained by disenchanting level 51-60 armor."] },
  { id: 8170, name: "Rugged Leather", quality: 1, level: 1, stack: 20, category: "Trade Goods", sub: "Gems & Leather", icon: "INV_Misc_LeatherScrap_03.PNG", bid: 28000, buyout: 32000, vendor: 500, duration: "Very Long", usable: true, supply: 412, trend: 0.0, slot: "Leather", stats: ["Crafting Reagent"] },
  { id: 14155, name: "Mooncloth Bag", quality: 2, level: 1, stack: 1, category: "Containers", sub: "Bags", icon: "INV_MISC_BAG_10_BLUE.PNG", bid: 285000, buyout: 310000, vendor: 15000, duration: "Long", usable: true, supply: 15, trend: -1.5, slot: "16 Slot Bag", stats: ["Binds when equipped"] },
  { id: 14046, name: "Runecloth Bag", quality: 1, level: 1, stack: 1, category: "Containers", sub: "Bags", icon: "INV_Misc_Bag_10.PNG", bid: 24500, buyout: 27900, vendor: 4000, duration: "Short", usable: true, supply: 73, trend: -0.7, slot: "14 Slot Bag" },
  { id: 22248, name: "Enchanted Runecloth Bag", quality: 2, level: 1, stack: 1, category: "Containers", sub: "Profession Bags", icon: "INV_Misc_Bag_EnchantedRunecloth.PNG", bid: 165000, buyout: 189000, vendor: 9000, duration: "Very Long", usable: true, supply: 9, trend: 2.0, slot: "20 Slot Enchanting Bag", stats: ["Holds Enchanting materials."] },
  { id: 4500, name: "Traveler's Backpack", quality: 2, level: 1, stack: 1, category: "Containers", sub: "Bags", icon: "INV_Misc_Bag_17.PNG", bid: 175000, buyout: 194000, vendor: 12500, duration: "Medium", usable: true, supply: 12, trend: -3.5, slot: "16 Slot Bag" },
  { id: 873, name: "Staff of Jordan", quality: 4, level: 35, stack: 1, category: "Weapons", sub: "Staves", icon: "INV_Staff_30.PNG", bid: 2650000, buyout: 2980000, vendor: 16500, duration: "Long", usable: true, supply: 3, trend: 4.5, slot: "Two-Hand", subtype: "Staff", dmg: "83 - 125 Damage (Speed 3.30)", dps: "(31.5 damage per second)", stats: ["Binds when equipped", "+11 Intellect", "+11 Spirit"], equip: ["Equip: Increases spell damage and healing by up to 26."] },
  { id: 2825, name: "Bow of Searing Arrows", quality: 4, level: 37, stack: 1, category: "Weapons", sub: "Bows & Wands", icon: "INV_Weapon_Bow_08.PNG", bid: 1350000, buyout: 1520000, vendor: 14800, duration: "Medium", usable: false, supply: 4, trend: -11.4, slot: "Ranged", subtype: "Bow", dmg: "43 - 81 Damage (Speed 2.70)", dps: "(23.0 damage per second)", stats: ["Binds when equipped"], equip: ["Equip: Chance to strike your ranged target for 18 to 26 Fire damage."] },
  { id: 11288, name: "Greater Magic Wand", quality: 2, level: 13, stack: 1, category: "Weapons", sub: "Bows & Wands", icon: "INV_Wand_01.PNG", bid: 14500, buyout: 18500, vendor: 1200, duration: "Long", usable: true, supply: 31, trend: 1.2, slot: "Ranged", subtype: "Wand", dmg: "21 - 40 Arcane Damage (Speed 1.70)", dps: "(17.9 damage per second)", stats: ["Binds when equipped"] },
  { id: 1168, name: "Skullflame Shield", quality: 4, level: 54, stack: 1, category: "Armor", sub: "Shields", icon: "INV_Shield_05.PNG", bid: 8400000, buyout: 9250000, vendor: 49200, duration: "Very Long", usable: false, supply: 2, trend: 9.1, slot: "Off Hand", subtype: "Shield", armor: "2258 Armor · 41 Block", stats: ["Binds when equipped", "+10 Fire Resistance", "+10 Shadow Resistance"], equip: ["Equip: When struck in combat has a 3% chance of stealing 35 life."] },
  { id: 1980, name: "Underworld Band", quality: 4, level: 38, stack: 1, category: "Armor", sub: "Rings & Trinkets", icon: "INV_Jewelry_Ring_05.PNG", bid: 1480000, buyout: 1690000, vendor: 9400, duration: "Long", usable: true, supply: 5, trend: -1.1, slot: "Finger", stats: ["Binds when equipped", "+10 Stamina", "+6 Spirit"], equip: ["Equip: Increases Shadow spell damage by up to 14."] },
  { id: 13931, name: "Nightfin Soup", quality: 1, level: 35, stack: 10, category: "Consumables", sub: "Food & Scroll", icon: "INV_Misc_Fish_02.PNG", bid: 76000, buyout: 85000, vendor: 500, duration: "Medium", usable: true, supply: 120, trend: 3.3, slot: "Food & Drink", use: "Use: Restores 874.8 health over 27 sec. Restores 8 mana per 5 sec for 10 min." },
  { id: 10307, name: "Scroll of Agility IV", quality: 1, level: 45, stack: 5, category: "Consumables", sub: "Food & Scroll", icon: "INV_Scroll_03.PNG", bid: 49000, buyout: 55000, vendor: 250, duration: "Short", usable: true, supply: 62, trend: 0.9, slot: "Scroll", use: "Use: Increases Agility by 17 for 30 min." },
  { id: 16252, name: "Formula: Enchant Weapon - Crusader", quality: 3, level: 1, stack: 1, category: "Recipes", sub: "Patterns & Plans", icon: "INV_Misc_Book_09.PNG", bid: 1680000, buyout: 1850000, vendor: 7500, duration: "Very Long", usable: true, supply: 6, trend: -14.2, slot: "Enchanting Formula", stats: ["Requires Enchanting (300)"], use: "Use: Permanently enchant a melee weapon with Crusader." },
  { id: 12728, name: "Plans: Lionheart Helm", quality: 4, level: 1, stack: 1, category: "Recipes", sub: "Patterns & Plans", icon: "INV_Scroll_03.PNG", bid: 18500000, buyout: 21000000, vendor: 25000, duration: "Long", usable: false, supply: 1, trend: 14.2, slot: "Blacksmithing Plans", stats: ["Requires Blacksmithing (300)"], use: "Use: Teaches you how to make a Lionheart Helm." },
  { id: 18777, name: "Swift Palomino Bridle", quality: 4, level: 60, stack: 1, category: "Miscellaneous", sub: "Mounts", icon: "Ability_Mount_RidingHorse.PNG", bid: 8200000, buyout: 8950000, vendor: 0, duration: "Very Long", usable: true, supply: 2, trend: 0.0, slot: "Mount", stats: ["Requires Level 60", "Requires Riding (150)"], use: "Use: Summons and dismisses a rideable Swift Palomino." },
];

export const PROF_ICONS = {
  Alchemy: "Trade_Alchemy.PNG",
  Blacksmithing: "Trade_BlackSmithing.PNG",
  Enchanting: "Trade_Engraving.PNG",
  Tailoring: "Trade_Tailoring.PNG",
  Cooking: "INV_Misc_Food_15.PNG",
};

export const PROF_RECIPES = [
  { id: "r-flask-sp", prof: "Alchemy", name: "Flask of Supreme Power", diff: "orange", icon: "INV_Potion_41.PNG", outputName: "Flask of Supreme Power", vendorSell: 2500, reagents: [{ name: "Black Lotus", qty: 1, icon: "INV_Misc_Herb_BlackLotus.PNG", source: "ah" }, { name: "Dreamfoil", qty: 30, icon: "INV_Misc_Herb_DreamFoil.PNG", source: "ah" }, { name: "Mountain Silversage", qty: 10, icon: "INV_Misc_Herb_MountainSilverSage.PNG", source: "ah" }, { name: "Crystal Vial", qty: 1, icon: "INV_Potion_54.PNG", source: "vendor", unitCost: 500 }] },
  { id: "r-flask-titans", prof: "Alchemy", name: "Flask of the Titans", diff: "orange", icon: "INV_Potion_97.PNG", outputName: "Flask of the Titans", vendorSell: 2500, reagents: [{ name: "Black Lotus", qty: 1, icon: "INV_Misc_Herb_BlackLotus.PNG", source: "ah" }, { name: "Plaguebloom", qty: 20, icon: "INV_Misc_Herb_PlagueBloom.PNG", source: "ah" }, { name: "Crystal Vial", qty: 1, icon: "INV_Potion_54.PNG", source: "vendor", unitCost: 500 }] },
  { id: "r-arcanite", prof: "Alchemy", name: "Transmute: Arcanite", diff: "yellow", icon: "INV_Ore_Arcanite_01.PNG", outputName: "Arcanite Bar", vendorSell: 25000, reagents: [{ name: "Arcane Crystal", qty: 1, icon: "INV_Misc_Gem_Diamond_01.PNG", source: "ah" }, { name: "Thorium Bar", qty: 1, icon: "INV_Ingot_Thorium.PNG", source: "ah" }] },
  { id: "r-mana-pot", prof: "Alchemy", name: "Major Mana Potion", diff: "green", icon: "INV_Potion_76.PNG", outputName: "Major Mana Potion", vendorSell: 1200, reagents: [{ name: "Dreamfoil", qty: 3, icon: "INV_Misc_Herb_DreamFoil.PNG", source: "ah" }, { name: "Mountain Silversage", qty: 2, icon: "INV_Misc_Herb_MountainSilverSage.PNG", source: "ah" }, { name: "Crystal Vial", qty: 1, icon: "INV_Potion_54.PNG", source: "vendor", unitCost: 500 }] },
  { id: "r-lionheart", prof: "Blacksmithing", name: "Lionheart Helm", diff: "orange", icon: "INV_Helmet_03.PNG", outputName: "Lionheart Helm", vendorSell: 31200, reagents: [{ name: "Arcanite Bar", qty: 12, icon: "INV_Ore_Arcanite_01.PNG", source: "ah" }, { name: "Thorium Bar", qty: 80, icon: "INV_Ingot_Thorium.PNG", source: "ah" }, { name: "Blue Sapphire", qty: 4, icon: "INV_Misc_Gem_Sapphire_01.PNG", source: "ah" }] },
  { id: "r-thorium-boots", prof: "Blacksmithing", name: "Thorium Boots", diff: "yellow", icon: "INV_Boots_Plate_01.PNG", outputName: "Thorium Bar", ahOverride: 165000, vendorSell: 198000, reagents: [{ name: "Thorium Bar", qty: 12, icon: "INV_Ingot_Thorium.PNG", source: "ah" }, { name: "Rugged Leather", qty: 8, icon: "INV_Misc_LeatherScrap_03.PNG", source: "ah" }, { name: "Coal", qty: 4, icon: "INV_Ore_Thorium_02.PNG", source: "vendor", unitCost: 500 }] },
  { id: "r-magic-wand", prof: "Enchanting", name: "Greater Magic Wand", diff: "green", icon: "INV_Wand_01.PNG", outputName: "Greater Magic Wand", vendorSell: 1520, reagents: [{ name: "Illusion Dust", qty: 2, icon: "INV_MISC_DUST_06.PNG", source: "ah" }, { name: "Simple Wood", qty: 1, icon: "INV_Staff_30.PNG", source: "vendor", unitCost: 38 }] },
  { id: "r-ench-bag", prof: "Enchanting", name: "Enchanted Runecloth Bag", diff: "yellow", icon: "INV_Misc_Bag_EnchantedRunecloth.PNG", outputName: "Enchanted Runecloth Bag", vendorSell: 9000, reagents: [{ name: "Illusion Dust", qty: 16, icon: "INV_MISC_DUST_06.PNG", source: "ah" }, { name: "Runecloth Bag", qty: 1, icon: "INV_Misc_Bag_10.PNG", source: "ah" }, { name: "Golden Pearl", qty: 1, icon: "INV_Misc_Gem_Pearl_06.PNG", source: "ah" }] },
  { id: "r-moon-bag", prof: "Tailoring", name: "Mooncloth Bag", diff: "orange", icon: "INV_MISC_BAG_10_BLUE.PNG", outputName: "Mooncloth Bag", vendorSell: 15000, reagents: [{ name: "Runecloth Bag", qty: 1, icon: "INV_Misc_Bag_10.PNG", source: "ah" }, { name: "Illusion Dust", qty: 10, icon: "INV_MISC_DUST_06.PNG", source: "ah" }, { name: "Rune Thread", qty: 1, icon: "INV_Misc_Bag_17.PNG", source: "vendor", unitCost: 5000 }] },
  { id: "r-rune-bag", prof: "Tailoring", name: "Runecloth Bag", diff: "green", icon: "INV_Misc_Bag_10.PNG", outputName: "Runecloth Bag", vendorSell: 29500, reagents: [{ name: "Rugged Leather", qty: 4, icon: "INV_Misc_LeatherScrap_03.PNG", source: "ah" }, { name: "Rune Thread", qty: 1, icon: "INV_Misc_Bag_17.PNG", source: "vendor", unitCost: 5000 }] },
  { id: "r-nightfin", prof: "Cooking", name: "Nightfin Soup", diff: "green", icon: "INV_Misc_Fish_02.PNG", outputName: "Nightfin Soup", vendorSell: 500, reagents: [{ name: "Dreamfoil", qty: 1, icon: "INV_Misc_Herb_DreamFoil.PNG", source: "ah" }, { name: "Refreshing Spring Water", qty: 1, icon: "INV_Potion_76.PNG", source: "vendor", unitCost: 5 }] },
];

export const INITIAL_BACKPACK = [
  { itemId: 13468, itemKey: "13468", name: "Black Lotus", qty: 4, icon: "INV_Misc_Herb_BlackLotus.PNG", quality: 2 },
  { itemId: 12360, itemKey: "12360", name: "Arcanite Bar", qty: 3, icon: "INV_Ore_Arcanite_01.PNG", quality: 2 },
  { itemId: 13463, itemKey: "13463", name: "Dreamfoil", qty: 20, icon: "INV_Misc_Herb_DreamFoil.PNG", quality: 1 },
  { itemId: 13512, itemKey: "13512", name: "Flask of Supreme Power", qty: 2, icon: "INV_Potion_41.PNG", quality: 1 },
  { itemId: 13444, itemKey: "13444", name: "Major Mana Potion", qty: 5, icon: "INV_Potion_76.PNG", quality: 1 },
  { itemId: 12359, itemKey: "12359", name: "Thorium Bar", qty: 20, icon: "INV_Ingot_Thorium.PNG", quality: 1 },
  { itemId: 8170, itemKey: "8170", name: "Rugged Leather", qty: 20, icon: "INV_Misc_LeatherScrap_03.PNG", quality: 1 },
  { itemId: 16204, itemKey: "16204", name: "Illusion Dust", qty: 18, icon: "INV_MISC_DUST_06.PNG", quality: 1 },
  { itemId: 2244, itemKey: "2244", name: "Krol Blade", qty: 1, icon: "INV_Sword_39.PNG", quality: 4 },
  { itemId: 14155, itemKey: "14155", name: "Mooncloth Bag", qty: 1, icon: "INV_MISC_BAG_10_BLUE.PNG", quality: 2 },
  { itemId: 13931, itemKey: "13931", name: "Nightfin Soup", qty: 10, icon: "INV_Misc_Fish_02.PNG", quality: 1 },
  { itemId: 6948, itemKey: "6948", name: "Hearthstone", qty: 1, icon: "INV_MISC_RUNE_01.PNG", quality: 1, soulbound: true, desc: "Returns you to Stormwind Inn. Tap to toggle clear view of the Auction House hall!" },
];

export const DEFAULT_SCENE_ID = "stormwind";

export const DEFAULT_SCENE_BY_FACTION = {
  alliance: "stormwind",
  horde: "orgrimmar",
  neutral: "bootybay",
};

/**
 * Interactive world map scopes rendered from Blizzard's classic 4x3 256px tiles
 * (cropped to 1002x668 active canvas). Expansion continents plug in cleanly here.
 */
export const WORLD_MAPS = [
  {
    id: "azeroth",
    label: "Azeroth",
    subtitle: "Base Classic World",
    tilePrefix: "World/World",
    tileCount: 12,
    width: 1002,
    height: 668,
    comingSoon: false,
  },
  {
    id: "kalimdor",
    label: "Kalimdor",
    subtitle: "Western Continent",
    tilePrefix: "Kalimdor/Kalimdor",
    tileCount: 12,
    width: 1002,
    height: 668,
    comingSoon: false,
  },
  {
    id: "eastern-kingdoms",
    label: "Eastern Kingdoms",
    subtitle: "Eastern Continent",
    tilePrefix: "Azeroth/Azeroth",
    tileCount: 12,
    width: 1002,
    height: 668,
    comingSoon: false,
  },
  {
    id: "outland",
    label: "Outland",
    subtitle: "The Burning Crusade · Coming Soon",
    comingSoon: true,
  },
  {
    id: "northrend",
    label: "Northrend",
    subtitle: "Wrath of the Lich King · Coming Soon",
    comingSoon: true,
  },
  {
    id: "retail-world",
    label: "Retail Continents",
    subtitle: "Modern Expansion Maps · Coming Soon",
    comingSoon: true,
  },
];

/**
 * Classic Azeroth Auction House & Steamwheedle Goblin Town locations plus
 * future achievement-unlocked universal venues. Future animated backdrops can
 * set `mediaType: "video"` with an MP4/WebM `src`.
 */
export const GM_ISLAND = "gm-island";
export const THE_CHAIR = "the-chair";
export const GM_ICON = "/azerothexperience/assets/classic/CHATFRAME/UI-CHATICON-BLIZZ.PNG";
export const GM_ITEM = {
  itemKey: "gm-island-pass",
  name: "GM Island Pass",
  iconUrl: GM_ICON,
  quality: 4,
  qty: 1,
};

export const SCENES = [
  {
    id: "stormwind",
    label: "Stormwind",
    shortTag: "SW",
    city: "Stormwind Auction House",
    zone: "Trade District, Elwynn Forest",
    continent: "eastern-kingdoms",
    faction: "alliance",
    npc: "Auctioneer Jaxon",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-HUMAN.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Human.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-stormwind.jpg",
    badge: "Alliance Capital",
    subtitle: "Grand stone auction hall of the Alliance in Elwynn Forest.",
    labelPos: "left",
    mapCoords: { azeroth: { x: 72.5, y: 62.5 }, continent: { x: 42.2, y: 68.8 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "ironforge",
    label: "Ironforge",
    shortTag: "IF",
    city: "Ironforge Auction House",
    zone: "The Commons, Dun Morogh",
    continent: "eastern-kingdoms",
    faction: "alliance",
    npc: "Auctioneer Redmuse",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-DWARF.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-ironforge.jpg",
    badge: "Alliance Capital",
    subtitle: "Carved granite dwarven vault above the Great Forge in Dun Morogh.",
    labelPos: "top",
    mapCoords: { azeroth: { x: 76.5, y: 48.0 }, continent: { x: 48.0, y: 51.8 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "darnassus",
    label: "Darnassus",
    shortTag: "DAR",
    city: "Darnassus Auction House",
    zone: "Tradesmen's Terrace, Teldrassil",
    continent: "kalimdor",
    faction: "alliance",
    npc: "Auctioneer Golothas",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-FEMALE-NIGHTELF.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Human.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-darnassus.jpg",
    badge: "Alliance Capital",
    subtitle: "Moonlit Kaldorei marble pavilion beneath ancient Teldrassil boughs.",
    mapCoords: { azeroth: { x: 15.8, y: 15.0 }, continent: { x: 41.4, y: 10.6 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "orgrimmar",
    label: "Orgrimmar",
    shortTag: "ORG",
    city: "Orgrimmar Auction House",
    zone: "Valley of Strength, Durotar",
    continent: "kalimdor",
    faction: "horde",
    npc: "Auctioneer Thathung",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-ORC.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-orgrimmar.jpg",
    badge: "Horde Capital",
    subtitle: "Iron-bound canyon auction hall in the heart of Durotar.",
    labelPos: "top",
    mapCoords: { azeroth: { x: 30.8, y: 40.5 }, continent: { x: 58.6, y: 45.8 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "thunderbluff",
    label: "Thunder Bluff",
    shortTag: "TB",
    city: "Thunder Bluff Auction House",
    zone: "Lower Rise, Mulgore",
    continent: "kalimdor",
    faction: "horde",
    npc: "Auctioneer Stampi",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-TAUREN.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-thunderbluff.jpg",
    badge: "Horde Capital",
    subtitle: "High-mesa Tauren timber pavilion overlooking sunlit Mulgore plateaus.",
    mapCoords: { azeroth: { x: 21.8, y: 53.5 }, continent: { x: 46.8, y: 58.2 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "undercity",
    label: "Undercity",
    shortTag: "UC",
    city: "Undercity Auction House",
    zone: "Trade Quarter, Tirisfal Glades",
    continent: "eastern-kingdoms",
    faction: "horde",
    npc: "Auctioneer Stockton",
    portrait: `${TEX}/CHARACTERFRAME/TEMPORARYPORTRAIT-MALE-SCOURGE.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-undercity.jpg",
    badge: "Horde Capital",
    subtitle: "Emerald-lit subterranean Gothic stone hall beneath Lordaeron ruins.",
    mapCoords: { azeroth: { x: 73.8, y: 27.0 }, continent: { x: 44.2, y: 27.5 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "bootybay",
    label: "Booty Bay",
    shortTag: "BB",
    city: "Booty Bay Auction House",
    zone: "Stranglethorn Vale · Steamwheedle",
    continent: "eastern-kingdoms",
    faction: "neutral",
    npc: "Auctioneer O'reely",
    portrait: `${TEX}/CHARACTERFRAME/TemporaryPortrait-Male-Goblin.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-bootybay.jpg",
    badge: "Neutral Goblin",
    subtitle: "Steamwheedle Cartel harbor trading post on Stranglethorn's southern cape.",
    labelPos: "right",
    mapCoords: { azeroth: { x: 74.2, y: 80.5 }, continent: { x: 44.6, y: 92.0 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "ratchet",
    label: "Ratchet",
    shortTag: "RAT",
    city: "Ratchet Auction House",
    zone: "The Barrens Coast · Steamwheedle",
    continent: "kalimdor",
    faction: "neutral",
    npc: "Auctioneer Gazgril",
    portrait: `${TEX}/CHARACTERFRAME/TemporaryPortrait-Male-Goblin.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-ratchet.jpg",
    badge: "Neutral Goblin",
    subtitle: "Turquoise coastal port linking Kalimdor trade routes across the Barrens.",
    mapCoords: { azeroth: { x: 28.0, y: 49.0 }, continent: { x: 54.6, y: 53.8 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "gadgetzan",
    label: "Gadgetzan",
    shortTag: "GAD",
    city: "Gadgetzan Auction House",
    zone: "Tanaris Desert · Steamwheedle",
    continent: "kalimdor",
    faction: "neutral",
    npc: "Auctioneer Beardo",
    portrait: `${TEX}/CHARACTERFRAME/TemporaryPortrait-Male-Goblin.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-gadgetzan.jpg",
    badge: "Neutral Goblin",
    subtitle: "Sun-baked desert goblin bazaar out among the sands of Tanaris.",
    labelPos: "top",
    mapCoords: { azeroth: { x: 27.2, y: 72.2 }, continent: { x: 54.6, y: 75.5 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "everlook",
    label: "Everlook",
    shortTag: "EVL",
    city: "Everlook Auction House",
    zone: "Winterspring · Steamwheedle",
    continent: "kalimdor",
    faction: "neutral",
    npc: "Auctioneer Kresky",
    portrait: `${TEX}/CHARACTERFRAME/TemporaryPortrait-Male-Goblin.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-everlook.jpg",
    badge: "Neutral Goblin",
    subtitle: "Cozy snowbound goblin trading post in the frozen peaks of Winterspring.",
    mapCoords: { azeroth: { x: 29.2, y: 25.5 }, continent: { x: 58.6, y: 24.4 } },
    unlockAchievementId: null,
    unlockRequirement: null,
  },
  {
    id: "darkmoon-faire",
    label: "Darkmoon Island",
    shortTag: "DMF",
    city: "Darkmoon Faire",
    zone: "Darkmoon Island · Universal Venue",
    continent: null,
    faction: "universal",
    npc: "Silas Darkmoon's Broker",
    portrait: `${TEX}/ICONS/INV_Misc_Ticket_Darkmoon_01.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Human.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-darkmoon-island.webp",
    badge: "Universal Venue",
    subtitle: "Follow the lantern-lit path through the mist to the Faire on Darkmoon Island.",
    labelPos: "bottom",
    mapCoords: { azeroth: { x: 54.5, y: 77.5 } },
    unlockAchievementId: "ach_trade_baron",
    unlockRequirement: "Unlock via Achievement: Trade Baron (Achievement System Coming Soon)",
  },
  {
    id: "blackrock-mountain",
    label: "Blackrock Mountain",
    shortTag: "BRM",
    city: "Blackrock Mountain Forge",
    zone: "Blackrock Spire · Universal Venue",
    continent: "eastern-kingdoms",
    faction: "universal",
    npc: "Thorium Brotherhood Broker",
    portrait: `${TEX}/ICONS/INV_Ore_Arcanite_01.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Dwarf.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-blackrock-mountain.webp",
    badge: "Universal Venue",
    subtitle: "Cross the suspended chain above the magma to reach the forge.",
    labelPos: "right",
    mapCoords: { azeroth: { x: 77.5, y: 55.8 }, continent: { x: 49.0, y: 61.8 } },
    unlockAchievementId: "ach_master_crafter",
    unlockRequirement: "Unlock via Achievement: Master Crafter (Achievement System Coming Soon)",
  },
  {
    id: "caverns-of-time",
    label: "Caverns of Time",
    shortTag: "COT",
    city: "Caverns of Time Sanctum",
    zone: "Eastern Tanaris · Universal Venue",
    continent: "kalimdor",
    faction: "universal",
    npc: "Bronze Dragonflight Archivist",
    portrait: `${TEX}/ICONS/INV_Misc_PocketWatch_01.PNG`,
    endcap: `${TEX}/MainMenuBar/UI-MainMenuBar-EndCap-Human.PNG`,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-caverns-of-time.webp",
    badge: "Universal Venue",
    subtitle: "Find the Bronze Dragonflight’s sanctum beneath the sands of Tanaris.",
    labelPos: "bottom",
    mapCoords: { azeroth: { x: 30.2, y: 77.2 }, continent: { x: 59.0, y: 81.2 } },
    unlockAchievementId: "ach_market_historian",
    unlockRequirement: "Unlock via Achievement: Market Historian (Achievement System Coming Soon)",
  },
  {
    id: GM_ISLAND,
    label: "GM Island",
    shortTag: "GM",
    city: "GM Island",
    zone: "Great Sea",
    faction: "universal",
    npc: "GM Island",
    portrait: GM_ICON,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-gm-island.webp",
    badge: "Admin Area",
    subtitle: "A private island for MarketSync admins and owners.",
    adminOnly: true,
    mapCoords: { azeroth: { x: 50, y: 22 } },
  },
  {
    id: THE_CHAIR,
    label: "The Chair",
    shortTag: "Jail",
    city: "The Chair",
    zone: "Beneath GM Island",
    faction: "universal",
    npc: "The Chair",
    portrait: GM_ICON,
    mediaType: "image",
    src: "/azerothexperience/assets/scene-the-chair.webp",
    badge: "Observer Zone",
    subtitle: "Preview the destination assigned to banned accounts.",
    ownerOnly: true,
    mapCoords: { azeroth: { x: 50, y: 36 } },
  },
];

export const WORLD_LOCATIONS = SCENES;

export function getSceneObj(sceneId) {
  return SCENES.find((s) => s.id === sceneId) || SCENES[0];
}

export function isSceneUnlocked(sceneOrId, unlockedIds = []) {
  const scene = typeof sceneOrId === "string" ? getSceneObj(sceneOrId) : sceneOrId;
  if (!scene) return false;
  if (scene.ownerOnly || scene.adminOnly) return false;
  if (!scene.unlockAchievementId) return true;
  return Array.isArray(unlockedIds) && unlockedIds.includes(scene.unlockAchievementId);
}

export function getDefaultSceneForFaction(faction) {
  return DEFAULT_SCENE_BY_FACTION[faction] || DEFAULT_SCENE_ID;
}

export const DEFAULT_BAG_ICONS = {
  backpack: `${LOCAL_CLASSIC}/Buttons/Button-Backpack-Up.PNG`,
  bag1: ICON("INV_Misc_Bag_10.PNG"),
  bag2: ICON("INV_Misc_Bag_17.PNG"),
  bag3: ICON("INV_Misc_Bag_EnchantedRunecloth.PNG"),
  bag4: ICON("INV_MISC_BAG_10_BLUE.PNG"),
};

export const DEFAULT_BAG_TYPE_BY_SLOT = {
  bag1: "runecloth-14",
  bag2: "travelers-16",
  bag3: "enchanted-20",
  bag4: "mooncloth-16",
};

export const BAG_TYPE_PRESETS = [
  {
    id: "runecloth-14",
    label: "Runecloth Bag",
    slots: 14,
    bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-3x4+2.PNG`,
    height: 196,
    gridTop: 26,
    leadingSpacers: 2,
    iconId: "INV_Misc_Bag_10.PNG",
    iconSrc: ICON("INV_Misc_Bag_10.PNG"),
  },
  {
    id: "travelers-16",
    label: "Traveler's Backpack",
    slots: 16,
    bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-4x4.PNG`,
    height: 217,
    gridTop: 47,
    leadingSpacers: 0,
    iconId: "INV_Misc_Bag_17.PNG",
    iconSrc: ICON("INV_Misc_Bag_17.PNG"),
  },
  {
    id: "mooncloth-16",
    label: "Mooncloth Bag",
    slots: 16,
    bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-4x4.PNG`,
    height: 217,
    gridTop: 47,
    leadingSpacers: 0,
    iconId: "INV_MISC_BAG_10_BLUE.PNG",
    iconSrc: ICON("INV_MISC_BAG_10_BLUE.PNG"),
  },
  {
    id: "enchanted-20",
    label: "Enchanted Runecloth Bag",
    slots: 20,
    bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-5x4.PNG`,
    height: 255,
    gridTop: 47,
    leadingSpacers: 0,
    iconId: "INV_Misc_Bag_EnchantedRunecloth.PNG",
    iconSrc: ICON("INV_Misc_Bag_EnchantedRunecloth.PNG"),
  },
  {
    id: "onyx-hide-20",
    label: "Onyx-Hide Bag",
    slots: 20,
    bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-5x4.PNG`,
    height: 255,
    gridTop: 47,
    leadingSpacers: 0,
    iconId: "inv_misc_bag_10_black",
    iconSrc: getItemIconUrl("inv_misc_bag_10_black"),
  },
  {
    id: "core-felcloth-20",
    label: "Core Felcloth Bag",
    slots: 20,
    bgTexture: `${LOCAL_CLASSIC}/ContainerFrame/UI-Bag-5x4.PNG`,
    height: 255,
    gridTop: 47,
    leadingSpacers: 0,
    iconId: "inv_misc_bag_corefelcloth",
    iconSrc: getItemIconUrl("inv_misc_bag_corefelcloth"),
  },
];

export function getBagTypePreset(bagTypeId, slotKey = "bag1") {
  const byId = BAG_TYPE_PRESETS.find((p) => p.id === bagTypeId);
  if (byId) return byId;
  const fallbackId = DEFAULT_BAG_TYPE_BY_SLOT[slotKey] || "travelers-16";
  return BAG_TYPE_PRESETS.find((p) => p.id === fallbackId) || BAG_TYPE_PRESETS[0];
}

export const BAG_ICON_PRESETS = [
  { id: "default-backpack", label: "Classic Backpack", src: DEFAULT_BAG_ICONS.backpack },
  { id: "INV_Misc_Bag_10.PNG", label: "Runecloth Bag", src: ICON("INV_Misc_Bag_10.PNG") },
  { id: "INV_Misc_Bag_17.PNG", label: "Traveler's Backpack", src: ICON("INV_Misc_Bag_17.PNG") },
  { id: "INV_Misc_Bag_EnchantedRunecloth.PNG", label: "Enchanted Runecloth", src: ICON("INV_Misc_Bag_EnchantedRunecloth.PNG") },
  { id: "INV_MISC_BAG_10_BLUE.PNG", label: "Mooncloth Bag", src: ICON("INV_MISC_BAG_10_BLUE.PNG") },
  { id: "inv_misc_bag_08", label: "Leather Pack", src: getItemIconUrl("inv_misc_bag_08") },
  { id: "inv_misc_bag_10_red", label: "Crimson Satchel", src: getItemIconUrl("inv_misc_bag_10_red") },
  { id: "inv_misc_bag_10_green", label: "Emerald Satchel", src: getItemIconUrl("inv_misc_bag_10_green") },
  { id: "inv_misc_bag_10_black", label: "Onyxia Hide Pack", src: getItemIconUrl("inv_misc_bag_10_black") },
  { id: "inv_misc_bag_corefelcloth", label: "Core Felcloth Bag", src: getItemIconUrl("inv_misc_bag_corefelcloth") },
  { id: "inv_misc_bag_cenarionherbbag", label: "Cenarion Herb Bag", src: getItemIconUrl("inv_misc_bag_cenarionherbbag") },
  { id: "INV_Misc_Coin_02.PNG", label: "Gold Reserve", src: ICON("INV_Misc_Coin_02.PNG") },
  { id: "INV_Misc_Herb_BlackLotus.PNG", label: "Black Lotus", src: ICON("INV_Misc_Herb_BlackLotus.PNG") },
  { id: "INV_MISC_RUNE_01.PNG", label: "Hearthstone", src: ICON("INV_MISC_RUNE_01.PNG") },
  { id: "INV_Potion_41.PNG", label: "Raid Flasks", src: ICON("INV_Potion_41.PNG") },
  { id: "INV_Ore_Arcanite_01.PNG", label: "Arcanite Vault", src: ICON("INV_Ore_Arcanite_01.PNG") },
  { id: "INV_Misc_Gem_Diamond_01.PNG", label: "Arcane Gems", src: ICON("INV_Misc_Gem_Diamond_01.PNG") },
  { id: "INV_Misc_Book_09.PNG", label: "Tome & Recipes", src: ICON("INV_Misc_Book_09.PNG") },
  { id: "INV_Sword_39.PNG", label: "Weapons Cache", src: ICON("INV_Sword_39.PNG") },
  { id: "INV_Shield_05.PNG", label: "Armor Crate", src: ICON("INV_Shield_05.PNG") },
  { id: "Trade_Alchemy.PNG", label: "Alchemy Kit", src: ICON("Trade_Alchemy.PNG") },
  { id: "Trade_BlackSmithing.PNG", label: "Smithing Kit", src: ICON("Trade_BlackSmithing.PNG") },
  { id: "INV_Misc_Spyglass_03.PNG", label: "Auction Scout", src: ICON("INV_Misc_Spyglass_03.PNG") },
  { id: "Ability_Mount_RidingHorse.PNG", label: "Stable Pack", src: ICON("Ability_Mount_RidingHorse.PNG") },
];

export function resolveBagIconSrc(bagKey, rawValue, defaultSrcOverride = null) {
  const clean = typeof rawValue === "string" ? rawValue.trim() : "";
  if (!clean) return defaultSrcOverride || DEFAULT_BAG_ICONS[bagKey] || DEFAULT_BAG_ICONS.backpack;
  const preset = BAG_ICON_PRESETS.find((p) => p.id === clean);
  if (preset) return preset.src;
  if (clean.startsWith("https://") || clean.startsWith("http://") || clean.startsWith("/")) {
    return clean;
  }
  if (clean.toLowerCase().endsWith(".png")) {
    return ICON(clean);
  }
  return getItemIconUrl(clean.toLowerCase());
}
