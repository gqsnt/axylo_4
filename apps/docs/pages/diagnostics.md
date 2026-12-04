# Diagnostics

## Collect findings

Pass a diagnostic sink in the third argument to receive findings during preparation, including the first draw. Its `report` method receives a code and severity. Depending on the finding it can also include a field, index and count. Development builds can include explanatory text. Read the chart's stored findings with `chart.diagnostics()`.

[example: diagnostics-listener](../examples/diagnostics-listener.html)

## Check data in Node

The public driver exposes a pure `prepare(options, sink)` method. Inspect both its `ok` result and the findings the sink received. For example, a non-strict line can accept a data set while reporting a gap.

[source: examples/node/check.mjs](../examples/node/check.mjs)

[source: examples/node/validate.ts](../examples/node/validate.ts)

## Diagnostic examples

Each page shows an input and the diagnostic reported by the packed development build. The public contract lists all [diagnostic types](../../../packages/axylo/src/shell/contracts.ts).

[table: diagnostic codes](../data/diagnostics.mjs)
