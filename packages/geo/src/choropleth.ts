import {
  mount,
  type AnyFeature,
  type CapabilitiesOf,
  type ChartDriver,
  type DiagnosticSink,
  type FeatureIdCheck,
  type FocusCoords,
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
  appendCachedFeaturePath,
  azimuthNavigate,
  clearSvg,
  computeMinArea,
  computeProjectedBboxes,
  createGeoLookup,
  encodeArcCache,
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

// Perceptually ordered, colorblind-safe 7-stop sequential blue ramp (WCAG-safe luminance progression).
const RAMP = [0xeff3ff, 0xc6dbef, 0x9ecae1, 0x6baed6, 0x4292c6, 0x2171b5, 0x084594] as const;

function rampHex(index: number, count: number): string {
  const pos = (count <= 1 ? 0.6 : index / (count - 1)) * (RAMP.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(RAMP.length - 1, lo + 1);
  const f = pos - lo;
  const a = RAMP[lo]!;
  const b = RAMP[hi]!;
  const ch = (s: number): string =>
    Math.round(((a >> s) & 255) + (((b >> s) & 255) - ((a >> s) & 255)) * f)
      .toString(16)
      .padStart(2, '0');
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

export type ChoroplethValues =
  | Readonly<Record<string, number | null | undefined>>
  | ReadonlyMap<string, number | null | undefined>
  | ArrayLike<number | null | undefined>;

export interface ChoroplethOptions {
  readonly topology: TopologyInput;
  readonly topologyOptions?: IngestOptions;
  readonly values: ChoroplethValues;
  readonly projection?: ProjectionInput;
  readonly bins?: number;
  readonly breaks?: readonly number[];
  readonly scale?: 'quantile' | 'equal';
  readonly colors?: readonly string[];
  readonly missingColor?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
  readonly padding?: number;
  readonly simplifyTolerance?: number;
  readonly label?: string;
  readonly valueLabel?: string;
  readonly formatValue?: (value: number) => string;
}

export interface ChoroplethPoint {
  readonly index: number;
  readonly id: string;
  readonly name: string;
  readonly value: number | null;
  readonly bin: number;
  readonly lon: number;
  readonly lat: number;
}

export interface ChoroplethState {
  readonly options: ChoroplethOptions;
  readonly topology: GeoTopology;
  readonly projection: Projection;
  readonly values: Float64Array;
  readonly bins: Int8Array;
  readonly binCount: number;
  readonly binFills: readonly string[];
  readonly thresholds: readonly number[];
  readonly idToIndex: ReadonlyMap<string, number>;
  readonly validCount: number;
  readonly minVal: number;
  readonly maxVal: number;
  plot: PlotRect | null;
  fitted: FittedProjection | null;
  proj: { readonly px: Float32Array; readonly py: Float32Array; readonly projBbox: Float32Array } | null;
  projCx: Float32Array | null;
  projCy: Float32Array | null;
  projBbox: Float32Array | null;
}

type NumberFormatter = (v: number) => string;

type GeoDriver<O, S, P> = Omit<ChartDriver<O, S, P>, 'table'> & {
  readonly cssTheme: true;
  readonly table: (state: S, page: number, pageSize: number, format?: NumberFormatter) => TablePage;
};

function readValues(topology: GeoTopology, input: ChoroplethValues): Float64Array {
  const isMap = input instanceof Map;
  const isArr = !isMap && typeof (input as ArrayLike<unknown>).length === 'number';
  return Float64Array.from(topology.featureIds, (id, i) => {
    const v = isMap ? input.get(id) : (input as Readonly<Record<string, number | null | undefined>>)[isArr ? i : id];
    return Number.isFinite(v) ? v! : NaN;
  });
}

function computeThresholds(
  values: Float64Array,
  binCount: number,
  equal: boolean,
  explicit?: readonly number[],
): readonly number[] {
  if (explicit?.length) return explicit.slice(0, binCount - 1);
  if (binCount <= 1) return [];
  const finite = values.filter(Number.isFinite).sort();
  if (!finite.length) return [];
  const lo = finite[0]!;
  const hi = finite[finite.length - 1]!;
  return Array.from({ length: binCount - 1 }, (_, i) => {
    const b = i + 1;
    return equal
        ? lo + ((hi - lo) / binCount) * b
        : finite[Math.floor((b / binCount) * finite.length)]!;
  });
}

const hasFeature = (s: ChoroplethState, i: number): boolean =>
  Number.isInteger(i) && i >= 0 && i < s.topology.featureCount;

function prepare(options: ChoroplethOptions, sink: DiagnosticSink): Prepared<ChoroplethState> {
  const reject = (code: 'AX100' | 'AX101', message?: string): Prepared<ChoroplethState> => {
    reportDiag(sink, { code, severity: 'error', field: 'topology' }, message);
    return { ok: false };
  };
  if (!options?.topology) {
    return reject('AX100', typeof __DEV__ !== 'undefined' && __DEV__ ? 'Choropleth requires a topology.' : undefined);
  }
  let topology: GeoTopology;
  try {
    topology = ingestTopology(options.topology, options.topologyOptions);
  } catch {
    return reject('AX100', typeof __DEV__ !== 'undefined' && __DEV__ ? 'Unable to parse geo topology.' : undefined);
  }
  if (!topology.featureCount) {
    return reject('AX101', typeof __DEV__ !== 'undefined' && __DEV__ ? 'Topology contains no features.' : undefined);
  }

  const req = options.breaks ? options.breaks.length + 1 : options.colors ? options.colors.length : (options.bins ?? 5);
  const binCount = Math.max(1, Math.min(16, Math.floor(req)));
  const binFills =
    options.colors && options.colors.length >= binCount
      ? options.colors.slice(0, binCount)
      : Array.from({ length: binCount }, (_, i) => `var(--axylo-geo-bin-${i}, ${rampHex(i, binCount)})`);

  const values = readValues(topology, options.values);
  const thresholds = computeThresholds(values, binCount, options.scale === 'equal', options.breaks);
  const bins = new Int8Array(topology.featureCount);
  const idToIndex = new Map<string, number>();

  let validCount = 0;
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < topology.featureCount; i++) {
    idToIndex.set(topology.featureIds[i]!, i);
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      bins[i] = -1;
      continue;
    }
    let b = 0;
    while (b < thresholds.length && v >= thresholds[b]!) b++;
    bins[i] = b;
    validCount++;
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }

  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      topology,
      projection: resolveProjection(options.projection),
      values,
      bins,
      binCount,
      binFills,
      thresholds,
      idToIndex,
      validCount,
      minVal,
      maxVal,
      plot: null,
      fitted: null,
      proj: null,
      projCx: null,
      projCy: null,
      projBbox: null,
    },
  };
}

export const choroplethDriver: GeoDriver<ChoroplethOptions, ChoroplethState, ChoroplethPoint> = {
  cssTheme: true,
  kind: 'choropleth',
  defaultLookupMode: 'nearest',
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.fitted) return;
    const plot = (s.plot = geoPlotRect(svg, env, s.options.padding ?? 8));
    if (!plot) {
      s.fitted = s.proj = s.projCx = s.projCy = s.projBbox = null;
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

    const stroke = s.options.stroke ?? 'var(--axylo-geo-stroke, var(--axylo-background, #ffffff))';
    const sw = s.options.strokeWidth ?? 0.5;
    const meshParts = stroke !== 'none' && sw > 0 ? ([] as string[]) : undefined;
    const cache = encodeArcCache(s.topology, px, py, minArea, meshParts);

    // Slot zero is missing data. Track which paths represent a single reading while keeping bins batched.
    const binParts: string[][] = Array.from({ length: s.binCount + 1 }, () => []);
    const single: number[] = [];
    const fN = s.topology.featureCount;
    const projCx = new Float32Array(fN);
    const projCy = new Float32Array(fN);
    const pt: [number, number] = [0, 0];
    const centroids = s.topology.featureCentroids;

    for (let f = 0; f < fN; f++) {
      const bin = s.bins[f]! + 1;
      const parts = binParts[bin]!;
      const before = parts.length;
      appendCachedFeaturePath(parts, s.topology, f, cache);
      if (parts.length !== before) single[bin] = before ? 0 : f + 1;
      if (fitted.project(centroids[f * 2]!, centroids[f * 2 + 1]!, pt)) {
        projCx[f] = pt[0];
        projCy[f] = pt[1];
      } else {
        projCx[f] = projCy[f] = NaN;
      }
    }

    s.projCx = projCx;
    s.projCy = projCy;
    s.projBbox = computeProjectedBboxes(s.topology, px, py, cache.arcBbox);
    s.proj = { px, py, projBbox: s.projBbox };

    clearSvg(svg);
    const layer = svgEl(svg, 'g', { class: 'axylo-geo-layer' });

    for (let b = 0; b < binParts.length; b++) {
      const parts = binParts[b]!;
      if (!parts.length) continue;
      const mark = svgEl(layer, 'path', {
        class: b ? 'axylo-geo-bin' : 'axylo-geo-missing',
        d: parts.join(''),
        fill: b ? s.binFills[b - 1]! : (s.options.missingColor ?? 'var(--axylo-geo-missing, var(--axylo-grid, #e2e8f0))'),
        'fill-rule': 'evenodd',
      });
      if (b) mark.setAttribute('data-bin', String(b - 1));
      if (single[b]) mark.setAttribute('data-index', String(single[b]! - 1));
    }

    if (meshParts && meshParts.length) {
      svgEl(layer, 'path', {
        class: 'axylo-geo-borders',
        d: meshParts.join(''),
        fill: 'none',
        stroke,
        'stroke-width': sw,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      });
    }
  },
  summary(s) {
    const range = s.validCount ? `, range ${formatNum(s.minVal)} to ${formatNum(s.maxVal)}` : '';
    return `${s.options.label ?? 'Choropleth map'}: ${s.topology.featureCount} regions, ${s.validCount} with data${range}.`;
  },
  readPoint(s, index) {
    if (!hasFeature(s, index)) return null;
    const id = s.topology.featureIds[index]!;
    const name = s.topology.featureNames[index]!;
    const raw = s.values[index]!;
    const value = Number.isFinite(raw) ? raw : null;
    const valText = value === null ? 'No data' : (s.options.formatValue ?? formatNum)(value);
    return {
      index,
      point: {
        index,
        id,
        name,
        value,
        bin: s.bins[index]!,
        lon: s.topology.featureCentroids[index * 2]!,
        lat: s.topology.featureCentroids[index * 2 + 1]!,
      },
      text: `${name} (${id}): ${valText}.`,
    };
  },
  navigate(s, currentIndex, key) {
    const n = s.topology.featureCount;
    if (s.projCx && s.projCy) return azimuthNavigate(s.projCx, s.projCy, n, currentIndex, key);
    const xs = new Float32Array(n);
    const ys = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = s.topology.featureCentroids[i * 2]!;
      ys[i] = -s.topology.featureCentroids[i * 2 + 1]!;
    }
    return azimuthNavigate(xs, ys, n, currentIndex, key);
  },
  table(s, page, pageSize, format) {
    const fmt = format ?? s.options.formatValue ?? formatNum;
    return pageOf(['Region', 'ID', s.options.valueLabel ?? 'Value'], s.topology.featureCount, page, pageSize, (i) => {
      const v = s.values[i]!;
      return [s.topology.featureNames[i]!, s.topology.featureIds[i]!, Number.isFinite(v) ? fmt(v) : format ? format(NaN) : 'No data'];
    });
  },
  createLookup: (s) =>
    s.fitted && s.plot
      ? createGeoLookup(s.topology, s.fitted, s.plot, undefined, s.proj ?? undefined)
      : { hit: () => null },
  geometry: (s) => (s.plot ? { plot: s.plot } : null),
  focusCoords(s, index): FocusCoords | null {
    if (!hasFeature(s, index)) return null;
    if (s.projBbox) {
      const b = index * 4;
      const x = s.projBbox[b]!;
      const y = s.projBbox[b + 1]!;
      const w = s.projBbox[b + 2]! - x;
      const h = s.projBbox[b + 3]! - y;
      if (Math.max(w, h) >= 4) return { x, y, width: Math.max(4, w), height: Math.max(4, h) };
    }
    return s.projCx && s.projCy && Number.isFinite(s.projCx[index]! + s.projCy[index]!)
      ? { x: s.projCx[index]!, y: s.projCy[index]!, r: 6 }
      : null;
  },
  keyOf: (s, index): SyncKey | null => hasFeature(s, index) ? s.topology.featureIds[index]! : null,
  resolveKey: (s, key): number => s.idToIndex.get(String(key)) ?? -1,
};

export type ChoroplethHost = ShellHost<ChoroplethOptions, ChoroplethPoint>;
type ChoroplethFeature = AnyFeature<ChoroplethHost>;

export function choropleth<const Features extends readonly ChoroplethFeature[]>(
  element: HTMLElement,
  options: ChoroplethOptions,
  extra: Omit<MountOptions<ChoroplethOptions, Features & FeatureIdCheck<Features>>, 'options'> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<ChoroplethOptions, ChoroplethPoint, CapabilitiesOf<Features>>;
export function choropleth<const Features extends readonly ChoroplethFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: ChoroplethOptions,
  extra?: Omit<MountOptions<ChoroplethOptions, Features & FeatureIdCheck<NonNullable<Features>>>, 'options'>,
): ShellChart<ChoroplethOptions, ChoroplethPoint>;
export function choropleth(
  element: HTMLElement,
  options: ChoroplethOptions,
  extra?: Omit<MountOptions<ChoroplethOptions, readonly ChoroplethFeature[] | undefined>, 'options'>,
): ShellChart<ChoroplethOptions, ChoroplethPoint> {
  return mount(element, choroplethDriver, { ...extra, options });
}
