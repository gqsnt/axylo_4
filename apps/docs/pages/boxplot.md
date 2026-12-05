# Box plots

Summarise several distributions side by side: each box spans the interquartile range, the line inside marks the median, and the whiskers reach the Tukey fences. Points beyond the fences are drawn as outliers.

## Options

Pass `series` as a list of `{ name, values }`, one box per category in display order; `values` holds the raw samples. `whiskerFactor` sets the multiple of the interquartile range used for the fences (default `1.5`). Use `yAxis` for the value axis. To see the shape of a distribution rather than its quartiles, use a [violin chart](violin.md).

[example: boxplot-basic](../examples/boxplot-basic.ts)
