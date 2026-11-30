import { interactive } from 'axylo/features/interactive';
import { choropleth as leanChoropleth } from './choropleth.js';
import { geoBubble as leanGeoBubble } from './bubble.js';
import { geoFlow as leanGeoFlow } from './flow.js';

export {
  ingestTopology,
  isGeoTopology,
  computeArcWeights,
  createGeoLookup,
  azimuthNavigate,
  type GeoTopology,
  type TopologyInput,
  type IngestOptions,
  type TopoJSONTopology,
  type TopoJSONGeometry,
  type TopoJSONTransform,
  type GeoJSONFeatureCollection,
  type GeoJSONFeature,
  type GeoJSONGeometry,
} from './topology.js';

export {
  equalEarth,
  albersUsa,
  mercator,
  identity,
  resolveProjection,
  fitProjection,
  type Projection,
  type ProjectionName,
  type ProjectionInput,
  type FitPadding,
  type FittedProjection,
} from './projections.js';

export {
  choroplethDriver,
  type ChoroplethOptions,
  type ChoroplethValues,
  type ChoroplethPoint,
  type ChoroplethState,
  type ChoroplethHost,
} from './choropleth.js';

export {
  geoBubbleDriver,
  type GeoBubbleOptions,
  type GeoBubbleDatum,
  type GeoBubblePoint,
  type GeoBubbleState,
  type GeoBubbleHost,
} from './bubble.js';

export {
  geoFlowDriver,
  type GeoFlowOptions,
  type GeoFlowDatum,
  type GeoFlowPoint,
  type GeoFlowState,
  type GeoFlowHost,
} from './flow.js';

type ChartCall<Chart extends (...args: never[]) => unknown> = (
  ...args: Parameters<Chart>
) => ReturnType<Chart>;

function withDefaultFeatures<Extras extends { readonly features?: unknown }>(extras: Extras | undefined) {
  return extras?.features !== undefined ? extras : { ...extras, features: interactive() };
}

export const choropleth = (((element, options, extras) =>
  leanChoropleth(element, options, withDefaultFeatures(extras))) satisfies ChartCall<typeof leanChoropleth>) as typeof leanChoropleth;
export const geoBubble = (((element, options, extras) =>
  leanGeoBubble(element, options, withDefaultFeatures(extras))) satisfies ChartCall<typeof leanGeoBubble>) as typeof leanGeoBubble;
export const geoFlow = (((element, options, extras) =>
  leanGeoFlow(element, options, withDefaultFeatures(extras))) satisfies ChartCall<typeof leanGeoFlow>) as typeof leanGeoFlow;
