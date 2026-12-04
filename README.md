# Axylo

Axylo is a TypeScript charting library for browser applications. It draws in SVG and has zero runtime dependencies. The root entry supplies interactive charts. Individual chart and feature imports let a bundler include just the code a view uses.

## Quickstart

In this workspace, run `npm run build` first. In a TypeScript application that resolves the built `axylo` package, copy `node_modules/axylo/dist/style.css` to `/assets/axylo.css` on the same origin. Add this markup before your bundled module runs. Set the host height in your application stylesheet, for example `#chart { height: 280px; }`.

```html
<link rel="stylesheet" href="/assets/axylo.css">
<div id="chart"></div>
```

### Root line with defaults

The root line includes a tooltip and snapped guide. With two series it also displays a legend.

```ts
import { line } from "axylo";

const data = {
  x: [1, 2, 3, 4],
  series: [
    { name: "Checkout", values: [180, 230, 215, 195] },
    { name: "Search", values: [120, 155, 140, 130] },
  ],
};

line(document.getElementById("chart")!, {
  label: "Response time by service",
  data,
  yFormat: (value) => value + " ms",
});
```

### Lean line with selected features

Use the same host and stylesheet with this module. The lean entry starts with the chart alone. An explicit feature list also replaces the defaults on a root line. Spread `interactive()` into the list and include `legend()` to keep both when adding an annotation. Entry animation is optional and respects reduced motion.

```ts
import { line } from "axylo/charts/line";
import { animate } from "axylo/features/animate";
import { annotations, interactive, legend } from "axylo/features/external-css";

// Link axylo/style.css on the page before mounting this chart.
const data = {
  x: [1, 2, 3, 4],
  series: [
    { name: "Checkout", values: [180, 230, 215, 195] },
    { name: "Search", values: [120, 155, 140, 130] },
  ],
};

line(
  document.getElementById("chart")!,
  {
    label: "Response time by service",
    data,
    yFormat: (value) => value + " ms",
  },
  {
    features: [
      ...interactive(),
      legend(),
      annotations({ items: [{ kind: "line", axis: "y", value: 200, label: "Objective" }] }),
      animate(),
    ],
  },
);
```

The external CSS factories use the host's stylesheet and support a strict `style-src 'self'` policy. Link the sheet inside each shadow root that contains a chart. Full charts provide a named figure, a summary, keyboard readings and an on-demand data table. WCAG 2.2 AA is the accessibility target. The conformance guide reports the evidence per criterion. [Accessibility](apps/docs/pages/accessibility.md) · [Conformance](apps/docs/pages/conformance.md)

## Catalog

| Family | Available charts and presets |
|---|---|
| Trends and comparisons | Line, area, ThemeRiver, bar, waterfall, lollipop, dumbbell, slope, candlestick, layered Cartesian |
| Distributions and grids | Histogram, scatter, bubble, heatmap, calendar |
| Parts and indicators | Donut, pie, radar, polar bar, rose, gauge, bullet, funnel, pyramid |
| Hierarchy and relationships | Treemap, sunburst, tree, dendrogram, icicle, graph, Sankey, chord, parallel coordinates |
| Compact | Line, area and bar sparklines |

## Packages

| Package | Use |
|---|---|
| `axylo` | Browser charts, chart drivers and the shell. Use `axylo/charts/*` and `axylo/features/*` for composition. Separate entries include `axylo/stats`, `axylo/sync` and `axylo/export`. |
| `@axylo/ssr` | Server-side chart and table rendering. Client hydration lives in `@axylo/ssr/client`. |
| `@axylo/web-components` | Register the `<axylo-chart>` custom element in a browser application. |

[Getting started](apps/docs/pages/getting-started.md) · [Working examples](apps/docs/examples/) · [Public exports](packages/axylo/package.json) · [Bench v3 methodology](bench/ref/spec/v3/manifest.mjs) · [Release status](STATUS.md)
