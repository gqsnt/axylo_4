# Axylo Campaign 2 — Certification Ledger (`S0 → S1 → P0 → P1 → P2`)

- **Date:** 2026-11-29
- **Certified Commit:** `9495803` (`campaign/next-stage1`, fast-forwarded to `main`, tagged `campaign2-certified`)
- **Prior Baseline:** `4d3d23e` (`vnext-k7-certified`)
- **Runtime / Browser:** Chrome `158.0.8127.88` headless (Linux x86_64), Node, TypeScript 7.0.2, Vitest 5.1.0

---

## 1. Five Director Gates (All Green)

| Gate | Command | Result |
|---|---|---|
| Typecheck (`axylo` + `@axylo/geo` + `docs/api` + `tests/dist`) | `npm run typecheck` | **PASS (0 errors)** |
| Unit & Property Suite (51 files) | `npm test` | **PASS (848/848)** |
| Production & Dev Build (`axylo` + `@axylo/geo`) | `npm run build` | **PASS** |
| Packed Download Size & Drift Gate | `node scripts/size.mjs --check` | **PASS (0 B drift)** |
| Packed Dist Verification (13 files) | `npm run test:dist` | **PASS (459/459)** |
| Chrome Strict-CSP / Axe-Core AA / Export (6 files) | `npm run test:dist:browser` | **PASS (24/24)** |

---

## 2. Shipped Capabilities (Stage 1)

- **S0 — Additive `contracts.ts` v2 (re-frozen) & Hygiene (`04f4e15`):**
  - Additive v2 hooks (`RenderEnv.dpr`, `LookupIndex.hit(x, y, mode?)`, `geometry`, `viewFast`, `focusCoords`, `keyOf`, `resolveKey`, lazy preserved `host.overlay()`, `MountOptions.size`/`focusable`, `'render' | 'view' | 'hover'` events).
  - Shell-owned transient SVG focus ring across drivers; skipped `clientWidth`/`clientHeight` reads on data/focus updates; stripped legacy `format/number.ts` + `format/intl.ts` + `hierarchy/reader.ts` from production hierarchy bundles (`treemap 13.36 → 11.83 KiB`).
  - Made `line` decimation **100% DPR-2 honest** (Spec F5).
- **S1-A — Interactive UX & Composable Chrome (`0 B` unused):**
  - `axylo/features/tooltip` (`1.15 KiB` gz9): `'x' | 'nearest' | 'auto'` mode, rAF coalescing, cached `DOMRect`, zero forced synchronous layouts, `'hover'` event emission.
  - `axylo/features/crosshair` (`1.31 KiB` gz9), `axylo/features/zoom` (universal cartesian via `geometry`/`viewFast`, pointer capture, keyboard `+`/`-`/`0`/Shift+Arrow, 2-finger pinch), `axylo/features/brush` (`2.00 KiB` gz9), `axylo/features/chrome` (`legend`, `title`, exportable `annotations`; `2.80 KiB` gz9).
- **S1-B — Separate Workspace Package `@axylo/geo` (`0 B` impact on core `axylo`):**
  - Flat typed-array TopoJSON + GeoJSON ingestion (`<= 12 B/vertex`, `< 1.5 MiB` for 3,200 counties), shared-arc Visvalingam–Whyatt simplification (zero border cracks), `equalEarth` (default), `albersUsa`, `mercator`, `identity`, CSR uniform-grid + exact ray-casting PIP lookup.
  - 3 drivers: `choropleth` (class-batched compound `<path>`: **9 DOM `<path>` nodes for 3,200 US counties**), `geoBubble`, `geoFlow`; azimuth keyboard navigation, CSV-compatible HTML table, keyed `axylo/sync` v2 support.
- **S1-W — Council Wildcards:**
  - `W1` Keyed Linked Selection & Crossfilter (`axylo/sync` v2, `1.04 KiB` gz9): fixes the `line` ↔ `area`/`bar` ordinal mismatch bug via `keyOf`/`resolveKey`, adds `'hover'`/`'view'` propagation and shared crossfilter selection bus.
  - `W2` Native `compact()` / `sparkline()` (`axylo/charts/compact`, `2.17 KiB` gz9): 2 DOM nodes/chart, 0 tab stops, skips `ResizeObserver` on fixed size, 40-chart KPI dashboard cold mount `0.48 ms`.
  - `W3` Implicit Regular X (`axylo/features/regular-x`, `0.41 KiB` gz9): `O(1)` memory & arithmetic decimation/lookup in `cartesian-core` and `line`.

---

## 3. Real Chrome 158 Certification Matrix (Stage 2 `Pareto-V2`, Artifact `9495803`)

| Workload | K7 Baseline (`4d3d23e`) | Stage-1 P0 (`d06a067`) | Stage-2 Certified (`9495803`) | vs `uPlot` (Direct Chrome 158) | Verdict |
|---|---|---|---|---|---|
| **`P2-1M` (`1x1,000,000` cold)** | `15.94 ms` | `15.60 ms` | **`11.09 ms`** | `19.30 ms` (**`-42.6%` faster**) | **SOTA Leap (-30.4% vs K7)** |
| **`zoom-100k` DPR 2 (honest)** | *(1× CSS px)* | `1.23 ms` | **`1.08 ms`** | `1.21 ms` (**`-10.3%` faster**) | **Beats `uPlot` honestly!** |
| **`zoom-100k` DPR 1** | `1.37 ms` | `0.881 ms` | **`0.820 ms`** | `0.743 ms` (`stepToFrameP95`: `16.50` vs `16.65 ms`) | **-40.1% vs K7** |
| **`hover-100k` (`P4`)** | Unadmitted (`199/200` miss) | Admitted (`0.584 ms`) | **`0.566 ms/move`**, `0` miss, `16.20 ms` p95 | `0.753 ms/move` (**`-24.8%` faster**) | **Admitted & Beats `uPlot`!** |
| **`graph-2k` (`2k` nodes / `4k` edges)** | `89.55 ms` | `83.55 ms` | **`39.96–41.01 ms`** (`596 KiB` heap) | — | **-54.8% vs K7 (2.2× faster!)** |
| **`P3` stream-w600** | `0.509 ms` | `0.375 ms` | **`0.367 ms/upd`** (`0` late frames) | `0.334 ms/upd` | **-27.9% vs K7** |
| **`scatter-10k`** | `19.11 ms` task | `15.35–16.60 ms` | **`15.05–16.36 ms`** (`13.60 ms` readyFrame, `79` DOM) | — | **Lazy sort + 0-string grid** |
| **`P1` (`first 3x120`)** *(guardrail)* | `4.71 ms` | — | **`4.60 ms`** (`30` DOM) | `7.43 ms` (**`-38.0%` faster**) | **Zero regression** |
| **`P5` (`page 3x120 x24`)** *(guardrail)* | `10.5 ms` | — | **`10.39 ms`** (`645 KiB` heap, `567` DOM) | `28.26 ms` (**`-63.2%` faster**, `-38.4%` heap) | **Zero regression** |
| **`lifecycle` leak check (`1,000` cycles)** | `0` nodes/obs/list | — | **`0` nodes, `0` observers, `0` listeners** | — | **PASS (0 leaks)** |
| **3,200-county `@axylo/geo` choropleth** *(Node)* | — | `19.33 ms` | **`6.74 ms`** render, `0.15 ms` PIP build, `0.51 µs`/hover, **9 `<path>` nodes** | — | **2.87× faster than S1** |

---

## 4. Packed Production Gzip-9 Bundle Sizes (`9495803`, 0 B Drift)

| Entrypoint | Packed Gzip-9 | Budget | Status |
|---|---|---|---|
| `line only (export { line } from 'axylo')` | **`11.78 KiB`** (`12,061 B`) | `<= 12.0 KiB` | PASS |
| `everything (export * from 'axylo')` | **`79.98 KiB`** (`81,896 B`) | `<= 80.0 KiB` | PASS |
| `donut` / `pie` / `heatmap` | **`8.70` / `8.64` / `8.42 KiB`** | `<= 10.0 KiB` | PASS |
| `treemap` / `sunburst` | **`11.83` / `11.73 KiB`** | `<= 16.0 KiB` | PASS |
| `scatter` / `bubble` | **`10.88` / `11.73 KiB`** | `<= 14 / 15 KiB` | PASS |
| `compact (axylo/charts/compact)` | **`2.17 KiB`** (`2,222 B`) | `<= 3.0 KiB` | PASS |
| `sync (axylo/sync)` | **`1.04 KiB`** (`1,067 B`) | `<= 3.5 KiB` | PASS |
| `export (axylo/export)` | **`1.43 KiB`** (`1,469 B`) | `<= 3.5 KiB` | PASS |
| `@axylo/geo` `choropleth` (standalone / with shell) | **`8.60 KiB` / `13.87 KiB`** | `<= 14.0 KiB` | PASS |
| `bare import` (`axylo` & `@axylo/geo`) | **`0 B`** | `0 B` | PASS |
