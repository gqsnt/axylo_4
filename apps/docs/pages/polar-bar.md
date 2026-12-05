# Polar bar charts

Draw category values around a circle. This suits cyclic data, such as compass directions or hours of the day.

## Options

Pass `categories` and either `values` or several `series`. Choose `mode: "rose"` for wedges, `"radial"` for bars that run around rings, or `"stacked"` to stack several series. In rose and stacked modes, the default `scale: "area"` keeps each wedge's area proportional to its value, which avoids exaggerating large values; `"radius"` makes radius linear in the value. `startAngle` rotates the chart. `rose()` is a shorthand for rose mode.

[example: polar-bar-basic](../examples/polar-bar-basic.ts)
