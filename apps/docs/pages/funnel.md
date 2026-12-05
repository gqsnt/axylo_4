# Funnel charts

Show how many items remain after each stage of a process, such as a checkout.

## Options

Pass `stages` as `{ name, value }` objects in process order, or parallel `categories` and `values` columns. The tooltip and the data table show each stage's share of the first stage and of the stage before it. `sort` reorders the stages; leave it at `"none"` when the order means something. `labelMode` puts the labels at the `"side"` (the default), `"inside"` the shape, or hides them. `pyramid()` draws the same data as a pyramid.

[example: funnel-basic](../examples/funnel-basic.ts)
