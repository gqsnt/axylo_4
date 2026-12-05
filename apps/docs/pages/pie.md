# Pie charts

Show how a whole splits into a few parts. A pie has no hole; use a [donut](donut.md) when you want a total or a short note in the centre.

## Options

Pass `data` as `{ label, value }` slices in the order they should be read. Values should be zero or positive. Slices that fit are labelled on the chart when no legend is mounted; set `labels: "none"` to hide them. Keep the slice count small: past six or seven slices, readers compare angles badly, and a horizontal [bar chart](bar.md) is easier to read.

[example: pie-basic](../examples/pie-basic.ts)
