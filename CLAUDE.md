# MarketSyncWeb: agent notes

## Mobile parity (applies to every change)

The main site has two layouts built from the same code:

- **Desktop**: the main render in `client/src/App.tsx`.
- **Phone**: the `if (mobileLayout && !harborAuction)` branch of `client/src/App.tsx`, which renders `client/src/components/MobileApp.tsx` and is styled by `client/src/styles/mobile.css`. `mobileLayout` is true when `(hover: none) and (pointer: coarse)` matches (`mobileLayoutQuery` in App.tsx).

**Rule:** when you change the main website (`client/src/**`, `shared/`, or server behaviour the site displays), make the matching change for the phone layout in the same task, unless the user says otherwise. Work through this list:

1. **New or changed controls.** If you add or change a header, nav, toolbar, filter, account or language control on desktop, check whether the phone layout needs it too. Phone equivalents live in MobileApp.tsx (brand menu, search strip, filter sheet, era/realm sheet, bottom nav). Pass data and handlers in through the mobile branch of App.tsx; do not duplicate logic.
2. **Text.** Use `t()` / `fmt()` keys and add them to every locale file in `client/src/i18n/locales/`. Never hard-code English in MobileApp.tsx or the mobile branch of App.tsx.
3. **Shared components.** These render in both layouts, so check the phone path still shows your change:
   - `ItemDetailModal` (`mobile` prop: its `if (mobile)` sheet reuses the same `body`)
   - `MarketAnalyticsPanel` (`variant="mobile"`), including the Money Makers section
   - `AlertsPanel`, `ShoppingListsPanel`, `CraftProfitPanel`, `MoneyMakersPanel`
4. **Styling.** Phone styles go in `mobile.css`. Check the result at about 390px wide and keep `data-testid` attributes shared by both layouts.
5. **Not covered.** `client/azerothexperience/` is desktop only by decision. The harbor auction mode (`harborAuction`) is a separate page and is not part of this rule.

Before you finish, run the checks below and report in your final message whether the phone layout was updated, or why it was not.

## Checks

- Typecheck client: `node node_modules/typescript/bin/tsc --noEmit -p client/tsconfig.json`
- Client tests: `node node_modules/vitest/vitest.mjs run client`
- On this PC `npx` fails because the path contains spaces and parentheses. Call `node` with the local binaries as above.
- `git` is not on the PowerShell PATH on this PC. The `.git` folder is intact.

## Working tree

The working tree can hold uncommitted changes from other sessions or agents. Do not revert or overwrite changes in files you did not touch. Make targeted edits.

## Mobile parity checkpoint

Last full phone-layout pass: committed `HEAD` 3b04943 (Forever disenchant Beta toggle), 2026-12-06. The pass added the language picker and the Battle.net login/logout to the phone brand menu. Update this line after each parity pass.
