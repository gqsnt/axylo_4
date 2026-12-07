# `@axylo/framework-core`

Shared lifecycle, event, and hydration utilities for Axylo framework adapters.
The framework supplies an `HTMLElement`, a chart driver, and the driver's
options.

- `createAxyloController(container, config)` mounts a chart or hydrates an
  existing server frame. The controller exposes `chart`, `update(nextConfig)`,
  `resize(width?, height?)`, and `destroy()`. Replacing the options object
  updates the chart in place. A size change resizes it, and changing the driver,
  features, theme, or focusability remounts it. The optional `onReady` callback
  receives the chart after it becomes ready.
- `bindFrameworkEvents(chart, getEvents)` forwards the events listed in
  `SHELL_EVENTS` to the callbacks returned by `getEvents()`. That list contains
  `focus`, `select`, `hover`, `view`, and `diagnostic`. Call the returned
  function to unsubscribe.
- `mountOrHydrate(container, driver, mountOptions, hydrate?)` returns the chart
  handle. It attempts hydration when a direct child has the `data-axylo-ssr`
  marker, which you can check with `hasSsrFrame(container)`. Pass `false` as the
  fourth argument to mount directly. For the controller, set `hydrate: false`
  in its config.
- `createDriverConfig(driver, configWithoutDriver)` builds a typed
  `AxyloControllerConfig` with types inferred from the driver.

For an adapter, create the controller when its host mounts, pass full config
objects on updates, and call `destroy()` when the host is removed. Use the event
and hydration helpers when managing a chart handle directly.
