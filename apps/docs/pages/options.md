# Options reference

Pass the host element first, the chart's complete options second, and optional mount settings third. The public TypeScript declarations describe the available properties for each chart. [Public exports](../../../packages/axylo/src/index.ts) · [Mount and handle contracts](../../../packages/axylo/src/shell/contracts.ts)

| Chart | Required data | Common choices |
|---|---|---|
| Line | `data.x`, `data.series[].values` | `xAxis`, `yAxis`, `xDomain`, `yDomain`, `xFormat`, `yFormat`. The root `line` also reads `title`, `subtitle`, `source`, `time` and `unit` |
| Area | `data.x`, `data.series[].values` | `stacked`, `baseline` |
| Bar | `categories` or `x`, plus `series[].values` | `orientation`, `mode` |
| Scatter | `series[].x` and `series[].y` | `name`, `color`, `radius`, `opacity` on each series, and `pixelCull` for dense clouds |
| Histogram | `values` | `bins` as a count or binning rule |
| Donut | `data` array of labelled slices | `innerRadiusRatio`, `centerLabel`, `labels` |
| Compact | `values` | `kind`, `width`, `height`, `label` |

## Mount settings

Use `label` in chart options for a meaningful name. In the third argument, `features` configures the plugins and `sink.report` receives diagnostics. Specifying `size: { width, height }` fixes the dimensions in CSS pixels. `axylo/charts/line-base` accepts `size`, `focusable` and `sink` and has no `features`. [Feature composition](getting-started.md#compose-features)

## The chart handle

A shell chart provides `ready`, `update(options)`, `resize()`, `focus()`, `readout()`, `openTable()`, `closeTable()`, `diagnostics()`, `on()` and `destroy()`. Installed features can supply additional capabilities such as `chart.zoom.setDomain()`. The standalone compact handle supports `ready`, `update`, `resize` and `destroy`. [Lifecycle and updates](updating.md) · [Line editorial defaults](line.md#editorial-defaults) · [Dense scatter](scatter.md#dense-clouds)

## Localizing chart data

Supply series names in the reader's language and use Intl formatters for dates, currency or percentages.

[example: messages-translated](../examples/messages-translated.ts)
