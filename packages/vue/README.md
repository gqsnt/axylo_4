# `@axylo/vue`

Vue bindings for Axylo. The peer dependencies are Vue 3.3 or later, `axylo`, and `@axylo/framework-core`. Framework core also requires `@axylo/ssr` for client hydration.

```sh
npm install @axylo/vue 'vue@>=3.3' axylo @axylo/framework-core @axylo/ssr
```

The package entry currently exports only the `AxyloVueProps` type. The runtime examples below use workspace source imports and assume the example file is alongside this README. The package export map exposes only the root entry.

## Component

```vue
<script setup lang="ts">
import { lineDriver } from "axylo/charts/line";
import { AxyloChart } from "./src/component.js";

const options = {
  label: "Orders",
  data: { x: [1, 2, 3], series: [{ name: "Orders", values: [4, 7, 5] }] },
};
const size = { width: 640, height: 360 };
</script>

<template>
  <AxyloChart :driver="lineDriver" :options="options" :size="size" />
</template>
```

`AxyloChart` also accepts `features`, `theme`, `focusable`, and `hydrate`. It emits `ready` with the chart handle, plus `focus`, `select`, `hover`, `view`, and `diagnostic`. The component ref exposes `getChart()`, `resize()`, `openTable()`, `closeTable()`, and `focusPoint()`.

## Composable and `shallowRef`

Use the composable when you own the host. This setup uses `lineDriver`, `options`, and `size` from the component example.

```vue
<script setup lang="ts">
import { onBeforeUnmount, shallowRef, watch } from "vue";
import { useAxyloChart } from "./src/composable.js";

// Use the lineDriver import and the options and size definitions above.
const host = shallowRef<HTMLDivElement | null>(null);
const chartOptions = shallowRef(options);
const chart = useAxyloChart(host, () => ({
  driver: lineDriver,
  options: chartOptions.value,
  size,
}));
watch(chartOptions, chart.sync, { flush: "post" });
onBeforeUnmount(chart.destroy);
</script>

<template>
  <div ref="host" />
</template>
```

`useAxyloChart(host, getConfig)` attempts to mount in `onMounted`. Call `sync()` when config changes or when the host and config become available after mount. The composable also returns `getChart()`, `resize()`, `openTable()`, `closeTable()`, `focusPoint()`, and `destroy()`. Keep a stable host for its lifetime and call `destroy()` on teardown. Use `shallowRef` for options and large datasets to avoid deep proxying, and replace the options object to trigger an update. Keep driver, features, and theme references stable to avoid remounts.

## Tree-shakable chart wrappers

`createVueChart`, `AxyloLine`, `AxyloBar`, `AxyloScatter`, and `AxyloDonut` are possible app-local names. This version ships no factory or prebound wrappers. To define one, bind a driver to `AxyloChart` in a Vue component and import that driver from its individual entry so bundlers can omit unused charts.

| Wrapper | Driver import |
| --- | --- |
| `AxyloLine` | `lineDriver` from `axylo/charts/line` |
| `AxyloBar` | `barDriver` from `axylo/charts/bar` |
| `AxyloScatter` | `scatterDriver` from `axylo/charts/scatter` |
| `AxyloDonut` | `donutDriver` from `axylo/charts/donut` |

## SSR adoption and CSP

Render the chart with `renderToString` from `@axylo/ssr` and place its HTML directly inside the chart host. Use the composable with a host that preserves the server figure through Vue's initial mount or hydration. The controller adopts a compatible `data-axylo-ssr` figure by default. Use matching driver, options, and dimensions on the server and client. If the frame is incompatible, the controller replaces it on first paint. Set `hydrate: false` for a fresh mount.

For a strict `style-src 'self'` policy, serve `axylo/style.css` as a same-origin linked stylesheet and use features from `axylo/features/external-css`. Style the host through a CSS class.
