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

export interface GeoFlowDatum {
  readonly id?: string;
  /** Origin feature ID in topology (used when `fromLon`/`fromLat` are omitted). */
  readonly from?: string;
  /** Destination feature ID in topology (used when `toLon`/`toLat` are omitted). */
  readonly to?: string;
  readonly fromName?: string;
  readonly toName?: string;
  readonly fromLon?: number;
  readonly fromLat?: number;
  readonly toLon?: number;
  readonly toLat?: number;
  readonly value: number;
  readonly color?: string;
}

export interface GeoFlowOptions {
  readonly topology: TopologyInput;
  readonly topologyOptions?: IngestOptions;
  readonly flows: readonly GeoFlowDatum[];
  readonly projection?: ProjectionInput;
  /** Stroke width range `[minW, maxW]` in CSS px (default `[1, 8]`). */
  readonly widthRange?: readonly [number, number];
  /** Quadratic curve lift ratio relative to chord length (default `0.25`). */
  readonly curvature?: number;
  readonly baseFill?: string;
  readonly baseStroke?: string;
  readonly baseStrokeWidth?: number;
  readonly stroke?: string;
  readonly strokeOpacity?: number;
  readonly padding?: number;
  readonly simplifyTolerance?: number;
  readonly label?: string;
  readonly valueLabel?: string;
  readonly formatValue?: (value: number) => string;
}

export interface GeoFlowPoint {
  readonly index: number;
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly fromName: string;
  readonly toName: string;
  readonly value: number;
  readonly fromLon: number;
  readonly fromLat: number;
  readonly toLon: number;
  readonly toLat: number;
  readonly width: number;
}

interface ResolvedFlow {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly fromName: string;
  readonly toName: string;
  readonly fromLon: number;
  readonly fromLat: number;
  readonly toLon: number;
  readonly toLat: number;
  readonly value: number;
  readonly width: number;
  readonly color?: string;
}

export interface GeoFlowState {
  readonly options: GeoFlowOptions;
  readonly topology: GeoTopology;
  readonly projection: Projection;
  readonly items: readonly ResolvedFlow[];
  readonly idToIndex: ReadonlyMap<string, number>;
  readonly endpointToIndex: ReadonlyMap<string, number>;
  plot: PlotRect | null;
  fitted: FittedProjection | null;
  /** Projected curve geometry per flow: `[x0, y0, cx, cy, x1, y1, peakX, peakY]` (8 floats/flow). */
  curves: Float32Array | null;
  peakX: Float32Array | null;
  peakY: Float32Array | null;
}

type NumberFormatter = (v: number) => string;

type GeoDriver<O, S, P> = Omit<ChartDriver<O, S, P>, 'table'> & {
  readonly cssTheme: true;
  readonly table: (state: S, page: number, pageSize: number, format?: NumberFormatter) => TablePage;
};

const r1 = (v: number): number => Math.round(v * 10) / 10;

function distPointToSegSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / lenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const ex = px - (ax + t * dx);
  const ey = py - (ay + t * dy);
  return ex * ex + ey * ey;
}

function prepare(options: GeoFlowOptions, sink: DiagnosticSink): Prepared<GeoFlowState> {
  if (!options || !options.topology) {
    reportDiag(sink, { code: 'AX100', severity: 'error', field: 'topology' }, typeof __DEV__ !== 'undefined' && __DEV__ ? 'Geo flow chart requires a topology.' : undefined);
    return { ok: false };
  }
  let topology: GeoTopology;
  try {
    topology = ingestTopology(options.topology, options.topologyOptions);
  } catch {
    reportDiag(sink, { code: 'AX100', severity: 'error', field: 'topology' }, typeof __DEV__ !== 'undefined' && __DEV__ ? 'Unable to parse geo topology.' : undefined);
    return { ok: false };
  }
  if (!Array.isArray(options.flows)) {
    reportDiag(sink, { code: 'AX100', severity: 'error', field: 'flows' }, typeof __DEV__ !== 'undefined' && __DEV__ ? 'Geo flow chart requires a flows array.' : undefined);
    return { ok: false };
  }

  const featureById = new Map<string, number>();
  for (let i = 0; i < topology.featureCount; i++) {
    featureById.set(topology.featureIds[i]!, i);
  }

  const raw: Omit<ResolvedFlow, 'width'>[] = [];
  let maxVal = 0;
  for (let i = 0; i < options.flows.length; i++) {
    const f = options.flows[i]!;
    if (!Number.isFinite(f.value) || f.value <= 0) continue;

    let fromLon = f.fromLon;
    let fromLat = f.fromLat;
    let fromName = f.fromName;
    const fromId = f.from ?? `origin-${i}`;
    if (fromLon === undefined || fromLat === undefined) {
      const fi = f.from !== undefined ? featureById.get(f.from) : undefined;
      if (fi === undefined) continue;
      fromLon = topology.featureCentroids[fi * 2]!;
      fromLat = topology.featureCentroids[fi * 2 + 1]!;
      if (fromName === undefined) fromName = topology.featureNames[fi]!;
    }

    let toLon = f.toLon;
    let toLat = f.toLat;
    let toName = f.toName;
    const toId = f.to ?? `dest-${i}`;
    if (toLon === undefined || toLat === undefined) {
      const ti = f.to !== undefined ? featureById.get(f.to) : undefined;
      if (ti === undefined) continue;
      toLon = topology.featureCentroids[ti * 2]!;
      toLat = topology.featureCentroids[ti * 2 + 1]!;
      if (toName === undefined) toName = topology.featureNames[ti]!;
    }

    if (!Number.isFinite(fromLon) || !Number.isFinite(fromLat) || !Number.isFinite(toLon) || !Number.isFinite(toLat)) {
      continue;
    }

    if (f.value > maxVal) maxVal = f.value;
    raw.push({
      id: f.id ?? `${fromId}->${toId}`,
      from: fromId,
      to: toId,
      fromName: fromName ?? fromId,
      toName: toName ?? toId,
      fromLon,
      fromLat,
      toLon,
      toLat,
      value: f.value,
      color: f.color,
    });
  }

  const minW = Math.max(0.5, options.widthRange?.[0] ?? 1);
  const maxW = Math.max(minW, options.widthRange?.[1] ?? 8);
  const items: ResolvedFlow[] = new Array(raw.length);
  const idToIndex = new Map<string, number>();
  const endpointToIndex = new Map<string, number>();

  for (let i = 0; i < raw.length; i++) {
    const it = raw[i]!;
    const width = maxVal > 0 ? minW + (maxW - minW) * (it.value / maxVal) : minW;
    items[i] = { ...it, width };
    if (!idToIndex.has(it.id)) idToIndex.set(it.id, i);
    if (!endpointToIndex.has(it.from)) endpointToIndex.set(it.from, i);
    if (!endpointToIndex.has(it.to)) endpointToIndex.set(it.to, i);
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
      endpointToIndex,
      plot: null,
      fitted: null,
      curves: null,
      peakX: null,
      peakY: null,
    },
  };
}

function navCoords(s: GeoFlowState): { xs: ArrayLike<number>; ys: ArrayLike<number> } {
  if (s.peakX && s.peakY) return { xs: s.peakX, ys: s.peakY };
  const n = s.items.length;
  const xs = new Float32Array(n);
  const ys = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const it = s.items[i]!;
    xs[i] = (it.fromLon + it.toLon) * 0.5;
    ys[i] = -(it.fromLat + it.toLat) * 0.5;
  }
  return { xs, ys };
}

export const geoFlowDriver: GeoDriver<GeoFlowOptions, GeoFlowState, GeoFlowPoint> = {
  cssTheme: true,
  kind: 'geo-flow',
  defaultLookupMode: 'nearest',
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.fitted) return;
    const padding = s.options.padding ?? 8;
    const plot = (s.plot = geoPlotRect(svg, env, padding));
    if (!plot) {
      s.fitted = s.curves = s.peakX = s.peakY = null;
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
    const curves = new Float32Array(n * 8);
    const peakX = new Float32Array(n);
    const peakY = new Float32Array(n);
    const p0: [number, number] = [0, 0];
    const p1: [number, number] = [0, 0];
    const curvature = s.options.curvature ?? 0.25;
    const defaultStroke = s.options.stroke ?? 'var(--axylo-series-1, var(--axylo-default-series-1, #1f77b4))';
    const strokeOpacity = s.options.strokeOpacity ?? 0.72;

    const flowGroup = svgEl(layer, 'g', { class: 'axylo-geo-flows' });
    for (let i = 0; i < n; i++) {
      const it = s.items[i]!;
      const off = i * 8;
      if (!fitted.project(it.fromLon, it.fromLat, p0) || !fitted.project(it.toLon, it.toLat, p1)) {
        curves[off] = NaN;
        peakX[i] = NaN;
        peakY[i] = NaN;
        continue;
      }
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const x0 = r1(p0[0]);
      const y0 = r1(p0[1]);
      const x1 = r1(p1[0]);
      const y1 = r1(p1[1]);
      const cx = r1(p0[0] + dx * 0.5 - dy * curvature);
      const cy = r1(p0[1] + dy * 0.5 + dx * curvature);
      const pkX = (x0 + 2 * cx + x1) * 0.25;
      const pkY = (y0 + 2 * cy + y1) * 0.25;

      curves[off] = x0;
      curves[off + 1] = y0;
      curves[off + 2] = cx;
      curves[off + 3] = cy;
      curves[off + 4] = x1;
      curves[off + 5] = y1;
      curves[off + 6] = pkX;
      curves[off + 7] = pkY;
      peakX[i] = pkX;
      peakY[i] = pkY;

      svgEl(flowGroup, 'path', {
        class: 'axylo-geo-flow',
        'data-index': i,
        d: `M${x0},${y0}Q${cx},${cy} ${x1},${y1}`,
        fill: 'none',
        stroke: it.color ?? defaultStroke,
        'stroke-width': r1(it.width),
        'stroke-opacity': strokeOpacity,
        'stroke-linecap': 'round',
      });
    }

    s.curves = curves;
    s.peakX = peakX;
    s.peakY = peakY;
  },
  summary(s) {
    const label = s.options.label ?? 'Geographic flow map';
    return `${label}: ${s.items.length} flows across ${s.topology.featureCount} regions.`;
  },
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.items.length) return null;
    const it = s.items[index]!;
    const valText = s.options.formatValue ? s.options.formatValue(it.value) : formatNum(it.value);
    return {
      index,
      point: {
        index,
        id: it.id,
        from: it.from,
        to: it.to,
        fromName: it.fromName,
        toName: it.toName,
        value: it.value,
        fromLon: it.fromLon,
        fromLat: it.fromLat,
        toLon: it.toLon,
        toLat: it.toLat,
        width: it.width,
      },
      text: `${it.fromName} to ${it.toName} (${it.id}): ${valText}.`,
    };
  },
  navigate(s, currentIndex, key) {
    const { xs, ys } = navCoords(s);
    return azimuthNavigate(xs, ys, s.items.length, currentIndex, key);
  },
  table(s, page, pageSize, format) {
    const fmt = format ?? s.options.formatValue ?? formatNum;
    const colLabel = s.options.valueLabel ?? 'Value';
    return pageOf(['Origin', 'Destination', 'ID', colLabel], s.items.length, page, pageSize, (i) => {
      const it = s.items[i]!;
      return [it.fromName, it.toName, it.id, fmt(it.value)];
    });
  },
  createLookup(s) {
    const plot = s.plot;
    const curves = s.curves;
    if (!plot || !curves) return { hit: () => null };
    const STEPS = 8;
    return {
      hit(x: number, y: number): LookupHit | null {
        if (x < plot.left || x > plot.left + plot.width || y < plot.top || y > plot.top + plot.height) {
          return null;
        }
        let best = -1;
        let bestDist = Infinity;
        for (let i = 0; i < s.items.length; i++) {
          const off = i * 8;
          const x0 = curves[off]!;
          if (!Number.isFinite(x0)) continue;
          const y0 = curves[off + 1]!;
          const cx = curves[off + 2]!;
          const cy = curves[off + 3]!;
          const x1 = curves[off + 4]!;
          const y1 = curves[off + 5]!;
          const tol = Math.max(s.items[i]!.width * 0.5 + 8, 12);

          let prevX = x0;
          let prevY = y0;
          let minD2 = Infinity;
          for (let step = 1; step <= STEPS; step++) {
            const t = step / STEPS;
            const mt = 1 - t;
            const nx = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
            const ny = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
            const d2 = distPointToSegSq(x, y, prevX, prevY, nx, ny);
            if (d2 < minD2) minD2 = d2;
            prevX = nx;
            prevY = ny;
          }

          const dist = Math.sqrt(minD2);
          if (dist <= tol && dist < bestDist) {
            bestDist = dist;
            best = i;
          }
        }
        return best >= 0 ? { index: best, distance: bestDist } : null;
      },
    };
  },
  geometry(s) {
    return s.plot ? { plot: s.plot } : null;
  },
  focusCoords(s, index): FocusCoords | null {
    if (!Number.isInteger(index) || index < 0 || index >= s.items.length) return null;
    if (!s.peakX || !s.peakY) return null;
    const x = s.peakX[index]!;
    const y = s.peakY[index]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y, r: Math.max(5, r1(s.items[index]!.width) / 2 + 3) };
  },
  keyOf(s, index): SyncKey | null {
    if (!Number.isInteger(index) || index < 0 || index >= s.items.length) return null;
    return s.items[index]!.id;
  },
  resolveKey(s, key): number {
    const k = String(key);
    return s.idToIndex.get(k) ?? s.endpointToIndex.get(k) ?? -1;
  },
};

export type GeoFlowHost = ShellHost<GeoFlowOptions, GeoFlowPoint>;
type GeoFlowFeature = AnyFeature<GeoFlowHost>;

export function geoFlow<const Features extends readonly GeoFlowFeature[]>(
  element: HTMLElement,
  options: GeoFlowOptions,
  extra: Omit<MountOptions<GeoFlowOptions, Features & FeatureIdCheck<Features>>, 'options'> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<GeoFlowOptions, GeoFlowPoint, CapabilitiesOf<Features>>;
export function geoFlow<const Features extends readonly GeoFlowFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: GeoFlowOptions,
  extra?: Omit<MountOptions<GeoFlowOptions, Features & FeatureIdCheck<NonNullable<Features>>>, 'options'>,
): ShellChart<GeoFlowOptions, GeoFlowPoint>;
export function geoFlow(
  element: HTMLElement,
  options: GeoFlowOptions,
  extra?: Omit<MountOptions<GeoFlowOptions, readonly GeoFlowFeature[] | undefined>, 'options'>,
): ShellChart<GeoFlowOptions, GeoFlowPoint> {
  return mount(element, geoFlowDriver, { ...extra, options });
}
