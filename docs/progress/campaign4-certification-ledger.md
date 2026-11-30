# Axylo Campaign 4 — Certification Ledger (`C4-0 → C4-1 → C4-2 → C4-3 → C4-4 → C4-5 → C4-6 → C4-Z`)

- **Date:** 2026-11-30
- **Branch:** `campaign4/base` (awaiting owner merge grant into `main` per Decision `D3-A`)
- **Prior Baseline:** `05bb6aa` (`campaign3-certified`)
- **Runtime / Browser:** Chrome `158.0.8127.88` headless (Linux x86_64), Node 24, TypeScript 7.0.2, Vitest 5.1.0
- **Execution Providers:** Anthropic (`opus-5.5-medium/high`, `fable-5.2-high`) & OpenAI (`sol-6.2-medium/high`, `astra-6.2-high`) — **0 Gemini calls in Prism**

---

## 1. Release Certification Gates (All Green)

| Gate | Command | Result |
|---|---|---|
| Typecheck (all 4 packages + `docs/api` + `tests/dist` + `apps/gallery`) | `npm run typecheck && npx tsc -p apps/gallery --noEmit` | **PASS (0 errors)** |
| Unit & Property Suite (62 files) | `npm test` | **PASS (1,004 passed, 0 failed)** |
| Gallery Inventory & Strict-CSP Source Rules (14 realistic showcases, 25 pages) | `npx vitest run --config apps/gallery/vitest.config.ts` | **PASS (49/49)** |
| Production & Dev Build (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | `npm run build` | **PASS** |
| Packed Download Size & Drift Gate (all 4 packages + bare imports) | `node scripts/size.mjs --check` | **PASS (0 B drift)** |
| Packed Dist & Satellite Tarball Verification (15 files) | `npm run test:dist` | **PASS (479/479)** |
| Real Chrome 158 Dist Browser Suite (strict CSP, `axe-core` AA, export, ecosystem, stage sizing) | `npm run test:dist:browser` | **PASS (8/8 files, 26/26)** |
| **Real Chrome 158 14-Showcase Realistic Gallery Gate (25 pages × 5 modes)** | `node apps/gallery/test/gallery-gate.mjs` | **PASS (125/125 loads, 0 errors, 0 CSP, 0 `<style>`, 0 axe AA)** |

---

## 2. Shipped Capabilities & Visual UX Audit Fixes

- **Default-Excellent Root Entry Points (`C4-1`):**
  - Root `axylo` (30 core charts + presets) and `@axylo/geo` (3 geo charts) are **interactive by default** (hover highlight, snapped datum guide, cursor-adjacent tooltip, click-to-pin, keyboard reading, lazy on first pointer/focus intent).
  - Pass `{ features: [] }` to opt out, or pass an explicit `features` list to use it verbatim.
  - `axylo/charts/*`, family barrels, `mount()`, `hydrate()`, `<axylo-chart>`, and `compact()` stay ultra-lean.
- **Visual UX Polish Verified in Real Chrome 158 (Active Hover & Layout Audit):**
  - **Unfilled Area/Tile Hover Outlines:** Split `.axylo-hover` (`fill: none`, 2 px high-contrast stroke) from `.axylo-hover-dot` (filled dot + halo for point marks) in `shell/runtime.ts` and `theme/feel-css.ts` so hovering `icicle`, `heatmap`, `treemap`, `bar`, `calendar`, `donut`, or `pie` never covers cell/tile text with an opaque fill.
  - **Cursor-Adjacent Tooltip Placement:** Replaced corner-docked tooltips with ~12 px cursor/datum-adjacent positioning that flips cleanly at stage boundaries (`features/tooltip.ts`, strict CSP `style-src 'self'` compliant via CSSOM, retaining click-to-pin and `Escape` dismissal).
  - **Dynamic Axis Gutters & Tick Thinning:** Measured actual Y-tick text width for dynamic left margins (`yLabel` anchored cleanly at `x=12` with zero Y-tick collision) and thinned X-ticks by estimated width (`charts/cartesian-core.ts`, `basic-cartesian.ts`, `bar.ts`, `line.ts`, `candlestick.ts`, `cartesian.ts`, `heatmap.ts`).
  - **Dark-Mode & Cell Contrast:** Axis labels follow theme tokens, heatmap values switch black/white by WCAG luminance, and icicle labels render with a contrast halo.
  - **Stage-Aware Chrome Sizing:** `shell/runtime.ts` now measures and observes `.axylo-stage` alongside the host container so `.axylo-legend` and `.axylo-title-bar` never overlap the SVG in fixed-height containers (covered by `tests/dist/stage-sizing.browser.test.ts`).
- **14 Realistic 4-Tier Local Showcases Gallery (`apps/gallery/`):**
  - Replaced the 30 cookie-cutter showcases with **14 realistic, distinct local showcases (25 pages total)** organized across **4 Customization Tiers**:
    - **Default (2-arg out-of-the-box):** `01-saas-overview`, `02-personal-finance`, `03-web-traffic`
    - **Small Tweak:** `04-quarterly-report`, `05-climate-weather`, `06-conversion-funnel`
    - **Medium:** `07-live-telemetry`, `08-cohort-retention`, `09-trading-desk`
    - **Full Custom:** `10-editorial-story`, `11-regional-sales`, `12-ssr-web-components`, `13-custom-analytics-app`, `14-specialized-reference` (isolating specialized charts so everyday dashboards stay realistic)
  - Light theme by default with Dark & Contrast toggles, 4 distinct layout styles (`dashboard`, `editorial`, `hero-split`, `report`), collapsible "How it's configured (DX)" snippet on every showcase, **22 JS chunks**, **5,320 B** gzip shell JS (cap `12,288 B`), **48 ms** offline build.

---

## 3. Packed Production Gzip-9 Bundle Sizes (0 B Drift)

| Entrypoint | Packed Gzip-9 | Budget | Status |
|---|---|---|---|
| `axylo/charts/line` (lean subpath, Decision `D2-A`) | **`12,402 B`** (`12.11 KiB`) | `<= 12,800 B` (`12.5 KiB`) | **PASS** |
| `export { line } from 'axylo'` (default-interactive root) | **`15,352 B`** (`14.99 KiB`) | `<= 15,360 B` (`15.0 KiB`) | **PASS** |
| `export * from 'axylo'` (everything) | **`86,331 B`** (`84.31 KiB`) | `<= 87,040 B` (`85.0 KiB`) | **PASS** |
| `@axylo/geo` (`choropleth` + `axylo/shell`) | **`<= 14,336 B`** (`14.00 KiB`) | `<= 14,336 B` | **PASS** |
| Bare imports (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | **`0 B`** (all 4) | `0 B` | **PASS** |
