import { t } from '../i18n/index.js';

// The reference itself is English, like the field names it describes. Headings are translated.
const ENDPOINTS: Array<{ path: string; example: string; text: string }> = [
  { path: '/api/v1/datasets', example: '/api/v1/datasets', text: 'Newest capture for every game version and region, with links to every data file.' },
  { path: '/api/v1/price', example: '/api/v1/price?itemId=2589&flavor=forever&region=us', text: 'One item in every market, cheapest first. Add format=csv for CSV.' },
  { path: '/api/v1/prices', example: '/api/v1/prices?ids=2589,2592&flavor=retail&region=us&format=csv', text: 'Up to 25 items in one call. JSON, or CSV with format=csv.' },
  { path: '/api/v1/consumables', example: '/api/v1/consumables?flavor=forever&region=us&type=potion&limit=5', text: 'Priced consumables. Filters: type, q, faction, partition, sort (name, price), limit (1–500), offset, format=csv.' },
  { path: '/api/v1/file?path=…', example: '/api/v1/file?path=datasets/forever/vendor.json', text: 'Any published data file, by the path shown under Data files.' },
];

const DATASETS: Array<{ name: string; path: string; note: string; fields: Array<[string, string]> }> = [
  {
    name: 'Auction capture', path: 'datasets/[{region}/]{flavor}/{date}/{hour}-00.json',
    note: 'Every listed item in every market at one hour. Several MB. The region folder is left out for US.',
    fields: [
      ['timestamp', 'Capture time, Unix seconds'],
      ['rulesets.{partition}.{faction}.{itemKey}', 'minPrice, maxPrice, totalQty, listings, time'],
      ['markets.{partition}.{faction}', 'status and upstreamListings for that auction house'],
    ],
  },
  {
    name: 'Price history', path: 'prices/v2/history/{flavor}/{region}/shard-{itemId % 16}.json',
    note: 'Hourly points for the items in one of 16 slices.',
    fields: [['items.{itemId}.m.{partition|faction}[]', '[timestamp, minPrice, maxPrice, totalQty, listings]']],
  },
  {
    name: 'Timing report', path: 'datasets/[{region}/]timing/v1/{flavor}/{partition}/{faction}.json',
    note: 'How an item’s price moves by hour and weekday (UTC).',
    fields: [
      ['items.{itemId}', 'name, captures, days, meanPrice'],
      ['hourPct[24], dayPct[7]', 'Price by hour and weekday as a percent of the item’s mean'],
      ['hourSamples[24], daySamples[7]', 'Samples behind each value'],
    ],
  },
  {
    name: 'Market analytics', path: 'datasets/[{region}/]analytics/v2/{flavor}/{revision}/{partition}/{faction}/{24|168|720}.json',
    note: 'Prepared report over 24 hours, 7 days or 30 days. Take the revision from /api/v1/datasets. Old revisions are removed.',
    fields: [
      ['categories[]', 'id, label, itemCount, totalUnits, totalMarketValue, avgChangePct'],
      ['views.{category}.macro', 'Market value, units, listings, rising, falling and stable counts'],
      ['views.{category}', 'gainers, deals, stableAnchors, volumeMovers: positions in items[]'],
    ],
  },
  {
    name: 'Item catalog', path: 'datasets/{flavor}/catalog.json',
    note: 'Names and item data from the game client tables.',
    fields: [['items.{itemId}', 'name, itemClass, itemSubclass, className, subclassName, quality, itemLevel, reqLevel']],
  },
  {
    name: 'Recipes', path: 'datasets/{flavor}/recipes.json',
    note: 'Profession recipes. Not built for every game version.',
    fields: [
      ['recipes[]', 'id, profession, name, itemId, reagents [[itemId, quantity]], yield'],
      ['professions[], enchants[]', 'Profession names and counts, enchant reagents'],
      ['items, vendorPrices, sellPrices', 'Item names, vendor buy and sell prices'],
    ],
  },
  {
    name: 'Vendor prices', path: 'datasets/{flavor}/vendor.json',
    note: 'What a vendor pays for each item. Not built for every game version.',
    fields: [['sellPrices.{itemId}', 'Copper'], ['source.build, generatedAt', 'Game build and build time']],
  },
];

export function DataDocs() {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return (
    <div className="ms-dv2-docs" data-testid="dv2-data-docs">
      <p className="ms-dv2-muted">{t('DV2_API_ENGLISH')}</p>
      <section className="ms-dv2-card">
        <h3>{t('DV2_API_START')}</h3>
        <ul>
          <li>Free to call, no sign-up. Every response allows cross-site requests.</li>
          <li>Prices are in copper: 10000 copper is 1 gold. Times are Unix seconds (UTC).</li>
          <li><code>flavor</code>: forever, classic, classicEra, anniversary, retail. <code>region</code>: us, eu, kr, tw.</li>
          <li>Data is captured about once an hour, so there is nothing to gain from polling more often.</li>
        </ul>
        <pre><code>{`curl "${origin}/api/v1/price?itemId=2589&flavor=forever&region=us"`}</code></pre>
      </section>

      <section className="ms-dv2-card">
        <h3>{t('DV2_API_ENDPOINTS')}</h3>
        {ENDPOINTS.map((endpoint) => (
          <article key={endpoint.path}>
            <div className="ms-dv2-between">
              <code>GET {endpoint.path}</code>
              <a className="ms-dv2-btn" href={endpoint.example} target="_blank" rel="noreferrer">{t('DV2_API_TRY')} ↗</a>
            </div>
            <p>{endpoint.text}</p>
          </article>
        ))}
      </section>

      <section className="ms-dv2-card">
        <h3>{t('DV2_API_FILES')}</h3>
        {DATASETS.map((dataset) => (
          <details key={dataset.name}>
            <summary>{dataset.name}</summary>
            <p>{dataset.note}</p>
            <pre><code>{dataset.path}</code></pre>
            <table className="ms-dv2-table">
              <tbody>
                {dataset.fields.map(([field, meaning]) => <tr key={field}><td><code>{field}</code></td><td>{meaning}</td></tr>)}
              </tbody>
            </table>
          </details>
        ))}
      </section>

      <section className="ms-dv2-card">
        <h3>{t('DV2_API_LIMITS')}</h3>
        <ul>
          <li>Without a key: 30 requests a minute for each IP address. With a key: 600 a minute.</li>
          <li>Send a key as <code>Authorization: Bearer msk_…</code> or <code>X-Api-Key</code>. Keys come from the site operator. Keep them out of public page code.</li>
          <li><code>400</code> bad parameter or path, <code>401</code> unknown key, <code>404</code> not found, <code>429</code> too many requests (wait 60 seconds), <code>503</code> no data published yet.</li>
          <li>No uptime promise. New fields may be added, so read fields by name.</li>
          <li>Auction data comes from Blizzard’s Battle.net API. MarketSync is not affiliated with or endorsed by Blizzard.</li>
        </ul>
      </section>
    </div>
  );
}
