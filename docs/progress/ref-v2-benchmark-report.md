# Axylo Reference Benchmark Suite v2 — Multi-Profile Report

**Spec Version:** `axylo-ref/run` v2 (`bench/ref/`)  
**Target Revision:** `c96af8a` (`feat/animate` — Campaign 5 UX Polish + `axylo/features/animate`)  
**Host Hardware:** Linux x64, 13th Gen Intel Core i5-13600K (P-cores pinned via `taskset`), NVIDIA GeForce RTX 2060 SUPER (`ANGLE OpenGL ES 3.2`), Chrome `158.0.8127.88`  
**Competitors (Lock-Pinned):** `uPlot 1.6.32`, `Chart.js 4.6.1`, `ECharts 6.1.0` (`CanvasRenderer` + `SVGRenderer`), plus `null` control arm

> **Interactive HTML Reports (Local Artifacts):**
> - Full 4-Profile Matrix (1,680 cases): [ref-v2-head.html](file:///home/canarit/projects/axylo/bench/ref/results/ref-v2-head.html)
> - Perturbation-Verified 100k/1M Line & Interactive Refresh (168 cases, 0 oracle errors): [ref-v2-head-perturb-refresh.html](file:///home/canarit/projects/axylo/bench/ref/results/ref-v2-head-perturb-refresh.html)
> - HiDPI 2× DPR Retina GPU Suite (170 cases, 0 errors): [ref-v2-head-retina.html](file:///home/canarit/projects/axylo/bench/ref/results/ref-v2-head-retina.html)
> - Historical 6-Milestone Progression: [axylo-progression-report.md](file:///home/canarit/projects/axylo/docs/progress/axylo-progression-report.md) ([progression.html](file:///home/canarit/projects/axylo/bench/ref/results/history/session-xu2erY/progression.html))

---

## 1. Methodology & Anti-Bias Guarantees

`bench/ref/` is designed as a permanent, auditable reference harness for comparing chart libraries and tracking future Axylo performance, memory, and bundle-size campaigns:

1. **Three Comparison Tiers:**
   - **Raw** (Ranking): Fastest stripped configuration per library with tree-shaken imports, animations disabled, decimation enabled where supported (`uPlot`, `Chart.js`, `ECharts Canvas`, `ECharts SVG`, `Axylo`, `null`).
   - **Default** (Non-ranking / out-of-box): Each library's default package entry and default options (animations, decimation, tooltips as shipped).
   - **Polished** (Ranking, no uPlot): Feature-matched production dashboard configuration (axes, grid, legend, tooltip, hover, disabled entrance animations) across `Chart.js`, `ECharts Canvas`, `ECharts SVG`, and `Axylo`.
2. **Four Hardware / Rendering Profiles:**
   - `desktop-gpu`: Hardware GPU (`ANGLE OpenGL ES 3.2`, RTX 2060 SUPER), 1× DPR, unthrottled P-core CPU.
   - `retina-gpu`: Hardware GPU, 2× DPR HiDPI backing store (exposes 4× Canvas VRAM scaling vs SVG).
   - `cpu-throttled`: Hardware GPU, 4× CDP CPU throttling (budget laptop / mobile simulation).
   - `software-cpu`: Forced SwiftShader software rasterizer (`2d_canvas=disabled_software`, `rasterization=disabled_software`, `gpu_compositing=disabled_software`).
3. **Unquantized Chrome DevTools Trace + Visual Oracle + Real OS Memory:**
   - Exclusive main-thread CPU (`mainThreadCpuMs`) and off-main/GPU/compositor CPU (`offMainCpuMs`) extracted directly from Chrome traces (not 16.6 ms rAF-quantized wall time).
   - Data-perturbation screenshot oracle verifies every arm actually renders distinct visual output when input data changes.
   - Real Linux `/proc/<pid>/smaps_rollup` PSS, V8 live JS heap (`jsHeapRetainedBytes`), Canvas GPU backing store (`canvasBackingBytes`), DOM nodes, event listeners, and 100-cycle mount/destroy leak slope (`leakSlopeBytesPerCycle`, with paired `null` control).
   - Deterministic `esbuild` bundles measured in **Gzip-9**, **Brotli-11**, and **cold V8 compile + evaluate CPU ms**.

---

## 2. Bundle Size & Cold V8 Startup

| Tier / Workload | Axylo (Gzip / Brotli · V8) | uPlot | Chart.js | ECharts Canvas | ECharts SVG |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Raw `line`** | **14.8 KB / 13.3 KB** · **1.52 ms** | 23.3 / 20.9 KB · 10.74 ms | 48.6 / 42.7 KB · 5.83 ms | 161.8 / 138.2 KB · 22.80 ms | 165.5 / 141.2 KB · 21.06 ms |
| **Default `line`** | **19.4 KB / 17.5 KB** · **1.77 ms** | 23.3 / 20.9 KB · 10.91 ms | 69.3 / 59.9 KB · 8.67 ms | 374.2 / 304.8 KB · 47.80 ms | — |
| **Polished `line`** | **21.3 KB / 19.2 KB** · **2.76 ms** | — | 55.3 / 48.5 KB · 9.47 ms | 175.6 / 149.6 KB · 23.86 ms | 179.1 / 152.4 KB · 22.87 ms |
| **Raw `bar`** | **15.8 KB / 14.3 KB** · **1.73 ms** | — | 46.4 / 40.7 KB · 6.24 ms | 159.9 / 136.4 KB · 21.35 ms | 163.5 / 139.5 KB · 22.12 ms |
| **Polished `bar`** | **22.3 KB / 20.1 KB** · **3.02 ms** | — | 54.5 / 47.7 KB · 7.00 ms | 173.6 / 147.7 KB · 24.71 ms | 177.1 / 150.7 KB · 24.11 ms |
| **Raw `donut`** | **12.4 KB / 11.2 KB** · **1.81 ms** | — | 46.1 / 40.6 KB · 5.62 ms | 122.0 / 104.5 KB · 18.74 ms | 125.7 / 107.6 KB · 18.37 ms |
| **Polished `donut`** | **18.9 KB / 17.0 KB** · **2.50 ms** | — | 54.3 / 47.5 KB · 7.37 ms | 152.8 / 130.5 KB · 20.93 ms | 156.4 / 133.4 KB · 20.14 ms |
| **Raw `candlestick`** | **14.2 KB / 12.8 KB** · **2.08 ms** | — | — | 153.6 / 131.5 KB · 20.93 ms | — |
| **Raw `treemap`** | **14.9 KB / 13.4 KB** · **2.10 ms** | — | — | 127.2 / 109.1 KB · 21.22 ms | — |
| **Raw `sunburst`** | **14.9 KB / 13.5 KB** · **2.14 ms** | — | — | 117.7 / 101.0 KB · 17.17 ms | — |
| **Raw `sankey`** | **12.9 KB / 11.6 KB** · **2.02 ms** | — | — | 127.2 / 108.9 KB · 16.67 ms | — |
| **Package-Wide (All)** | **105.4 KB / 89.8 KB** · **12.72 ms** | 23.3 / 20.9 KB · 12.48 ms | 69.6 / 60.3 KB · 12.67 ms | 377.4 / 307.2 KB · 50.80 ms | — |

- On single-chart imports (`raw line`), Axylo is **1.6× smaller than uPlot**, **3.3× smaller than Chart.js**, and **10.9× smaller than ECharts Canvas**, with **7.1×–15.0× faster cold V8 compile+eval**.
- Package-wide (all 28 chart families + features + `axylo/features/animate`), Axylo is **3.6× smaller than ECharts** and starts up **4.0× faster** in V8.

---

## 3. Desktop GPU Speed (`desktop-gpu` — Main-Thread CPU ms)

### 3A. Raw Tier (Stripped Fastest Mode)

| Workload | Axylo | uPlot | Chart.js | ECharts Canvas | ECharts SVG | Axylo vs Fastest Peer |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `line-3x120` | **1.91 ms** | 2.33 ms | 2.81 ms | 4.90 ms | 4.96 ms | **1.22× faster** (vs uPlot) |
| `line-1x100k` | **3.00 ms** | 4.43 ms | 4.86 ms | 5.04 ms | 5.38 ms | **1.48× faster** (vs uPlot) |
| `line-1x1m` (1M pts) | **7.80 ms** | 10.14 ms | 14.92 ms | 18.79 ms | 18.77 ms | **1.30× faster** (vs uPlot) |
| `area-3x120` | **1.69 ms** | — | 4.24 ms | 4.83 ms | 4.60 ms | **2.51× faster** (vs Chart.js) |
| `bar-3x24` | **2.25 ms** | — | 3.19 ms | 5.53 ms | 4.99 ms | **1.42× faster** (vs Chart.js) |
| `donut-1x8` | **1.16 ms** | — | 2.21 ms | 4.01 ms | 3.58 ms | **1.91× faster** (vs Chart.js) |
| `pie-1x8` | **1.52 ms** | — | 2.01 ms | 4.80 ms | — | **1.32× faster** (vs Chart.js) |
| `scatter-1x10k` | **7.00 ms** | — | 9.84 ms | 10.76 ms | 15.12 ms | **1.41× faster** (vs Chart.js) |
| `bubble-1x1k` | 6.46 ms | — | **4.50 ms** | 15.17 ms | — | 0.70× (vs Chart.js) |
| `radar-3x6` | **2.22 ms** | — | 2.53 ms | 4.27 ms | — | **1.14× faster** (vs Chart.js) |
| `candlestick-200` | **1.63 ms** | — | — | 8.11 ms | — | **4.98× faster** (vs ECharts) |
| `heatmap-24x7` | **1.98 ms** | — | — | 6.68 ms | — | **3.37× faster** (vs ECharts) |
| `treemap-40` | **1.70 ms** | — | — | 5.91 ms | — | **3.48× faster** (vs ECharts) |
| `sunburst-40` | **1.67 ms** | — | — | 4.08 ms | — | **2.44× faster** (vs ECharts) |
| `tree-40` | **1.67 ms** | — | — | 5.54 ms | 5.93 ms | **3.32× faster** (vs ECharts) |
| `sankey-20` | **1.70 ms** | — | — | 3.56 ms | — | **2.09× faster** (vs ECharts) |
| `gauge-1` | **1.58 ms** | — | — | 2.76 ms | — | **1.75× faster** (vs ECharts) |
| `funnel-6` | **1.09 ms** | — | — | 2.83 ms | — | **2.60× faster** (vs ECharts) |
| `graph-40` | **1.65 ms** | — | — | 5.55 ms | — | **3.36× faster** (vs ECharts) |
| `parallel-1000` | **3.21 ms** | — | — | 15.06 ms | — | **4.69× faster** (vs ECharts) |
| `multi-24x-line` | **6.45 ms** | 6.82 ms | 22.99 ms | 29.38 ms | 46.79 ms | **1.06×** (uPlot), **3.56×** (Chart.js) |
| `multi-12x-mixed` | **4.94 ms** | — | 14.54 ms | 23.25 ms | 24.78 ms | **2.94× faster** (vs Chart.js) |
| `multi-8x-niche` | **7.07 ms** | — | — | 24.93 ms | 30.10 ms | **3.53× faster** (vs ECharts) |
| `zoom-1x100k` (60 steps) | **41.59 ms** | 50.65 ms | 93.56 ms | 137.18 ms | 174.21 ms | **1.22×** (uPlot), **3.30×** (ECharts) |
| `hover-1x100k` (200 moves) | 79.80 ms | **69.49 ms** | 84.09 ms | 81.58 ms | 87.87 ms | 0.87× (uPlot), **1.05×** (Chart.js) |
| `hover-3x120-multi` | 93.22 ms | **76.92 ms** | 152.89 ms | 146.15 ms | 102.82 ms | 0.83× (uPlot), **1.64×** (Chart.js) |
| `stream-w600` (120 frames) | 139.78 ms | **105.23 ms** | 323.86 ms | 421.72 ms | 638.13 ms | 0.75× (uPlot), **2.32×** (Chart.js) |
| `resize-12x-mixed` (120 ops) | **484.52 ms** | — | 918.86 ms | 1,489.13 ms | 1,566.44 ms | **1.90× faster** (vs Chart.js) |

### 3B. Polished Tier (Feature-Matched Production UI — No uPlot)

| Workload | Axylo | Chart.js | ECharts Canvas | ECharts SVG | Axylo vs Fastest Peer |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `line-3x120` | **2.40 ms** | 3.10 ms | 5.72 ms | 5.90 ms | **1.29× faster** |
| `line-1x100k` | **5.13 ms** | 17.85 ms | 17.15 ms | 33.93 ms | **3.34× faster** |
| `line-1x1m` | **19.49 ms** | 118.97 ms | 96.65 ms | 275.91 ms | **4.96× faster** |
| `bar-3x24` | **3.08 ms** | 3.71 ms | 5.83 ms | 7.29 ms | **1.20× faster** |
| `donut-1x8` | **1.50 ms** | 3.21 ms | 4.11 ms | 4.42 ms | **2.14× faster** |
| `scatter-1x10k` | **7.97 ms** | 10.40 ms | 121.18 ms | 107.80 ms | **1.30× faster** |
| `candlestick-200` | **2.11 ms** | — | 6.91 ms | — | **3.27× faster** |
| `heatmap-24x7` | **1.64 ms** | — | 8.69 ms | — | **5.30× faster** |
| `treemap-40` | **1.64 ms** | — | 5.64 ms | — | **3.44× faster** |
| `sunburst-40` | **1.59 ms** | — | 4.93 ms | — | **3.10× faster** |
| `sankey-20` | **1.90 ms** | — | 5.75 ms | — | **3.03× faster** |
| `parallel-1000` | **2.01 ms** | — | 17.36 ms | — | **8.64× faster** |
| `multi-24x-line` | **11.56 ms** | 30.92 ms | 53.83 ms | 45.34 ms | **2.67× faster** |
| `multi-12x-mixed` | **10.51 ms** | 17.47 ms | 29.69 ms | 28.97 ms | **1.66× faster** |
| `multi-8x-niche` | **5.61 ms** | — | 26.09 ms | 27.84 ms | **4.65× faster** |
| `zoom-1x100k` | **41.51 ms** | 541.46 ms | 694.16 ms | 1,460.74 ms | **13.0× faster** |
| `stream-w600` | **153.29 ms** | 289.07 ms | 425.46 ms | 594.31 ms | **1.89× faster** |
| `resize-12x-mixed` | **636.43 ms** | 1,224.00 ms | 1,626.86 ms | 2,012.98 ms | **1.92× faster** |
| `hover-1x100k` | 267.92 ms | **223.75 ms** | 1,009.10 ms | 1,186.97 ms | 0.84× (vs Chart.js), **3.77×** (ECharts) |
| `hover-3x120-multi` | 284.22 ms | **187.46 ms** | 327.25 ms | 355.38 ms | 0.66× (vs Chart.js), **1.15×** (ECharts) |

### 3C. Default Tier Highlights (Out-of-Box, Non-Ranking)

In out-of-the-box Default mode, Chart.js and ECharts run entrance animations and skip decimation by default, causing multi-second stalls or `>30 s` timeouts on dense charts where Axylo stays sub-10 ms with full Frame-1 visibility:
- `default line-1x1m`: **Axylo `8.02 ms`** vs uPlot `10.63 ms`, ECharts Canvas `7,913 ms` (**987×**), Chart.js `8,371 ms` (**1,044×**).
- `default multi-24x-line`: **Axylo `5.95 ms`** vs uPlot `13.61 ms`, Chart.js `264.0 ms`, ECharts Canvas `865.9 ms`.
- `default hover-1x100k` / `zoom-1x100k`: Chart.js times out (`>30 s`) on `hover-1x100k` and ECharts Canvas times out (`>30 s`) on `zoom-1x100k` across all 3 profiles, while Axylo completes in `266.5 ms` and `42.2 ms`.

---

## 4. Cross-Profile Scaling (HiDPI Retina 2×, 4× CPU Throttle, Software CPU)

| Profile & Case | Axylo | uPlot | Chart.js | ECharts Canvas | ECharts SVG |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`retina-gpu` (2× DPR)** `raw multi-24x-line` | **6.05 ms** | 6.56 ms | 23.33 ms | 30.76 ms | 32.97 ms |
| **`retina-gpu` (2× DPR)** `polished multi-24x-line` | **11.06 ms** | — | 28.42 ms | 38.23 ms | 45.66 ms |
| **`retina-gpu` (2× DPR)** `polished zoom-1x100k` | **56.00 ms** | — | 502.75 ms | 673.38 ms | 1,461.65 ms |
| **`retina-gpu` (2× DPR)** `polished resize-12x-mixed` | **491.16 ms** | — | 1,148.46 ms | 1,462.60 ms | 1,961.59 ms |
| **`cpu-throttled` (4×)** `raw multi-24x-line` | **26.4 ms** | 28.8 ms | 106.4 ms | 116.2 ms | 137.2 ms |
| **`cpu-throttled` (4×)** `polished line-1x1m` | **61.3 ms** | — | 601.7 ms | 389.8 ms | 1,099.5 ms |
| **`cpu-throttled` (4×)** `polished zoom-1x100k` | **150.9 ms** | — | 1,944.8 ms | 2,623.4 ms | 5,760.6 ms |
| **`software-cpu` (SwiftShader)** `raw multi-24x-line` | **6.1 ms** | 14.5 ms | 39.8 ms | 40.2 ms | 34.3 ms |
| **`software-cpu` (SwiftShader)** `polished line-1x1m` | **18.6 ms** | — | 136.4 ms | 1,657.8 ms | 243.2 ms |
| **`software-cpu` (SwiftShader)** `polished zoom-1x100k` | **38.6 ms** | — | 1,678.3 ms | 3,998.0 ms | 1,480.3 ms |

---

## 5. Memory, GPU Backing Store & 100-Cycle Leak Slope

| Scenario & Metric | Axylo | uPlot | Chart.js | ECharts Canvas |
| :--- | :---: | :---: | :---: | :---: |
| `desktop-gpu` `raw memory-24x-line` (JS Heap / Canvas / PSS) | **0.55 MB / 0.00 MB / 10.9 MB** | 0.85 MB / 6.41 MB / 8.4 MB | 3.26 MB / 6.41 MB / 15.9 MB | 4.25 MB / 6.41 MB / 17.3 MB |
| `desktop-gpu` `default memory-24x-line` (JS Heap / Canvas / PSS) | **0.65 MB / 0.00 MB / 11.6 MB** | 0.99 MB / 5.58 MB / 10.5 MB | 7.13 MB / 6.41 MB / 28.9 MB | 18.45 MB / 6.41 MB / 46.1 MB |
| `retina-gpu` (2× DPR) `raw memory-24x-line` (JS Heap / Canvas / PSS) | **0.55 MB / 0.00 MB / 10.9 MB** | 0.85 MB / **25.63 MB** / 8.1 MB | 3.26 MB / **25.63 MB** / 15.8 MB | 4.25 MB / **25.63 MB** / 17.6 MB |
| `retina-gpu` (2× DPR) `polished memory-24x-line` (JS Heap / Canvas / PSS) | **0.75 MB / 0.00 MB / 13.9 MB** | — | 3.88 MB / **25.63 MB** / 16.9 MB | 4.87 MB / **25.63 MB** / 19.4 MB |
| `software-cpu` `default memory-24x-line` (JS Heap / PSS) | **0.65 MB / 14.6 MB** | 0.99 MB / 33.6 MB | 7.15 MB / 43.9 MB | 18.45 MB / 59.0 MB |
| `desktop-gpu` `raw leak-100x-line-3x120` (Slope) | **623 B/cycle** | 1,217 B/cycle | 982 B/cycle | 1,668 B/cycle |
| `desktop-gpu` `polished leak-100x-line-3x120` (Slope) | 1,103 B/cycle | — | **859 B/cycle** | 2,358 B/cycle |

- On **2× DPR Retina**, every Canvas library allocates **`25.63 MB`** of Canvas pixel backing storage for a 24-chart dashboard (`4×` its 1× DPR footprint), whereas Axylo stays at **`0.00 MB`** Canvas backing storage and `0.55–0.75 MB` live JS heap.
- Under software rendering (`software-cpu`), Axylo consumes **`14.6 MB` Linux PSS** — **2.3×–4.0× less real OS memory** than uPlot (`33.6 MB`), Chart.js (`43.9 MB`), and ECharts (`59.0 MB`).

---

## 6. Honest Future Optimization Targets (Next Perf Campaign)

This reference suite explicitly highlights the exact areas where Axylo can still improve:

1. **Polished Hover Dispatch (`hover-1x100k`, `hover-3x120-multi`):** Chart.js leads Polished hover (`223.8 ms` / `187.5 ms` vs Axylo `267.9 ms` / `284.2 ms`), while Axylo leads ECharts Canvas (`1,009 ms` / `327 ms`) and ECharts SVG (`1,187 ms` / `355 ms`). Reducing per-mousemove DOM/tooltip layout churn in `axylo/features/interactive` can take #1 here too.
2. **Polished 1M-Point Mount Regression (`efb6822 → HEAD`):** Historical progression caught a `+11.5 ms` increase on `polished line-1x1m` (`6.89 ms → 18.43 ms`) and `+4.2 ms` on `polished scatter-1x10k` (`3.24 ms → 7.45 ms`) during Campaign 5 UX polish. Reclaiming that brings Polished 1M-point mount back under `8 ms`.
3. **Small Polished Radar / Bubble (`radar-3x6`, `bubble-1x1k`):** Chart.js edges out Axylo by `~0.8–1.3 ms` on `polished radar-3x6` (`2.95 ms` vs `4.22 ms`) and `polished bubble-1x1k` (`5.09 ms` vs `5.92 ms`).
4. **Raw Streaming (`stream-w600`) vs uPlot:** uPlot leads raw 120-frame sliding-window streaming (`105.2 ms` vs Axylo `139.8 ms`), while Axylo beats Chart.js (`323.9 ms`) by `2.3×` and ECharts (`421.7 ms`) by `3.0×`.
5. **Retina Off-Main SVG Rasterization on `zoom-1x100k`:** At 2× DPR, Axylo's main-thread CPU (`56.0 ms`) crushes peers (`503–1,462 ms`), but off-main SVG compositor rasterization (`1,644 ms` across 60 steps) is a strong future target for `will-change` / layer-promotion tuning.
