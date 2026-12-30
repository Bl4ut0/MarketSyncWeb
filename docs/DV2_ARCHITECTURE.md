# MarketSyncWeb · DesignVersion 2 (`/dv2`) Unified Architecture Blueprint

See [Dashboard modules v1](DV2_MODULES.md) for the local JavaScript prototype, compatibility rules and publication review requirements.

**Date:** 2026-12-22  
**Target URL:** `https://mstest.bl4ut0.dev/dv2`  
**Status:** Design complete (5-agent multi-provider synthesis) — proposed, not yet implemented.  
**Related experiences:** Classic Web (`/`), Azeroth Experience (`/azerothexperience/`). All three share one data layer, one IndexedDB cache (`marketsync_web_cache_v1`), and one Battle.net OAuth session (`ms_session`).

## Source Handoffs (5-Agent Team)
- **Claude Opus 5.6** (SDK, Security, Sandbox Prototype & Chrome/Edge Benchmarks): [claude-opus-dv2-sdk.md](file:///C:/Dev%20Projects/agent-memory/handoffs/marketsync-dv2-design/claude-opus-dv2-sdk.md)
- **Codex / GPT-6.3 Astra** (D1/R2 Storage, REST API, Budget & Rollout): [codex-dv2-architecture.md](file:///C:/Dev%20Projects/agent-memory/handoffs/marketsync-dv2-design/codex-dv2-architecture.md)
- **Antigravity — Data API Architect**: [api-data-architect.md](file:///C:/Dev%20Projects/agent-memory/handoffs/marketsync-dv2-design/api-data-architect.md)
- **Antigravity — Sandbox UI Architect**: [sandbox-ui-architect.md](file:///C:/Dev%20Projects/agent-memory/handoffs/marketsync-dv2-design/sandbox-ui-architect.md)
- **Antigravity — Shell Routing Architect**: [shell-routing-architect.md](file:///C:/Dev%20Projects/agent-memory/handoffs/marketsync-dv2-design/shell-routing-architect.md)

---

## 1. Key Reconciled Design Decisions

| Decision | Options Compared | Recommended Direction | Why |
| --- | --- | --- | --- |
| **`/dv2` Routing** | (A) 4th Vite HTML entry (`dv2/index.html`) + `run_worker_first` rewrite (Codex) vs. (B) **Lazy-loaded React route inside `client/index.html`** (Shell Architect) | **Option B (single-entry lazy route)** for Phase 1–2 | Zero `wrangler.jsonc` / `worker.cf.ts` changes needed for SPA fallback; preserves **warm in-memory `snapshotWorker` LRU cache** when toggling `/` ↔ `/dv2`; zero bundle cost on `/` via `React.lazy`; zero extra Worker invocations for static `/dv2/*` loads. *(Only split into a 4th HTML entry if DV2 ever needs distinct HTTP response headers like a tighter `frame-src` CSP exclusively on `/dv2` — note: Claude Opus verified `frame-src` is required on the `/dv2` host document to block navigation-based data leaks from sandboxed iframes, so when Phase 2 enables iframe widgets, add a `run_worker_first` header rule for `/dv2` and `/dv2/*`.)* |
| **Custom Code Execution** | (A) Pure JS **Transform** returning structured JSON (host renders UI) vs. (B) **QuickJS WASM in a terminable Web Worker** (Codex) vs. (C) **Null-origin `<iframe>`** HTML/CSS/JS widgets (Opus / Sandbox Architect) | **Tiered launch:**<br>1. **Phase 1:** Declarative Layout JSON (zero code)<br>2. **Phase 2:** **Transform Modules** (pure JS returning structured table/KPI/chart JSON, rendered natively by host; QuickJS WASM or strictly fenced Worker/iframe with timeout kill-switch)<br>3. **Phase 3 (gated/off by default):** Full HTML/CSS/JS **Widgets** inside `sandbox="allow-scripts"` null-origin iframe + strict host `frame-src` CSP | Transforms give automatic **theme matching**, **~390px phone parity**, **zero phishing forms**, **hard execution kill-switch**, and benchmarked **197–346 ms** on 16,395 live rows. Full HTML widgets carry phishing/WebRTC/mobile risks and should stay behind an explicit opt-in flag after review. |
| **Internal Data Recovery API** | Edge query proxy vs. **Browser-hosted `marketsync.sdk.v1`** wrapping existing `snapshotWorker` + `/api/datasets/*` + `/api/v1/*` | **Browser-hosted SDK** (zero heavy Worker compute) | Keeps Cloudflare Worker CPU `< 2 ms` per request by streaming gzipped R2 files straight through with `encodeBody: 'manual'` and running parsing, buyout/bid-only filtering, craft math, and analytics in the shared IndexedDB-backed `snapshotWorker`. |
| **Buyout vs. Bid-Only Contract** | `0` sentinel vs. **`null` for missing price** | **Strict separation, `null` when absent** | Prevents `0c` from sorting as cheapest. Pre-`2026-12-19 19:00 UTC` captures are flagged as `bidSeparated: false` so modules know older snapshots mixed bid and buyout. |
| **D1 & R2 Storage** | Inline code in D1 vs. **D1 supertype metadata + immutable versioned R2 bundles** | **`0006_dv2.sql` + private `dv2/` prefix in `DATA_BUCKET`** | Keeps D1 rows tiny (~0.2–8 KiB), protects D1 write budgets, pins dashboards to immutable `{ moduleId, version, sha256 }` tuples, and enables instant version takedowns. |
| **Hosting Budget** | Free vs. Workers Paid | **≤ $2/mo incremental** inside existing **$10–15/mo budget** | 10k layouts avg 3 KiB = ~30 MiB D1; 13.5k R2 PUTs/mo + ≤1.5 GiB/mo new bundles fits easily on Workers Paid ($5/mo base) + R2 free/paid tiers. |

---

## 2. Live Bugs & Risks Found During Audit (Fix Before DV2 Phase 1)

1. **Bug — `sumMarketRows()` in `client/src/lib/auctionRows.ts:85-94`**: When a grouped item has a bid-only variant (`minPrice: 0`), `Math.min(Infinity, 0)` sets the grouped `minPrice` to `0` (sorting as cheapest) and drops `bidMinPrice`, `bidMaxPrice`, `bidQty`, `bidListings`. **Fix this first.**
2. **Gap — `GET_CRAFT_QUOTES` / `GET_ITEM_MARKETS` / `GET_ITEM_HISTORY` fallback** (`client/src/workers/snapshotWorker.ts:865, 988-991, 1102`): Skip bid-only-only items (`minPrice <= 0`). Fine for buyout-only calculations, but the SDK should distinguish "not listed for buyout" (`minPrice: null`) from "has bid-only listings".
3. **Security — Weak origin check on existing `/api/*` write routes**: Flagged by Claude Opus — existing write endpoints should strictly validate same `Origin` (not trusting sibling `*.bl4ut0.dev` subdomains) before adding `/api/dv2/*` mutations.
4. **Security — Sandbox navigation exfiltration**: Verified by Claude Opus in headless Chrome & Edge 159 — a `sandbox="allow-scripts"` iframe can exfiltrate data via navigation **unless the host `/dv2` response sets `frame-src` CSP**. Always set `frame-src` on `/dv2` and `connect-src 'none'` inside sandboxed frames.
5. **Gap — Long-range history weight**: Hourly history shards hold ≤36 points; a 30-day item chart downloads ~50 MB of captures until per-item daily summary files exist (or the browser filters daily/weekly R2 summary files).
6. **Memory doc correction**: `marketsync-r2-migration-plan.md` stated the site proxy does not allow summaries yet — `server/src/proxy.ts:25` already matches `datasets/.../*.json`, though tighter cache TTL differentiation (mutable `index.json` vs immutable dated captures/summaries) is still recommended.

---

## 3. Unified Storage & API Summary

### Next D1 Migration: `0006_dv2.sql`
Following existing `0001_initial`–`0005_api_keys` (all user-owned tables FK to `users(id) ON DELETE CASCADE`; `admin_users` joins via `users.bnet_id`):
- `dv2_resources` (supertype: `id`, `kind`, `owner_id`, `title`, `visibility`, `status`, `rev`, `fork_of`, `fork_version`, `thumb_key`, timestamps)
- `dv2_dashboards` (`id`, `schema_version`, `layout_json` ≤8 KiB XOR `layout_key`, `sha256`)
- `dv2_modules` (`id`, `latest_version`, `description`)
- `dv2_module_versions` (`module_id`, `version`, `runtime`, `manifest_json` ≤2 KiB, `object_key`, `sha256`, `bytes`, `blocked`, `created_at`)
- `dv2_stars`, `dv2_shares` (hashed token + expiry + revocation), `dv2_reports` (mirrors `chat_reports`)

### Private R2 Prefix (`DATA_BUCKET`: `dv2/`)
- `dv2/modules/<id>/<version>-<sha256>.js` (immutable, served via authorized `/api/dv2/*` after ACL check)
- `dv2/layouts/<id>/<rev>-<sha256>.json` (only layouts >8 KiB)
- `dv2/thumbs/<id>/<sha256>.webp` (static WebP ≤96 KiB, ≤640×360)

### Shared Rate Limits (New Wrangler Namespaces)
- `RL_DV2_READ`: 120/min/IP · `RL_DV2_WRITE`: 20/min/user · `RL_DV2_UPLOAD`: 5/min/user · `RL_DV2_SENSITIVE`: 5/min/IP+user
- Keep `RL_PUBLIC` (30/60s) and `RL_KEYED` (600/60s) dedicated to `/api/v1/*`.

---

## 4. Phased Delivery Plan (~25–38 Engineer-Days)

1. **Phase 0 — Quick Pre-Reqs (0.5–1 day):** Fix `sumMarketRows()` bid-only bug; tighten same-origin check on `/api/*` mutations.
2. **Phase 1 — `/dv2` Shell, Declarative Dashboards & Recovery SDK (5–8 days):** Lazy-loaded `/dv2` route, `/dv2` prefix in `deepLink.ts`, 3-way switcher (`/` ↔ `/dv2` ↔ `/azerothexperience/`), single-column ~390px phone parity + 15-locale i18n keys, local declarative layout editor backed by shared `snapshotWorker` / `marketsync_web_cache_v1`.
3. **Phase 2 — Battle.net Profile Save, Transform Sandbox & Unlisted Sharing (12–18 days):** Apply `0006_dv2.sql`, owner CRUD + ETag concurrency, immutable version pins, transform sandbox (with `frame-src` CSP / terminable Worker watchdog), unlisted share links with revocation, safe mode (`/dv2?safe=1`).
4. **Phase 3 — Community Gallery, Forks & Moderation (8–12 days):** Public gallery, stars, forks, reporting/takedown via `admin_users`, optional flag-gated HTML widgets once review workflow is ready.

---

## 5. Locked Decisions (User Approved 2026-12-22)
1. **Data retrieval (not dashboard recovery):** Reuse the existing browser-hosted `snapshotWorker` + `/api/datasets/*` + `/api/v1/*` API layer.
2. **Moderation:** Reuse the existing **Super Admin / Admin** hierarchy from Azeroth Experience (`admin_users`: `owner` / `admin` keyed on `bnet_id`) for moderating DV2 modules and reports.
3. **Runtime / performance priority:** Optimize for **best performance and least system overhead** — ship **Declarative Layout JSON + pure JS Transform Modules** (host-rendered for automatic theme + ~390px phone parity, hard watchdog kill-switch). Keep full HTML/CSS/JS widgets disabled unless explicitly enabled later.
4. **Same-origin `/dv2` path:** Keep DV2 under `/dv2` on the same origin (no separate domain/subdomain). When DV2 becomes primary it migrates cleanly over `/`. Enforce `frame-src` + `sandbox="allow-scripts"` (no `allow-same-origin`) + `connect-src 'none'` on sandboxed execution.
5. **Retention & cold storage:** Keep current R2 retention tiers (hourly 90d / daily 180d / weekly forever). Anything older is planned to offload to **Google Drive or local NAS** (separate follow-up).
6. **Visual direction:** If the modular DV2 design works better, it replaces the November layout proposal and becomes the primary MarketSync site.
