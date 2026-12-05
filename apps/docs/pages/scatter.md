# Scatter charts

Use scatter to examine the relationship between two measured quantities.

## Options

Each series supplies its own numeric x and y columns. Split observations by region to colour and name each region independently.

[example: scatter-basic](../examples/scatter-basic.ts)

## Dense clouds

Set `pixelCull: true` for a dense cloud of filled points. Where discs cover each other, Axylo paints their shared interior once, still in SVG. Every observation stays in the data, the keyboard readings and the table.

The option applies to a series with at least 50,000 points when its `x` and `y` are `Float64Array` columns, its fill is an opaque hex colour, its radius is 3, and the device pixel ratio is 1. Axylo also checks that the domains are finite and the pixel grid fits its memory limit. Use the option with fill-only marks. A chart with more than 50,000 points records the AX133 hint.

[example: scatter-pixel-cull](../examples/scatter-pixel-cull.ts)

## Coincident points

Tied ratings can occupy the same coordinates. Keep both observations when they represent separate reviews.

[example: scatter-ties](../examples/scatter-ties.ts)

## Missing latency

A timed-out request has a payload size and no measured latency. It cannot contribute a plotted point.

[example: scatter-missing-y](../examples/scatter-missing-y.ts)
