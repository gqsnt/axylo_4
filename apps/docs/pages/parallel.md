# Parallel coordinates

Compare many items across several numeric measures. Each item is a line that crosses one vertical axis per measure.

## Options

Each entry in `dimensions` has a `label` and a borrowed `values` column; all columns share the same row order. `names` labels each row, and `groups` colours the rows by category. `invert: true` flips an axis so that "better" points the same way on every axis. Set `brushes` to highlight the rows inside a range on any axis. `order` changes the axis order without copying any data.

[example: parallel-basic](../examples/parallel-basic.ts)
