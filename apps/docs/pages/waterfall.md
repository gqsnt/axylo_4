# Waterfall charts

Explain how a starting value becomes an ending value through a series of gains and losses.

## Options

Give `steps` in reading order. A step with a `value` is a change, a `delta`: positive values rise and negative values fall. A step with `kind: "subtotal"` or `kind: "total"` needs no value; its bar runs from zero to the running sum at that point. If your data is already in columns, pass `categories`, `values` and an optional `kinds` instead. Set `orientation: "horizontal"` when the step names are long.

[example: waterfall-basic](../examples/waterfall-basic.ts)
