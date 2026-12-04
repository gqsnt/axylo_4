# Updating, streaming and zoom

## Update a chart

Keep a handle to the chart and pass the complete next options to `update`. Reuse columns whose contents are unchanged. Destroy the chart on unmount.

[example: update](../examples/update.html)

## Append to a rolling window

Install `stream({ keep: 60 })` in the feature list. Append one observation with `chart.stream.append(x, y)`, or pass columns to `chart.stream.appendBatch(xs, ys)`. Stop your data source when you destroy the chart.

[example: stream](../examples/stream.html)

## Change the visible range

Install `zoom()` to pan or zoom. Call `chart.zoom.setDomain([min, max])` to display an interval or `chart.zoom.reset()` to return to the full extent.

[example: zoom](../examples/zoom.html)

[example: zoom-linked](../examples/zoom-linked.html)

## Rejected updates

A line with `strict: true` rejects a series containing a gap. On update the previous data stays visible. Supply a sink to record the reason.

[example: strict](../examples/strict.html)
