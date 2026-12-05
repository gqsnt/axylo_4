# Treemaps

Show a hierarchy as nested rectangles whose areas are proportional to their values.

## Options

Pass `data` as one nested node, an array of nodes, or flat rows. A nested node with `children` is a branch, and a leaf carries `value`. In flat rows, `parent` names the `id` of the row each one belongs to. A branch's total is the sum of its leaves. Selecting a branch drills into it, and the data table lists every node with its path and share. `labels: "none"` hides the names on the rectangles.

[example: treemap-basic](../examples/treemap-basic.ts)
