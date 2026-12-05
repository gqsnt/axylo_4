# Radar charts

Compare a few items across the same set of measures, laid out around a circle.

## Options

Each entry in `axes` is a name, or a `{ name, min, max }` object that fixes that axis's range. Each series gives one value per axis, in the same order as `axes`. Choose `grid: "polygon"` or `grid: "circle"`, and set `levels` to change the number of grid rings. Use the same range on every axis whenever you can: shapes are only comparable when the scales match. Two or three series are about as many as readers can compare.

[example: radar-basic](../examples/radar-basic.ts)
