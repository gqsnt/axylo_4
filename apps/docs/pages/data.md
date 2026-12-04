# Your data

Choose the chart input shape first. Line and area share x positions across series. Scatter accepts separate coordinates for each cloud. Bar accepts category names.

## Long rows

Pivot by channel and align by date. This example has one observation per channel and date. Missing combinations become gaps.

[example: data-long](../examples/data-long.ts)

## Wide rows

Convert date strings to epoch milliseconds. Then pass the x and y field names to `fromRows` to construct numeric columns.

[example: data-wide](../examples/data-wide.ts)

## Typed columns

When the data is already columnar, pass the arrays directly. Treat borrowed columns as immutable and provide fresh columns on update.

[example: data-columns](../examples/data-columns.ts)

## Time zones

Choose the display zone with `timeAxis`. The two charts have identical timestamps.

[example: dates](../examples/dates.ts)

## Missing values

Supply a position for each expected day. Replace a missing value with zero only if the underlying measure warrants it.

[example: missing](../examples/missing.ts)

## Numbers sent as strings

Parse decimal counts at the application boundary and check that integer counts are exactly representable.

[example: numeric-strings](../examples/numeric-strings.ts)

## Order

An unsorted numeric x column is ordered for display. Keep the y values aligned with the supplied x column.

[example: unsorted](../examples/unsorted.ts)

## Units and percentages

Use a formatter for display. A ratio of 0.031 represents 3.1 percent.

[example: units](../examples/units.ts)
