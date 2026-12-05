# Ridgeline charts

Stack one density curve per series in its own lane, with neighbouring lanes overlapping, to compare many distributions along a shared x axis.

## Options

Pass `series` as a list of `{ name, values }`. Without `x`, each series' `values` are samples and the chart estimates a density from them. With a shared `x` column, each series' `values` are the curve heights at those positions. `overlap` is the fraction of a ridge's height shared with the next lane (default `0.45`). Use `xAxis` for the shared axis.

[example: ridgeline-basic](../examples/ridgeline-basic.ts)
