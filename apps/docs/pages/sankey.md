# Sankey diagrams

Show quantities flowing between stages. Each link's width is proportional to its value.

## Options

Pass `links` as `{ source, target, value }`. Without `nodes`, every source and target is a node id. Add `nodes` when you need a different label or colour, or want to refer to nodes by index. `align` places nodes that have no outgoing links, `nodeWidth` and `nodePadding` size the node bars, and `iterations` sets how long the layout relaxes. Flows must not form a cycle; a cycle is reported through a diagnostic.

[example: sankey-basic](../examples/sankey-basic.ts)
