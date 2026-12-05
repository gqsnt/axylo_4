# Gauges

Show one value on a scale, with an optional target and coloured zones.

## Options

Set `value` along with `min` and `max`; both default to a 0–100 range. A `target` adds a marker at that point on the dial. `zones` colour ranges of the scale and give them names. `unit` or `format` controls how the value is printed. `startAngle` and `endAngle`, in radians clockwise from 12 o'clock, set the arc. To compare several values against their targets, use a [bullet chart](bullet.md).

[example: gauge-basic](../examples/gauge-basic.ts)
