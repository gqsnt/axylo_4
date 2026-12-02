# Axylo Campaign 6 — Council-Vetted Visual Craft & Ambitious Performance Plan (Prism v7.2 Ready)

**Status:** Phase 1 visual craft implemented on `feat/c6-phase1-visual-craft` (deep-review fixes + mobile gallery shell fix landing now) · **Wave 3.0 (pre-perf harness witnesses & baseline cohort lock) executes next** · **Phase 2 production performance waves (`Waves 3–6`) held for Prism v7.2**  
**Sequencing Principle:** **Visual craft & correctness FIRST (Phase 1)** so final DOM/SVG geometry, centered chart-true swatches, studio Gauge, tapered Funnel, clean Pie/Donut, labeled Treemap/Sunburst, and root Default legends are locked before **Phase 2 (Ambitious Performance, Retained Rendering, Retina GPU & Structural Bundle Optimization)** tunes the exact final production output to **undisputed #1** across every supported Raw and Polished workload (within verified browser physical floors).

**Council & Evidence Receipts:**
- **3-Provider Prism Plan Council (`c6-phase2-perf-council`, `--profile arch`, `passed_seal_requirement: true`, 3/3 grounded):**
  - `alpha` (`anthropic` / `opus-5.5-high`): `/home/canarit/projects/prism/runs/plans/c6-phase2-perf-council/proposals/proposal_alpha.md`
  - `beta` (`openai` / `sol-6.2-xhigh`): `/home/canarit/projects/prism/runs/plans/c6-phase2-perf-council/proposals/proposal_beta.md`
  - `gamma` (`google` / `hydrogen-4-high`): `/home/canarit/projects/prism/runs/plans/c6-phase2-perf-council/proposals/proposal_gamma.md`
- **Cross-Provider Audits Injected into Council (SHA-256 sealed, untruncated):**
  - Phase 1 Deep Code Review (`sol-6.2-xhigh`): `/home/canarit/projects/prism/runs/c6_p1_deep_review/sol-6.2-xhigh__c6-review__20261201T234422Z/report.md`
  - Phase 2 Recalibration (`astra-6.2-high`): `/home/canarit/projects/prism/runs/c6_p2_recalibration/astra-6.2-high__c6-review__20261201T234428Z/report.md`
  - Ambitious Phase 2 Architecture (`sol-6.2-xhigh`): `/home/canarit/projects/prism/runs/c6_p2_ambitious_arch/sol-6.2-xhigh__c6-review__20261201T234617Z/report.md`
- **Benchmarks & Visuals:** [ref-v2-benchmark-report.md](file:///home/canarit/projects/axylo/docs/progress/ref-v2-benchmark-report.md) · [axylo-progression-report.md](file:///home/canarit/projects/axylo/docs/progress/axylo-progression-report.md) · [visual-comparison.html](file:///home/canarit/projects/axylo/bench/ref/results/visual-comparison.html)

---

## 1. Master Execution DAG (Disjoint Parallel Waves for Prism v7.2)

```mermaid
flowchart TD
  subgraph P1 ["Phase 1 Closure (Executing Now on feat/c6-phase1-visual-craft)"]
    direction LR
    R1["R1–R5 · Product Deep-Review Fixes<br/>(dash, visibility masks, donut Other/recovery,<br/>fallback ink, roving focus, dynamic 1↔2, compact geom)"]
    R6["R6 · Gallery Shell Mobile Fix<br/>(apps/gallery/shell/style.css: #/19 & #/30 target-size)"]
  end

  RG["RG · Full Phase 1 Revision-Pinned Gate → C6_P1_SHA"]

  subgraph PRE ["Wave 3.0 · Pre-Perf Protocol, Witnesses & Baseline Lock (Executing Before Prism 7.2)"]
    direction LR
    H1["3.0-Prep · Harness Witnesses & Bubble Parity<br/>(actual renderCount, hover/stream/zoom/resize witnesses,<br/>Default leak/memory, Polished bubble legend)"]
    L0["3.0-Lock · Clean Matched Chrome 158 Cohort<br/>(7-run/2-warmup/3-trace, 3 tiers × 6 peers,<br/>desktop + retina + focused throttled/sw, clean pack)"]
    L1["3.0-Attr · Trace Attribution & Null-Control Floor Freeze"]
    H1 --> L0 --> L1
  end

  subgraph W3 ["Wave 3 · First Paint, Line Commits & Point Clouds (Prism v7.2 — 3 Disjoint Workers)"]
    direction LR
    P3A["3A · Single-Pass Default & Polished Mount<br/>(shell/{runtime,services,dom}, chrome, feel-css) + 3A-c"]
    P3B["3B · Split Line Loops, Block Extrema & Retained Stream<br/>(charts/{line,cartesian-core}, stream) + 3B-c"]
    P3C["3C · Scatter Hoist & Bubble Scalar Emission<br/>(charts/{scatter,bubble,basic-cartesian})"]
  end

  W3G["W3-Gate · Cross-Provider Review & 0-Double-Render Trace"]

  subgraph W4 ["Wave 4 · Hover, Retained Resize & Niche (Prism v7.2 — 3 Disjoint Workers → 4D)"]
    direction LR
    P4A["4A · Unified Hover, Attribute-Free CSP Tip & Sibling Overlay A/B<br/>(tooltip, crosshair, pointer-frame, interactive, feel-css)"]
    P4B["4B · Retained Area, Bar & Donut Geometry (2x+ Resize)<br/>(basic-cartesian, area, bar, donut)"]
    P4C["4C · Niche Dashboard Stretch w/ Stop Rule<br/>(hierarchy-core, treemap, sunburst, radar, funnel, gauge)"]
  end

  P4D["4D · Central Overlay Handoff (runtime, cartesian-core, basic-cartesian)"]

  subgraph W5 ["Wave 5 · Retina 2x GPU Raster & Lifecycle/Heap (Prism v7.2 — 2 Disjoint Workers)"]
    direction LR
    P5A["5A · Retina 2x Off-Main Raster (-40% to -60%) & Dense will-change Audit<br/>(cartesian-core, line, export)"]
    P5B["5B · 3-Snapshot Heap-Dominator Leak (<300/<400 B/c) & Dashboard Heap<br/>(shell/{runtime,services}, features/*)"]
  end

  W6["Wave 6 · Structural Bundle Claw-Back (-4 to -8 KiB: everything ≤ 90 KiB, root line ≤ 19 KiB, lean line < 12 KiB) + 6-caps"]
  CERT["Phase 3 · Final Certification (7/2/3 Ref Bench + Cross-Profile + Progression + CSP/WCAG/Doc Auditors + Reviewer)"]

  R1 & R6 --> RG --> H1
  L1 --> P3A & P3B & P3C --> W3G
  W3G --> P4A & P4B & P4C
  P3B & P4A & P4B --> P4D
  P4D & P4C --> P5A & P5B --> W6 --> CERT
```

**Global Execution Rules (Council-Agreed):**
- Every write lane runs in an isolated worktree with strict file allowlists and whole-file handoffs across waves (no concurrent edits to `runtime.ts`, `chrome.ts`, `cartesian-core.ts`, `basic-cartesian.ts`, `donut.ts`, or `feel-css.ts`).
- Every write lane `X` gets an independent cross-provider `reviewer:deep` (`verify_of: X`, read-only).
- `scripts/size.mjs`, `scripts/build.mjs` CSS-literal checks, cap tests in `tests/dist/*`, and all benchmark runs are **Director-owned** using workspace-local `TMPDIR` (never `/tmp`).
- **Existing `[data-axylo-dense] { will-change: transform }` ruling:** `hierarchy/draw.ts:117-119` and `bubble.ts:236-238` already ship conditional `[data-axylo-dense]` on a marks `<g>`. Phase 2 MUST NOT extend `will-change` / `translateZ(0)` to any other chart SVG, and Wave 5A must explicitly measure Retina GPU PSS with and without `[data-axylo-dense]`.
- **Stylesheet literal constraint:** `scripts/build.mjs:49-51` hard-matches the two `AXYLO_FEEL_*_CSS` literals in `feel-css.ts`. Preserve that 2-literal layout unless the Director explicitly updates `build.mjs`.

---

## 2. Phase 1 Summary & Closure (`Wave R → C6_P1_SHA`)

Implemented on `feat/c6-phase1-visual-craft`:
- **Centered Legends & Compact Per-Kind Chart-True Swatches (`18×10` line, `16×10` area/radar, `10×10` dot, `12×10` chip):** Single-row 8-item fit on 640 px charts, live `stroke-dasharray` mirroring, `position: top|bottom|left|right`, `align`, `tabular-nums` on `.axylo-figure`.
- **Root `"axylo"` Default Legends:** Centered bottom legends out of the box on `pie`, `donut`, `funnel`, `pyramid`, `radar`, and multi-series `line`, `area`, `themeRiver`, `bar`, `scatter`, `bubble`, `slope`, `lollipop`, `cartesian`.
- **Studio-Grade Gauge:** Rounded arcs, batched radial major & minor ticks (2 `<path>` nodes), collision-free scale numbers, tapered `<polygon>` needle + concentric pivot hub, bold tabular KPI readout + subtitle — **0 B change to `features/animate.ts` (`2,046 / 2,048 B`)**.
- **Tapered Funnel & Leaders:** Tapered bottom stage default, `1.5 px` hairline breaks, horizontally centered group, color-matched leaders + anchor dots, concise on-canvas labels.
- **Pie & Donut Centering:** Retired cramped `y=15` upper-right side list; clean solid slices when `legend()` is mounted, white-first WCAG 4.5:1 `inkOn`, `data-series` toggling, optional `callout` leaders & Donut `centerLabel`.
- **Treemap & Sunburst Labels:** Fitted group header strips + leaf labels on Treemap, upright arc/spoke sector labels + root label on Sunburst.
- **Cross-Family Polish:** `LineSeries.dash`, horizontally centered `calendar`, bounded dynamic `bullet` gutter + vertical `fitTick`, `slope` `fitTick` right labels.

**Phase 1 Closure Gate (`R1–R6` → `RG`, landing before Wave 3.0):**
- `R1–R5` (`c6_p1_review_fixes`): Preserve `LineSeries.dash` in `features/committed.ts` through zoom reset & XY brush; apply visibility masks to funnel leaders/labels, radar vertices, and donut/funnel/radar hit-testing & keyboard focus; fix 9+-slice donut `Other` legend & "Show all" recovery; add scheme-aware WCAG 4.5:1 fallback ink on funnel/donut/hierarchy when `contrast-color()` is absent; make root `withMultiLegendDefaults` reactive on `1↔2` updates & layer-kind swaps; implement roving tabindex (Spec A2) + readable `--axylo-muted` hidden legend ink; bound narrow bullet gutter (`<= 45%`), donut callout spacing (`>= 15 px`), narrow-sweep gauge endpoints, counterweight hit-test, and fixed-size side-legend fit.
- `R6` (`apps/gallery/shell/style.css`): Fix mobile `.g-bar .g-home` specificity override & mobile launcher wrapping + `scroll-padding-top` so `#/19/overview` and `#/30/overview` pass mobile `axe target-size` with 0 failures.
- `RG` (Revision-Pinned Phase 1 Release Receipt → `C6_P1_SHA`): Clean `npm run typecheck && npm run build && npm test && npm run test:dist && npm run test:dist:browser && node scripts/size.mjs --check` (workspace `TMPDIR`), gallery Vitest + build + 5-mode `gallery-gate.mjs` (0 failures including `#/19`, `#/30`, `#/31`), and `bench/ref` smoke/report tests.

---

## 3. Wave 3.0 — Pre-Perf Protocol, Witnesses & Matched Baseline Lock (Executes Before Prism v7.2)

### Wave 3.0-Prep (`Protocol / Harness H1`)
- **Owned files:** `bench/ref/{adapters/axylo.mjs,adapters/axylo-compat.mjs,runtime/driver.mjs,measure/memory.mjs,run.mjs,test/smoke.test.mjs,report/report.test.mjs}`.
- **Required harness fixes before locking `specHash`:**
  1. **Polished Bubble legend parity (`adapters/axylo.mjs`):** Include `"bubble"` in Polished `legend` kinds to match Chart.js/ECharts Polished legend parity.
  2. **True `renderCount` tracking (`adapters/axylo-compat.mjs`):** Count actual `chart.on("render", ...)` callbacks separately from `chart.ready` `signal.draw()`, so Wave 3A can certify `renderCount === 1` through ResizeObserver settlement without perturbing timed completion signals.
  3. **Untimed diagnostic witnesses (`runtime/driver.mjs`, `run.mjs`):** Keep timed benchmark replays intact while verifying:
     - `renderCount` through observer settlement (baseline records current double-render count; Wave 3A certifies `=== 1`).
     - `200/200` hover witness (matching datum + visible readout/rows + single guide where enabled).
     - `300/300` stream commits (0 missed/coalesced), `60/60` zoom commits, `120 × 12` resize acknowledgements.
     - Per-chart legend/content inventory.
     - Default tier coverage in `memory.mjs` / leak runner alongside Raw & Polished.
- **Oracle:** `node --test --test-isolation=none bench/ref/test/smoke.test.mjs bench/ref/report/report.test.mjs`.

### Wave 3.0-Lock (`L0` Cohort Lock + `L1` Trace Attribution & Floor Freeze)
- **Director action on `C6_P1_SHA`:**
  - Clean packed size receipt (`TMPDIR=$PWD/.tmp node scripts/size.mjs --check`) archived alongside `bench/size-latest.json`.
  - Lock ONE matched Chrome 158 baseline cohort (`7 runs / 2 warmups / 3 traces`, `ARMS=axylo,uplot,chartjs,echarts-canvas,echarts-svg,null`, `tiers=raw,default,polished`):
    - Full `desktop-gpu` matrix
    - Full `retina-gpu` matrix (zoom/resize off-main CPU + `memory-24x-line` PSS & GPU PSS)
    - Focused `cpu-throttled` & `software-cpu` selection (`hover-1x100k`, `hover-3x120-multi`, `stream-w600`, `zoom-1x100k`, `resize-12x-mixed`, `line-1x1m`, `bubble-1x1k`, `radar-3x6`).
  - Seal `C6_P1_SHA`, `specHash`, `envHash`, Chrome build, dist/pack integrity, and peer lockfile versions (`uPlot 1.6.32`, `Chart.js 4.6.1`, `ECharts 6.1.0`). Keep earlier `ee0bf81` historical progression archived separately — never compare across mismatched `specHash` or Chrome builds.
  - **L1 Physical Floor Check:** Inspect the matched `null`-control CPU and Chrome traces for raw hover (`hover-1x100k`, `hover-3x120-multi`), `stream-w600`, `resize-12x-mixed`, `line-1x1m`, and Retina `DoRasterCHROMIUM`. Any "beat peer" cell whose target sits below the measured `null` control / browser floor is explicitly documented as floor-bound (recorded non-claim rather than driving weakened oracles).

---

## 4. Phase 2 — Ambitious Performance, Retained Rendering, GPU & Bundle Architecture (Held for Prism v7.2)

**Core Architectural Thesis:** Eliminate double-renders on first paint across **both Default and Polished**, then make **retained rendering** universal across `stream`, `zoom`, `resize`, and `hover` so every interaction mutates ONLY the exact SVG geometry, chrome, and readout that changed — followed by Retina 2× raster reduction, leak/heap elimination, and structural bundle claw-back.

### Wave 3 — First Paint, Line Commits & Point Clouds (3 Disjoint Parallel Workers)

#### Wave 3A · Single-Pass Default & Polished Mount (`systems_builder:deep` + `3A-c` `challenger:standard`)
- **Owned files:** `packages/axylo/src/shell/{runtime,services,dom}.ts`, `packages/axylo/src/features/chrome.ts`, `packages/axylo/src/theme/feel-css.ts` (chrome/stage rules), `packages/axylo/test/{shell-runtime,vnext-s1a-ux-chrome,vnext-k2a-format-donut}.test.ts`, `tests/dist/stage-sizing.browser.test.ts`.
- **Strategy:**
  1. For connected non-SSR client mounts with layout-affecting chrome (`legend()` / `title()`), attach the **already-populated** figure skeleton after setup, then read the real post-legend `.axylo-stage` box in the batched read phase before drawing marks (preserving atomic `[data-axylo-ssr]` replacement, rollback on destroy-during-mount, detached/zero-size host fallback, and `donut.ts:181` `:scope > .axylo-legend` detection).
  2. Carry latest ResizeObserver client-box dimensions into the read phase, dedupe host/stage deliveries, and bypass box reads when explicit `size: { width, height }` is provided.
  3. In `chrome.ts` `syncSvg()`: run once per paint revision (skip duplicate `ready` sync), restrict dash discovery strictly to `line`/`area` swatches, and reuse one mark inventory per structural revision.
  4. Scope `adoptFeelCss()` stylesheet-presence caching per document/shadow root with safe invalidation.
- **Gates:** Actual chart `renderCount === 1` through ResizeObserver settlement across single, explicit-size, wrapped-title/legend, side-legend, and 24-chart dashboards; `3A-c` blind SSR/rollback/destroy-mid-mount tests pass; `multi-24x-line ≤ 4.5 / 6.5 ms` core (`≤ 3.2 / 5.0 ms` stretch); `polished line-1x1m ≤ 8.0 ms` core (`< 6.5 ms` stretch).

#### Wave 3B · Split Line Loops, Block Extrema & Retained Streaming (`perf_engineer:deep` + `3B-c` `challenger:standard`)
- **Owned files:** `packages/axylo/src/charts/{line,cartesian-core}.ts`, `packages/axylo/src/features/stream.ts`, `packages/axylo/test/{vnext-line,vnext-p1a-line-speed,vnext-k3a-line-zoom,vnext-k4-delta-stream}.test.ts`.
- **Strategy:**
  1. Profile validation vs encoding separately; specialize tight loops in `scanExtent` and `encodeLinePath` for monotonic typed X, `RegularX`, and ordered/gapped fallback while preserving `LineSeries.dash`, invalid-X diagnostics, and lazy indexing.
  2. A/B single-pass block min/max extrema during cold 1M validation (admit only with measured cold + interaction win and bounded memory vs the `~630 KiB` pyramid).
  3. Carry committed frame metadata across fresh `subarray` views on `chart.update()`, invalidating clip/grid/Y-axis/paths strictly by dependency while updating `d`, x-ticks, accessible summary, table, and lookup together.
- **Gates:** Fast/slow equivalence across regular/shuffled X, gaps, spikes, duplicates, singletons, clipping, dash, DPR 1/2; `raw stream-w600 < 90 ms` core (`< 80 ms` stretch — beating uPlot `105.2 ms`); `polished stream-w600 ≤ 110 ms` core (`≤ 90 ms` stretch); `raw line-1x1m ≤ 6.5 ms` core (`< 5.5 ms` stretch); `300/300` stream commits (0 missed/coalesced, max op `< 25 ms`), `60/60` zoom commits.

#### Wave 3C · Scatter Hoist & Bubble Fast Scalar Emission (`perf_engineer:standard`)
- **Owned files:** `packages/axylo/src/charts/{scatter,bubble,basic-cartesian}.ts`, `packages/axylo/test/{vnext-k3b-scatter-bubble,vnext-p1b-dense-perf,animate}.test.ts`.
- **Strategy:**
  1. Hoist finite projection coefficients in `scatter.ts` (keeping extreme-domain fallback and live CSS-token paint).
  2. Replace per-point `mark()` attribute object churn in `bubble.ts` (`<= 1,000` pts) with a direct scalar emitter + stable mark reuse; lower compound-path cutoff ONLY for proven paint-safe cases.
- **Gates:** `999 / 1,000 / 1,001` boundary tests covering alpha overlap, hollow zero-size marks, `data-index`/`data-series`, hit order, and WAAPI replay; `scatter-1x10k ≤ 4.5 ms` R/P core (`< 3.5 ms` stretch); `bubble-1x1k ≤ 4.1 / 4.3 ms` R/P core (`< 3.5 ms` stretch).

#### Wave 3 Gate (`W3_GATE`, `reviewer:deep`)
- Cross-provider review + quick Chrome trace confirming `renderCount === 1`, 0 regressions, and clean file handoff for `runtime.ts`, `cartesian-core.ts`, `basic-cartesian.ts`.

---

### Wave 4 — Hover, Retained Mixed-Dashboard Resize, Niche & Overlay Handoff (3 Disjoint Workers → `4D`)

#### Wave 4A · Unified Hover, Strict-CSP Tooltip Placement & Transient Sibling Overlay A/B (`perf_engineer:deep`)
- **Owned files:** `packages/axylo/src/features/{tooltip,crosshair,pointer-frame,interactive}.ts`, `packages/axylo/src/theme/feel-css.ts` (readout rules), `packages/axylo/src/shell/runtime.ts` (`syncFocusRing` only), `packages/axylo/test/{c5-core-ux-dom,c6-ux-sync-guides,vnext-ux-hover-polish,filled-marks-readout}.test.ts`, `tests/dist/csp.browser.test.ts`.
- **Strategy:**
  1. Unify pointer/frame dispatch inside `interactive()` (preserving standalone `tooltip()`/`crosshair()` fallback), sharing `readPoint` + projected coordinates per input (eliminating 400 `move` calls per 200 inputs).
  2. Mutate pooled tooltip rows in place (kill `replaceChildren`), diff scrub/focus/emphasis attributes before writing, eliminate per-move forced `offsetWidth/offsetHeight` layout reads, and replace inline `tip.style.transform` with strict-CSP attribute-free placement (verified across both stylesheet delivery modes in `csp.browser.test.ts` with 0 chart-owned `style` attributes!).
  3. A/B `backdrop-filter: blur(8px)` and `.axylo-tip-glide` separately; prototype a lazy `aria-hidden` transient sibling `<svg>` for scrub guide/crosshair/focus ring ONLY if Chrome paint traces prove dense-marks raster savings and focus/export/a11y parity holds.
- **Gates:** `polished hover-1x100k < 180 ms` core (`≤ 130 ms` stretch); `polished hover-3x120-multi < 160 ms` core (`≤ 120 ms` stretch); raw hover `< 69 / < 73 ms` subject to L1 null-control floor; `200/200` matching datum+guide+rows witness; p95 wall within `+0.5 ms` of baseline; pin, Escape, keyboard, and sync intact.

#### Wave 4B · Retained Mixed-Dashboard Geometry (`systems_builder:deep`)
- **Owned files:** `packages/axylo/src/charts/{basic-cartesian,area,bar,donut}.ts`, `packages/axylo/test/{vnext-core-charts,vnext-k2a-format-donut}.test.ts`.
- **Strategy:** Retain & reconcile owned SVG nodes in place across resize and data updates for **Area** (`<linearGradient>` + `<stop>` defs + paths), **Bar** (zero-line + series paths), and **Donut/Pie** (slices, labels, leaders, `Other`, `centerLabel` keyed by stable identity without `beginSvg()` teardown, losing hidden state, or breaking hit/focus maps).
- **Gates:** `resize-12x-mixed < 300 ms` AND `≤ 50%` of matched baseline R/P core (`≤ 245 / 260 ms` stretch); same-node DOM identity assertions; `120 × 12` valid resize acknowledgements.

#### Wave 4C · Niche Dashboard Stretch (`perf_engineer:standard`, with Hard Stop Rule)
- **Owned files:** `packages/axylo/src/charts/{hierarchy-core,treemap,sunburst,radar,funnel,gauge}.ts`, `packages/axylo/test/{vnext-hierarchy,vnext-e1b-polar-funnel}.test.ts`.
- **Strategy:** Profile `multi-8x-niche` per family after 3A. Reuse hierarchy color slots & bounded typed scratch on size-only renders, share projected vertices in `radar.ts`, avoid per-stage temporary arrays in `funnel.ts`. **Stop rule:** skip if 3A already clears the gate, or discard any prototype saving `< 0.25 ms`, adding `> 200 B gz`, or drifting visually.
- **Gates:** `multi-8x-niche ≤ 4.5 / 4.0 ms` R/P core (`≤ 3.5 / 2.8 ms` stretch); `polished radar-3x6 < 2.95 ms` core (`≤ 2.6 ms` stretch).

#### Wave 4D · Central Overlay Handoff (`systems_builder:deep`, after `3B, 4A, 4B`)
- **Owned files:** `packages/axylo/src/shell/runtime.ts`, `packages/axylo/src/charts/{cartesian-core,basic-cartesian}.ts`, `packages/axylo/test/shell-runtime.test.ts`, `tests/dist/stage-sizing.browser.test.ts`.
- **Strategy:** Finish overlay preservation centrally — skip `runtime.ts:263` overlay detach ONLY for internal retained render paths whose DOM reconciliation guarantees stable overlay order & identity, while keeping detach/reattach for custom drivers and preserving `ShellHost.overlay()` + primary `<svg>` focus/event target.
- **Gates:** Single overlay instance, stable z-order, zero detach on qualifying retained updates.

---

### Wave 5 — Retina 2× DPR Raster & Lifecycle / Heap (2 Disjoint Workers after `4D, 4C`)

#### Wave 5A · Retina 2× DPR Off-Main Raster Breakthrough (`perf_engineer:deep`, `perf_breakthrough` recipe)
- **Owned files:** `packages/axylo/src/charts/{cartesian-core,line,basic-cartesian,area,bar,donut}.ts`, `packages/axylo/src/export.ts`, `packages/axylo/test/vnext-k3a-line-zoom.test.ts`, `tests/dist/export.browser.test.ts`.
- **Strategy (trace-led A/B on matched DPR 2 cohort):**
  1. Evaluate exact bounded path spans on dense zoomed paths, dense-only join optimization (`bevel`/`miter` strictly when `> 1 vertex / CSS px`, keeping round joins on sparse lines), and keeping static grid/Y-axis/clip untouched on zoom.
  2. Measure Retina GPU PSS with and without the existing conditional `[data-axylo-dense] { will-change: transform }` rule (`hierarchy/draw.ts`, `bubble.ts`); NEVER add persistent `will-change` / `translateZ(0)` on chart SVGs.
  3. Verify `export.ts` (`toSvgString`/`toPng`) captures all retained/layered marks cleanly, and confirm raster work was eliminated rather than shifted past the trace window.
- **Gates:** Retina off-main zoom & resize **`≤ 60%` of matched baseline** core (`≤ 40%` stretch: ~`1,644 → ≤ 987 / ≤ 658 ms` zoom, ~`1,795 → ≤ 1,077 / ≤ 718 ms` resize); Retina polished zoom main-thread `≤ 56 ms` (`≤ 45 ms` stretch); zoomed-frame pixel witness for solid/dashed seams, dash phase, joins/caps, and adjacent extrema; `canvasBackingBytes === 0`, renderer PSS `≤ 11.5 / 14.5 MiB` R/P, GPU-process PSS delta `≤ +1 MiB`.

#### Wave 5B · Lifecycle 100-Cycle Leak & Dashboard Heap (`systems_builder:deep`)
- **Owned files:** `packages/axylo/src/shell/{runtime,services}.ts`, `packages/axylo/src/features/{tooltip,crosshair,chrome,pointer-frame}.ts`, `packages/axylo/test/{shell-runtime,vnext-s1a-ux-chrome}.test.ts`, `tests/dist/lifecycle.browser.test.ts`.
- **Strategy:** Capture 3 separate diagnostic heap snapshots + retaining-path diffs across Raw, Default, and Polished 100-cycle mount/destroy (covering kept destroyed handles, detached/reparented hosts, queued `ready` tasks, open/pinned tips, and legend shrink). Make optional listener sets/closures lazy and trim retained arrays (`shapes`/`kinds`). **Stop rule:** halt speculative edits after 2 paired cohorts showing zero product-owned retaining path (any missed slope remains an explicit release blocker for investigation).
- **Gates:** Unadjusted leak slope **`< 300 B/c` raw** / **`< 400 B/c` polished**, `0` DOM delta, `0` product-owned detached nodes; `memory-24x-line` JS heap **`≤ 450 KiB` raw / `≤ 600 KiB` polished**.

---

### Wave 6 — Structural Bundle Claw-Back (`-4 to -8 KiB gz`, `subtractive_cutter:standard` + Director `6-caps`)

- **Owned files (`6`):** `packages/axylo/src/{defaults/wrap.ts,features/{chrome,committed,tooltip}.ts,theme/{css,feel-css}.ts,charts/{basic-core,hierarchy-core,polar-core,cartesian,cartesian-core,line,donut,funnel}.ts,hierarchy/sunburst/layout.ts,format/{fast,intl,number}.ts}` + matching unit tests. (Director owns `scripts/size.mjs`, `scripts/build.mjs`, and `tests/dist/{subpaths,tree-shaking,package-contents}.test.ts`.)
- **Order of structural cuts (each measured independently on packed gzip + ref JS+CSS; keep ONLY verified wins with 100% parity):**
  1. **Specialize root-line legend shell (`-0.7 to -1.5 KiB` on root `line only`):** Factor common legend button/delegated-click/mask/roving-focus core once; pass family-specific inference from each wrapper so `export { line } from 'axylo'` tree-shakes donut/funnel/cartesian inference & unused swatch shapes.
  2. **Deduplicate shared chart primitives (`-2.5 to -5.0 KiB` on `everything`):** Share witness/path helpers between `cartesian.ts` and `cartesian-core.ts`; unify SVG emitters (`basic-core.svgChild`, `hierarchy-core.svgAdd`, `chrome.svgEl`); share annular sector math (`polar-core.ts` & `sunburst/layout.ts`); consolidate `acceptedData`/`committed.ts`; share end-truncation helpers.
  3. **Move tooltip-only hooks off lean driver objects (`-0.6 to -1.0 KiB` on `axylo/charts/line`):** Resolve `describe`/`hoverColumn`/`hoverColor` feature-side for built-in line state (retaining custom-driver fallback & exported `lineDriver` semantics).
  4. **Deduplicate formatting & CSS rules:** Share decimal/grouping primitives between `fast.ts` and `number.ts`; trim redundant feel/base CSS selectors while respecting `scripts/build.mjs:49-51`'s 2-literal constraint.
- **Gates (`6` + `6-caps`):**
  - Reclaim **`≥ 4,096 B` net** from clean `C6_P1_SHA` packed `everything` (`≤ 90.0 KiB` core, `< 88.0 KiB` / `≥ 8,192 B` stretch).
  - Packed root `line only`: **`≤ 19.0 KiB` core**.
  - Packed lean `axylo/charts/line`: **`< 12.0 KiB` core**.
  - `features/animate`: **`≤ 2,048 B`** · Bare imports: **`0 B`** · Tighten `scripts/size.mjs` & `tests/dist/*` caps to lock the gains.

---

## 5. Phase 3 — Ambitious Scorecard & Final Certification

### Target Main-Thread CPU Scorecard (`desktop-gpu`, Raw / Polished, ms — Frozen Against Wave 3.0 Cohort)

| Workload | Historical Ref (R / P) | Phase 2 Core Gate (R / P) | Phase 2 Stretch (R / P) | Peer Reference (R / P) |
| :--- | :---: | :---: | :---: | :--- |
| **`hover-1x100k`** (200 ops) | 79.80 / 267.92 | **`< 69*` / `< 180`** | `< 65*` / `≤ 130` | uPlot `69.49` / Chart.js `223.75` |
| **`hover-3x120-multi`** (200 ops) | 93.22 / 284.22 | **`< 73*` / `< 160`** | `< 65*` / `≤ 120` | uPlot `76.92` / Chart.js `187.46` |
| **`stream-w600`** (300 ops) | 139.78 / 153.29 | **`< 90` / `≤ 110`** | `< 80` / `≤ 90` | uPlot `105.23` / Chart.js `289.07` |
| **`zoom-1x100k`** (60 ops) | 41.59 / 41.51 | **`≤ 36` / `≤ 38`** | `≤ 30` / `≤ 32` | uPlot `50.65` / Chart.js `541.46` |
| **`resize-12x-mixed`** (120 ops) | 484.52 / 636.43 | **`< 300 & ≤50%`** | `≤ 245 / ≤ 260` | Chart.js `918.86` / `1,224.00` |
| **`line-1x1m`** (1M pts) | 7.80 / 19.49 | **`≤ 6.5` / `≤ 8.0`** | `< 5.5` / `< 6.5` | uPlot `10.14` / ECharts `96.65` |
| **`multi-24x-line`** | 6.45 / 11.56 | **`≤ 4.5` / `≤ 6.5`** | `≤ 3.2` / `≤ 5.0` | uPlot `6.82` / Chart.js `30.92` |
| **`multi-12x-mixed`** | 4.94 / 10.51 | **`≤ 3.6` / `≤ 6.0`** | `≤ 2.45` / `≤ 4.6` | Chart.js `14.54` / `17.47` |
| **`multi-8x-niche`** | 7.07 / 5.61 | **`≤ 4.5` / `≤ 4.0`** | `≤ 3.5` / `≤ 2.8` | ECharts `24.93` / `26.09` |
| **`scatter-1x10k`** | 7.00 / 7.97 | **`≤ 4.5` / `≤ 4.5`** | `< 3.5` / `< 3.5` | Chart.js `9.84` / `10.40` |
| **`bubble-1x1k`** | 6.46 / 5.92 | **`≤ 4.1` / `≤ 4.3`** | `< 3.5` / `< 3.5` | Chart.js `4.50` / `5.09` |
| **`radar-3x6`** | 2.22 / 4.22 | **`≤ 2.22` / `< 2.95`** | `≤ 2.0` / `≤ 2.6` | Chart.js `2.53` / `2.95` |

*\*Raw hover peer-beating targets are subject to the Wave 3.0 L1 matched `null`-control physical floor check; any floor-bound cell is published explicitly rather than weakening hover witnesses.*

### Certification Commands & Auditors
- **Full matched certification:** `progression.mjs --refs "$C6_P1_SHA,HEAD"` on `desktop-gpu`, `retina-gpu`, and focused `cpu-throttled`/`software-cpu` across `raw,default,polished` with all 6 locked peers (`7 runs / 2 warmups / 3 traces`). Require paired 95% bootstrap ratio CI upper bound `< 1.0` for every `#1` claim; publish Default, null, and unsupported cells explicitly.
- **Release oracles (single candidate SHA, workspace `TMPDIR`):**
  `npm run typecheck && npm run build && npm test && npm run test:dist && npm run test:dist:browser && node scripts/size.mjs --check && node_modules/.bin/vitest run --config apps/gallery/vitest.config.ts && node apps/gallery/build.mjs && node apps/gallery/test/gallery-gate.mjs && node --test --test-isolation=none bench/ref/test/smoke.test.mjs bench/ref/report/report.test.mjs`.
- **Independent Phase 3 Auditors:** `auditor:deep:security_wire` (CSP, Trusted Types, zero chart-owned inline `style` attrs), `auditor:deep:invariant` (WCAG 2.2 AA, roving focus, live regions, tables), `auditor:standard:doc_semantic` (plan & receipts match code), and final cross-provider `reviewer:deep`.
