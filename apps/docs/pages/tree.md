# Tree diagrams

Show the structure of a hierarchy, such as an organisation or a file system, as nodes joined by links.

## Options

`data` takes the same shapes as a [treemap](treemap.md). `layout` picks a `"tree"` (the default), a `"dendrogram"` with all leaves aligned, or an `"icicle"` of stacked rectangles. `orientation` can be `"horizontal"`, `"vertical"` or `"radial"`. `dendrogram()` and `icicle()` are shorthands for those layouts. Unlike a treemap, a tree shows structure rather than size.

[example: tree-basic](../examples/tree-basic.ts)
