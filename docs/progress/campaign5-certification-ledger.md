# Axylo Campaign 5 — UI/UX Excellence × Modern Web Guidance Certification Ledger

- **Date:** 2026-12-01
- **Branch:** `campaign4/base` (awaiting owner merge grant into `main` per Decision `D3-A`)
- **Prior Baseline:** `3f18fe1` (Campaign 4 + 30 full-bleed real-world site recreations)
- **Runtime / Browser:** Chrome `158.0.8127.88` headless (Linux x86_64), Node 24, TypeScript 7.0.2, Vitest 5.1.0
- **Execution Providers:** Prism v7.0 (`PRISM_EXCLUDE_PROVIDERS=google`, Anthropic `opus-5.5-medium/high` + OpenAI `sol-6.2-high`) — **0 Google/Gemini calls**

---

## 1. Release Certification Gates (All Green)

| Gate | Command | Result |
|---|---|---|
| Typecheck (all 4 packages + `docs/api` + `tests/dist` + `apps/gallery`) | `npm run typecheck && npx tsc -p apps/gallery --noEmit` | **PASS (0 errors)** |
| Unit & Property Suite (68 files) | `npm test` | **PASS (1,052 passed, 0 failed)** |
| Packed Download Size & Drift Gate (all 4 packages + bare imports) | `node scripts/size.mjs --check` | **PASS (0 B drift)** |
| Packed Dist & Satellite Tarball Verification (15 files) | `npm run test:dist` | **PASS (479/479)** |
| Real Chrome 158 Dist Browser Suite (strict CSP, **Trusted Types**, **SVG Text Legibility**, `axe-core` AA, Shadow DOM, export, stage sizing) | `npm run test:dist:browser` | **PASS (9/9 files, 33/33)** |
| Gallery Inventory & Strict-CSP Source Rules (30 full-bleed real-world recreations) | `npx vitest run --config apps/gallery/vitest.config.ts` | **PASS (111/111)** |
| **Real Chrome 158 30 Full-Bleed Real-World Site Recreations Gate (30 sites × 5 modes + active-hover UX assertions)** | `node apps/gallery/test/gallery-gate.mjs` | **PASS (150/150 loads, 0 errors, 0 CSP, 0 `<style>`, 0 axe AA, 0 active-hover contrast/clipping/crosshair/epoch/repeating-float defects)** |

---

## 2. Shipped Campaign 5 Capabilities (Benchmark UX × MWG 1.0.3)

- **Structured Multi-Series Tooltip & Default `x`-Column Scrubbing (`features/tooltip.ts`, `theme/feel-css.ts`, `charts/{cartesian-core,line,area,bar}.ts`):**
  - Private structural `describe` lookup extension on `line`, `area`, and `bar` (zero `contracts.ts` v2 break).
  - Reused 3-column DOM grid (bold header + 8 px inline-SVG swatch + series name + right-aligned `tabular-nums` value, up to 8 visible rows + `"+N more"`, strict CSP & Trusted Types safe).
  - Translucent glass surface (`96%` `color-mix()` + `backdrop-filter: blur(8px)` with solid light/dark fallback, `10 px` radius, dual-layer soft shadow) and `100 ms cubic-bezier(.16, 1, .3, 1)` glide on small same-side moves (`<= 24 px`; instant on flips, resize, Escape, dense/streaming, and `prefers-reduced-motion: reduce`).
  - Snapped vertical hairline guide + per-series hovered dots with translucent `22%` series-matched halos on multi-series column scrubbing.
- **Tactile Hover, Series Dimming & Pill Legends (`features/chrome.ts`, `theme/feel-css.ts`, `export.ts`):**
  - Filled shapes (`bar`, `histogram`, `heatmap`, `treemap`, `icicle`, `pie`, `donut`, `choropleth`) use subtle brightness/saturation lift + crisp `1 px` edge instead of harsh 2 px black outlines; keyboard focus keeps its 2 px `--axylo-focus` ring.
  - Clean pill legend buttons (`appearance: none`, `140 ms` fade, strikethrough when hidden) wired to CSS-only `data-axylo-emphasis` series dimming on hover/focus (`export.ts` strips transient emphasis on export while preserving legend visibility).
- **Mark Geometry & Smart Formatting (`charts/{area,bar,donut,cartesian-core}.ts`, `format/number.ts`, `export.ts`):**
  - Sparse unstacked areas render with vertical SVG `<linearGradient>` (`24% → 12% → 3%`, mirrored for negatives) + `2 px` round-join top stroke (`export.ts` preserves `stop-color`/`stop-opacity`).
  - Sparse bars round their 2 outward value-end corners (`min(3.5, width/2, length/2)`) while keeping baselines, internal stack edges, and dense envelopes square.
  - Multi-slice pie/donut charts render crisp `1.5 px` background seams; lines use `stroke-linejoin: round`.
  - Axis ticks compact cleanly starting at `10,000` (`10k`, `12.5k`, etc.) while keeping exact values in tooltips and tables.
- **Universal SVG Text Legibility, Contrast & Placement (`Campaign 5.5` — `theme/css.ts`, `polar-core.ts`, `hierarchy-core.ts`, `donut.ts`, `funnel.ts`, `tree.ts`, `heatmap.ts`, `chrome.ts`, `radar.ts`, `polar-bar.ts`, `chord.ts`, `sankey.ts`, `graph.ts`, `parallel.ts`, `bullet.ts`, `slope.ts`, `export.ts`):**
  - Base inherited SVG text color `.axylo .axylo-svg { fill: var(--axylo-text, currentColor); }` + `.axylo-note` `fill` fix + replaced non-existent `--axylo-ink`/`--axylo-ink-muted`/`--axylo-surface` tokens so no SVG `<text>` ever renders invisible black `#000` on dark themes.
  - Reusable `.axylo-text-halo` (`paint-order: stroke fill`, `3.5 px` background halo, forced-colors `Canvas`/`CanvasText` safe, preserved in `export.ts` via `paint-order` allowlist) applied across annotations, `radar`, `polar-bar`, `chord`, `sankey`, `graph`, `parallel`, `slope`, `tree`, and unparseable/variable slice fills.
  - Eliminated hardcoded `fill="white"` on `donut`/`pie`: WCAG luminance ink (`>= 4.5:1`) for known hex fills, theme ink + halo for variable fills, 9-point ring/chord containment check (ellipsize or omit when too narrow — zero white-on-white overflow), plus 8×8 swatches on wide side legends.
  - ViewBox edge clamping & `fitTick` across `chrome.ts` annotations, `funnel`, `radar`, `polar-bar`, `chord`, `sankey`, `graph`, `parallel`, and `bullet` — verified in real Chrome 158 light + dark by `tests/dist/svg-text.browser.test.ts`.
- **Interactive UX Sync, Emphasis Specificity & Active-State Chrome QA (`Campaign 5.6` — `features/{crosshair,tooltip}.ts`, `shell/runtime.ts`, `charts/{aligned-core,cartesian-core,donut,parallel}.ts`, `theme/feel-css.ts`, `apps/gallery/test/gallery-gate.mjs`):**
  - Crosshair automatically skips non-Cartesian charts (`donut`, `pie`, `treemap`, `sunburst`, `icicle`, `radar`, `polarBar`, `gauge`, `sankey`, `chord`, `graph`, `funnel`, `choropleth`, `tree`) and yields whenever `tooltip.ts` draws its snapped multi-series column guide (eliminating duplicate vertical lines).
  - Keyboard arrows (`Left`/`Right` = `x`, `Up`/`Down` = series) resume from the last hovered/clicked/pinned datum and drive the actual structured tooltip + guide + active dots instead of an orphaned focus ring.
  - Fixed CSS specificity bug (`[data-axylo-emphasis]:where(:not([data-axylo-emphasis=""]))`) so active series stay at full opacity `1` while non-active series dim cleanly, and fixed `.axylo-hover:not([d*=A])` so rounded bars never get a harsh 2 px outline.
  - Tooltip background now inherits `--axylo-background` before `--axylo-tip-solid` so light showcases (`11-owid-article`) stay readable even under dark OS `color-scheme`.
  - Wide donut side legends widen to `min(width * 0.44, 220)` with `fitRow` middle-ellipsis fallback so `%` shares never clip at the right SVG edge; 13-digit epoch-ms x values format cleanly as local date/time; fixed 2 additional SVG text overflows (`cartesian-core.ts` x-axis title + `parallel.ts` last-axis ticks) caught immediately by the upgraded active-hover Chrome 158 `gallery-gate.mjs`.
- **Chrome `modern-web-guidance` (MWG 1.0.3) Hygiene & Accessibility:**
  - **T1-a:** Zero forced layout reads on `'render'` / pinned-tooltip paths in `tooltip`, `crosshair`, `zoom`, and `brush`.
  - **T1-b:** Idempotent `lostpointercapture` cleanup in `zoom` & `brush` (interrupted brushes never commit; interrupted pinches never leak pointers).
  - **T1-c & T2-C:** `replaceChildren()` on Axylo-owned chrome containers + single-pass batched `"Show all"` in `chrome.ts`.
  - **T2-A:** `require-trusted-types-for 'script'` enforcement tests across all 4 loaders in Chrome 158 (`0` violations).
  - **T2-B:** Accessible `aria-label` on focused `<svg role="application">`, document-level `Escape` dismissal for hover-only tooltips (WCAG 1.4.13), `<th scope="row">` table row headers, and live-region hygiene (synced peer muting + `"Page X of Y"` announcements).

---

## 3. Packed Production Gzip-9 Bundle Sizes (0 B Drift, Owner-Approved Caps)

| Entrypoint | Packed Gzip-9 | Budget | Status |
|---|---|---|---|
| `export { line } from 'axylo'` (default-interactive root) | **`17,160 B`** (`16.76 KiB`) | `<= 17,920 B` (`17.5 KiB`) | **PASS** |
| `axylo/charts/line` (lean subpath) | **`12,804 B`** (`12.50 KiB`) | `<= 13,312 B` (`13.0 KiB`) | **PASS** |
| `axylo/features/tooltip` | **`4,084 B`** (`3.99 KiB`) | `<= 4,096 B` (`4.0 KiB`) | **PASS** |
| `axylo/features/interactive` | **`4,961 B`** (`4.84 KiB`) | `<= 5,120 B` (`5.0 KiB`) | **PASS** |
| `axylo/features/chrome` | **`4,113 B`** (`4.02 KiB`) | `<= 4,352 B` (`4.25 KiB`) | **PASS** |
| `export * from 'axylo'` (everything) | **`90,373 B`** (`88.25 KiB`) | `<= 92,160 B` (`90.0 KiB`) | **PASS** |
| `@axylo/geo` (`choropleth` + `axylo/shell`) | **`14,433 B`** (`14.09 KiB`) | `<= 14,848 B` (`14.5 KiB`) | **PASS** |
| Bare imports (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | **`0 B`** (all 4) | `0 B` | **PASS** |
