# Violin charts

Show the shape of several distributions side by side. Each violin is a density estimated from the raw samples, scaled so every peak has the same width.

## Options

Pass `series` as a list of `{ name, values }`, one violin per category in display order. `inner` (default `true`) draws the median and interquartile range inside each violin. `bandwidth` and `points` tune the density estimate. Use `yAxis` for the value axis. For just the quartiles and outliers, use a [box plot](boxplot.md).

[example: violin-basic](../examples/violin-basic.ts)
