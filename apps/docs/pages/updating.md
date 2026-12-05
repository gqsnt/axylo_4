# Updating, streaming and zoom

## Update a chart

Keep a handle to the chart and pass the complete next options to `update`. Reuse columns whose contents are unchanged. Destroy the chart on unmount.

[example: update](../examples/update.html)

A default `update` reuses the chart's nodes and writes the next frame without reading layout back from the page.

## Animate entries and updates

Motion is opt-in. Add `animate()` from `axylo/features/animate` to the feature list. It runs through the Web Animations API and writes no `style` attribute, so a strict content security policy still applies. Without it every chart paints at once.

`animate({ duration, easing, delay, stagger })` takes milliseconds per mark (420 by default, and zero or less turns motion off), a CSS easing, a start delay, and a per-mark offset (16 ms by default). Most entrances cap the combined stagger at 180 ms.

| Chart | Entry | Update |
|---|---|---|
| Bar, histogram | Bars grow from the zero line towards their values. | Bars keep their category. A removed bar shrinks to zero and a new one grows from zero. |
| Line, area | The marks are uncovered from left to right. An area fill follows its line by 60 ms. | Paths with matching SVG commands move to their new values. |
| Donut, pie | One sweep from 12 o'clock draws every slice. Labels fade in after the ring closes. | Slices keep their label. A new slice opens from the boundary where its neighbour ends. |
| Waterfall | Each step grows from the running total it continues, and totals rise from zero. | Steps keep their label and move from where they are on screen. |
| Gauge | The value arc and the needle travel together. | They travel from the reading on screen, never from the minimum. |
| Sankey | Columns appear from left to right. Each ribbon is uncovered from its source. | Nodes and ribbons keep their node ids and move to their new places. |
| Bubble | Points appear immediately. | A point keeps its series name and row label and moves to its new position and radius. |
| Treemap, sunburst, tree | Nodes appear immediately. | Nodes with the same id move to their new geometry. |
| Lollipop | Stems grow from zero and dots fade in at their values. | Returning marks move to the new values. |
| Funnel | Stages widen from their centre lines in reading order. | Stages move to the new geometry by index. |
| Bullet | The measure grows while the ranges and target appear immediately. | The measure moves. Ranges and targets update immediately. |

The policy has three further rules.

- **Default easing.** Marks approach their values without overshooting.
- **Interruptions continue.** An update that arrives during motion starts from where each mark is on screen.
- **Some charts stay still.** Heatmap, calendar, horizon, parallel coordinates, candlestick, scatter, box plot, violin and ridgeline paint at once even with `animate()`. Reading an exact colour, price, quartile or point cloud while marks move would mislead.

Motion also stays off when the reader prefers reduced motion or uses forced colours. A resize or theme change settles at once. Dense line updates, translated stream chunks, and bar charts with more than 200 bar paths also settle at once.

[example: motion-update](../examples/motion-update.ts)

## Append to a rolling window

Install `stream({ keep: 60 })` in the feature list. Append one observation with `chart.stream.append(x, y)`, or pass columns to `chart.stream.appendBatch(xs, ys)`. Stop your data source when you destroy the chart.

The window is the stream's own and starts empty. It does not read `data`, so the first append replaces the points the chart was mounted with, and an append after `chart.update()` replaces the points that update drew. To keep them, pass them to `appendBatch` first. The development build reports this once per chart as an `AX199` hint.

On the native line fast path, `append` passes the rolling window to the renderer as contiguous typed-array views. The line can reuse translated SVG chunks when the window slides at a stable scale.

[example: stream](../examples/stream.html)

## Change the visible range

Install `zoom()` to pan or zoom. Call `chart.zoom.setDomain([min, max])` to display an interval or `chart.zoom.reset()` to return to the full extent.

[example: zoom](../examples/zoom.html)

[example: zoom-linked](../examples/zoom-linked.html)

## Rejected updates

A line with `strict: true` rejects a series containing a gap. On update the previous data stays visible. Supply a sink to record the reason.

[example: strict](../examples/strict.html)
