# `@axylo/ssr`

Zero-DOM, zero-dependency, strict-CSP server-side rendering and zero-flash atomic client hydration for [`axylo`](https://www.npmjs.com/package/axylo).

## Features

- **Pure Node / Edge / Worker safe** — zero references to `window`, `document`, `HTMLElement`, `SVGElement`, or `XMLSerializer`, and zero third-party dependencies.
- **Drives all 30 Axylo chart drivers** plus `compact()` sparklines through their exact `prepare()` → `measureAndRender()` pipeline.
- **No import-time side effects** — the module runs nothing at the top level, so a bare `import '@axylo/ssr'` bundles to `0 B`.
- **Strict-CSP compliant** — zero inline `style=""` attributes in serialized HTML/SVG output.
- **Accessible by default** — emits the exact `<figure>` shell (`role="figure"`, `aria-label`, `aria-describedby`, visually-hidden summary, polite `aria-live` region), optional embedded accessible `<table>`, and standalone `renderTableHtml()`.
- **Deterministic IDs** — pass `idPrefix` for byte-for-byte deterministic summary and SVG `<clipPath>` IDs across server renders.
- **Collision-free IDs** — every server ID is scoped (`<idPrefix>-…`, or `axylo-ssr-<n>-…` by default), so a hydrated chart never shares a `<clipPath>` or gradient ID with a chart mounted later in the browser. Characters that cannot appear in an ID or in `url(#…)` are written as `-`. Give each chart its own `idPrefix` when one page combines fragments rendered by different server processes.
- **In-place hydration (`@axylo/ssr/client`)** — matching figures keep their SVG and marks while the driver computes client geometry, binds its retained nodes, and enables input. Hydration checks the SSR format, driver, locale, pixel ratio, accessible shell, and dimensions. Incompatible frames and drivers without adoption support use the atomic first-paint replacement. Server figures hydrate in document order. Graph labels are measured again with client font metrics. Use the paired shell build that exports `adoptServerFrame`.

## Usage

### Server

```ts
import { lineDriver } from 'axylo/charts/line';
import { renderToString, renderCompactToString, renderTableHtml } from '@axylo/ssr';

const { html, svg, summary, diagnostics } = renderToString(
  lineDriver,
  {
    label: 'Quarterly Revenue',
    data: { x: [1, 2, 3, 4], series: [{ name: 'Revenue', values: [120, 145, 162, 198] }] },
  },
  { width: 640, height: 360, idPrefix: 'rev', includeTable: true },
);

const sparklineSvg = renderCompactToString({ values: [10, 14, 12, 19, 23], kind: 'area', width: 120, height: 32 });
const dataTableHtml = renderTableHtml(lineDriver, { data: { x: [1, 2, 3], series: [{ name: 'A', values: [4, 5, 6] }] } });
```

### Client

```ts
import { lineDriver } from 'axylo/charts/line';
import { hydrate } from '@axylo/ssr/client';

const container = document.getElementById('rev-chart')!;
const chart = hydrate(container, lineDriver, {
  options: {
    label: 'Quarterly Revenue',
    data: { x: [1, 2, 3, 4], series: [{ name: 'Revenue', values: [120, 145, 162, 198] }] },
  },
});
await chart.ready;
```

## License

MIT
