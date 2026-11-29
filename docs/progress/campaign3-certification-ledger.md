# Axylo Campaign 3 — Certification Ledger (`C3-0 → C3-A → C3-B → C3-C → C3-Z`)

- **Date:** 2026-11-29
- **Branch:** `campaign/c3-ecosystem` (fast-forwarded to `main`, tagged `campaign3-certified`)
- **Prior Baseline:** `c1fba6c` (`campaign2-certified`)
- **Runtime / Browser:** Chrome `158.0.8127.88` headless (Linux x86_64), Node 24, TypeScript 7.0.2, Vitest 5.1.0

---

## 1. Release Certification Gates (All Green)

| Gate | Command | Result |
|---|---|---|
| Typecheck (all 4 packages + `docs/api` + `tests/dist`) | `npm run typecheck` | **PASS (0 errors)** |
| Unit & Property Suite (56 files) | `npm test` | **PASS (945/945)** |
| Production & Dev Build (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | `npm run build` | **PASS** |
| Packed Download Size & Drift Gate (all 4 packages + bare imports) | `node scripts/size.mjs --check` | **PASS (0 B drift)** |
| Packed Dist & Satellite Tarball Verification (14 files) | `npm run test:dist` | **PASS (463/463)** |
| Real Chrome 158 Strict-CSP / Axe-Core WCAG 2.2 AA / Export / Ecosystem (7 files) | `npm run test:dist:browser` | **PASS (25/25)** |

---

## 2. Shipped Capabilities

- **`C3-0` — Hardening, Correctness & SSR Atomic Swap (`74d9db8`):**
  - `shell/runtime.ts`: added non-announcing internal `hover(index)` (visual focus ring + `'hover'` event without `aria-live="polite"` spam or clobbering keyboard `focusIndex`), explicit `hasKeys` on `MountInternals`, `Shift+ArrowLeft/Right` guard in `handleEvent`, `viewFast` summary refresh without detaching `overlayEl`, and atomic `[data-axylo-ssr]` replacement on first paint.
  - `sync.ts`: single domain propagation path (eliminating double-redraw on zoom), hover routed to `peerInner.hover()`, `hasKeys` replaces legacy fallback heuristic.
  - `features/zoom.ts` & `features/brush.ts`: fixed `getBox()` plot-rect offset (`b.left + p.left`, `p.width`), subscribed `zoom` to `'view'`, validated numeric axis geometry in `brush({ mode: 'zoom' })` (`AX199` on non-cartesian drivers), preserved committed streamed columns via internal `features/committed.ts`.
  - `features/chrome.ts`, `charts/compact.ts`, `@axylo/geo`: clipped out-of-range annotations to `geom.plot`, dynamic legend refresh on `'render'` with WCAG 2.2 AA `minHeight: '24px'`, `class="axylo axylo-compact"` + shared `ResizeObserver` with detached-node auto-unobserve, `@axylo/geo` tiny-plot `focusCoords` reset + `forced-colors` fallbacks.
  - Public surface hygiene: moved internal line-stream bridge to `charts/line-bridge.ts`, guarded remaining `report()`/`warn()` messages behind `__DEV__`.
- **`C3-A` — 30/30 Core Driver v2 Parity (`33/33` with `@axylo/geo`) & Lossless Compression (`806997e`):**
  - Implemented full v2 `ChartDriver` parity (`defaultLookupMode`, `geometry`, `focusCoords`, `keyOf`, `resolveKey`) across all 12 remaining cartesian drivers (`area`, `bar` including horizontal `focusCoords`, `histogram`, `scatter`, `cartesian` including log-scale `projectY`/`invertY`, `candlestick`, `heatmap`, `bubble`, `waterfall`, `lollipop`, `dumbbell`, `slope`) and all 14 structural drivers (`donut`, `pie`, `treemap`, `sunburst`, `calendar`, `radar`, `polarBar`, `gauge`, `bullet`, `funnel`, `sankey`, `chord`, `tree`/`dendrogram`/`icicle`, `graph`, `parallel`).
  - Lossless helper deduplication across cartesian & structural drivers (`-12,976 B` minified; `graph.ts` `force()` & `norm()` untouched), shrinking `everything` to **`79.33 KiB`** (`-657 B` smaller than Campaign 2 despite 100% v2 parity!).
- **`C3-B` — `@axylo/ssr` Zero-DOM Server Rendering & Zero-Flash Hydration (`806997e`):**
  - Pure zero-DOM `VirtualDocument` / `VirtualElement` (zero references to `window`/`document`/`HTMLElement`/`SVGElement`, strict XML/HTML/XSS escaping, `0` inline `style=` attributes).
  - `renderToString()` drives **all 33 drivers** (`30` core + `3` `@axylo/geo`) with deterministic `idPrefix` rewriting (including `<clipPath>` / `url(#...)`), optional accessible HTML table (`includeTable`), and `renderCompactToString()`.
  - `@axylo/ssr/client` `hydrate()` wraps `mount()` with zero-flash atomic `[data-axylo-ssr]` replacement and keyboard focus restoration.
- **`C3-C` — `@axylo/web-components` (`<axylo-chart>`) (`806997e`):**
  - SSR-safe import (`0 B` bare import, zero top-level DOM reads), explicit idempotent `registerAxyloChart()`, Light-DOM default + opt-in `shadow` mode via per-realm cached Constructable Stylesheets (`adoptedStyleSheets`, `0` `<style>` tags).
  - Property-driven `driver`/`options`/`features`/`size`/`width`/`height` preserving tree-shaking, microtask-batched reconciliation, reparent-safe `disconnectedCallback`, bubbling + composed `axylo-*` `CustomEvent` forwarding, verified 0 leaks across 200 mount/unmount cycles.
- **`C3-Z` — Multi-Package Release Pipeline & Real Chrome 158 Ecosystem Verification:**
  - Unified `scripts/build.mjs`, `scripts/pack.mjs`, `scripts/size.mjs`, and `npm run typecheck` across all 4 packages (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`).
  - Added `tests/dist/satellites.test.ts` (tarball cleanliness + pure-Node `@axylo/ssr` verification) and `tests/dist/c3-ecosystem.browser.test.ts` (real Chrome 158 strict CSP + `axe-core` WCAG 2.2 AA across `@axylo/geo`, UX/chrome, keyed `sync` v2, `@axylo/ssr` hydration, and `<axylo-chart>` Light & Shadow DOM).

---

## 3. Packed Production Gzip-9 Bundle Sizes (0 B Drift)

| Package / Entrypoint | Packed Gzip-9 | Budget | Status |
|---|---|---|---|
| `axylo` — `everything (export * from 'axylo')` | **`79.33 KiB`** (`81,239 B`) | `<= 80.0 KiB` | **PASS (`-657 B` vs C2)** |
| `axylo` — `line only (export { line } from 'axylo')` | **`11.86 KiB`** (`12,141 B`) | `<= 12.0 KiB` | **PASS** |
| `axylo/charts/line` | **`11.99 KiB`** (`12,275 B`) | `<= 12.0 KiB` | **PASS** |
| `axylo/charts/compact` | **`2.38 KiB`** (`2,436 B`) | `<= 3.0 KiB` | **PASS** |
| `axylo/features/tooltip` | **`1.12 KiB`** (`1,144 B`) | `<= 2.0 KiB` | **PASS** |
| `axylo/features/crosshair` | **`1.28 KiB`** (`1,308 B`) | `<= 2.0 KiB` | **PASS** |
| `axylo/features/zoom` | **`1.91 KiB`** (`1,959 B`) | `<= 2.5 KiB` | **PASS** |
| `axylo/features/brush` | **`2.23 KiB`** (`2,283 B`) | `<= 3.0 KiB` | **PASS** |
| `axylo/features/chrome` | **`3.03 KiB`** (`3,107 B`) | `<= 3.5 KiB` | **PASS** |
| `axylo/sync` / `axylo/export` / `axylo/stats` | **`1.06` / `1.44` / `3.40 KiB`** | `<= 3.5 KiB` | **PASS** |
| `@axylo/geo` (full / `choropleth` standalone) | **`11.21 KiB` / `8.64 KiB`** | `<= 14.0 / 10.0 KiB` | **PASS** |
| `@axylo/ssr` / `@axylo/ssr/client` | **`3.23 KiB` / `0.42 KiB`** | `<= 3.5 / 0.8 KiB` | **PASS** |
| `@axylo/web-components` | **`1.94 KiB`** (`1,988 B`) | `<= 2.0 KiB` | **PASS** |
| Bare imports (`axylo`, `@axylo/geo`, `@axylo/ssr`, `@axylo/web-components`) | **`0 B`** (all 4) | `0 B` | **PASS** |

---

## 4. Real Chrome 158 Performance Guardrail (Sealed Artifact `20261129T175323Z-806997ef-70b62c`)

| Workload | Campaign 2 Certified (`9495803`) | Campaign 3 Guardrail (`806997e`) | Verdict |
|---|---|---|---|
| `P1` (`first 3x120`) | `4.60 ms` (`30` DOM) | **`4.53–4.80 ms`** (`30` DOM, `353.9 KiB` heap) | **PASS (0 regression)** |
| `P2-1M` (`1x1,000,000`) | `11.09 ms` | **`11.24–11.62 ms`** (`30` DOM, `9.1 ms` readyFrame) | **PASS (0 regression)** |
| `zoom-100k` DPR 1 | `0.820 ms/step` (`16.50 ms` p95) | **`0.847–0.852 ms/step`** (`16.50 ms` p95, `0` late) | **PASS (0 regression)** |
| `zoom-100k` DPR 2 (honest) | `1.08 ms/step` (`16.50 ms` p95) | **`1.11–1.12 ms/step`** (`16.45–16.50 ms` p95, `0` late) | **PASS (still beats uPlot `1.21 ms`)** |
| `hover-100k` (`P4`) | `0.566 ms/move` (`16.20 ms` p95, `0` miss) | **`0.554–0.585 ms/move`** (`16.10 ms` p95, `0` miss) | **PASS (still beats uPlot `0.753 ms`)** |
| `P3` (`stream-w600`) | `0.367 ms/upd` (`0` late frames) | **`0.356–0.368 ms/upd`** (`0` late, `0` backlog) | **PASS (0 regression)** |
| `P5` (`page 3x120 x24`) | `10.39 ms` (`567` DOM, `645 KiB` heap) | **`10.39–10.57 ms`** (`567` DOM, `649.6 KiB` heap) | **PASS (0 regression)** |
| `graph-2k` (`2k` / `4k`) | `39.96–41.01 ms` (`596 KiB` heap) | **`39.75–40.09 ms`** (`600.8 KiB` heap, `1100` DOM) | **PASS (0 regression)** |
| `lifecycle` (`1,000` cycles) | `0` nodes, `0` obs, `0` listeners | **`0` nodes, `0` observers, `0` listeners** | **PASS (0 leaks)** |
