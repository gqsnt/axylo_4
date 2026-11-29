# Axylo vNext Post-E2 K-Suite (`K0` → `K7`) Certification Ledger

- **Branch:** `vnext/phase-m-modular`
- **Certified Code Commit:** `2895e28` (`vnext-k7-r1-green` → `vnext-k7-certified`)
- **Date:** 2026-11-29
- **Browser / Runtime:** Chrome `158.0.8127.88` (Headless, Software + GPU, DPR 1 & DPR 2), Node `24.21.0`
- **Frozen Shell Contract (`packages/axylo/src/shell/contracts.ts`):** **0 lines modified** across `K0`–`K7`
- **External Dependencies:** **0** (`dependencies: {}`)
- **Bare Import Overhead (`import 'axylo'` + all 48 public subpaths):** **0 B minified / 0 B gz9**

---

## 1. Executive Summary: From `K0` Baseline to `K7` Certified (Real Chrome 158)

| Workload | `K0` Baseline (`fdb463e`) | **`K7` Certified (`2895e28`)** | **`K7` vs `K0`** | Competitor Baseline | **`K7` vs Competitor** |
|---|---:|---:|---:|---:|---:|
| **`P1` (`3×120` line, `axylo-esm`)** | `11.24 ms`, `273 KiB` heap, `6.68 MiB` PSS | **`4.52 ms`**, **`258 KiB`** heap, **`3.48 MiB`** PSS | **`-59.8%` speed, `-47.9%` PSS** | `uPlot`: `7.73 ms`, `283 KiB`, `4.55 MiB` PSS | **`-39.1%` speed, `-8.9%` heap, `-17.0%` PSS, `-81.6%` GPU** |
| **`P5` (`24×` dashboard, SW DPR 1)** | `18.17 ms`, `894 KiB` heap, `13.24 MiB` PSS | **`10.57–11.78 ms`**, **`506 KiB`** heap, **`9.27 MiB`** PSS | **`-35–44%` speed, `-43.4%` heap, `-29.7%` PSS** | `uPlot`: `30.15 ms`, `1.02 MiB` heap, `22.08 MiB` PSS | **`-64.9%` speed (2.85×), `-51.7%` heap, `-58.0%` PSS** |
| **`P5` (`24×` dashboard, SW DPR 2)** | — | **`12.97 ms`**, **`525 KiB`** heap, **`9.11 MiB`** PSS | — | `uPlot`: `41.28 ms`, `1.02 MiB` heap, `47.53 MiB` PSS | **`-68.6%` speed (3.18×), `-49.8%` heap, `-80.8%` PSS** |
| **`P5` (`24×` dashboard, GPU DPR 1)** | — | **`10.75 ms`**, **`5.38 MiB`** PSS, **`5.0 KiB`** GPU | — | `uPlot`: `25.23 ms`, `9.22 MiB` PSS, `163.5 KiB` GPU | **`-57.4%` speed (2.35×), `-41.6%` PSS, `-96.9%` GPU** |
| **`donut` (`1×8`, `axylo-esm`)** | `9.90 ms`, `6.47 MiB` PSS | **`4.30 ms`**, **`182 KiB`** heap, **`3.45 MiB`** PSS | **`-56.6%` speed, `-46.7%` PSS** | `Chart.js`: `12.59 ms`, `359 KiB` heap | **`-65.8%` speed (2.93×), `-49.3%` heap** |
| **`P2-100k` (`1×100k` line)** | `13.89 ms`, `381 KiB` heap, `7.60 MiB` PSS | **`7.31 ms`**, **`272 KiB`** heap, **`4.04 MiB`** PSS | **`-47.4%` speed, `-28.6%` heap, `-46.8%` PSS** | `uPlot`: `14.07 ms`, `4.49 MiB` PSS | **`-48.0%` speed (1.92× faster)** |
| **`P2-1M` (`1×1M` line)** | `23.40 ms` | **`15.94–16.46 ms`**, **`272 KiB`** heap, **`4.17 MiB`** PSS | **`-31.9%` speed** | `uPlot`: `19.62–19.98 ms`, `4.38–4.62 MiB` PSS | **`-18%` speed, `-5%` PSS, `-85%` GPU** |
| **`zoom-100k`** | `1.52 ms/step` | **`1.37 ms/step`** (SW DPR 1), **`1.25 ms/step`** (SW DPR 2), **`1.22 ms/step`** (GPU DPR 2) | **`-9.9%` to `-19.7%`**, `0` dropped frames | `uPlot`: `1.02` (SW DPR 1), `1.35` (SW DPR 2) | **Beats `uPlot` at SW DPR 2 (`-7.2%`); `0` frames over threshold** |
| **`P3` (`stream-w600`)** | `0.615 ms/upd` | **`0.504 ms/upd`** (`0.082 ms/upd` Axylo JS, `0` late frames) | **`-18.0%` total (`-73%` Axylo JS)** | `uPlot`: `0.467 ms/upd` (`createTaskMs 8.73` vs `6.63 ms`) | **Within `0.037 ms` of Chrome frame floor; `-24.1%` create time** |
| **`scatter-10k` (`axylo-svg`)** | `31.46 ms` taskMs, `1,633` DOM nodes | **`19.11 ms`** taskMs (`13.75 ms` readyFrameMs), **`79` DOM nodes** | **`-39.3%` taskMs, `-95.2%` DOM nodes** | — | — |
| **`area-100k` (`axylo-esm`)** | `13.72 ms` (`K4`) | **`11.02 ms`** (`scriptMs 8.70 ms`), `292 KiB` heap, `-8 B/row` baseline | **`-19.7%` speed (`K4→K7`)** | — | — |
| **`W-theme` (`3×120`)** | `1.41 ms/toggle`, `1` DOM mut | **`1.01 ms/toggle`**, **`0` DOM mutations**, `1` frame | **`-28.6%`**, `0` mutations | — | Live CSS custom properties, 0 JS redraws |
| **`graph-2k` (E2 holdout)** | `495 ms` (`K0`) / `449.7 ms` (`K2`) | **`89.55 ms`** (`scriptMs 80.60 ms`, bit-deterministic BH `80` iters) | **`-80.1%` to `-81.9%` (5.0–5.5× faster)** | — | — |
| **`parallel-10k` (E2 holdout)** | `25.8–32.2 ms` (`K0`) / `22.80 ms` (`K2`) | **`11.75 ms`** (`scriptMs 9.13 ms`), `51` DOM nodes | **`-54%` to `-63%` (`-48.5%` vs `K2`)** | — | — |
| **`chord` / `sankey` (E2 holdouts)** | `11.4–12.4 ms` / `12.3–15.2 ms` (`K0`) | **`5.58 ms`** / **`6.2–7.3 ms`** | **`-51%` to `-55%`** | — | — |

---

## 2. Platform Counter Verification (`K0` → `K7`, Untimed Probe)

| Counter (`P1` Fixed / `P5` Marginal per chart) | `K0` (`fdb463e`) | **`K7` (`2895e28`)** | Target | Status |
|---|---:|---:|---:|---|
| `intlConstructions` | `3` fixed / `2.0` marginal (`49` in `P5`) | **`0` fixed / `0` marginal** | `0 / 0` | PASS |
| `getComputedStyleCalls` | `1` fixed / `0` marginal | **`0` fixed / `0` marginal** | `0 / 0` | PASS |
| `docMutationRecords` | `34` fixed / `21.5` marginal (`528` in `P5`) | **`1` fixed / `1.0` marginal (`24` in `P5`)** | `1 / 1` | PASS |
| `connectedInsertions` | `34` fixed / `21.5` marginal | **`1` fixed / `1.0` marginal** | `1 / 1` | PASS |
| `cssRuleCount` | `131` | **`45`** (`-65.6%`) | pruned | PASS |
| `hasSelectorCount` | `4` | **`0`** | `0` | PASS |
| `W-theme mutationsPerToggle` | `1` | **`0`** (`1` frame to new color) | `0` | PASS |

---

## 3. Packed Distribution Sizes (esbuild minify + gzip-9, `0 B` drift vs release)

| Entrypoint | Minified B | Gzip-9 B | Total KiB | Target KiB | Status |
|---|---:|---:|---:|---:|---|
| `import 'axylo'` (bare import, all 48 exports) | `0` | `0` | `0.00` | `0` | PASS |
| `style.css` (`axylo/style.css`) | `4,909` | `1,455` | `1.42` | — | PASS (`-57.0%` vs `K0`) |
| `line only` (`export { line } from 'axylo'`) | `24,299` | `10,737` | `10.49` | `12` | PASS |
| `axylo/charts/line` | `24,803` | `10,973` | `10.72` | `12` | PASS |
| `axylo/charts/donut` / `pie` | `18,828` / `18,671` | `8,326` / `8,268` | `8.13` / `8.07` | `10` | PASS |
| `axylo/charts/heatmap` / `radar` | `17,756` / `18,518` | `8,055` / `7,989` | `7.87` / `7.80` | `14` | PASS |
| `axylo/charts/scatter` / `area` / `bar` | `23,520` / `25,315` / `25,083` | `10,467` / `11,179` / `10,969` | `10.22` / `10.92` / `10.71` | `12–14` | PASS |
| `axylo/parallel` | `25,008` | `10,731` | `10.48` | `16` | PASS |
| `axylo/network` (`tree` + `dendrogram` + `icicle` + `graph`) | — | `<= 18,944` | `<= 18.50` | `18.5` | PASS |
| `everything` (`export * from 'axylo'`, all 30 charts + 8 features) | `221,252` | `81,169` | `79.27` | `80` | PASS |

---

## 4. Phase-by-Phase Milestone Ledger & Ratchet Decisions

| Phase | Tag / Commit | Key Changes | Real-Chrome Ratchet Verdict |
|---|---|---|---|
| **`K0`** | `vnext-k0-green` (`fdb463e`) | Harness `vnextTreeProdPlugin` (`0 B` drift), deterministic renderer PID attribution, `axylo-esm` subpath adapter, `svgStrokes` chunk/transform support, `probe=counters`, 5 E2 holdouts. | Sealed baseline artifact (`20261129T085734Z-fdb463e6-1db841`), 13/13 Chrome sessions passed. |
| **`K1`** | `vnext-k1-green` (`e4d85ca`) | `K1a` CSS prune (`-67.6%` raw / `-57.0%` gz9, `0` `:has()`, `0` `@container`); `K1b` `svgOf`/`readPointOf` decoupling (`0 B` of `line.ts` in `donut+tooltip`/`zoom`); `K1c` `band-path.ts` split (ablation-rejected `palette-vars` split). | `everything` `-2.23 KiB` gz9, `script tag` `-3.75 KiB`, all 5 gates green. |
| **`K2`** | `vnext-k2-green` (`5596967`) | `K2a` zero-ICU `format/fast.ts` + donut double-draw fix; `K2b` detached first paint + `<axylo-shell-sentinel>` + single Frame-1 `summary()`; `K2c+K2d` `cssTheme: true` opt-out across 27 CSS-binding drivers + drop dead `spec.paths` + single `handleEvent`. | **MASSIVE WIN:** `P1 -59.8%`, `P5 -35–44%` / `-43.4%` heap, `donut -56.6%`, `P2-100k -40.8%`, `W-theme -28.6%` (`0` mutations), all platform counters at theoretical floor. |
| **`K3`** | `vnext-k3-green` (`975f712`) | `K3a` fused ingest + lazy `B=32` block-extremum index + `nextBucketX` + fast integer tenths (specialized `order === null` hot loop after Chrome ratchet caught `+6%` cold regression); `K3b` identity-array elimination (`-1.2 MB` at 100k) + multiplicative hash bitset (fixed `16381` aliasing bug caught by Chrome ratchet); `K3c` dual-tree squared-distance Barnes–Hut in `graph.ts`, quickselect in `parallel.ts`, sankey/chord cleanup. | **ACCEPTED after surgical fixes:** `scatter-10k -39.3%` & `-95.2%` DOM nodes (`1,633→79`), `P2-100k -13.5%`, `zoom-100k -13.2%`, `graph-2k -80.1%`, `parallel-10k -34.7%`, `chord -15.2%`. |
| **`K4`** | `vnext-k4-green` (`7dd1c07`) | `WeakMap`-branded trusted ring delta, O(1) monotonic-deque sliding Y-extent, X-tick label cache, horizontal-only 32-pt translating SVG chunks with auto-collapse & origin rebase; broke `line.ts ↔ stream.ts` circular import. | **ACCEPTED:** `P3` `0.596 → 0.504 ms/upd` (`-15.3%`, `0` late frames, Axylo JS `-73%` to `0.082 ms/upd`). |
| **`K5`** | `vnext-k5-green` (`255a384`) | `K5a` nullable zero baseline (`Band.start: ArrayLike<number> | null`, `-8 B/row`) + bar/area scratch reuse; `K5-Verify` 2,500-cycle `lifecycle` + 2,550-cycle 30-chart CDP forced-GC leak audit (`destroy`, `replaceChildren`, `reparent`). | **ACCEPTED:** `area-100k` `-7.7%` scriptMs, `area`/`bar` smaller gz9; `0` retained DOM nodes, `0` listeners, `0` observers, `0` leaked JS chart objects across all 30 charts. |
| **`K6`** | `vnext-k6-green` (`255a384`) | Paired SW + GPU rasterization and DPR 1 & DPR 2 Chrome audit (`P5`, `zoom-100k`, `scatter-10k`), `will-change` heavy-path gating audit, `<clipPath>` kept intact. | **CERTIFIED:** `P5` SW DPR 2 `3.18×` faster & `-80.8%` PSS vs `uPlot`; GPU DPR 1 `2.35×` faster & `-96.9%` GPU PSS; `zoom-100k` beats `uPlot` at SW DPR 2 (`1.25 vs 1.35 ms/step`), `0` dropped frames. |
| **`K7`** | `vnext-k7-certified` (`2895e28`) | **2-Round Independent Distinct-Provider Red-Team Convergence Proof** (`opus-5.5-high` [Anthropic] vs `sol-6.2-high` [OpenAI]). | **CONVERGED (`< +5.0 pp`):** Round 1 challenges (`area-100k -13.5%`, `parallel-10k -15.2%`) accepted (`2895e28`); Round 2 Anthropic declared `CONVERGED` (refuting stroke-cap in Chrome `10.7→14.7 ms`), OpenAI sole remaining challenge (`P2-1M` galloping binary search) empirically refuted on real Chrome AB/BA (`15.94→16.47 ms`, `G < 0`) and reverted. |

---

## 5. K7 Adversarial Convergence Proof Record

- **Round 1 (`vnext-k6-green` @ `255a384`):**
  - Challenger A (`opus-5.5-high`, Anthropic): **`CONVERGED (< +5.0 pp)`** across all workloads.
  - Challenger B (`sol-6.2-high`, OpenAI): **`CHALLENGE_FOUND (>= +5.0 pp)`** — identified `area-100k` (`band-path.ts` column-stepping) and `parallel-10k` (`parallel.ts` single-pass per-axis stats).
  - **Resolution:** Both implemented cleanly, verified byte-identical, passed all 5 Director gates, and confirmed on 12-block real Chrome AB/BA: `area-100k` `-13.5%` (`G ≈ +7.5 pp`) and `parallel-10k` `-15.2%` (`G ≈ +13.1 pp`) → committed as `vnext-k7-r1-green` (`2895e28`).
- **Round 2 (`vnext-k7-r1-green` @ `2895e28`):**
  - Challenger A (`opus-5.5-high`, Anthropic): **`CONVERGED (< +5.0 pp)`** across every workload class (`scatter-10k <= +4 pp` after empirically refuting round-capped strokes in real Chrome at `10.7 ms → 14.7 ms`, `graph-2k < +2 pp`, `P2-1M < +3 pp`, `zoom < +2 pp`, `P3 < +1 pp`, `area/parallel/P1/P5/donut/W-theme < +3 pp`).
  - Challenger B (`sol-6.2-high`, OpenAI): Bounded every other workload `< +5.0 pp` and proposed one final challenge on `P2-1M` (galloping binary search of pixel-bucket boundaries with Y-only inner loop).
  - **Resolution:** Implemented cleanly (`+182 B` gz9, `772/772` unit tests green) and tested in 12-block real Chrome AB/BA vs `2895e28`: `15.94 ms → 16.47 ms` (`+3.3%`, 95% CI `[-1.48, +3.13]`, `G < 0`). **Empirically refuted and reverted cleanly**, sealing **`2895e28`** as Pareto-converged (`< +5.0 pp` across every individual canonical and holdout workload under all hard vetoes and guardrails).

---

## 6. Final Release Certification Gates

All 5 Director gates verified green on certified tree:
1. `./tools/loupe verify`: **772 / 772** unit & property tests PASS.
2. `npm run typecheck`: **0** TypeScript errors across `packages/axylo`, `docs/api`, and `tests/dist`.
3. `node scripts/size.mjs --check`: **0** size overruns, **0 B** drift vs release recipe, **0 B** bare imports across all 48 exports.
4. `npm run test:dist`: **459 / 459** packed tarball, tree-shaking, condition, bundler (esbuild / Rollup 4 / Webpack 5 / Vite), Node, and type checks PASS.
5. `npm run test:dist:browser`: **24 / 24** real Chrome packed checks PASS (all 30 charts under strict CSP, `axe-core` WCAG 2.2 AA including `target-size`, keyboard navigation, accessible tables, `forced-colors`, `sync`, `export` CSV/SVG/PNG, dev/prod IIFE + ESM flavours).
