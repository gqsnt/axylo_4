# `@axylo/web-components`

Standards-based, zero-dependency, strict-CSP Custom Element (`<axylo-chart>`) wrapper for [`axylo`](../axylo).

## Highlights

- **Zero import-time side effects & SSR-safe** — importing `@axylo/web-components` never touches `HTMLElement`, `window`, or `customElements`, and a bare import tree-shakes to `0 B`.
- **Explicit registration** — call `registerAxyloChart()` (idempotent, supports custom tag names and custom registries).
- **Tree-shaking first** — `<axylo-chart>` never imports any chart drivers; pass only the drivers and features your page uses.
- **Strict-CSP compliant** — defaults to Light DOM for effortless CSS custom-property inheritance, with opt-in `shadow` mode adopting Axylo's stylesheet through cached per-realm Constructable Stylesheets (`adoptedStyleSheets`, zero `<style>` tags).
- **Batched lifecycle** — synchronous property and attribute updates coalesce into a single microtask; `options` updates run in-place via `chart.update()`, `size`/`width`/`height` updates call `chart.resize()`, and synchronous DOM reparenting never tears down the chart.
- **Follows the element across documents** — adopting `<axylo-chart>` into another document mounts the chart again there.
- **Recovers by itself** — when the shell destroys a chart on its own (a first frame that throws, or the chart's figure removed under a connected element by a DOM morph or `replaceChildren()`), `chart` becomes `null` and the next `options` assignment or reconnect mounts again.

## Usage

```ts
import { registerAxyloChart, type AxyloChartElement } from '@axylo/web-components';
import { lineDriver } from 'axylo/charts/line';
import { tooltip } from 'axylo/features/tooltip';
import 'axylo/style.css';

registerAxyloChart();

const el = document.querySelector('axylo-chart') as AxyloChartElement;
el.driver = lineDriver;
el.options = {
  label: 'Monthly revenue',
  data: { x: [1, 2, 3], series: [{ name: 'Revenue', values: [10, 24, 19] }] },
};
el.features = [tooltip()];

el.addEventListener('axylo-focus', (event) => {
  console.log('focused point:', event.detail);
});

await el.ready;
```

### Sizing the element

A custom element is `display: inline` until a stylesheet says otherwise, and an inline box ignores CSS `width`, `height` and `aspect-ratio`. In light DOM (the default) give the element a box before sizing it in CSS:

```css
axylo-chart { display: block; height: 320px; }
```

Without that rule the chart still fills the width of the surrounding block and takes its 16:9 default height, but a height set on `<axylo-chart>` itself does nothing. The development build reports this once per document as an `axylo-diagnostic` hint (`AX199`). The `width` and `height` attributes (or `size`) fix the chart size without any CSS, and `shadow` mode makes the host a block by itself (and keeps the `hidden` attribute working).

### Opt-in Shadow DOM (Strict CSP)

```html
<axylo-chart shadow width="640" height="360"></axylo-chart>
```

When `shadow` is set, `<axylo-chart>` creates an open `ShadowRoot`, adopts Axylo's stylesheet via `adoptedStyleSheets` (cached once per realm), and mounts inside `<div class="axylo-wc-host">`.

## API

### Exports

- `registerAxyloChart(tagName = 'axylo-chart', registry?, Base?)` — registers the custom element if not already defined and returns its constructor.
- `createAxyloChartElement(Base?)` — creates the `<axylo-chart>` class without registering it.
- Types: `AxyloChartElement`, `AxyloChartElementConstructor`, `AxyloChartEventMap`, `AxyloChartSize`.

### Element Properties & Attributes

| Property | Attribute | Description |
| --- | --- | --- |
| `driver` | — | Any Axylo `ChartDriver` (or `null` to unmount). |
| `options` | — | Driver options object (updated in-place via `chart.update()`). |
| `features` | — | Optional array of Axylo feature plugins. |
| `theme` | — | Optional `Element` or `ThemeRoot` for token resolution. |
| `focusable` | — | Set `false` for non-interactive compact charts. |
| `size` | `width`, `height` | Fixed CSS pixel dimensions (`{ width, height }`). |
| `shadow` | `shadow` | Boolean; defaults to `false` (Light DOM). |
| `chart` | — | Readonly active `ShellChartBase` handle (or `null`). |
| `ready` | — | Readonly `Promise<void>` resolving after the current mount paints. |

### Methods

- `openTable(page?: number)`
- `closeTable()`
- `focusPoint(index?: number)`
- `resize(width?: number, height?: number)`

### Events (`{ bubbles: true, composed: true, detail }`)

`AxyloChartElement` types `addEventListener` / `removeEventListener` for these names through `AxyloChartEventMap`, so `event.detail` needs no cast (`axylo-diagnostic` carries a `Diagnostic`).

- `axylo-focus`
- `axylo-select`
- `axylo-hover`
- `axylo-view`
- `axylo-diagnostic`
