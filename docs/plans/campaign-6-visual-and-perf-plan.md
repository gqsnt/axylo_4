# Axylo Campaign 6 — Unified Visual Craft & Performance Plan (Prism v7.2 Ready)

**Status:** Plan only — **not yet implemented** (ready for Prism v7.2 execution)  
**Baseline Revision:** `ee0bf81` (`main`)  
**Core Sequencing Principle:** **Visual craft & correctness come FIRST (Phase 1)** so the final DOM/SVG geometry, labels, swatches, gauge, and funnel are locked and visually approved before **pure performance, memory, and bundle optimization (Phase 2)** profiles and tunes the exact final output — eliminating rework and guaranteeing zero drift.

**Evidence & Reference Sources:**
- Reference Benchmark v2: [ref-v2-benchmark-report.md](file:///home/canarit/projects/axylo/docs/progress/ref-v2-benchmark-report.md)
- Historical Progression (`76084f5 → c96af8a`): [axylo-progression-report.md](file:///home/canarit/projects/axylo/docs/progress/axylo-progression-report.md)
- Side-by-Side Visual Comparison (288 real Chrome 158 captures): [visual-comparison.html](file:///home/canarit/projects/axylo/bench/ref/results/visual-comparison.html)
- Four Independent Cross-Provider Prism Audits (Anthropic `opus-5.5-high`, OpenAI `sol-6.2-high`, Google `neon-4-medium`):
  - Perf Forensics: `/home/canarit/projects/prism/runs/c6_perf_forensics/opus-5.5-high__c6-plan__20261201T191349Z/report.md`
  - Perf Architecture: `/home/canarit/projects/prism/runs/c6_perf_architect/sol-6.2-high__c6-plan__20261201T191356Z/report.md`
  - Visual Audit (Anthropic): `/home/canarit/projects/prism/runs/c7_visual_craft_plan/opus-5.5-high__c7-plan__20261201T193725Z/report.md`
  - Visual Audit (Google): `/home/canarit/projects/prism/runs/c7_visual_craft_google/neon-4-medium__c7-plan__20261201T193835Z/report.md`

---

## 1. Master Execution DAG (Disjoint Parallel Waves for Prism v7.2)

```mermaid
flowchart TD
  W0["Wave 0 · Director: Fresh scripts/size.mjs Snapshot + Cap Decision"]

  subgraph P1 ["PHASE 1 · Visual Craft, Labels, Legends, Gauge & Funnel (Correctness First)"]
    direction LR
    V1A["Wave 1A · Centered Legend & Chart-True Swatches<br/>(chrome, feel-css, css)"]
    V1B["Wave 1B · Funnel Taper & Leader Labels<br/>(charts/funnel)"]
    V1C["Wave 1C · Pie & Donut Centering + data-series<br/>(charts/donut, pie)"]
    V2A["Wave 2A · Studio Gauge + polar-core Trim<br/>(charts/gauge, polar-core)"]
    V2B["Wave 2B · Line Dash + Calendar/Bullet/Slope Polish<br/>(line, cartesian-core, calendar, bullet, slope)"]
    VGATE["Phase 1 Gate · Gallery QA + Chart Lab #/31 + Visual Comparison Approval"]
    V1A & V1B & V1C --> V2A & V2B --> VGATE
  end

  P0B["Wave 3.0 · Lock Post-Phase-1 Perf Baselines & 97460a5 Attribution"]

  subgraph P2 ["PHASE 2 · Pure Performance, Memory & Bundle Optimization"]
    direction LR
    P3A["Wave 3A · Single-Pass Mount & Legend Handshake<br/>(shell/runtime, services, dom, chrome)"]
    P3B["Wave 3B · Zero-Thrash Hover Fast-Path<br/>(tooltip, crosshair, pointer-frame, interactive)"]
    P3C["Wave 3C · Loop Split encodeLinePath & scanExtent<br/>(cartesian-core hot loops)"]
    P4A["Wave 4A · Rolling Stream Frame Retention<br/>(charts/line, cartesian-core)"]
    P4B["Wave 4B · Scatter Post-3A & Zero-Object Bubble<br/>(charts/scatter, bubble, basic-cartesian)"]
    P4C["Wave 4C · Radar Post-3A Check<br/>(charts/radar — no-op if ≤ 2.95 ms)"]
    P5A["Wave 5A · Retina 2x Off-Main Raster A/B<br/>(line, cartesian-core renderSeriesPaths)"]
    P5B["Wave 5B · Leak Slope & Bundle Hygiene<br/>(shell, features, size claw-back)"]
    P3A & P3B & P3C --> P4A & P4B & P4C
    P4A --> P5A
    P3A & P3B --> P5B
  end

  CERT["Phase 3 · Final Certification (7-run / 3-trace Ref Bench + Progression + Gallery + Size + CSP/WAAPI)"]

  W0 --> V1A & V1B & V1C
  VGATE --> P0B --> P3A & P3B & P3C
  P4B & P4C & P5A & P5B --> CERT
```

**Estimated Total Wall-Clock in Prism v7.2:** **~3.5 to 4.5 hours** (`~1–1.5 h` Phase 1 Visual Craft + `~2.5–3 h` Phase 2 Perf & Final Certification).

---

## 2. Wave 0 — Size Budget Snapshot & Policy (Before Any Edits)

Run a fresh `node scripts/size.mjs` on `ee0bf81` (`bench/size-latest.json` is stale from `cbc316b`). Tightest caps to account for across Phases 1 & 2:
- `features/animate`: `2,046 / 2,048 B` (**2 B headroom** → **0 B change required**; Gauge stays centered at `viewBox center` so `animate.ts` needs zero edits).
- `axylo/polar`: `14,334 / 14,336 B` (**2 B headroom** → Wave 2A reclaims `~300–450 B` in `polar-core.ts` or bumps cap to `14.5 KiB`).
- `features/chrome`: `4,169 / 4,352 B` (**183 B headroom** → Wave 1A targets `+120–160 B`).
- `everything`: `91,235 / 92,160 B` (**925 B headroom** → Phase 1 adds `~700–1,000 B`, Phase 2 Wave 5B claws back bytes via bundle hygiene; or owner approves `everything` `90 → 91.5 KiB` cap if needed).

---

## 3. Phase 1 — Visual Craft, Labels, Legends, Gauge & Funnel (Correctness First)

### Wave 1 (3 Disjoint Parallel Workers)

#### Wave 1A — Unified Centered Legend & Chart-True Swatches
- **Owned files:** `packages/axylo/src/features/chrome.ts`, `packages/axylo/src/theme/feel-css.ts`, `packages/axylo/src/theme/css.ts`, `packages/axylo/test/vnext-s1a-ux-chrome.test.ts`.
- **Changes:**
  1. **Center by default:** Add `justify-content: center; gap: 4px 10px; padding: 6px 4px 2px;` to `.axylo-legend` in `feel-css.ts`. Extend `LegendOptions` with `position?: "top" | "bottom" | "left" | "right"` (default `"bottom"`) and `align?: "center" | "start" | "end"` (default `"center"` for top/bottom, `"start"` for left/right) via CSS-only `data-align` / `data-legend-side` attributes (zero inline `style=`, strict CSP / Trusted Types safe).
  2. **Fixed `18×10` `<svg aria-hidden="true">` chart-true swatches** (fixed box guarantees legend wrapping/height never shifts after mount → safe for Phase 2 single-pass mount!):
     - **`line`** (`line`, `slope`, `parallel`, `cartesian` line layer): `<line x1="1" y1="5" x2="17" y2="5" stroke="{c}" stroke-width="2" stroke-dasharray="{dash}"/>` — faithfully renders solid (`─────`), dashed (`-----`), dotted (`·····`), and dash-dot (`-·-·-`).
     - **`area`** (`area`, `radar`, `cartesian` area/band layer): `<rect x="1" y="1" width="16" height="8" rx="2" fill="{c}" fill-opacity="0.24" stroke="{c}" stroke-width="1.5" stroke-dasharray="{dash}"/>` — matches Chart.js Radar's tinted-fill stroked box *plus* Axylo's actual `DASHES[k]` stroke pattern.
     - **`chip`** (`bar`, `histogram`, `treemap`, `heatmap`, `funnel`, `waterfall`, `bullet`, `candlestick`, `polarBar`, `calendar`, `sankey`, `chord`, `gauge`): centered `12×8` rounded `<rect rx="2">`.
     - **`dot`** (`scatter`, `bubble`, `lollipop`, `dumbbell`, `pie`, `donut`, `sunburst`, `tree`, `graph`): centered `<circle cx="9" cy="5" r="4">` (translucent for `bubble`, hollow if mark `fill="none"`).
  3. **Zero-cost inference:** Read `internalsOf(host.chart)?.kind` once + `getAttribute("stroke-dasharray")` / `fill-opacity` from rendered `[data-series]` marks (0 layout reads, 0 frozen contract changes), updating swatch attributes in place. Add `@media (prefers-contrast:more),(forced-colors:active)` dash rules (Spec A5).
  4. **Typography:** Add `font-variant-numeric: tabular-nums;` to `.axylo .axylo-axis, .axylo .axylo-value, .axylo .axylo-tick` in `theme/css.ts`.

#### Wave 1B — Funnel Taper & Color-Matched Leader-Line Labels
- **Owned files:** `packages/axylo/src/charts/funnel.ts`, `packages/axylo/test/vnext-e1b-polar-funnel.test.ts` (funnel tests only).
- **Changes:**
  1. **Smooth tapered tip:** When `options.neckWidth === undefined` in `funnel` mode, taper the final stage to `wBottom = v > 0 ? Math.min(top, Math.max(W * 0.08, top * 0.55)) : 0` (explicit `neckWidth` overrides and `pyramid` mode stay intact). Crisp `1.5 px` `BG_INK` hairline stage breaks.
  2. **Concise on-canvas labels:** Default `"Name · Value (Share%)"` (gracefully falling back to `"Name · Value"` → `gutterText(Name, room)`), plus `labelMode?: "side" | "inside" | "none"` (default `"side"`). Keep full `"of top, ... from previous"` text inside `funnelRead()`, `funnelSummary()`, and `funnelTable()` so accessibility & existing unit tests remain 100% intact.
  3. **Centered layout + color-matched leader lines:** Size label column dynamically from longest concise label, cap funnel aspect (`W = min(width - labelCol - 28, height * 1.45)`), center the **combined** `(funnel + 16 px gap + labelCol)` group horizontally, and draw `<line class="axylo-funnel-leader">` + `r = 2` anchor dot from each sloped right edge midpoint `(cx + (ht+hb)/2 + 2, ym)` to `(labelX - 4, ym)`.

#### Wave 1C — Pie & Donut Centering, Legend Interop & Callouts
- **Owned files:** `packages/axylo/src/charts/donut.ts`, `packages/axylo/src/charts/pie.ts`, `packages/axylo/test/vnext-k2a-format-donut.test.ts`, `packages/axylo/test/c55-text-legibility.test.ts`.
- **Changes:**
  1. **Retire cramped top-right SVG side-list default:** Always center the circle at `(width / 2, height / 2)` by default (eliminating `donut.ts:173`'s `y = 15` upper-right cramp).
  2. **Tag slices with `data-series="${i}"`:** Enables `features/chrome.ts` centered bottom `legend()` to click-to-toggle and hover-dim Pie & Donut slices seamlessly.
  3. **Labels & Donut Center KPI:** Keep WCAG 4.5:1 auto-contrast inside-slice labels (`inkOn` + `axylo-text-halo`); add optional `labels?: "auto" | "inside" | "callout" | "none"` (radial two-segment elbow callouts with collision relaxation) and optional `DonutOptions.centerLabel?: string | { value: string; subtitle?: string }` when `innerR ≥ 34`.

### Wave 2 (2 Disjoint Parallel Workers — After Wave 1 Merges)

#### Wave 2A — Studio-Grade Gauge Redesign + `polar-core` Budget Trim
- **Owned files:** `packages/axylo/src/charts/gauge.ts`, `packages/axylo/src/charts/polar-core.ts`, `packages/axylo/test/vnext-e1b-polar-funnel.test.ts` (gauge tests only).
- **Changes:**
  1. **Zero-byte `animate.ts` invariant:** Keep center at exact `viewBox center` `(width/2, height/2)` with single `.axylo-arc` and single `.axylo-needle` so `animate.ts` (`2,046 / 2,048 B`) requires **0 B edits**.
  2. **Sleek rounded arcs:** `radius = Math.min(c.x, c.y) - 14`, `thickness = clamp(0.14R, 5, 18)`, `stroke-linecap="round"` (butt on full-turn).
  3. **Batched radial ticks (2 `<path>` elements total):** Auto-hidden when `innerR < 38`; 2–5 auto-stepped major intervals (always including exact `min`/`max`) + 4 minor ticks per interval when spacing `≥ 5 px`, plus collision-free scale numbers at `innerR - 18` (skipping labels `< 22 px` apart or overlapping the bottom KPI zone).
  4. **Tapered needle + pivot hub:** Tapered `<polygon class="axylo-needle">` with short counterweight tail + concentric `.axylo-gauge-hub` (`INK` outer + `BG_INK` inner cap). Update `gaugeLookup` & `vnext-e1b-polar-funnel.test.ts` needle tip assertions cleanly.
  5. **Bold tabular KPI readout:** `.axylo-value` (`clamp(0.22R, 14, 28)`, weight `700`) centered below hub + optional muted unit/subtitle; keep `gaugeRead`/`Summary`/`Table` unchanged. Share helpers in `polar-core.ts` to keep `axylo/polar` within cap.

#### Wave 2B — Cross-Family Alignment & Line Dash Support
- **Owned files:** `packages/axylo/src/charts/line.ts`, `packages/axylo/src/charts/cartesian-core.ts` (`renderSeriesPaths` only), `packages/axylo/src/charts/calendar.ts`, `packages/axylo/src/charts/bullet.ts`, `packages/axylo/src/charts/slope.ts`, `packages/axylo/test/vnext-core-charts.test.ts`.
- **Changes:**
  - `line.ts` / `cartesian-core.ts`: Add optional `dash?: string` on `LineSeries` (`stroke-dasharray` propagated to `<path>` and auto-mirrored by Wave 1A legend swatches).
  - `calendar.ts`: Horizontally center calendar grid (`left = Math.max(32, (env.width - gridW + 24) / 2)`).
  - `bullet.ts`: Dynamic horizontal label gutter (`clamp(longest * 7 + 16, 64, 120)`) + `fitTick` clamp on vertical labels.
  - `slope.ts`: Ellipsize right endpoint labels via `fitTick` when room `≥ 28 px` instead of silently dropping them.

### Phase 1 Gate (Mandatory Before Starting Phase 2)
- Run `npm run typecheck && npm run build && npm test && npm run test:browser && npm run test:dist:browser`.
- Run `node apps/gallery/build.mjs && node apps/gallery/test/gallery-gate.mjs` across all 5 modes (`light`, `dark`, `forced`, `mobile`, `reduced-motion`) + inspect Chart Lab `#/31` at 360/640/1200 px.
- Regenerate `bench/ref/results/visual-comparison.html` (targeted refresh on `line`, `area`, `bar`, `radar`, `pie`, `donut`, `gauge`, `funnel`) to visually confirm Axylo matches or beats Chart.js & ECharts in craft **before** locking Phase 2 perf baselines.

---

## 4. Phase 2 — Pure Performance, Memory & Bundle Optimization

### Wave 3.0 — Lock Post-Phase-1 Perf Baselines & Micro-Attribution (Director)
Capture fresh current-spec baselines on the Phase 1 commit (tagged `C6_P1_SHA`) + run a quick `97460a5~1` vs `97460a5` attribution check to isolate the exact double-render share (`5.09 ms` second rAF) vs callback #1 JS (`~4.5 ms`).

### Wave 3 (3 Disjoint Parallel Workers — Highest-ROI Perf Wins)

#### Wave 3A — Single-Pass Polished Mount & Legend Handshake
- **Owned files:** `packages/axylo/src/shell/runtime.ts`, `packages/axylo/src/shell/services.ts`, `packages/axylo/src/shell/dom.ts`, `packages/axylo/src/features/chrome.ts` (`syncSvg` skip only), `packages/axylo/src/theme/feel-css.ts` (`adoptFeelCss` cache only), `packages/axylo/test/shell-runtime.test.ts`, `tests/dist/stage-sizing.browser.test.ts`.
- **Root cause (`97460a5`):** `readSize()` measures the host while off-DOM, paints the SVG, attaches `.axylo-legend`, and `services.observeSize(stage, onSize)` immediately fires `invalidate(DIRTY_SIZE)` for a **second full render** (on 1M points, render #2 also builds the full 1M-point min/max pyramid `indexLine(y, n)` + re-encodes!).
- **Strategy:**
  1. When no `data-axylo-ssr` markup exists, attach the empty figure skeleton (summary, `.axylo-stage`, `.axylo-legend` chrome slots) synchronously during mount so the very first batched read phase measures `.axylo-stage`'s real post-legend height before drawing marks (`renderCount === 1`, preserving batched read-before-write across 24 charts and atomic SSR swap).
  2. Skip duplicate `legend()` visibility SVG walks (`syncSvg`) when all series are visible and marks are current.
  3. Cache per-document external `style.css` presence in `adoptFeelCss()` (`feel-css.ts:53-73`).
- **Targets:** `polished line-1x1m ≤ 8.5 ms` (from `18.43 ms`), `line-1x100k ≤ 3.5 ms`, `line-3x120 ≤ 2.0 ms`, `multi-24x-line ≤ 9.0 ms`, `multi-12x-mixed ≤ 7.5 ms`.

#### Wave 3B — Zero-Thrash Polished Hover Dispatch
- **Owned files:** `packages/axylo/src/features/tooltip.ts`, `packages/axylo/src/features/crosshair.ts`, `packages/axylo/src/features/pointer-frame.ts`, `packages/axylo/src/features/interactive.ts`, `packages/axylo/test/{c5-core-ux-dom,c6-ux-sync-guides,vnext-ux-hover-polish,filled-marks-readout}.test.ts`. *(Coordinate `runtime.ts` `syncFocusRing` attribute diffing after Wave 3A merges.)*
- **Root cause:** Raw trace confirms **400 product `move` calls for 200 inputs**, **`57.23 ms` style/layout**, and **`50.24 ms` paint/composite** — driven by `tooltip.ts:117-124` (`tip.offsetWidth/offsetHeight` forced sync layout after text writes), `tooltip.ts:327` (`tip.replaceChildren` per multi-series move), unconditional `data-axylo-emphasis` attribute writes, un-diffed scrub/focus attributes, up to 3 `readPoint`+`Intl` calls per move, and `querySelector(".axylo-scrub")` per move in `crosshair.ts`.
- **Strategy:** Eliminate forced sync layout in `place()` (cached dimensions + batched/CSS positioning, strict CSP safe), mutate pooled tooltip rows in place instead of `replaceChildren`, diff-before-write on all stage/scrub/focus attributes, collapse duplicate `move` & `readPoint` calls, cache `NON_CARTESIAN` & scrub ref in `crosshair.ts`, and profile `.axylo-tip-glide` separately after DOM churn is gone.
- **Targets:** `polished hover-1x100k < 210 ms` (from `267.9 ms`, beating Chart.js `223.8 ms`), `polished hover-3x120-multi < 180 ms` (from `284.2 ms`, beating Chart.js `187.5 ms`), `200/200` matching datum/label/guide responses.

#### Wave 3C — Restore Split Fast/Slow Loops (`encodeLinePath` & `scanExtent`)
- **Owned files:** `packages/axylo/src/charts/cartesian-core.ts` (`scanExtent` & `encodeLinePath` only), `packages/axylo/test/vnext-p1a-line-speed.test.ts`.
- **Strategy:** Undo `c5ff5fc`'s loop merge that added per-sample branches (`order ?`, `!fast || !noGaps`, `!decimate`, `!inside(k)`) to the 1M-point hot loop.
- **Target:** `raw line-1x1m ≤ 6.8 ms` (from `7.80–7.95 ms`).

### Wave 4 (3 Disjoint Parallel Workers — After Wave 3A & 3C Merge)

#### Wave 4A — Rolling-Window Stream Frame Retention (`stream-w600`)
- **Owned files:** `packages/axylo/src/charts/line.ts`, `packages/axylo/src/charts/cartesian-core.ts` (frame/axis diffing), `packages/axylo/test/{vnext-k4-delta-stream,vnext-k3a-line-zoom,vnext-p1a-line-speed}.test.ts`.
- **Root cause:** Fresh `subarray` views return `DIRTY_ALL` (`31`) in `line.ts:200`, producing **300 layout events (`36.84 ms` style/layout)** across 300 submissions.
- **Strategy:** Emit `DIRTY_DATA` when size/theme/series count are unchanged, retain Cartesian frame DOM (skipping proven-identical clip/grid/y-ticks/overlay detach), and update only x-ticks, path `d`, lookup, and accessible summary (**never** throttle summary on `update()`).
- **Targets:** `raw stream-w600 < 105 ms` (from `139.8 ms`, beating uPlot `105.2 ms`), `polished ≤ 135 ms`, `300/300` commits, 0 coalesced/missed, max op `< 25 ms`.

#### Wave 4B — Scatter Post-3A & Zero-Object Bubble Emission (`scatter-1x10k`, `bubble-1x1k`)
- **Owned files:** `packages/axylo/src/charts/scatter.ts`, `packages/axylo/src/charts/bubble.ts`, `packages/axylo/src/charts/basic-cartesian.ts`, `packages/axylo/test/{vnext-k3b-scatter-bubble,vnext-p1b-dense-perf}.test.ts`.
- **Strategy:** Re-measure `polished scatter-1x10k` after Wave 3A (expected to drop back to `~3.2–4.5 ms`); in `bubble.ts:93-108, 240-251`, eliminate per-point attribute object allocation, hoist shared series attributes to `<g>`, and evaluate lowering the `> 1_000` `dense()` threshold only if 999/1,000/1,001, alpha overlap, hollow marks, forced-colors, and WAAPI all stay exact.
- **Targets:** `polished scatter-1x10k ≤ 4.5 ms` (`3.5 ms` stretch), `polished bubble-1x1k ≤ 5.0 ms`, `raw bubble-1x1k ≤ 5.5 ms`.

#### Wave 4C — Radar Post-3A Check (`radar-3x6`)
- **Owned files:** `packages/axylo/src/charts/radar.ts`, `packages/axylo/test/vnext-e1b-polar-funnel.test.ts`.
- **Strategy:** Re-measure `polished radar-3x6` immediately after Wave 3A removes the legend double render. Close with **0 code edits** if already `≤ 2.95 ms`; otherwise reuse projected vertices within one pass.

### Wave 5 (2 Workers — After Wave 3 & 4A Merge)

#### Wave 5A — Retina 2× DPR Off-Main Raster A/B (`zoom-1x100k`)
- **Owned files:** `packages/axylo/src/charts/line.ts`, `packages/axylo/src/charts/cartesian-core.ts` (`renderSeriesPaths`), `packages/axylo/test/vnext-k3a-line-zoom.test.ts`.
- **Root cause:** Raw Retina trace isolates **`1,408 ms` of `1,644.32 ms` off-main CPU** in `RasterDecoderImpl::DoRasterCHROMIUM::Deserializing` on `CrGpuMain`.
- **Strategy:** Trace-led A/B of (1) switching `stroke-linejoin: round` (`1c65d12`) to `bevel`/`miter` on dense decimated paths (`> 1 vertex / CSS px`), and (2) CSS-pixel bucketing for strokes `≥ 2 CSS px` (verified against `visual.mjs` `envelopeError`).
- **Hard Prohibition:** **NEVER** add persistent `will-change: transform` / `translateZ(0)` to chart SVGs (would add `~25–100 MB` GPU memory on `memory-24x-line` at 2× DPR without reusing rasterized path mutations).
- **Targets:** `retina-gpu polished zoom-1x100k` off-main CPU `≤ 1,315 ms` (`≥20%` drop), main-thread `≤ 56 ms`, `memory-24x-line` `canvasBackingBytes === 0`, renderer PSS `≤ 11.5 MiB raw / 14.5 MiB polished`, GPU PSS delta `≤ +1 MiB`.

#### Wave 5B — Lifecycle Leak Slope & Bundle Hygiene
- **Owned files:** `packages/axylo/src/shell/{runtime,services}.ts`, `packages/axylo/src/features/{tooltip,crosshair,chrome}.ts`, `packages/axylo/test/shell-runtime.test.ts`, `tests/dist/lifecycle.browser.test.ts`.
- **Strategy:** 3-snapshot heap-dominator diff on `polished leak-100x-line-3x120` (plus open/pinned tips & detached hosts) targeting retained observer/closure entries (`≤ 600 B/c` unadjusted Theil–Sen slope, 0 DOM delta). Run esbuild metafile audit to reclaim Phase 1 + historical bundle overhead (e.g., tooltip-only driver hooks `describe`/`hoverColumn`/`hoverColor`) so all `scripts/size.mjs --check` caps stay green cleanly.

---

## 5. Phase 3 — Final Certification & Release Commands

**Targeted Wave Probes (`--quick`) & Final Certification (omit `--quick`: 7 runs / 3 traces):**

```bash
OUT="$PWD/bench/ref/results/campaign6"
mkdir -p "$OUT"

# Targeted probes (run with --quick per wave, omit --quick for final certification)
node bench/ref/run.mjs --axylo-ref HEAD --profiles desktop-gpu --tiers raw,polished --arms axylo,null \
  --only line-1x1m,line-1x100k,line-3x120,multi-24x-line,multi-12x-mixed --out "$OUT/mount.json"
node bench/ref/run.mjs --axylo-ref HEAD --profiles desktop-gpu --tiers raw,polished --arms axylo,chartjs,null \
  --only hover-1x100k,hover-3x120-multi --out "$OUT/hover.json"
node bench/ref/run.mjs --axylo-ref HEAD --profiles desktop-gpu --tiers raw,polished --arms axylo,uplot,null \
  --only stream-w600 --out "$OUT/stream.json"
node bench/ref/run.mjs --axylo-ref HEAD --profiles desktop-gpu --tiers raw,polished --arms axylo,chartjs,null \
  --only scatter-1x10k,bubble-1x1k,radar-3x6 --out "$OUT/cloud-radar.json"
node bench/ref/run.mjs --axylo-ref HEAD --profiles retina-gpu --tiers raw,polished --arms axylo,null \
  --only zoom-1x100k,memory-24x-line,multi-24x-line --out "$OUT/retina.json"
node bench/ref/run.mjs --axylo-ref HEAD --profiles desktop-gpu --tiers raw,polished --arms axylo,null \
  --only leak-100x-line-3x120,memory-24x-line --out "$OUT/lifecycle.json"

# Interleaved progression proof vs Campaign 4 (efb6822) & Campaign 5 baseline (ee0bf81)
node bench/ref/progression.mjs --refs efb6822,ee0bf81,HEAD --profile desktop-gpu --tiers raw,polished --arms axylo,null \
  --only line-3x120,line-1x100k,line-1x1m,scatter-1x10k,bubble-1x1k,radar-3x6,donut-1x8,gauge-1,funnel-6,multi-24x-line,multi-12x-mixed,hover-1x100k,hover-3x120-multi,stream-w600,leak-100x-line-3x120 \
  --out-dir "$OUT/progression"
```

**Mandatory Non-Regression Release Suite:**

```bash
npm run typecheck
npm run build
npm test
npm run test:browser
npm run test:dist
npm run test:dist:browser
node scripts/size.mjs --check --no-pack
node_modules/.bin/vitest run --config apps/gallery/vitest.config.ts
node apps/gallery/build.mjs
node apps/gallery/test/gallery-gate.mjs --out "$OUT/gallery"
node --test bench/ref/test/smoke.test.mjs bench/ref/report/report.test.mjs
```

---

## 6. Non-Negotiable Guardrails & Stop Rules

1. **Zero Campaign 5 / Phase 1 UX, A11y & Security Regressions:** Strict CSP & Trusted Types (zero `<style>`, `innerHTML`, inline `style=`), WCAG 4.5:1 contrast, forced-colors focus, keyboard bar ring, single scrub guide, `Escape` dismissal, float-free readouts, `axylo/features/animate` WAAPI replay & reduced-motion intact across all 28 chart families & Chart Lab `#/31`.
2. **No Cheating the Benchmark:** Reject any mount gain that defers paint past `ready` or drops 1M-point hover inspection, and any hover gain that drops inputs (`< 200/200`) or adds a frame of lag.
3. **Strict Stop Rules:**
   - **Radar / Bubble:** Stop after one prototype if saving `< 0.25 ms`, adding `> 200 B gz`, or altering visual/animation semantics.
   - **Stream / Retina:** Stop after one trace-led prototype if requiring a public contract change, adding `> 500 B gz`, missing exact geometry, or breaching Retina PSS/VRAM ceilings.
   - **Leak slope:** Stop speculative cleanup if two paired cohorts + heap-dominator diff show no product retaining path.
   - **Control regression:** Any reproducible `> 5%` regression on an unchanged control blocks merge.
