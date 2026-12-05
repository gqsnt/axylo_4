# Network graphs

Show nodes and the connections between them, such as services and their dependencies.

## Options

Pass `nodes` with a unique `id`, and `edges` that refer to those ids by `source` and `target`. `group` colours related nodes, `value` sizes a node, and `weight` thickens an edge. Choose a `layout`: `"force"` (the default), `"circular"`, `"grid"`, or `"fixed"` to use each node's own `x` and `y`. `directed: true` draws arrows on every edge; an edge can override it. Above `maxElements` marks, the rest are listed in the data table instead of drawn.

[example: graph-basic](../examples/graph-basic.ts)
