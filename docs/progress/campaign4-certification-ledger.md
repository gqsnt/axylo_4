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
| Unit & Property Suite (62 files) | `npm test` | **PASS (1,002 passed, 0 failed)** |
| Gallery Inventory & Strict-CSP Source Rules (30 showcases, 76 pages) | `npx vitest run --config apps/gallery/vitest.config.ts` | **PASS (51/51)** |
| Production & Dev Build (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | `npm run build` | **PASS** |
| Packed Download Size & Drift Gate (all 4 packages + bare imports) | `node scripts/size.mjs --check` | **PASS (0 B drift)** |
| Packed Dist & Satellite Tarball Verification (15 files) | `npm run test:dist` | **PASS (479/479)** |
| Real Chrome 158 Dist Browser Suite (strict CSP, `axe-core` AA, export, ecosystem) | `npm run test:dist:browser` | **PASS (25/25)** |
| **Real Chrome 158 30-Showcase Pro Gallery Gate (76 pages × 5 modes)** | `node apps/gallery/test/gallery-gate.mjs` | **PASS (380/380 loads, 0 errors, 0 CSP, 0 `style=`, 0 axe AA)** |

---

## 2. Shipped Capabilities

- **Default-Excellent Root Entry Points (`C4-1`):**
  - Root `axylo` (30 core charts + presets) and `@axylo/geo` (3 geo charts) are now **interactive by default** (hover dot + halo, snapped datum guide, quadrant-docked readout, click-to-pin, keyboard reading, lazy on first pointer/focus intent).
  - Pass `{ features: [] }` to opt out, or pass an explicit `features` list to use it verbatim.
  - `axylo/charts/*`, family barrels, `mount()`, `hydrate()`, `<axylo-chart>`, and `compact()` stay ultra-lean.
- **Zero-`style=` Shared Inspection Pipeline & Base/Feel Stylesheet Split (`C4-2`):**
  - Split `theme/css.ts` (lean base) and `theme/feel-css.ts` (lazy Constructable Stylesheet adopted on first feature install, skipping adoption when a page links `dist/style.css`; `dist/axylo.css` & `style.css` carry both).
  - Eliminated inline `style=` attribute writes across `features/tooltip.ts` (quadrant-docked CSS classes), `features/chrome.ts` (CSS classes + SVG legend swatches), `hierarchy/draw.ts` (SVG presentation attributes), `scatter`/`bubble`/`heatmap` (`data-axylo-dense`), and `cartesian.ts`.
  - Added click-to-pin + `Escape` focus restoration, shared legend visibility mask (`inspection/visibility.ts`) excluding hidden series from hover/keyboard, multi-series readout helper (`inspection/readout.ts`), and `--axylo-grid` paint.
- **33-Chart Family Feel Polish (`C4-3a` & `C4-3b`):**
  - `line`: visible round singleton point marks (`M x-0.5 y L x+0.5 y` with round cap) + shared `xFormat`/`yFormat` across axes, hover, keyboard, and display tables.
  - Structural & Geo families: `data-source`/`data-target` on `sankey`/`chord`, `data-index` on `gauge`, `data-series` on `parallel`/`radar`, paint-order `geoBubble` picking, curve-tracked `geoFlow` focus, `graph.ts` force/norm speed untouched.
- **30 Multi-Page Pro Showcases Gallery (`C4-4a` & `C4-5 β1–β4`):**
  - Complete offline-buildable gallery under `apps/gallery/` (**41 JS chunks**, **4,728 B** gzip shell JS against `12,288 B` cap, **50 ms** build time).
  - **30 distinct domain showcases**, **76 pages total** (1–5 pages per showcase, `>= 2` coordinated charts per page), exercising all **33/33 chart types**, synced filters, zoom/brush/legend/annotations, streaming, compact KPIs, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components` (Light & Shadow DOM), and SVG/CSV/PNG export.
  - Verified across **380 real Chrome 158 loads** (`light`, `dark`, `forced-colors`, `mobile 390×844`, `reduced-motion`) with **0 console/page/CSP errors, 0 `style=` / `<style>`, 0 axe-core WCAG 2.2 AA violations, and real pointer/keyboard probes**.

---

## 3. Packed Production Gzip-9 Bundle Sizes (0 B Drift)

| Entrypoint | Packed Gzip-9 | Budget | Status |
|---|---|---|---|
| `axylo/charts/line` (lean subpath) | **`12,283 B`** (`12.00 KiB`) | `<= 12,288 B` | **PASS** |
| `export { line } from 'axylo'` (default-interactive root) | **`15,070 B`** (`14.72 KiB`) | `<= 15,360 B` | **PASS** |
| `export * from 'axylo'` (everything) | **`85,588 B`** (`83.58 KiB`) | `<= 87,040 B` | **PASS** |
| `axylo/features/interactive` | **`3,272 B`** (`3.20 KiB`) | `<= 3,584 B` | **PASS** |
| `@axylo/geo` (`choropleth` + `axylo/shell`) | **`<= 14,336 B`** (`14.00 KiB`) | `<= 14,336 B` | **PASS** |
| `@axylo/ssr` / `@axylo/ssr/client` / `@axylo/web-components` | **`3.23` / `0.42` / `1.94 KiB`** | `<= 3.5 / 0.8 / 2.0 KiB` | **PASS** |
| Bare imports (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | **`0 B`** (all 4) | `0 B` | **PASS** |
