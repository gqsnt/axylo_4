# Mixed Cartesian charts

Combine different marks on the same axes: bars with a line, a band behind a scatter, or distributions side by side.

## Mixed layers and a second axis

Each entry in `layers` has a `kind`: `line`, `area`, `bar`, `scatter`, `band` or `errorBar`. Give a layer `yAxis: "right"` to plot it against a second scale, and describe that scale with `yRightAxis` and `yRightDomain`. Either axis can use `yScale: "log"` or `yRightScale: "log"`.

[example: cartesian-mixed](../examples/cartesian-mixed.ts)

## Box plots and violins

The `boxplot` and `violin` layers take `groups` of raw values. The chart computes the quartiles and the density for you.

[example: cartesian-distribution](../examples/cartesian-distribution.ts)
