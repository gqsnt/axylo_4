# Bullet charts

Compare each measure with its target and with qualitative ranges such as poor, fair and good, in little space.

## Options

Pass `items`, each with a `label` and a `value`, plus an optional `target`, `ranges` and `max`. `ranges` are the upper edges of the background bands, from lowest to highest. Each item keeps its own scale, so revenue and satisfaction can share one chart. For a single measure, put the item's fields on the options directly. Set `orientation: "vertical"` to stand the bars up.

[example: bullet-basic](../examples/bullet-basic.ts)
