# Bar charts

Compare categories with grouped or stacked bars.

## Options

Supply categories and one values column per series. Use a y annotation for a benchmark. Here the percentage axis includes the whole range from 0 to 100.

[example: bar-target](../examples/bar-target.ts)

## Horizontal grouped bars

Choose `orientation: "horizontal"` to leave room for category names. Keep values in category order.

[example: bar-horizontal](../examples/bar-horizontal.ts)

## Stacks with both signs

Use `mode: "stacked"` for components of the same quantity. Gains and losses accumulate on opposite sides of zero.

[example: bar-stacked](../examples/bar-stacked.ts)
