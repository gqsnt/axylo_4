# Sunburst charts

Show a hierarchy as rings: the root at the centre and each level further out.

## Options

`data` takes the same shapes as a [treemap](treemap.md): one nested node, an array of nodes, or flat rows with `id` and `parent`. The example uses flat rows, which is how hierarchies usually come from a database. Each arc's angle is proportional to its value. Selecting an arc drills into it, making it the new centre. Leaves with an invalid value are not shown.

[example: sunburst-basic](../examples/sunburst-basic.ts)
