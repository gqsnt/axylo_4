# @axylo/geo

Zero-dependency, strict-CSP, WCAG 2.2 AA vector geography charts for [axylo](../axylo).

## Charts

- `choropleth` (`@axylo/geo/choropleth`) — region fill maps from TopoJSON or GeoJSON
- `geoBubble` (`@axylo/geo/bubble`) — proportional symbol maps
- `geoFlow` (`@axylo/geo/flow`) — origin-destination curved flow maps
- `decodeTopology` (`@axylo/geo/topology`) — zero-dependency TopoJSON v1/v2 decoder
- `project`, `fitProjection` (`@axylo/geo/projections`) — Equirectangular, Mercator, Natural Earth I, Albers USA

## Usage

```ts
import { choropleth } from '@axylo/geo/choropleth';
import { tooltip } from 'axylo/features/tooltip';

const chart = choropleth(container, {
  label: 'GDP per capita',
  topology,
  object: 'countries',
  values: { FRA: 44, DEU: 51, JPN: 39 },
}, {
  features: [tooltip()],
});
```

## Guarantees

- SVG-first, zero Canvas/WebGL, zero external runtime dependencies
- Strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'`) — zero inline styles
- Full keyboard navigation, screen-reader readouts, accessible data table, and `forced-colors` support
- Pure ESM (`sideEffects: false`, `0 B` bare import)
