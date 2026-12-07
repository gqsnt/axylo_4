# `@axylo/solid`

The current package exports the TypeScript type `AxyloSolidProps`, an alias of
`AxyloFrameworkProps` from `@axylo/framework-core`. It has no runtime
`createAxyloChart` or `<AxyloChart>` export.

In Solid, you can mount a chart through the shared controller and track its
options in a Solid effect. Only changes to the signal or other reactive values
read by the options accessor rerun that effect.

```tsx
import { createEffect, onCleanup, onMount } from 'solid-js';
import { createAxyloController } from '@axylo/framework-core';
import { lineDriver, type LineOptions } from 'axylo/charts/line';
import 'axylo/style.css';

export function RevenueChart(props: { options: LineOptions }) {
  let host!: HTMLDivElement;

  onMount(() => {
    const config = () => ({ driver: lineDriver, options: props.options });
    const controller = createAxyloController(host, config());

    createEffect(() => controller.update(config()));
    onCleanup(() => controller.destroy());
  });

  return <div ref={host} />;
}
```

Pass a signal value as `<RevenueChart options={options()} />`. Set a new options
object to update the existing chart in place. Keep the driver and any feature
array stable to avoid remounting.
