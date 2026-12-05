# Axylo 1.0 status

Campaigns 11–15 completed at `a13b949` on 5 December 2026. The workspace packages are version `0.0.0`. The figures below are the C15 handoff figures.

| Measure | C15 checkpoint (`a13b949`) |
|---|---:|
| Unit test files / tests passed | 103 / 1,544 |
| Packed distribution tests passed | 564 |
| Chrome CSP/axe browser tests passed | 34 |
| Bench v3 tests passed | 145 |
| Size-cap rows capped (`scripts/size-caps.json`) | 63 / 63 |
| `axylo/base.css`, gzip -9 | 1,508 B |

## C11–C15 delivered

| Campaign | Delivered |
|---|---|
| C11 | Single-source size-caps registry `scripts/size-caps.json`; SVG-floor and three-tier Bench presets; repaired docs examples; refreshed README and STATUS. |
| C12 | `axylo/base.css` (−6.96% lean cold transfer); single-fetch `showTable()`; Bench v3 base.css and SVG-floor report column. |
| C13 | Non-line speed and memory: implicit parallel arrays (−8 B/row) and O(n) selection (parallel −80%, chord −66%, histogram −43%); sankey layout/hover and tree/hierarchy reuse. |
| C14 | Zero-teardown reuse on the 7 remaining Cartesian charts; 240-cycle lifetime proof; distinct parallel ticks; annotation collision stagger; `touch-action`. |
| C15 | Lean chart entries `boxplot`, `violin`, `ridgeline`, `horizon`; full docs coverage (45 pages, 78 examples); narrow X-tick thinning; `--axylo-axis-size` token. |

C16 remains open.

## Campaign 10 baseline

Campaign 10 completed at `da74cee` on 4 December 2026. The table records the Campaign 10 handoff figures.

| Measure | Campaign 10 checkpoint |
|---|---:|
| Lean line entry, gzipped | 14,085 B |
| All root exports, gzipped | 104,631 B |
| One-million-point line, main-thread CPU | 6.13 ms |
| Unit tests passed | 1,473 |
| Packed distribution tests passed | 516 |
| Browser tests passed | 34 |

Bench v3 measures non-animated entry across its lenses. The library still offers animation through an explicit feature. The local C10 quick-run record for `desktop-gpu / line-1x1m / default` contains one main-thread CPU sample of 6.127 ms. The case is marked partial because critical-path timing was unavailable. Use the profile, fixture and lens when comparing runs. [Methodology](bench/ref/spec/v3/manifest.mjs) · [Motion policy](bench/ref/spec/v3/design.mjs)

The size receipt tracked at `da74cee` identifies an earlier dirty pack at `3187d07` and contains different byte counts. The table preserves the handoff figures separately from that receipt. The counts above describe the historical verification run. [Size measurement implementation](scripts/size.mjs)
