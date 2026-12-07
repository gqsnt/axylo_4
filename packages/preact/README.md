# `@axylo/preact`

A lightweight chart wrapper for Preact 10 or later. `<AxyloChart>` renders a
single host `div` and delegates chart rendering to the Axylo driver you supply.

```tsx
import { AxyloChart } from '@axylo/preact';
import { lineDriver } from 'axylo/charts/line';
import 'axylo/style.css';

const options = {
  label: 'Monthly revenue',
  data: { x: [1, 2, 3], series: [{ name: 'Revenue', values: [10, 24, 19] }] },
};

export function RevenueChart() {
  return <AxyloChart driver={lineDriver} options={options} />;
}
```

`AxyloChart` accepts the shared controller config, including `features`, `size`,
`hydrate`, `events`, and `onReady`. Use `class`, `style`, `id`, and
`aria-label` on the host. The component also accepts `onFocus`, `onSelect`,
`onHover`, `onView`, and `onDiagnostic` as chart event callbacks.

For a custom host, call `useAxyloChart(config)` and attach the returned
`RefObject<HTMLDivElement>` to an empty `<div ref={ref} />`. Axylo owns the
host's children. The hook mounts in an effect, passes new configuration to the
controller after renders, and destroys the chart on unmount.

The package also exports the types `AxyloChartProps` and `AxyloPreactProps`.
