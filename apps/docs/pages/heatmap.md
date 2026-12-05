# Heatmaps

Show a value for every pair of two categories, such as weekday by hour, as a grid of colours.

## Options

Pass `values` in row-major order: the value for row r and column c sits at `r * cols + c`. Name the columns with `xLabels` and the rows with `yLabels`, or set `cols` and `rows` directly. Set `color` to choose a `sequential` or `diverging` scheme, its domain and its colour stops. `showValues: true` prints each value in its cell whenever the cell is large enough for the text.

[example: heatmap-basic](../examples/heatmap-basic.ts)
