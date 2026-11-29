# `@axylo/ssr`

Zero-DOM, zero-dependency, strict-CSP server-side rendering and zero-flash atomic client hydration for [`axylo`](https://www.npmjs.com/package/axylo) and [`@axylo/geo`](https://www.npmjs.com/package/@axylo/geo).

## Features

- **Pure Node / Edge / Worker safe** — zero references to `window`, `document`, `HTMLElement`, `SVGElement`, or `XMLSerializer`, and zero third-party dependencies.
- **Drives all 33 Axylo chart drivers** (30 core `axylo` drivers + 3 `@axylo/geo` drivers) plus `compact()` sparklines through their exact `prepare()` → `measureAndRender()` pipeline.
- **Strict-CSP compliant** — zero inline `style=""` attributes in serialized HTML/SVG output.
- **Accessible by default** — emits the exact `<figure>` shell (`role="figure"`, `aria-label`, `aria-describedby`, visually-hidden summary, polite `aria-live` region), optional embedded accessible `<table>`, and standalone `renderTableHtml()`.
- **Deterministic IDs** — pass `idPrefix` for byte-for-byte deterministic summary and SVG `<clipPath>` IDs across server renders.
- **Zero-flash atomic hydration (`@axylo/ssr/client`)** — `hydrate()` mounts the live chart and replaces `[data-axylo-ssr]` on first paint while preserving keyboard focus.

## Usage

### Server

```ts
import { lineDriver } from 'axylo/charts/line';
import { renderToString, renderCompactToString, renderTableHtml } from '@axylo/ssr';

const { html, svg, summary, diagnostics } = renderToString(
  lineDriver,
  {
    label: 'Quarterly Revenue',
    x: [1, 2, 3, 4],
    series: [{ name: 'Revenue', values: [120, 145, 162, 198] }],
  },
  { width: 640, height: 360, idPrefix: 'rev', includeTable: true },
);

const sparklineSvg = renderCompactToString({ values: [10, 14, 12, 19, 23], kind: 'area', width: 120, height: 32 });
const dataTableHtml = renderTableHtml(lineDriver, { x: [1, 2, 3], series: [{ name: 'A', values: [4, 5, 6] }] });
```

### Client

```ts
import { lineDriver } from 'axylo/charts/line';
import { hydrate } from '@axylo/ssr/client';

const container = document.getElementById('rev-chart')!;
const chart = hydrate(container, lineDriver, {
  options: {
    label: 'Quarterly Revenue',
    x: [1, 2, 3, 4],
    series: [{ name: 'Revenue', values: [120, 145, 162, 198] }],
  },
});
await chart.ready;
```

## License

MIT
