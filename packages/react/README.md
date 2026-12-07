# `@axylo/react`

React bindings for Axylo. The peer dependencies are React 18 or later, `axylo`, and `@axylo/framework-core`. Framework core also requires `@axylo/ssr` for client hydration.

```sh
npm install @axylo/react 'react@>=18' axylo @axylo/framework-core @axylo/ssr
```

The package entry currently exports only the `AxyloReactProps` type. The runtime examples below use workspace source imports and assume the example file is alongside this README. The package export map exposes only the root entry.

## Component

```tsx
import { lineDriver } from "axylo/charts/line";
import { AxyloChart } from "./src/component.js";

const options = {
  label: "Orders",
  data: { x: [1, 2, 3], series: [{ name: "Orders", values: [4, 7, 5] }] },
};
const size = { width: 640, height: 360 };

export function OrdersChart() {
  return <AxyloChart driver={lineDriver} options={options} size={size} />;
}
```

`AxyloChart` accepts `features`, `theme`, `focusable`, and `hydrate` alongside the props above. Use `onReady` to receive the chart after its first render and `onFocus`, `onSelect`, `onHover`, `onView`, or `onDiagnostic` for events. The component ref exposes `chart`, `resize`, `openTable`, `closeTable`, and `focusPoint`.

## Hook and StrictMode

Use the hook when you own the host element. With `lineDriver`, `options`, and `size` from the example above:

```tsx
import { useRef } from "react";
import { useAxyloChart } from "./src/hook.js";

export function OrdersChartWithHost() {
  const host = useRef<HTMLDivElement>(null);
  useAxyloChart(host, { driver: lineDriver, options, size });
  return <div ref={host} />;
}
```

The hook returns a stable handle with `getChart()`, `resize()`, `openTable()`, `closeTable()`, `focusPoint()`, and `destroy()`. It updates after React commits and cleans up on unmount or when the config becomes `null`. In development, StrictMode can run setup, cleanup, and setup again, so a chart instance belongs to one effect setup and `onReady` can run again if the chart is recreated. Keep the driver, features, and theme references stable to avoid remounts. Replace the options object when its contents change.

## Tree-shakable chart wrappers

`createReactChart`, `AxyloLine`, `AxyloBar`, `AxyloScatter`, and `AxyloDonut` are possible app-local names. This version ships no factory or prebound wrappers. To define one, bind a driver to `AxyloChart` as in `OrdersChart` and import that driver from its individual entry so bundlers can omit unused charts.

| Wrapper | Driver import |
| --- | --- |
| `AxyloLine` | `lineDriver` from `axylo/charts/line` |
| `AxyloBar` | `barDriver` from `axylo/charts/bar` |
| `AxyloScatter` | `scatterDriver` from `axylo/charts/scatter` |
| `AxyloDonut` | `donutDriver` from `axylo/charts/donut` |

## SSR adoption and CSP

Render the chart with `renderToString` from `@axylo/ssr` and place its HTML directly inside the chart host. Use the hook with a host that preserves the server figure through React's initial commit. The controller adopts a compatible `data-axylo-ssr` figure by default. Use matching driver, options, and dimensions on the server and client. If the frame is incompatible, the controller replaces it on first paint. Set `hydrate: false` for a fresh mount.

For a strict `style-src 'self'` policy, serve `axylo/style.css` as a same-origin linked stylesheet and use features from `axylo/features/external-css`. Style the host through a CSS class and omit React's inline `style` prop.
