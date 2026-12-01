# Axylo benchmark report

2026-12-01T06:09:08.602Z  
Chrome 158.0.8127.88 · Node v24.21.0 · linux/x64 · 13th Gen Intel(R) Core(TM) i5-13600K · 5 runs + 1 warmups · 1440 × 1440, DPR 1  
Axylo 0.0.0 · uPlot 1.6.32 · Chart.js 4.6.1 · ECharts 6.1.0 · esbuild 0.28.2 · playwright-core 1.65.1  
Axylo build packages/axylo/dist

Timings are median / p95 in milliseconds. Ratios compare Axylo with the library in the same cell.

## Raw

### Chart-by-chart

| Scenario | Unit | uPlot | Chart.js | ECharts | Axylo |
| --- | --- | --- | --- | --- | --- |
| line-3x120 | ms/mount | 13.80 / 14.06 (Axylo 1.04× slower) | 14.40 / 14.48 (Axylo ≈ equal) | 14.60 / 16.08 (Axylo 1.01× faster) | 14.40 / 14.50 |
| line-1x100k | ms/mount | 14.60 / 14.96 (Axylo 1.01× faster) | 19.80 / 24.44 (Axylo 1.38× faster) | 13.30 / 14.26 (Axylo 1.08× slower) | 14.40 / 14.80 |
| line-1x1m | ms/mount | 14.70 / 14.88 (Axylo 1.05× faster) | Unsupported/timeout policy (Unsupported/timeout policy for Chart.js at 1,000,000 points) | 16.50 / 22.58 (Axylo 1.18× faster) | 14.00 / 14.28 |
| hover-1x100k | ms/event | 0.00 / 0.08 | 0.05 / 0.10 | 0.10 / 0.19 | 0.00 / 0.00 |
| zoom-1x100k | ms/step | 16.65 / 16.69 (Axylo ≈ equal) | 16.45 / 16.62 (Axylo 1.01× slower) | 16.70 / 16.70 (Axylo 1.01× faster) | 16.60 / 16.60 |
| stream-w600 | ms/frame | 16.65 / 16.69 (Axylo ≈ equal) | 16.70 / 16.70 (Axylo ≈ equal) | 16.70 / 16.70 (Axylo ≈ equal) | 16.70 / 16.70 |
| area-3x120 | ms/mount | — | 14.80 / 15.00 (Axylo 1.03× slower) | 14.60 / 15.02 (Axylo 1.04× slower) | 15.20 / 15.30 |
| bar-3x24 | ms/mount | — | 14.40 / 14.50 (Axylo 1.03× slower) | 14.90 / 15.06 (Axylo ≈ equal) | 14.90 / 15.00 |
| donut-1x8 | ms/mount | — | 14.60 / 14.70 (Axylo 1.06× faster) | 14.80 / 15.06 (Axylo 1.07× faster) | 13.80 / 14.64 |
| scatter-1x10k | ms/mount | — | 24.20 / 26.10 (Axylo 1.79× faster) | 13.60 / 21.24 (Axylo 1.01× faster) | 13.50 / 14.54 |
| candlestick-200 | ms/mount | — | — | 14.70 / 14.96 (Axylo 1.01× faster) | 14.50 / 14.82 |
| heatmap-24x7 | ms/mount | — | — | 14.00 / 14.16 (Axylo 1.06× slower) | 14.90 / 15.06 |
| radar-3x6 | ms/mount | — | — | 14.50 / 14.78 (Axylo 1.02× slower) | 14.80 / 15.32 |
| treemap-40 | ms/mount | — | — | 13.50 / 14.84 (Axylo 1.11× slower) | 15.00 / 15.08 |
| sunburst-40 | ms/mount | — | — | 13.30 / 14.36 (Axylo 1.13× slower) | 15.00 / 15.26 |
| sankey-20 | ms/mount | — | — | 13.40 / 14.20 (Axylo 1.12× slower) | 15.00 / 15.18 |
| gauge-1 | ms/mount | — | — | 14.10 / 14.76 (Axylo 1.08× slower) | 15.20 / 15.38 |
| funnel-6 | ms/mount | — | — | 14.30 / 15.12 (Axylo 1.04× slower) | 14.90 / 15.14 |
| graph-40 | ms/mount | — | — | 14.70 / 15.78 (Axylo 1.02× slower) | 15.00 / 15.24 |
| parallel-1000 | ms/mount | — | — | 18.10 / 22.26 (Axylo 1.25× faster) | 14.50 / 14.94 |

### Multi-chart

| Scenario | Unit | uPlot | Chart.js | ECharts | Axylo |
| --- | --- | --- | --- | --- | --- |
| multi-24x-line | ms/mount | 10.60 / 14.40 (Axylo 1.01× faster) | 35.80 / 46.68 (Axylo 3.41× faster) | 37.70 / 39.82 (Axylo 3.59× faster) | 10.50 / 10.50 |
| multi-12x-mixed | ms/mount | — | 18.00 / 19.24 (Axylo 1.29× faster) | 20.40 / 24.40 (Axylo 1.46× faster) | 14.00 / 14.08 |
| multi-8x-niche | ms/mount | — | — | 19.20 / 23.70 (Axylo 1.47× faster) | 13.10 / 13.98 |

## Default

### Chart-by-chart

| Scenario | Unit | uPlot | Chart.js | ECharts | Axylo |
| --- | --- | --- | --- | --- | --- |
| line-3x120 | ms/mount | 14.70 / 14.88 (Axylo 1.01× slower) | 13.00 / 13.48 (Axylo 1.14× slower) | 13.70 / 22.88 (Axylo 1.08× slower) | 14.80 / 15.06 |
| line-1x100k | ms/mount | 14.60 / 14.78 (Axylo ≈ equal) | 988.20 / 999.50 (Axylo 67.68× faster) | 774.10 / 803.72 (Axylo 53.02× faster) | 14.60 / 14.88 |
| line-1x1m | ms/mount | 14.70 / 14.98 (Axylo 1.01× slower) | Unsupported/timeout policy (Unsupported/timeout policy for Chart.js at 1,000,000 points) | 12,847.40 / 13,315.04 (Axylo 868.07× faster) | 14.80 / 14.88 |
| hover-1x100k | ms/event | 0.30 / 0.40 (Axylo 1.83× slower) | 224.35 / 225.42 (Axylo 407.91× faster) | 13.35 / 14.54 (Axylo 24.27× faster) | 0.55 / 0.60 |
| zoom-1x100k | ms/step | 16.65 / 16.69 (Axylo ≈ equal) | 133.45 / 138.51 (Axylo 8.04× faster) | 690.50 / 698.35 (Axylo 41.60× faster) | 16.60 / 16.65 |
| stream-w600 | ms/frame | 16.70 / 16.70 (Axylo ≈ equal) | 16.70 / 16.70 (Axylo ≈ equal) | 16.70 / 16.70 (Axylo ≈ equal) | 16.70 / 16.70 |
| area-3x120 | ms/mount | — | 12.80 / 12.90 (Axylo 1.16× slower) | 14.60 / 14.86 (Axylo 1.01× slower) | 14.80 / 14.88 |
| bar-3x24 | ms/mount | — | 14.10 / 14.42 (Axylo 1.05× slower) | 64.50 / 64.74 (Axylo 4.36× faster) | 14.80 / 14.98 |
| donut-1x8 | ms/mount | — | 14.40 / 14.78 (Axylo 1.05× slower) | 48.00 / 48.18 (Axylo 3.18× faster) | 15.10 / 15.18 |
| scatter-1x10k | ms/mount | — | 100.20 / 120.16 (Axylo 7.11× faster) | 12.90 / 16.98 (Axylo 1.09× slower) | 14.10 / 14.44 |
| candlestick-200 | ms/mount | — | — | 13.90 / 15.04 (Axylo 1.03× slower) | 14.30 / 14.86 |
| heatmap-24x7 | ms/mount | — | — | 14.00 / 14.16 (Axylo 1.06× slower) | 14.80 / 14.90 |
| radar-3x6 | ms/mount | — | — | 12.80 / 14.66 (Axylo 1.15× slower) | 14.70 / 15.18 |
| treemap-40 | ms/mount | — | — | 14.40 / 14.70 (Axylo 1.02× slower) | 14.70 / 15.10 |
| sunburst-40 | ms/mount | — | — | Error (page.evaluate: Error: No visible data marks in 1:sunburst     at Object.x [as mount] (http://127.0.0.1:40143/default/echarts/chart.js:39:115513)     at async &lt;anonymous&gt;:381:23) | 15.40 / 15.56 |
| sankey-20 | ms/mount | — | — | 30.90 / 31.00 (Axylo 2.12× faster) | 14.60 / 14.92 |
| gauge-1 | ms/mount | — | — | 14.50 / 15.56 (Axylo 1.05× slower) | 15.20 / 15.30 |
| funnel-6 | ms/mount | — | — | Error (page.evaluate: Error: No visible data marks in 1:funnel     at Object.x [as mount] (http://127.0.0.1:40143/default/echarts/chart.js:39:115513)     at async &lt;anonymous&gt;:381:23) | 15.00 / 15.08 |
| graph-40 | ms/mount | — | — | Error (page.evaluate: Error: No visible data marks in 1:graph     at Object.x [as mount] (http://127.0.0.1:40143/default/echarts/chart.js:39:115513)     at async &lt;anonymous&gt;:381:23) | 14.10 / 14.46 |
| parallel-1000 | ms/mount | — | — | 13.80 / 15.00 (Axylo 1.07× slower) | 14.70 / 15.12 |

### Multi-chart

| Scenario | Unit | uPlot | Chart.js | ECharts | Axylo |
| --- | --- | --- | --- | --- | --- |
| multi-24x-line | ms/mount | 10.80 / 15.08 (Axylo 1.20× slower) | 114.80 / 119.92 (Axylo 8.83× faster) | 106.50 / 123.62 (Axylo 8.19× faster) | 13.00 / 13.20 |
| multi-12x-mixed | ms/mount | — | 48.40 / 69.66 (Axylo 4.00× faster) | 127.60 / 131.32 (Axylo 10.55× faster) | 12.10 / 13.60 |
| multi-8x-niche | ms/mount | — | — | Error (page.evaluate: Error: No visible data marks in 5:sunburst, 8:funnel     at Object.x [as mount] (http://127.0.0.1:40143/default/echarts/chart.js:39:115513)     at async &lt;anonymous&gt;:381:23) | 14.00 / 14.18 |

## Polished

### Chart-by-chart

| Scenario | Unit | Chart.js | ECharts | Axylo |
| --- | --- | --- | --- | --- |
| line-3x120 | ms/mount | 14.60 / 14.68 (Axylo 1.01× slower) | 14.90 / 15.20 (Axylo 1.01× faster) | 14.70 / 15.12 |
| line-1x100k | ms/mount | 36.10 / 41.48 (Axylo 2.41× faster) | 95.70 / 112.70 (Axylo 6.38× faster) | 15.00 / 15.10 |
| line-1x1m | ms/mount | Unsupported/timeout policy (Unsupported/timeout policy for Chart.js at 1,000,000 points) | 1,742.30 / 1,784.86 (Axylo 177.79× faster) | 9.80 / 15.08 |
| hover-1x100k | ms/event | 0.80 / 0.90 (Axylo 2.67× faster) | 4.45 / 4.58 (Axylo 14.83× faster) | 0.30 / 0.39 |
| zoom-1x100k | ms/step | 28.95 / 29.11 (Axylo 1.74× faster) | 67.20 / 68.31 (Axylo 4.04× faster) | 16.65 / 16.65 |
| stream-w600 | ms/frame | 16.60 / 16.69 (Axylo 1.01× slower) | 16.70 / 16.70 (Axylo ≈ equal) | 16.70 / 16.70 |
| area-3x120 | ms/mount | 14.20 / 14.50 (Axylo 1.04× slower) | 14.60 / 14.76 (Axylo 1.01× slower) | 14.70 / 14.78 |
| bar-3x24 | ms/mount | 14.50 / 14.78 (Axylo ≈ equal) | 14.60 / 14.94 (Axylo 1.01× faster) | 14.50 / 14.68 |
| donut-1x8 | ms/mount | 14.60 / 14.88 (Axylo 1.02× slower) | 14.50 / 14.94 (Axylo 1.03× slower) | 14.90 / 15.06 |
| scatter-1x10k | ms/mount | 25.10 / 27.44 (Axylo 1.96× faster) | 10.90 / 14.48 (Axylo 1.17× slower) | 12.80 / 13.86 |
| candlestick-200 | ms/mount | — | 14.80 / 14.96 (Axylo 1.02× slower) | 15.10 / 15.38 |
| heatmap-24x7 | ms/mount | — | 11.20 / 11.90 (Axylo 1.33× slower) | 14.90 / 15.10 |
| radar-3x6 | ms/mount | — | 13.00 / 14.82 (Axylo 1.15× slower) | 14.90 / 15.18 |
| treemap-40 | ms/mount | — | 13.30 / 14.96 (Axylo 1.13× slower) | 15.00 / 15.08 |
| sunburst-40 | ms/mount | — | 13.90 / 14.96 (Axylo 1.08× slower) | 15.00 / 15.34 |
| sankey-20 | ms/mount | — | 13.80 / 14.68 (Axylo 1.07× slower) | 14.80 / 15.06 |
| gauge-1 | ms/mount | — | 14.60 / 14.76 (Axylo 1.03× slower) | 15.10 / 15.28 |
| funnel-6 | ms/mount | — | 14.40 / 14.48 (Axylo 1.04× slower) | 15.00 / 15.38 |
| graph-40 | ms/mount | — | 14.00 / 14.38 (Axylo 1.02× slower) | 14.30 / 14.72 |
| parallel-1000 | ms/mount | — | 14.30 / 19.34 (Axylo 1.01× faster) | 14.10 / 14.74 |

### Multi-chart

| Scenario | Unit | Chart.js | ECharts | Axylo |
| --- | --- | --- | --- | --- |
| multi-24x-line | ms/mount | 36.80 / 39.24 (Axylo 3.29× faster) | 44.40 / 53.34 (Axylo 3.96× faster) | 11.20 / 11.76 |
| multi-12x-mixed | ms/mount | 19.80 / 22.48 (Axylo 1.49× faster) | 26.20 / 31.32 (Axylo 1.97× faster) | 13.30 / 15.80 |
| multi-8x-niche | ms/mount | — | 22.10 / 26.52 (Axylo 1.80× faster) | 12.30 / 12.60 |

## Bundle size

Totals are bytes, including published CSS where required. Axylo size is its gzip total divided by the library’s gzip total for the same entry and tier.

| Workload | Tier | Library | Minified bytes | Gzip-9 bytes | CSS gzip-9 bytes | Axylo size |
| --- | --- | --- | --- | --- | --- | --- |
| Single line | Raw | uPlot | 53,625 | 23,892 | 696 | 0.63× |
| Single line | Raw | Chart.js | 139,471 | 49,810 | 0 | 0.30× |
| Single line | Raw | ECharts | 484,776 | 165,727 | 0 | 0.09× |
| Single line | Raw | Axylo | 37,852 | 15,162 | 2,473 | — |
| Single bar | Raw | Chart.js | 134,068 | 47,477 | 0 | 0.34× |
| Single bar | Raw | ECharts | 479,746 | 163,746 | 0 | 0.10× |
| Single bar | Raw | Axylo | 41,316 | 16,203 | 2,473 | — |
| Single donut | Raw | Chart.js | 133,221 | 47,256 | 0 | 0.27× |
| Single donut | Raw | ECharts | 365,878 | 124,923 | 0 | 0.10× |
| Single donut | Raw | Axylo | 32,327 | 12,704 | 2,473 | — |
| Mixed dashboard | Raw | Chart.js | 169,477 | 59,864 | 0 | 0.42× |
| Mixed dashboard | Raw | ECharts | 526,681 | 181,069 | 0 | 0.14× |
| Mixed dashboard | Raw | Axylo | 63,329 | 24,955 | 2,473 | — |
| Single line | Default | uPlot | 53,625 | 23,892 | 696 | 0.83× |
| Single line | Default | Chart.js | 206,088 | 70,957 | 0 | 0.28× |
| Single line | Default | ECharts | 1,141,975 | 383,209 | 0 | 0.05× |
| Single line | Default | Axylo | 50,540 | 19,845 | 2,473 | — |
| Single bar | Default | Chart.js | 206,088 | 70,957 | 0 | 0.29× |
| Single bar | Default | ECharts | 1,141,975 | 383,209 | 0 | 0.05× |
| Single bar | Default | Axylo | 54,050 | 20,896 | 2,473 | — |
| Single donut | Default | Chart.js | 206,088 | 70,957 | 0 | 0.24× |
| Single donut | Default | ECharts | 1,141,975 | 383,209 | 0 | 0.05× |
| Single donut | Default | Axylo | 44,986 | 17,380 | 2,473 | — |
| Mixed dashboard | Default | Chart.js | 206,088 | 70,957 | 0 | 0.42× |
| Mixed dashboard | Default | ECharts | 1,141,975 | 383,209 | 0 | 0.08× |
| Mixed dashboard | Default | Axylo | 76,194 | 29,577 | 2,473 | — |
| Single line | Polished | Chart.js | 161,551 | 56,621 | 0 | 0.38× |
| Single line | Polished | ECharts | 528,015 | 179,800 | 0 | 0.12× |
| Single line | Polished | Axylo | 56,234 | 21,770 | 2,473 | — |
| Single bar | Polished | Chart.js | 160,306 | 55,760 | 0 | 0.41× |
| Single bar | Polished | ECharts | 522,961 | 177,774 | 0 | 0.13× |
| Single bar | Polished | Axylo | 59,744 | 22,816 | 2,473 | — |
| Single donut | Polished | Chart.js | 159,475 | 55,562 | 0 | 0.35× |
| Single donut | Polished | ECharts | 458,716 | 156,499 | 0 | 0.12× |
| Single donut | Polished | Axylo | 50,680 | 19,309 | 2,473 | — |
| Mixed dashboard | Polished | Chart.js | 191,567 | 66,851 | 0 | 0.47× |
| Mixed dashboard | Polished | ECharts | 569,868 | 195,075 | 0 | 0.16× |
| Mixed dashboard | Polished | Axylo | 81,768 | 31,733 | 2,473 | — |
| Everything | Full | ECharts | 1,149,655 | 386,435 | 0 | 0.28× |
| Everything | Full | Axylo | 287,323 | 107,852 | 2,473 | — |

## Method

- Elapsed browser-clock time from the first mount call to the first requestAnimationFrame checkpoint at which every chart has visible data marks. For dashboards this is one interval for the whole grid.
- Elapsed time until all mount calls return. A library may commit rendering asynchronously. The first-frame measurement includes refresh scheduling and precedes compositor presentation.
- Chart.js defaults keep their entrance tween. ECharts keeps its default animations and thresholds. First-frame timing ends at the first visible data marks, including for progressive drawing.
- Deterministic data and each library’s input format, chart hosts, CSS, bundles, and page load are prepared before timing. Each repetition mounts fresh instances on a single page for its tier, library, and scenario. Hosts are 720 × 360 pixels for single charts and 340 × 200 for dashboards. Chart.js fills the assigned host, and uPlot uses numeric x values with room for its default legend.
- Hover measures trusted mouse scrubs from browser pointermove dispatch through the next animation-frame checkpoint. Zoom and stream measure from the imperative update call through the next animation-frame checkpoint, paced one operation per frame. Statistics summarize per-run operation medians. The distributions also show synchronous update time or synchronous hover dispatch time, excluding work deferred by the library.
- Zoom uses uPlot setScale, Chart.js scale bounds + update('none'), ECharts setOption x-axis bounds, and Axylo chart.update with xDomain. Streaming advances the same 600-point window through each library’s ordinary data update API. Axylo uses borrowed typed-array views and installs zero features in Raw, including for streaming.
- Raw hover measures pointer dispatch with hover UI disabled. Default ECharts has no tooltip configured. Default Chart.js keeps its default intersection behavior. Polished configures nearest-x, multi-series readouts for line, area, and bar. Hover begins after the first visible frame, so the default entrance animation can overlap the scrubs.
- Each canvas must contain colored pixels in its data area and each SVG must contain visible chart-specific marks. Checks execute after the candidate timing checkpoint. DOM nodes are descendant elements summed across the chart hosts after the workload.
- Browser ESM from local installs and the Axylo production distribution, bundled and minified by esbuild for ES2022. JavaScript and required CSS are gzip-9 compressed separately and summed. Entries retain their public constructors and registrations without benchmark fixtures or runner code.
- Shared palette, system font, subtle axes, legends where relevant, and structured readouts. Axylo uses interactive and the chrome legend on series charts, its own rounded bar caps and donut seams, and no entrance animation. Its donut uses its SVG labels or built-in slice key.
