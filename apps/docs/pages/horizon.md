# Horizon charts

Fit many time series into little vertical space. Each series gets a compact lane; values are folded into coloured bands, so darker bands mean larger magnitudes, and negative values use their own colour.

## Options

Pass a shared numeric `x` column and `series` as a list of `{ name, values }`, one lane per series on a common magnitude scale. `bands` sets the number of magnitude bands for each sign, from 1 to 32 (default `3`). `positiveColor` and `negativeColor` override the two band colours. Use `xAxis` for the shared axis.

[example: horizon-basic](../examples/horizon-basic.ts)
