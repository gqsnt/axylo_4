# Line charts

Use a line to compare measurements across an ordered numeric or time axis.

## Options

Pass a shared numeric x column and one equal-length values column per series. Use epoch milliseconds and a UTC time axis for the latency example. Its labelled annotations identify the objective and the incident period.

[example: line-time](../examples/line-time.ts)

## Many points

Typed columns also work for dense series. One spike is set explicitly at sample 61,234.

[example: line-dense](../examples/line-dense.ts)

## Many series

Give the series readable names. A dash pattern distinguishes the second group when palette colours repeat.

[example: line-many-series](../examples/line-many-series.ts)

## Missing observations

Convert unavailable readings to NaN to leave a gap in the line.

[example: line-dirty](../examples/line-dirty.ts)
