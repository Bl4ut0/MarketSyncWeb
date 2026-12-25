/**
 * Vendor prices Blizzard changed with a server hotfix. The published data comes from the game
 * client tables, which keep the old price until a later build.
 */
const HOTFIX_SELL_PRICES: Record<string, Record<number, number>> = {
  forever: {
    279271: 5000, // Felblood Soul Bag: 8g -> 50s
  },
};

/** Sell prices with the hotfixes applied. Items the data does not list stay unlisted. */
export function applyVendorHotfixes(flavor: string, prices: Record<number, number>): Record<number, number> {
  const fixed = { ...prices };
  for (const [id, copper] of Object.entries(HOTFIX_SELL_PRICES[flavor] ?? {})) {
    if (fixed[Number(id)] !== undefined) fixed[Number(id)] = copper;
  }
  return fixed;
}
