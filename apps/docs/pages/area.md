# Area charts

Use a stacked area to show how the components of a total change over time.

## Options

Pass numeric x positions and one values column per band. Set `stacked: true` to stack the series.

[example: area-stacked](../examples/area-stacked.ts)

## Positive and negative values

Inflows stack above zero and outflows below. The series share one unit.

[example: area-mixed](../examples/area-mixed.ts)

## An incomplete stack

Week three has no Mobile observation. The incomplete stack carries a missing value at that position.

[example: area-incomplete](../examples/area-incomplete.ts)

## Different reporting intervals

Align the weekly and daily observations to the same calendar before stacking them.

[example: area-uneven](../examples/area-uneven.ts)
