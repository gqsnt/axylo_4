# Getting started

A chart needs an HTML element, its data and a label. In this workspace, run `npm run build` to build the packages. In an application using the packed `axylo` package, run the following modules through your bundler after the host element exists.

## The first chart

Add `<div id="chart"></div>` to the page. Give it a width and a height in your application stylesheet, for example `#chart { width: 100%; height: 280px; }`. Copy the package's `dist/style.css` to your public assets and link it in the document head. `dist/axylo.css` is the same complete stylesheet. When you link no feature styles yourself, the smaller `dist/base.css` (`axylo/base.css`) holds only the chart's base styles; features then add their own CSS when they mount.

[example: line-defaults](../examples/line-defaults.ts)

The root line supplies a tooltip, snapped guide and a legend for two or more series. Use the arrow keys to read a point. Call `chart.openTable()` on the returned handle to open its data table.

## Compose features

A third argument with a `features` list replaces the root defaults. To add a target while keeping the readout, guide and legend, include `...interactive()`, `legend()` and `annotations({ items })` together. The same list works on the lean line entry. The example below also opts into entry animation. Omit `animate()` and its import for an immediate draw.

[example: line-features](../examples/line-features.ts)

The external CSS factories use the linked stylesheet. For a chart in a shadow root, load the stylesheet inside that root.

## Package and script-tag examples

[example: first-chart-npm](../../../examples/first-chart/npm.ts)

[example: first-chart-script](../../../examples/first-chart/script.html)

## Render on the server, adopt in the browser

`@axylo/ssr` renders a chart to HTML in Node without a DOM. Pass the chart's driver, its options and the size the page will give the host.

```ts
import { lineDriver } from "axylo/charts/line";
import { renderToString } from "@axylo/ssr";

const options = {
  label: "Quarterly revenue",
  data: { x: [1, 2, 3, 4], series: [{ name: "Revenue", values: [120, 145, 162, 198] }] },
};
const { html } = renderToString(lineDriver, options, { width: 640, height: 360, idPrefix: "rev" });
// Send `html` inside <div id="rev-chart"></div>, sized 640 by 360 in your stylesheet.
```

In the browser, `hydrate` from `@axylo/ssr/client` takes the same driver and options. When the server figure matches, the chart adopts the existing nodes in place. The match covers the driver, locale, device pixel ratio, accessible name, summary and size. If the figure differs, the chart replaces it in one step at first paint and transfers keyboard focus.

```ts
import { lineDriver } from "axylo/charts/line";
import { hydrate } from "@axylo/ssr/client";

const options = {
  label: "Quarterly revenue",
  data: { x: [1, 2, 3, 4], series: [{ name: "Revenue", values: [120, 145, 162, 198] }] },
};
const chart = hydrate(document.getElementById("rev-chart")!, lineDriver, { options });
await chart.ready;
```

The adoption code lives in `axylo/shell/adopt`. `@axylo/ssr/client` imports it for you, and a page that never hydrates does not load it.

## Using Axylo in a framework

Mount when the host exists, update it with the complete next options, and destroy the chart when the component unmounts.

[example: lifecycle](../examples/lifecycle.ts)

## Daily data

Convert ISO timestamps and decimal counts before drawing. Use UTC for daily totals recorded at UTC midnight.

[example: daily-sessions](../examples/daily-sessions.ts)

## Loading, empty and error states

Use application markup for query status. Mount the chart when the response contains observations.

[example: states](../examples/states.ts)

[Data preparation](data.md) · [Diagnostics](diagnostics.md)
