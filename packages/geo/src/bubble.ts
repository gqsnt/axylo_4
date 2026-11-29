import {
  mount,
  type AnyFeature,
  type CapabilitiesOf,
  type ChartDriver,
  type DiagnosticSink,
  type FeatureIdCheck,
  type FocusCoords,
  type LookupHit,
  type MountOptions,
  type PlotRect,
  type Prepared,
  type ShellChart,
  type ShellHost,
  type SyncKey,
  type TablePage,
} from 'axylo/shell';
import {
  fitProjection,
  resolveProjection,
  type FittedProjection,
  type Projection,
  type ProjectionInput,
} from './projections.js';
import {
  azimuthNavigate,
  clearSvg,
  computeMinArea,
  encodeBaseMapPath,
  formatNum,
  geoPlotRect,
  ingestTopology,
  pageOf,
  projectTopologyVertices,
  reportDiag,
  svgEl,
  type GeoTopology,
  type IngestOptions,
  type TopologyInput,
} from './topology.js';

declare const __DEV__: boolean | undefined;

export interface GeoBubbleDatum {
  readonly id?: string;
  readonly name?: string;
  readonly lon?: number;
  readonly lat?: number;
  readonly value: number;
  readonly color?: string;
}

export interface GeoBubbleOptions {
  readonly topology: TopologyInput;
  readonly topologyOptions?: IngestOptions;
  /** Bubble items matched by feature `id` against topology centroids or with explicit `(lon, lat)`. */
  readonly data: readonly GeoBubbleDatum[];
  readonly projection?: ProjectionInput;
  /** Radius range `[minR, maxR]` in CSS px (default `[3, 24]`). Area scales proportionally with value (`r ~ sqrt(value)`). */
  readonly radiusRange?: readonly [number, number];
  readonly baseFill?: string;
  readonly baseStroke?: string;
  readonly baseStrokeWidth?: number;
  readonly fill?: string;
  readonly stroke?: string;
  readonly fillOpacity?: number;
  readonly padding?: number;
  readonly simplifyTolerance?: number;
  readonly label?: string;
  readonly valueLabel?: string;
  readonly formatValue?: (value: number) => string;
}

export interface GeoBubblePoint {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly value: number;
  readonly lon: number;
  readonly lat: number;
  readonly radius: number;
}

interface ResolvedBubble {
  readonly id: string;
  readonly name: string;
  readonly lon: number;
  readonly lat: number;
  readonly value: number;
  readonly radius: number;
  readonly color?: string;
}

export interface GeoBubbleState {
  readonly options: GeoBubbleOptions;
  readonly topology: GeoTopology;
  readonly projection: Projection;
  /** Bubbles sorted descending by value so smaller bubbles render on top of larger ones. */
  readonly items: readonly ResolvedBubble[];
  readonly idToIndex: ReadonlyMap<string, number>;
  plot: PlotRect | null;
  fitted: FittedProjection | null;
  projX: Float32Array | null;
  projY: Float32Array | null;
}

type NumberFormatter = (v: number) => string;

type GeoDriver<O, S, P> = Omit<ChartDriver<O, S, P>, 'table'> & {
  readonly cssTheme: true;
  readonly table: (state: S, page: number, pageSize: number, format?: NumberFormatter) => TablePage;
};

const r1 = (v: number): number => Math.round(v * 10) / 10;

function prepare(options: GeoBubbleOptions, sink: DiagnosticSink): Prepared<GeoBubbleState> {
  if (!options || !options.topology) {
    reportDiag(sink, { code: 'AX100', severity: 'error', field: 'topology' }, typeof __DEV__ !== 'undefined' && __DEV__ ? 'Geo bubble chart requires a topology.' : undefined);
    return { ok: false };
  }
  let topology: GeoTopology;
  try {
    topology = ingestTopology(options.topology, options.topologyOptions);
  } catch {
    reportDiag(sink, { code: 'AX100', severity: 'error', field: 'topology' }, typeof __DEV__ !== 'undefined' && __DEV__ ? 'Unable to parse geo topology.' : undefined);
    return { ok: false };
  }
  if (!Array.isArray(options.data)) {
    reportDiag(sink, { code: 'AX100', severity: 'error', field: 'data' }, typeof __DEV__ !== 'undefined' && __DEV__ ? 'Geo bubble chart requires a data array.' : undefined);
    return { ok: false };
  }

  const featureById = new Map<string, number>();
  for (let i = 0; i < topology.featureCount; i++) {
    featureById.set(topology.featureIds[i]!, i);
  }

  const rawItems: { id: string; name: string; lon: number; lat: number; value: number; color?: string }[] = [];
  let maxVal = 0;
  for (let i = 0; i < options.data.length; i++) {
    const d = options.data[i]!;
    if (!Number.isFinite(d.value) || d.value < 0) continue;
    let lon = d.lon;
    let lat = d.lat;
    let name = d.name;
    const id = d.id ?? String(i);
    if (lon === undefined || lat === undefined) {
      const fi = d.id !== undefined ? featureById.get(d.id) : undefined;
      if (fi === undefined) continue;
      lon = topology.featureCentroids[fi * 2]!;
      lat = topology.featureCentroids[fi * 2 + 1]!;
      if (name === undefined) name = topology.featureNames[fi]!;
    }
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    if (d.value > maxVal) maxVal = d.value;
    rawItems.push({ id, name: name ?? id, lon, lat, value: d.value, color: d.color });
  }

  // Sort descending by value so large bubbles draw first and small bubbles remain visible on top.
  rawItems.sort((a, b) => b.value - a.value);

  const minR = Math.max(1, options.radiusRange?.[0] ?? 3);
  const maxR = Math.max(minR, options.radiusRange?.[1] ?? 24);
  const items: ResolvedBubble[] = new Array(rawItems.length);
  const idToIndex = new Map<string, number>();

  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i]!;
    const r = maxVal > 0 ? Math.max(minR, maxR * Math.sqrt(it.value / maxVal)) : minR;
    items[i] = { ...it, radius: r };
    if (!idToIndex.has(it.id)) idToIndex.set(it.id, i);
  }

  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      topology,
      projection: resolveProjection(options.projection),
      items,
      idToIndex,
      plot: null,
      fitted: null,
      projX: null,
      projY: null,
    },
  };
}

function navCoords(s: GeoBubbleState): { xs: ArrayLike<number>; ys: ArrayLike<number> } {
  if (s.projX && s.projY) return { xs: s.projX, ys: s.projY };
  const n = s.items.length;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = s.items[i]!.lon;
    ys[i] = -s.items[i]!.lat;
  }
  return { xs, ys };
}

export const geoBubbleDriver: GeoDriver<GeoBubbleOptions, GeoBubbleState, GeoBubblePoint> = {
  cssTheme: true,
  kind: 'geo-bubble',
  defaultLookupMode: 'nearest',
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.fitted) return;
    const padding = s.options.padding ?? 8;
    const plot = (s.plot = geoPlotRect(svg, env, padding));
    if (!plot) {
      s.fitted = s.projX = s.projY = null;
      return;
    }

    const fitted = (s.fitted = fitProjection(s.topology, s.projection, env.width, env.height, {
      top: plot.top,
      left: plot.left,
      right: env.width - plot.left - plot.width,
      bottom: env.height - plot.top - plot.height,
    }));

    const dpr = env.dpr ?? svg.ownerDocument.defaultView?.devicePixelRatio ?? 1;
    const minArea = computeMinArea(fitted, dpr, s.options.simplifyTolerance ?? 0.25);
    const { px, py } = projectTopologyVertices(s.topology, fitted);
    const baseD = encodeBaseMapPath(s.topology, px, py, minArea);

    clearSvg(svg);
    const layer = svgEl(svg, 'g', { class: 'axylo-geo-layer' });

    if (baseD.length > 0) {
      svgEl(layer, 'path', {
        class: 'axylo-geo-base',
        d: baseD,
        fill: s.options.baseFill ?? 'var(--axylo-geo-base, var(--axylo-background, #f1f5f9))',
        stroke: s.options.baseStroke ?? 'var(--axylo-geo-stroke, var(--axylo-grid, #cbd5e1))',
        'stroke-width': s.options.baseStrokeWidth ?? 0.5,
        'fill-rule': 'evenodd',
      });
    }

    const n = s.items.length;
    const projX = new Float32Array(n);
    const projY = new Float32Array(n);
    const pt: [number, number] = [0, 0];
    const defaultFill = s.options.fill ?? 'var(--axylo-series-1, var(--axylo-default-series-1, #1f77b4))';
    const defaultStroke = s.options.stroke ?? 'var(--axylo-geo-stroke, var(--axylo-background, #ffffff))';
    const fillOpacity = s.options.fillOpacity ?? 0.72;

    const bubbleGroup = svgEl(layer, 'g', { class: 'axylo-geo-bubbles' });
    for (let i = 0; i < n; i++) {
      const it = s.items[i]!;
      if (!fitted.project(it.lon, it.lat, pt)) {
        projX[i] = NaN;
        projY[i] = NaN;
        continue;
      }
      const x = pt[0];
      const y = pt[1];
      projX[i] = x;
      projY[i] = y;
      svgEl(bubbleGroup, 'circle', {
        class: 'axylo-geo-bubble',
        cx: r1(x),
        cy: r1(y),
        r: r1(it.radius),
        fill: it.color ?? defaultFill,
        'fill-opacity': fillOpacity,
        stroke: defaultStroke,
        'stroke-width': 1,
      });
    }

    s.projX = projX;
    s.projY = projY;
  },
  summary(s) {
    const label = s.options.label ?? 'Geographic bubble map';
    return `${label}: ${s.items.length} bubbles across ${s.topology.featureCount} regions.`;
  },
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.items.length) return null;
    const it = s.items[index]!;
    const valText = s.options.formatValue ? s.options.formatValue(it.value) : formatNum(it.value);
    return {
      index,
      point: { index, id: it.id, name: it.name, value: it.value, lon: it.lon, lat: it.lat, radius: it.radius },
      text: `${it.name} (${it.id}): ${valText}.`,
    };
  },
  navigate(s, currentIndex, key) {
    const { xs, ys } = navCoords(s);
    return azimuthNavigate(xs, ys, s.items.length, currentIndex, key);
  },
  table(s, page, pageSize, format) {
    const fmt = format ?? s.options.formatValue ?? formatNum;
    const colLabel = s.options.valueLabel ?? 'Value';
    return pageOf(['Region', 'ID', colLabel], s.items.length, page, pageSize, (i) => {
      const it = s.items[i]!;
      return [it.name, it.id, fmt(it.value)];
    });
  },
  createLookup(s) {
    const plot = s.plot;
    const projX = s.projX;
    const projY = s.projY;
    if (!plot || !projX || !projY) return { hit: () => null };
    return {
      hit(x: number, y: number): LookupHit | null {
        if (x < plot.left || x > plot.left + plot.width || y < plot.top || y > plot.top + plot.height) {
          return null;
        }
        let bestInside = -1;
        let bestInsideDist = Infinity;
        let bestNear = -1;
        let bestNearDist = Infinity;
        for (let i = 0; i < s.items.length; i++) {
          const cx = projX[i]!;
          const cy = projY[i]!;
          if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
          const r = s.items[i]!.radius;
          const dist = Math.hypot(x - cx, y - cy);
          if (dist <= r) {
            // Smaller bubbles are at higher indices and drawn on top; prefer topmost inside hit.
            if (bestInside < 0 || i > bestInside || dist < bestInsideDist) {
              bestInside = i;
              bestInsideDist = dist;
            }
          } else if (dist <= Math.max(r + 8, 16) && dist < bestNearDist) {
            bestNear = i;
            bestNearDist = dist;
          }
        }
        if (bestInside >= 0) return { index: bestInside, distance: bestInsideDist };
        if (bestNear >= 0) return { index: bestNear, distance: bestNearDist };
        return null;
      },
    };
  },
  geometry(s) {
    return s.plot ? { plot: s.plot } : null;
  },
  focusCoords(s, index): FocusCoords | null {
    if (!Number.isInteger(index) || index < 0 || index >= s.items.length) return null;
    if (!s.projX || !s.projY) return null;
    const x = s.projX[index]!;
    const y = s.projY[index]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y, r: s.items[index]!.radius + 3 };
  },
  keyOf(s, index): SyncKey | null {
    if (!Number.isInteger(index) || index < 0 || index >= s.items.length) return null;
    return s.items[index]!.id;
  },
  resolveKey(s, key): number {
    return s.idToIndex.get(String(key)) ?? -1;
  },
};

export type GeoBubbleHost = ShellHost<GeoBubbleOptions, GeoBubblePoint>;
type GeoBubbleFeature = AnyFeature<GeoBubbleHost>;

export function geoBubble<const Features extends readonly GeoBubbleFeature[]>(
  element: HTMLElement,
  options: GeoBubbleOptions,
  extra: Omit<MountOptions<GeoBubbleOptions, Features & FeatureIdCheck<Features>>, 'options'> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<GeoBubbleOptions, GeoBubblePoint, CapabilitiesOf<Features>>;
export function geoBubble<const Features extends readonly GeoBubbleFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: GeoBubbleOptions,
  extra?: Omit<MountOptions<GeoBubbleOptions, Features & FeatureIdCheck<NonNullable<Features>>>, 'options'>,
): ShellChart<GeoBubbleOptions, GeoBubblePoint>;
export function geoBubble(
  element: HTMLElement,
  options: GeoBubbleOptions,
  extra?: Omit<MountOptions<GeoBubbleOptions, readonly GeoBubbleFeature[] | undefined>, 'options'>,
): ShellChart<GeoBubbleOptions, GeoBubblePoint> {
  return mount(element, geoBubbleDriver, { ...extra, options });
}
