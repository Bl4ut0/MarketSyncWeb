# Dashboard modules · framework v1

The in-app **Coding guide** at `?page=coding` covers JavaScript syntax, the v1 fields, output formats, limits and recovery. Its 13 examples share the same source as the Modules gallery. **Try example** copies source into a new draft. Only **Run preview** executes it.

Open [Modules](https://marketsync.gg/dv2/ah/forever/pvp/alliance?page=modules) in a build with module support. Choose **Custom module**, name it, optionally filter by item name, run the starter and save. Add the saved module to My Dashboard. Edit layout to move, resize, rename or remove a cell. On phones cells stack in order. Blank dashboard removes all cells including notes after confirmation. It keeps the module library.

Source lives in this browser under the current account or guest scope. Keep your own backup. Editing a saved module changes all its cells. Remove its cells before deleting it from Modules. Layout JSON only references local IDs. Copying a layout to another browser does not install code. Add `&safe=1` to a dashboard URL with a page parameter to skip custom execution and remove a broken cell.

## Writing a module

Write a synchronous JavaScript function body. Only run code you trust. Use one return statement per result. For example, count items whose current buyout is below the median.

```js
const priced = quotes.filter(q => q.buyoutMin !== null && q.typicalPrice !== null);
const below = priced.filter(q => q.buyoutMin < q.typicalPrice);
return { kind: "stat", value: priced.length ? below.length + " / " + priced.length : "No history" };
```

To chart the first matching item's available history, handle sparse scans.

```js
const values = quotes[0]?.trend ?? [];
if (values.length < 2) return { kind: "stat", value: "Waiting for history" };
return { kind: "trend", values };
```

The editor includes a table example. Preview uses the selected market. Changing the market, snapshot or available statistics can rerun the module. State does not persist between runs.

| Input | Meaning |
| --- | --- |
| version | Numeric framework major, currently 1 |
| market | flavor, region, partitionKey, faction, timestamp in Unix seconds |
| total | Number of matches before pagination |
| quotes | Up to 200 matches ordered by listed quantity descending after search |
| itemId, name | Numeric ID and display name on each quote |
| buyoutMin, buyoutMax, buyoutQty | Unit price range in copper and quantity |
| bidMin, bidMax, bidQty, bidSeparated | Bid lane. Older captures with false may mix bids into buyouts |
| typicalPrice, minPrice24h, maxPrice24h, trend | Median, extremes and oldest-first minimum prices from available 24h scans by item ID |
| soldPerDay, restockedPerDay, shelfDays | Estimated turnover, additions and days of stock. Cancellations can resemble sales |

Missing prices and estimates are null. History can initially be empty. One gold equals 10,000 copper. No account, character, alerts or shopping list data is passed.

| kind | Required fields |
| --- | --- |
| grid | 1-4 columns and 1-24 tiles with label, value, optional span and tone (normal, muted, positive, negative). Narrow containers stack. |
| stat | value, finite number or text |
| table | columns, 1–8 text labels, and rows, up to 100 equal-width arrays of text or finite numbers |
| trend | values, 2–200 finite numbers with absolute value at most 10¹⁵ |

Text cells allow 160 UTF-16 units. Source allows 16,384 units and serialized results 32,768. The host validates results and renders plain React text and native charts. No HTML, CSS, arbitrary URLs, imports, DOM, storage or network APIs. Each run uses a disposable QuickJS worker with an 8 MiB VM limit, 256 KiB stack, 150 ms interrupt deadline and four-second host watchdog. Up to two workers run concurrently per app. These limits do not cap all browser memory.

## External source policy

Modules receive only MarketSync-projected inputs. Never accept author-supplied URLs, headers, files, scripts or arbitrary proxy requests. Module searches skip optional external catalog enrichment. Formatting uses host-owned components and predefined styles.

New sources require a support ticket naming the provider, fields, use case and refresh interval. No credentials in tickets. Only maintainers may implement a connector. Use fixed approved destinations, restricted outbound access, no redirects, bounded response size and time, strict schema validation and server-managed credentials. Publish only normalized fields through the versioned interface. Never relay raw responses or trigger upstream fetches from module code.

## Compatibility and publication policy

Framework major, layout schema, and a future published module revision are independent. Local records and cells must agree on framework 1. Add optional fields within v1 while preserving units, semantics, limits and result types. Breaking changes require a separate v2 adapter, explicit migration and fixtures for both versions. Reject unknown versions. Security fixes apply across supported versions.

**Private prototype only.** There is no submission, installation or publishing endpoint. Before enabling community distribution, implement and verify the following controls.

1. Authenticate authors, enforce ownership, request size, rate and storage limits on the server. Store submissions as immutable pending revisions. Never serve pending code to dashboard users.
2. Validate the framework and requested capabilities, scan source and test with isolated fixtures under resource limits. Require an independent human reviewer to inspect the exact source, data use, misleading output and performance. Reject obfuscated code and record reasons.
3. Bind approval to the exact source digest, framework and revision. Only approved versions may be installed with explicit consent. Verify the pin before execution. Each edit starts a new review. Never auto-upgrade installed code.
4. Enforce revocation on the server and client, including cached copies. Fail closed when approval cannot be checked. Provide reporting, audit logs, a global execution switch and recovery mode. Test isolation, dependency updates, mobile resource use and abuse handling before opening submissions.

## Local review and verification · 2026-12-29

Reviewed the private v1 path from draft storage and layout references through the market projection, worker, result validation and React rendering. Source is quoted as a function body inside QuickJS. Worker results are checked on both sides. Invalid page names fall back to a known route. Hono was updated to 4.13.28 in the lockfile. The production dependency audit reported zero known advisories at review time.

Tested the local production build with public Forever PvP Alliance data. Desktop at 1280×800 covered preview, save, add, reload and recovery mode. The 390×844 viewport covered guide navigation, copying an example, all 12 previews, deferred trend data, invalid result rejection, plain text rendering, interruption and subsequent successful execution. Checked the starter preserves copper precision. Client, shared and server type checks passed. Full suite passed 290 tests with 5 skipped.

This was a code review and functional browser check in a guest session. It does not establish protection against engine defects, compromised same-origin scripts or resource exhaustion across tabs. Browser storage is editable and shared by scripts on the origin. Account scoping is organizational, not an authorization boundary. No signed-in session, physical phone or public submission pipeline was tested. Keep distribution disabled pending the controls above.

2026-12-30 browser check: Market tiles rendered two columns at 1280px and stacked at 390px without horizontal overflow. Auction categories expand inline on both widths, retain selection and preserve table width. The Modules guide opens inside DV2 to preserve drafts.
