# axylo

Everyday charts that are faithful to the data, readable everywhere and accessible by default. Modular vNext
entrypoints (`axylo/charts/*`, `axylo/features/*`, `axylo/shell`) share one lightweight runtime with zero
runtime dependencies.

Keyboard navigation, a frame-1 accessible summary, a live readout, an on-demand paged data table, light/dark
and forced-colors theming, and automatic resizing are built in. Data that cannot be drawn as given is reported
with a coded diagnostic, never silently guessed.

## Install

```sh
npm install axylo
```

## First chart

With a bundler, given an element `<div id="chart"></div>` on the page:

```ts
import { line } from 'axylo/charts/line';
import 'axylo/style.css';

line(document.querySelector<HTMLElement>('#chart')!, {
  label: 'Monthly visitors',
  data: { x: [1, 2, 3, 4], series: [{ name: 'Visitors', values: [4210, 4685, 5302, 5127] }] },
});
```

With a script tag, no build step:

```html
<!doctype html>
<html lang="en">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/axylo/dist/style.css">
<script src="https://cdn.jsdelivr.net/npm/axylo/dist/axylo.iife.min.js"></script>
<div id="chart" style="height: 240px"></div>
<script>
  Axylo.line(document.getElementById('chart'), { label: 'Monthly visitors',
    data: { x: [1, 2, 3, 4], series: [{ name: 'Visitors', values: [4210, 4685, 5302, 5127] }] } });
</script>
```

The script-tag files are `dist/axylo.iife.min.js` (production) and `dist/axylo.iife.js` (development, with
diagnostic messages). Styles ship as `axylo/style.css` (and alias `axylo/axylo.css`) by default for strict
Content Security Policies; pages that prefer zero-CSS-import adoption can opt into `styles()` from
`axylo/features/styles`.

## License

MIT
