# Calendar heatmaps

Show one value per day across weeks and months, so readers can spot weekly patterns and quiet periods.

## Options

Pass `entries` as `{ date, value }` with ISO `YYYY-MM-DD` dates, or give parallel `dates` and `values` columns. Days are civil dates, so time zones never shift a value onto the wrong day. Set `weekStart: 1` to start weeks on Monday. `startDate` and `endDate` fix the visible range, and `colorRange` fixes the colour scale, which helps when you compare several calendars. Days without a finite value are drawn empty, and dates outside the range are reported.

[example: calendar-basic](../examples/calendar-basic.ts)
