import { starter } from './moduleV1.js';

// Trusted starter source. Selecting a recipe only copies it into a new draft.
export const examples = [
  { title: 'Listed buyouts', kind: 'table', description: 'Ten high-volume items with prices in gold.', source: starter },
  { title: 'Market size', kind: 'stat', description: 'Count every item matching your search.', source:
`return { kind: "stat", value: total };` },
  { title: 'Below typical', kind: 'table', description: 'Rank discounts against the 24-hour median.', source:
`const deals = quotes
  .filter(q => q.typicalPrice > 0 && q.buyoutMin !== null && q.buyoutMin < q.typicalPrice)
  .map(q => [q.name || q.itemId, 100 * (1 - q.buyoutMin / q.typicalPrice)])
  .sort((a, b) => b[1] - a[1]);
return { kind: "table", columns: ["Item", "Discount"],
  rows: deals.slice(0, 10).map(([name, pct]) => [name, pct.toFixed(1) + "%"]) };` },
  { title: 'Price trail', kind: 'trend', description: 'Chart the first match with two or more scans.', source:
`const item = quotes.find(q => q.trend.length >= 2);
if (!item) return { kind: "stat", value: "Waiting for history" };
return { kind: "trend", values: item.trend };` },
  { title: 'Low stock', kind: 'table', description: 'Find items with less than one estimated day of stock.', source:
`return { kind: "table", columns: ["Item", "Hours left"],
  rows: quotes.filter(q => q.shelfDays !== null && q.shelfDays < 1)
    .sort((a, b) => a.shelfDays - b.shelfDays)
    .slice(0, 12).map(q => [q.name || q.itemId, (24 * q.shelfDays).toFixed(1)]) };` },
  { title: 'Bid only', kind: 'table', description: 'Find bids without a listed buyout on separated scans.', source:
`const bids = quotes.filter(q => q.bidSeparated && q.bidMin !== null && q.buyoutMin === null);
return { kind: "table", columns: ["Item", "Bid (silver)", "Qty"],
  rows: bids.slice(0, 15).map(q => [q.name || q.itemId, (q.bidMin / 100).toFixed(2), q.bidQty]) };` },
  { title: 'Supply pressure', kind: 'table', description: 'Compare estimated sales and restocking per day.', source:
`const items = quotes.filter(q => q.soldPerDay !== null && q.restockedPerDay !== null);
const net = q => q.soldPerDay - q.restockedPerDay;
return { kind: "table", columns: ["Item", "Sales minus restocks"],
  rows: items.sort((a, b) => net(b) - net(a)).slice(0, 10)
    .map(q => [q.name || q.itemId, Math.round(net(q))]) };` },
  { title: 'Price swings', kind: 'table', description: 'Largest 24-hour ranges relative to the low.', source:
`const range = q => 100 * (q.maxPrice24h / q.minPrice24h - 1);
return { kind: "table", columns: ["Item", "Range"],
  rows: quotes.filter(q => q.minPrice24h > 0 && q.maxPrice24h !== null)
    .sort((a, b) => range(b) - range(a)).slice(0, 10)
    .map(q => [q.name || q.itemId, range(q).toFixed(1) + "%"]) };` },
  { title: 'Budget picks', kind: 'table', description: 'List buyouts under an editable per-unit gold limit.', source:
`const goldLimit = 2;
return { kind: "table", columns: ["Item", "Copper"],
  rows: quotes.filter(q => q.buyoutMin !== null && q.buyoutMin < goldLimit * 10000)
    .sort((a, b) => a.buyoutMin - b.buyoutMin)
    .slice(0, 10).map(q => [q.name || q.itemId, q.buyoutMin]) };` },
  { title: '24h lows', kind: 'stat', description: 'Count sampled buyouts at or below their recorded low.', source:
`const lows = quotes.filter(q => q.buyoutMin !== null && q.minPrice24h !== null
  && q.buyoutMin <= q.minPrice24h);
return { kind: "stat", value: lows.length + " of " + quotes.length };` },
  { title: 'Market clock', kind: 'stat', description: 'Show the selected region and scan time in UTC.', source:
`const time = new Date(market.timestamp * 1000).toISOString().slice(11, 16);
return { kind: "stat", value: market.region.toUpperCase() + " · " + time + " UTC" };` },
  { title: 'Moving average', kind: 'trend', description: 'Smooth a price series over three consecutive scans.', source:
`const item = quotes.find(q => q.trend.length >= 4);
if (!item) return { kind: "stat", value: "Need four scans" };
const prices = item.trend;
const values = prices.slice(2).map((price, i) =>
  (prices[i] + prices[i + 1] + price) / 3);
return { kind: "trend", values };` },
  { title: 'Market tiles', kind: 'grid', description: 'Combine a market heading with two colored counters.', source:
`const known = quotes.filter(q => q.buyoutMin !== null && q.typicalPrice !== null);
return { kind: "grid", columns: 2, tiles: [
  { label: "Market", value: market.partitionKey, span: 2 },
  { label: "Below typical", value: known.filter(q => q.buyoutMin < q.typicalPrice).length, tone: "positive" },
  { label: "Above typical", value: known.filter(q => q.buyoutMin > q.typicalPrice).length, tone: "negative" }
] };` },
] as const;

export type Example = (typeof examples)[number];
