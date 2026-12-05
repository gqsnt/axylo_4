# Axylo 1.0 status

Campaign 24 is the `b73397a` baseline for Campaign 25 (5 December 2026). The workspace packages remain at version `0.0.0`.

## Current checkpoint

| Measure | Value | Source |
|---|---:|---|
| Documentation site | 45 pages, 82 examples | `npm run docs:build` |
| `axylo/charts/line`, gzip -9 cap | 14,144 B | Size caps |
| `axylo/charts/line-base`, gzip -9 cap | 7,552 B | Size caps |
| `axylo/features/animate`, gzip -9 cap | 5,696 B | Size caps |

The tracked size receipt records the C24 handoff. [Size caps](scripts/size-caps.json) · [Size receipt](bench/size-latest.json)

## C17–C25 delivered

The speed ratios come from the campaign records named in the commit titles.

| Campaign | Commit | Delivered |
|---|---|---|
| C17 | `3658ac2` | `axylo/base.css` shrank by 24%. Line releases state on `dispose()` and skips resize observation with an explicit `size`. Bench v3 reports net CPU. |
| C18 | `bf3ada7` | Small charts batch their DOM writes (3.3–18.7×). Experimental `axylo/charts/line-base` weighs 8.2 KB with `axylo/base.css`. |
| C20 | `b032c5c` | The root `line` adds compact ticks, a shared time zone for the axis and readings, end-of-line labels, size buckets and the title, subtitle and source frame. The editorial defaults add 0 B to lean entries. |
| C21 | `95e3416` | Ridgeline and horizon ran 8× faster, calendar 21×, and violin and box plot 2.7×. All 16 `light-dark()` slot inks meet WCAG 4.5:1. A fix releases about 18,000 retained strings. |
| C22 | `79ca979` | Pure-SVG `pixelCull` scatter ran 4.7× faster at one million points. `@axylo/ssr/client` adopts existing server figures through `axylo/shell/adopt` for 30 of 30 drivers. Zoom reads layout 23% less. |
| C23 | `7baeb7a` | `animate()` covers bar, line and area, donut and pie, waterfall, gauge and Sankey. Keyed updates continue through interruptions. Tier 3 charts paint immediately. A default `chart.update()` reads no layout. |
| C24 | `b73397a` | Batched dashboard measurements, zero-layout default line hover with a canvas overlay, and a faster dense SVG line. |
| C25 | In review | Sparse resize reuse, zero-copy native stream appends, smaller core bundles, Tier 2 motion, and editorial line types and examples. |

## Open items

- The Director runs the packed distribution and Chrome suites, including the four new examples and the `resize-12x-mixed` and `stream-w600` probes.

## C15 checkpoint

Campaigns 11–15 completed at `a13b949` on 5 December 2026. The figures below are the C15 handoff figures.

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

C16 recorded these figures in `d7dc268`.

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
