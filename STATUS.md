# Axylo 1.0 status

Campaign 10 completed at `da74cee` on 4 December 2026. The workspace packages are version `0.0.0`. The table records the Campaign 10 handoff figures.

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

## C11–C16 roadmap to 1.0

| Campaign | Owner decisions available for this checkpoint |
|---|---|
| C11 | Repair the documentation and copy-paste examples, enforce compilation against the public API, and refresh the project checkpoint. |
| C12 | Make the diagnostic log opt-in. The C10 shell currently retains diagnostics and also supports a caller-supplied sink. |
| C13–C16 | Individual campaign assignments are absent from this checkout. |

Across the roadmap, the owner approved four first-class chart additions: `boxplot`, `violin`, `ridgeline` and `horizon`.

The shipping package already has box-plot and violin data transforms under `axylo/stats`. The catalog decisions concern chart entry points. [Shipping package exports](packages/axylo/package.json) · [Statistical transforms](packages/axylo/src/stats.ts)
