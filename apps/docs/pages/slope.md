# Slope charts

Compare how a few series change between two or more columns, such as two survey years.

## Options

Pass `columns` with the name of each column, and `series` with one `values` entry per column. Each series draws as a line from left to right, so its slope shows at a glance whether that series rose or fell. Series names label the ends of the lines. Keep the series count low: past about eight, the lines overlap. For many ordered points, use a [line chart](line.md) instead.

[example: slope-basic](../examples/slope-basic.ts)
