# Dumbbell charts

Show the change between two values per category, such as before and after, or last year and this year.

## Options

Pass `categories` and two equal-length columns, `start` and `end`. Name the two ends with `startLabel` and `endLabel`; the legend, tooltip and data table all use these names. The line joining the two dots shows the size of each change, and its direction shows whether the value rose or fell. Rows read across in the default horizontal orientation; set `orientation: "vertical"` to stand them up instead.

[example: dumbbell-basic](../examples/dumbbell-basic.ts)
