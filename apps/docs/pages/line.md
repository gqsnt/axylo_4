# Line charts

Use a line to compare measurements across an ordered numeric or time axis.

## Options

Pass a shared numeric x column and one equal-length values column per series. Use epoch milliseconds and a UTC time axis for the latency example. Its labelled annotations identify the objective and the incident period.

[example: line-time](../examples/line-time.ts)

## Editorial defaults

The root `line` from `axylo` applies editorial defaults. The lean `axylo/charts/line` and `axylo/charts/line-base` entries leave them out and pay no bytes for them.

- **Compact ticks.** Y values use K, M, B and T, and keep up to twelve significant digits. A tick reads `1.25M` and a reading of 1,234,567.89 reads `1.23456789M`. With `unit`, `"$"`, `"€"`, `"£"` and `"¥"` go in front, `"%"` follows directly, and other text follows after a space. Your own `yFormat` or `yAxis.format` replaces this.
- **Calendar time.** `time: true` or `time: { timeZone, locale }` reads the x column as epoch milliseconds. The zone defaults to UTC. The first tick and changes of day, month or year include calendar context according to the tick spacing. Readings give the full date and time in the same zone as the axis. Your own `xFormat`, `xAxis.format` or `xAxis.ticks` replaces this.
- **End-of-line labels.** Each visible series is named at its last finite value, in its own colour. Labels move apart so they do not overlap. When they cannot all fit, none is drawn and the legend names the series. Pointing at a label dims the other series.
- **Size buckets.** The host's `data-axylo-size` is `xs` below 480 px wide, `s` below 960 px, `m` below 1600 px and `l` from there up. The `xs` bucket omits the end labels and `l` enlarges them. Every bucket keeps its axes.
- **Frame.** `title` and `subtitle` appear above the plot and `source` below it.

A `features` list in the third argument replaces the root features, including the end labels and the frame. The compact ticks and calendar time still apply at mount. Pass the desired axis formatters in the options you send to `chart.update()`.

[example: line-editorial](../examples/line-editorial.ts)

## Smallest line

`axylo/charts/line-base` draws the line, its axes, the summary, keyboard readings and the data table. It takes the same options as `axylo/charts/line`. Its third argument accepts `size`, `focusable` and `sink`. Move to `axylo/charts/line` when the chart needs a tooltip, legend, zoom or streaming. Link `axylo/base.css` with it. The entry and that stylesheet total about 8.2 KB at gzip -9. The entry is experimental.

[example: line-base](../examples/line-base.ts)

## Many points

Typed columns also work for dense series. One spike is set explicitly at sample 61,234.

[example: line-dense](../examples/line-dense.ts)

## Many series

Give the series readable names. A dash pattern distinguishes the second group when palette colours repeat.

[example: line-many-series](../examples/line-many-series.ts)

## Missing observations

Convert unavailable readings to NaN to leave a gap in the line.

[example: line-dirty](../examples/line-dirty.ts)
