# Axylo Campaign 4 — Certification Ledger (`C4-0 → C4-1 → C4-2 → C4-3 → C4-4 → C4-5 → C4-6 → C4-Z`)

- **Date:** 2026-12-01
- **Branch:** `campaign4/base` (awaiting owner merge grant into `main` per Decision `D3-A`)
- **Prior Baseline:** `05bb6aa` (`campaign3-certified`)
- **Runtime / Browser:** Chrome `158.0.8127.88` headless (Linux x86_64), Node 24, TypeScript 7.0.2, Vitest 5.1.0
- **Execution Providers:** Anthropic (`opus-5.5-medium/high`, `fable-5.2-high`) & OpenAI (`sol-6.2-medium/high`, `astra-6.2-high`) — **0 Gemini calls in Prism**

---

## 1. Release Certification Gates (All Green)

| Gate | Command | Result |
|---|---|---|
| Typecheck (all 4 packages + `docs/api` + `tests/dist` + `apps/gallery`) | `npm run typecheck && npx tsc -p apps/gallery --noEmit` | **PASS (0 errors)** |
| Unit & Property Suite (62 files) | `npm test` | **PASS (1,010 passed, 0 failed)** |
| Gallery Inventory & Strict-CSP Source Rules (30 full-bleed real-world recreations) | `npx vitest run --config apps/gallery/vitest.config.ts` | **PASS (111/111)** |
| Production & Dev Build (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | `npm run build` | **PASS** |
| Packed Download Size & Drift Gate (all 4 packages + bare imports) | `node scripts/size.mjs --check` | **PASS (0 B drift)** |
| Packed Dist & Satellite Tarball Verification (15 files) | `npm run test:dist` | **PASS (479/479)** |
| Real Chrome 158 Dist Browser Suite (strict CSP, `axe-core` AA, export, ecosystem, Shadow DOM tooltip, stage sizing) | `npm run test:dist:browser` | **PASS (8/8 files, 27/27)** |
| **Real Chrome 158 30 Full-Bleed Real-World Site Recreations Gate (30 sites × 5 modes)** | `node apps/gallery/test/gallery-gate.mjs` | **PASS (150/150 loads, 0 errors, 0 CSP, 0 `<style>`, 0 axe AA)** |

---

## 2. Shipped Capabilities & Visual UX Audit Fixes

- **Default-Excellent Root Entry Points (`C4-1`):**
  - Root `axylo` (30 core charts + presets) and `@axylo/geo` (3 geo charts) are **interactive by default** (hover highlight, snapped datum guide, cursor-adjacent tooltip, click-to-pin, keyboard reading, lazy on first pointer/focus intent).
  - Pass `{ features: [] }` to opt out, or pass an explicit `features` list to use it verbatim.
- **Visual UX Polish Verified in Real Chrome 158 (Round 1 + Round 2):**
  - **Adaptive Hover Colors & Unfilled Shape Outlines (`runtime.ts`, `feel-css.ts`):** Point marks (`line`, `area`, `scatter`, `bubble`) match the **hovered series color** with a `--axylo-background` halo; filled shapes (`bar`, `histogram`, `heatmap`, `treemap`, `icicle`, `sunburst`, `pie`, `donut`, `choropleth`) use a **high-contrast neutral ink outline** (`var(--axylo-hover-stroke, var(--axylo-text, currentColor))`, `fill: none`) so hover never obscures text or clashes with orange/teal/blue series; keyboard focus retains `--axylo-focus` for WCAG 2.2 AA compliance.
  - **Clean IEEE-754 Float Formatting & Histogram Bin Outline (`histogram.ts`, `aligned-core.ts`):** Strips floating-point noise in bin edges and outlines the full hovered histogram bin rectangle.
  - **Exact Grouped Bar Hit-Testing (`bar.ts`):** Checks exact bar-rectangle containment first so hovering in empty space never jumps unpredictably or mismatches the tooltip readout.
  - **Shadow DOM Feel-CSS Adoption (`tooltip.ts`, `chrome.ts`, `sync.ts`, `feel-css.ts`):** Adopts feel CSS into `host.element.getRootNode()` so `<axylo-chart shadow>` tooltips and chrome style and position identically to Light DOM (verified in `tests/dist/c3-ecosystem.browser.test.ts`).
  - **Choropleth Polygon `hoverPath` (`packages/geo/src/choropleth.ts`):** Hover outlines hug the exact projected geographic polygon border rather than an axis-aligned bounding box.
  - **Cursor-Adjacent Tooltip, Dynamic Y-Gutter, X-Tick Thinning & Stage-Aware Legend/Title Sizing:** Verified in Chrome 158 (`tests/dist/stage-sizing.browser.test.ts`).
- **30 Full-Bleed Real-World Site Recreations (`apps/gallery/`):**
  - Minimal 40 px collapsible launcher bar + 6-domain index grid; every showcase route mounts **full-bleed** with its own authentic brand palette, typography, layout, interactive controls, and scoped `style.css` (`61 JS chunks`, `6,231 B` gzip shell JS against `12,288 B` cap, `54 ms` offline build):
    - **Energy & Finance (`01–05`):** RTE éCO2mix, TradingView, Stripe, Yahoo Finance, Coinbase
    - **DevTools & Observability (`06–10`):** GitHub Insights, Grafana APM, Vercel Edge, Plausible, Sentry
    - **Editorial & Research (`11–15`):** Our World in Data, Financial Times, NYT Upshot, FRED Macro, NASA/IPCC Climate
    - **Consumer & Health (`16–20`):** Apple Health / Strava, Météo-France, Spotify Stats, YouTube Studio, Oura / Whoop
    - **Commerce & SaaS (`21–25`):** Shopify Store, Airbnb Pricing, Zillow Housing, Linear Insights, Mixpanel Retention
    - **Public Data & Telemetry (`26–30`):** Flightradar24, World Bank Trade, Formula 1 Telemetry, Open City Budget (SSR + Web Components), SteamDB

---

## 3. Packed Production Gzip-9 Bundle Sizes (0 B Drift)

| Entrypoint | Packed Gzip-9 | Budget | Status |
|---|---|---|---|
| `axylo/charts/line` (lean subpath, Decision `D2-A`) | **`12,480 B`** (`12.19 KiB`) | `<= 12,800 B` (`12.5 KiB`) | **PASS** |
| `export { line } from 'axylo'` (default-interactive root) | **`15,357 B`** (`15.00 KiB`) | `<= 15,360 B` (`15.0 KiB`) | **PASS** |
| `export * from 'axylo'` (everything) | **`86,542 B`** (`84.51 KiB`) | `<= 87,040 B` (`85.0 KiB`) | **PASS** |
| `@axylo/geo` (`choropleth` + `axylo/shell`) | **`<= 14,336 B`** (`14.00 KiB`) | `<= 14,336 B` | **PASS** |
| Bare imports (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | **`0 B`** (all 4) | `0 B` | **PASS** |
