# Scatter charts

Use scatter to examine the relationship between two measured quantities.

## Options

Each series supplies its own numeric x and y columns. Split observations by region to colour and name each region independently.

[example: scatter-basic](../examples/scatter-basic.ts)

## Coincident points

Tied ratings can occupy the same coordinates. Keep both observations when they represent separate reviews.

[example: scatter-ties](../examples/scatter-ties.ts)

## Missing latency

A timed-out request has a payload size and no measured latency. It cannot contribute a plotted point.

[example: scatter-missing-y](../examples/scatter-missing-y.ts)
