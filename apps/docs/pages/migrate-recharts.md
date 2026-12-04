# Migrating from Recharts

The three pairs use the same trend, satisfaction and streaming fixtures. Each source link shows the original harness configuration. Each Axylo example shows the corresponding chart.

## A multi-series time line

[source: Recharts, task "trend"](../../../research/harness/src/libs/recharts.jsx#L1-L29)

Use the timestamp column for x and one values column per channel. Configure a UTC time axis for daily totals.

[example: migrate-trend](../examples/migrate-trend.ts)

## A bar chart with a target line

[source: Recharts, task "bars"](../../../research/harness/src/libs/recharts.jsx#L31-L46)

Keep the categories in fixture order. The target is a y-axis line annotation at 90 percent.

[example: migrate-target](../examples/migrate-target.ts)

## A live-updating series

[source: Recharts, tasks "scale" and "stream"](../../../research/harness/src/libs/recharts.jsx#L81-L93)

Install the stream feature with a 600-point window and append each new sample to its capability.

[example: migrate-stream](../examples/migrate-stream.ts)

[Using Axylo in a framework](getting-started.md#using-axylo-in-a-framework)
