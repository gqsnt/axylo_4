# Chord diagrams

Show flows in both directions between a few groups, arranged around a circle.

## Options

Pass `labels` and a square `matrix`: row i, column j is the flow from group i to group j, and the diagonal holds flow from a group to itself. If your data is a list of links instead, pass `nodes` and `links` as `{ source, target, value }`. `padAngle` sets the gap between groups and `innerRadiusRatio` sets the thickness of the outer ring. A matrix that is not square is reported rather than drawn.

[example: chord-basic](../examples/chord-basic.ts)
