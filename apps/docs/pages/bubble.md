# Bubble charts

Plot three measures at once: position on x and y, plus a size that sets each bubble's area.

## Options

Each series takes equal-length `x`, `y` and `size` columns, and optional `labels` that name every bubble in the tooltip and the data table. The bubble's area, not its radius, is proportional to `size`, so a value twice as large looks twice as large. `maxRadius` sets the radius in CSS pixels of the largest bubble. Sizes must be positive; a bubble with a missing or negative size is left out. Axis labels and formats work as they do on a [scatter chart](scatter.md).

[example: bubble-basic](../examples/bubble-basic.ts)
