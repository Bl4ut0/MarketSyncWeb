import { examples, type Example } from './moduleExamples.js';
import { safeMode } from './moduleV1.js';
import { t } from '../i18n/index.js';

const fields = [
  ['itemId, name', 'Numeric item ID and optional display name. Use the ID as a fallback.'],
  ['buyoutMin, buyoutMax, buyoutQty', 'Lowest and highest buyout per unit, plus total listed quantity.'],
  ['bidMin, bidMax, bidQty, bidSeparated', 'Bid prices and quantity. Check bidSeparated first. Older scans may mix bids and buyouts.'],
  ['typicalPrice, minPrice24h, maxPrice24h', 'Median, low and high of minimum unit prices in available 24-hour scans.'],
  ['soldPerDay, restockedPerDay, shelfDays', 'Estimated units sold or added per day and days of supply. Cancellations can resemble sales.'],
  ['trend', 'Minimum prices from available scans, oldest first. Missing scans can leave gaps in time.'],
];

export function ModuleGuide({ tryExample }: { tryExample?: (example: Example) => void }) {
  return <div className="ms-dv2-docs ms-dv2-guide" lang="en">
    <section className="ms-dv2-card">
      <h2>JavaScript v1 · Build a dashboard module</h2>
      <p>Start with a working example, change its search or calculation, then run a preview against the selected market.
        Save the module and choose Add to dashboard. Edit layout to move or resize it.</p>
      <p>Only run code you trust. Saving updates every cell using that module in this browser and account scope.
        Keep a separate copy of your source. Layout JSON only stores references.</p>
      <nav className="ms-dv2-row">{['Language', 'Market data', 'Results', 'Examples', 'Limits and recovery'].map(label =>
        <button key={label} className="ms-dv2-btn" onClick={() => document.getElementById(label.replaceAll(' ', '-'))?.scrollIntoView()}>{label}</button>)}</nav>
    </section>
    <section className="ms-dv2-card" id="Language">
      <h2>Language</h2>
      <p>Write the body of a synchronous JavaScript function. Four arguments are already in scope.
        Use <code>const</code> for fixed bindings, <code>let</code> for counters and <code>//</code> for comments.
        Return one object. A newline immediately after <code>return</code> ends the statement.</p>
      <pre><code>{`// Count matches cheaper than one gold
const limit = 10000;
let count = 0;
for (const item of quotes) {
  if (item.buyoutMin !== null && item.buyoutMin < limit) {
    count += 1;
  }
}
return { kind: "stat", value: count };`}</code></pre>
      <p>Use <code>filter</code> to select rows, <code>sort</code> with a numeric comparator to rank them,
        <code> slice</code> to limit the result and <code>map</code> to build cells. An arrow function receives one item at a time here.</p>
      <pre><code>{examples[0].source}</code></pre>
      <p>Use plain JavaScript in strict mode. TypeScript annotations, JSX, imports, top-level await and promises are unsupported.
        Each run starts fresh. The host handles rendering and data requests.</p>
    </section>
    <section className="ms-dv2-card" id="Market-data">
      <h2>Market data</h2>
      <p>Modules can only read the fields supplied by MarketSync. External requests, files, scripts, images,
        custom CSS and HTML are unsupported. To request a source, submit a MarketSync support ticket with the
        provider, desired fields, use case and refresh interval. Leave out credentials. Our team reviews the
        request and manages any approved integration. Modules only receive the published fields.</p>
      <p><code>version</code> is 1. <code>market</code> contains flavor, region, partitionKey, faction and timestamp in Unix seconds.
        <code> total</code> counts all matches. <code>quotes</code> contains up to 200 matches ordered by listed quantity, highest first.
        Search filters before this limit. Any sorting in your code applies only to that sample.</p>
      <p>Prices are copper per unit. Divide by 100 for silver or 10,000 for gold. Missing prices and estimates are
        <code> null</code>. Check for null before comparing prices. The module can rerun as history arrives.</p>
      <dl>{fields.map(([name, info]) => <div key={name}><dt><code>{name}</code></dt><dd>{info}</dd></div>)}</dl>
    </section>
    <section className="ms-dv2-card" id="Results">
      <h2>Results</h2>
      <p>Stat values and table cells accept finite numbers or text up to 160 characters. Tables take 1–8 text headings and up to
        100 rows of matching width. Trends take 2–200 finite numbers with magnitude at most 10¹⁵. Use one of these returns.</p>
      <pre><code>{`return { kind: "stat", value: total };

return { kind: "table", columns: ["Region", "Matches"],
  rows: [[market.region, total]] };

return { kind: "trend", values: [100, 115, 112] };`}</code></pre>
      <h3>Custom layouts</h3>
      <p>Use grid for 1-24 tiles in 1-4 columns. Each tile has a text label and a number or text value.
        Optional span defaults to one column. Tone accepts normal, muted, positive or negative.
        Narrow cells stack automatically. Try Market tiles in Examples.</p>
      <pre><code>{examples.find(e => e.kind === 'grid')?.source}</code></pre>
      <p>For an empty series return a stat with a short message. The trend color compares the first and last samples.</p>
    </section>
    <section className="ms-dv2-card" id="Examples">
      <h2>Examples · {examples.length}</h2>
      {examples.map(example => <details key={example.title}>
        <summary>{example.title} · {example.kind}</summary>
        <p>{example.description}</p><pre><code>{example.source}</code></pre>
        <button className="ms-dv2-btn" disabled={!tryExample || safeMode()} onClick={() => tryExample?.(example)}>{t('DV2_TRY')}</button>
      </details>)}
    </section>
    <section className="ms-dv2-card" id="Limits-and-recovery">
      <h2>Limits and recovery</h2>
      <p>QuickJS runs in a disposable worker with an 8 MiB VM limit, a 150 ms execution deadline and a four-second worker watchdog.
        Source and serialized results allow 16,384 and 32,768 UTF-16 units respectively. Up to two workers run at once.
        There is no browser, network, account or storage API inside the module.</p>
      <p>For an invalid result, check the kind, row widths and null cells. For a timeout, reduce the work or filter earlier.
        Use <a href="?page=dash&safe=1">dashboard recovery mode</a> to remove a cell without running custom code.
        Remove all its cells before deleting a module. Reopen without safe=1 to resume.</p>
      <p>Saved modules pin framework 1. Breaking changes require a new major version and explicit migration.
        Security fixes can apply within a version. Community publishing is disabled.</p>
    </section>
  </div>;
}
