# `@axylo/svelte`

Mount an Axylo chart in Svelte 4 or later with the `use:axylo` action.

```svelte
<script>
  import { axylo } from '@axylo/svelte';
  import { lineDriver } from 'axylo/charts/line';
  import 'axylo/style.css';

  let options = {
    label: 'Monthly revenue',
    data: { x: [1, 2, 3], series: [{ name: 'Revenue', values: [10, 24, 19] }] }
  };
</script>

<div use:axylo={{ driver: lineDriver, options }}></div>
```

Use the same action with `barDriver` from `axylo/charts/bar` and bar options for
a bar chart. The package has no `axyloLine` or `axyloBar` exports.

The action updates the chart when you replace `options`, resizes it when
`size.width` or `size.height` changes, and destroys it when Svelte removes the
host. Pass an `events` object for chart callbacks. A server-rendered frame is
eligible for hydration by default. Set `hydrate: false` to mount directly.

For manual lifecycle control, call `createAxyloState(config)`, then call
`state.mount(node)` in `onMount` and return `() => state.destroy()` for cleanup.
Pass reactive configuration changes to `state.update(config)`. The state
exposes the nullable `chart` handle and the methods `resize(width?, height?)`,
`openTable(page?)`, `closeTable()`, and `focusPoint(index?)`.

The package exports the types `AxyloActionParams`, `AxyloControllerConfig`,
`AxyloState`, `AxyloSvelteProps`, and `AxyloSvelteActionResult`.
