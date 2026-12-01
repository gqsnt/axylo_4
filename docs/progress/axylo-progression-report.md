# Axylo Historical Progression Report (`76084f5 → HEAD`)

**Benchmark Harness:** `bench/ref/progression.mjs` (`axylo-ref/run` v2, interleaved randomized rounds across detached git worktrees)  
**Profile:** `desktop-gpu` (Linux x64, Intel Core i5-13600K P-cores pinned, NVIDIA GeForce RTX 2060 SUPER, Chrome `158.0.8127.88`)  
**Protocol:** 6 historical git milestones × 3 shuffled interleaved rounds (`18` isolated blocks, `51` cases/block, **0 errors**, **0 timeouts**, identical locked toolchain & Chrome binary across all revisions)

> **Interactive HTML Progression Report (Local Artifact):**
> - [progression.html](file:///home/canarit/projects/axylo/bench/ref/results/history/session-xu2erY/progression.html)
> - Raw Markdown Dump: [progression.md](file:///home/canarit/projects/axylo/bench/ref/results/history/session-xu2erY/progression.md)

---

## 1. Milestones Evaluated

| # | Commit | Date | Milestone | Package-Wide Size (Gzip / Brotli) | Raw `line` Size (Gzip) · Cold V8 |
| :-: | :--- | :--- | :--- | :---: | :---: |
| 1 | `76084f5` | 2026-11-29 | Pre-K vNext (`E2-C` parallel coordinates) | `85.5 KB` / `72.9 KB` | `12.52 KB` · `1.27 ms` |
| 2 | `4d3d23e` | 2026-11-29 | K7 Convergence (post-E2 perf & K-suite) | `87.2 KB` / `74.3 KB` | `11.90 KB` · `1.43 ms` |
| 3 | `c1fba6c` | 2026-11-29 | Campaign 2 Certification | `95.0 KB` / `80.6 KB` | `13.18 KB` · `1.43 ms` |
| 4 | `05bb6aa` | 2026-11-29 | Campaign 3 Multi-Package & Parity | `94.8 KB` / `81.0 KB` | `13.26 KB` · `1.55 ms` |
| 5 | `efb6822` | 2026-11-30 | Campaign 4 Certification (`features/interactive` split) | `97.0 KB` / `82.8 KB` | `13.62 KB` · `1.44 ms` |
| 6 | `c96af8a` | 2026-12-01 | Campaign 5 UX Polish + `axylo/features/animate` (`HEAD`) | `105.4 KB` / `89.8 KB` | `14.81 KB` · `1.53 ms` |

---

## 2. Raw Tier Speed & Memory Progression (`76084f5 → HEAD`)

All 17 representative workloads ran across all 6 commits in interleaved blocks (`mainThreadCpuMs` median; `memory-24x-line` live JS heap & `leak-100x-line-3x120` slope):

| Workload | `76084f5` (Pre-K) | `4d3d23e` (K7) | `c1fba6c` (C2) | `05bb6aa` (C3) | `efb6822` (C4) | `c96af8a` (HEAD) | Net Change (`76084f5 → HEAD`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`scatter-1x10k`** | 21.88 ms | 5.56 ms | 4.89 ms | 5.61 ms | 5.81 ms | **5.64 ms** | **3.88× faster (-74.2%)** |
| **`zoom-1x100k`** (60 ops) | 82.52 ms | 37.95 ms | 34.34 ms | 33.30 ms | 39.28 ms | **39.83 ms** | **2.07× faster (-51.7%)** |
| **`line-1x1m`** (1M pts) | 12.75 ms | 11.48 ms | 6.83 ms | 6.64 ms | 6.73 ms | **7.95 ms** | **1.60× faster (-37.6%)** |
| **`line-1x100k`** | 3.81 ms | 2.66 ms | 2.63 ms | 2.75 ms | 2.57 ms | **2.58 ms** | **1.48× faster (-32.3%)** |
| **`treemap-40`** | 1.64 ms | 1.11 ms | 1.15 ms | 1.46 ms | 1.06 ms | **1.18 ms** | **1.39× faster (-28.0%)** |
| **`multi-24x-line`** | 7.53 ms | 5.57 ms | 5.51 ms | 5.95 ms | 5.73 ms | **5.83 ms** | **1.29× faster (-22.6%)** |
| **`stream-w600`** (120 ops) | 171.51 ms | 132.23 ms | 127.73 ms | 122.39 ms | 127.67 ms | **136.20 ms** | **1.26× faster (-20.6%)** |
| **`donut-1x8`** | 1.20 ms | 1.09 ms | 1.03 ms | 0.99 ms | 1.05 ms | **1.05 ms** | **1.14× faster (-12.5%)** |
| **`multi-8x-niche`** | 4.65 ms | 4.28 ms | 4.16 ms | 4.50 ms | 4.06 ms | **4.41 ms** | **1.05× faster (-5.2%)** |
| `line-3x120` | 1.46 ms | 1.31 ms | 1.34 ms | 1.46 ms | 1.32 ms | 1.40 ms | -4.1% |
| `multi-12x-mixed` | 4.97 ms | 3.85 ms | 4.53 ms | 3.78 ms | 3.97 ms | 4.92 ms | -1.0% |
| `bar-3x24` | 1.46 ms | 1.52 ms | 1.38 ms | 1.50 ms | 1.34 ms | 1.49 ms | +2.1% |
| `candlestick-200` | 1.66 ms | 1.54 ms | 1.49 ms | 1.58 ms | 1.45 ms | 1.65 ms | -0.6% |
| `sunburst-40` | 1.30 ms | 1.27 ms | 1.33 ms | 1.17 ms | 1.27 ms | 1.31 ms | +0.8% |
| `sankey-20` | 1.62 ms | 1.38 ms | 1.54 ms | 1.34 ms | 1.61 ms | 1.67 ms | +3.1% |
| **`memory-24x-line` (JS Heap)** | 854.2 KiB | 487.1 KiB | 545.0 KiB | 546.6 KiB | 550.2 KiB | **558.3 KiB** | **-34.6% JS Heap** |
| **`memory-24x-line` (Canvas)** | 0 B | 0 B | 0 B | 0 B | 0 B | **0 B** | 0 B (SVG native) |
| `leak-100x-line-3x120` | 311 B/c | 497 B/c | 474 B/c | 474 B/c | 494 B/c | 623 B/c | +312 B/c (still lowest of all libs) |

---

## 3. Polished Tier Progression (`efb6822 → HEAD`)

Prior to Campaign 4 (`efb6822`), `axylo/features/interactive` was not yet a standalone public export (`bench/ref/` faithfully marks `76084f5`–`05bb6aa` as `not-in-rev` for the Polished tier rather than fabricating compatibility shims). Comparing Campaign 4 (`efb6822`) to Campaign 5 + Animate (`c96af8a`):

| Workload (`polished`) | `efb6822` (Campaign 4) | `c96af8a` (HEAD) | Delta | Notes |
| :--- | :---: | :---: | :---: | :--- |
| `line-3x120` | 1.55 ms | 2.66 ms | +1.11 ms | Campaign 5 UX/contrast/focus polish cost |
| `line-1x100k` | 2.90 ms | 4.24 ms | +1.34 ms | Campaign 5 interactive mount overhead |
| **`line-1x1m`** | **6.89 ms** | **18.43 ms** | **+11.54 ms** | **#1 Future Perf Target** (reclaim to ~7 ms) |
| `bar-3x24` | 1.56 ms | 2.66 ms | +1.10 ms | Campaign 5 UX/hover polish |
| `donut-1x8` | 1.15 ms | **1.12 ms** | **-0.03 ms** | Neutral / faster |
| **`scatter-1x10k`** | **3.24 ms** | **7.45 ms** | **+4.21 ms** | **#2 Future Perf Target** (reclaim to ~3.5 ms) |
| `multi-24x-line` | 7.62 ms | 11.60 ms | +3.98 ms | Scales with per-chart interactive mount |
| `multi-12x-mixed` | 5.58 ms | 9.41 ms | +3.83 ms | Scales with per-chart interactive mount |
| `multi-8x-niche` | 4.20 ms | 5.13 ms | +0.93 ms | Modest overhead |
| `zoom-1x100k` | 39.82 ms | 42.78 ms | +2.96 ms | Still 13.0×–35.2× faster than peers |
| `stream-w600` | 132.53 ms | **130.69 ms** | **-1.84 ms** | Slightly faster |

---

## 4. Key Takeaways for Future Campaigns

1. **Major Wins Locked In (`76084f5 → HEAD`):**
   - **3.88× faster `scatter-1x10k`**, **2.07× faster `zoom-1x100k`**, **1.60× faster `line-1x1m`**, **1.48× faster `line-1x100k`**, **1.29× faster `multi-24x-line`**, and **-34.6% JS heap** on 24-chart dashboards.
2. **Exact Regression Pointer Caught Automatically:**
   - Between `efb6822` (Campaign 4) and `c96af8a` (Campaign 5 UX polish), `polished line-1x1m` added `+11.54 ms` (`6.89 ms → 18.43 ms`) and `polished scatter-1x10k` added `+4.21 ms` (`3.24 ms → 7.45 ms`). Even with this overhead Axylo remains 5.0×–14.2× faster than peers on `polished line-1x1m`, and future perf work can isolate and eliminate that exact commit-range overhead cleanly.
3. **Permanent Reusable Baseline:**
   - Any future commit can be appended to the exact same command (`node bench/ref/progression.mjs --refs 76084f5,4d3d23e,c1fba6c,05bb6aa,efb6822,c96af8a,<NEW_SHA> ...`) for an apple-to-apple interleaved comparison on the same sealed spec.
