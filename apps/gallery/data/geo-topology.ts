// A synthetic TopoJSON of six regions on a 3×2 grid (lon 0–30, lat 0–20): tiny, offline and deterministic,
// with names so readings are meaningful. One closed arc per region keeps the decoder path simple.
import type { TopoJSONTopology } from '@axylo/geo';

export const REGIONS = [
  { id: 'NW', name: 'Northwest' }, { id: 'NC', name: 'North Central' }, { id: 'NE', name: 'Northeast' },
  { id: 'SW', name: 'Southwest' }, { id: 'SC', name: 'South Central' }, { id: 'SE', name: 'Southeast' },
] as const;
export type RegionId = (typeof REGIONS)[number]['id'];

/** Region centroids for geoBubble / geoFlow anchors. */
export const CENTROIDS: Readonly<Record<RegionId, readonly [number, number]>> = {
  NW: [5, 15], NC: [15, 15], NE: [25, 15], SW: [5, 5], SC: [15, 5], SE: [25, 5],
};

const square = (x: number, y: number): number[][] => [[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]];

export const TOPOLOGY: TopoJSONTopology = {
  type: 'Topology',
  arcs: [square(0, 10), square(10, 10), square(20, 10), square(0, 0), square(10, 0), square(20, 0)],
  objects: {
    regions: {
      type: 'GeometryCollection',
      geometries: REGIONS.map((r, i) => ({ type: 'Polygon' as const, id: r.id, properties: { name: r.name }, arcs: [[i]] })),
    },
  },
};

export const TOPOLOGY_OPTIONS = { object: 'regions' } as const;
