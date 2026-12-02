import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import { internalsOf, type TableDriver } from "../shell/runtime.js";
import { navigateIndex, pageOf, svgChild, wrapPrepared } from "./basic-core.js";
import {
  axes,
  cloudLookup,
  cloudPoint,
  cloudProjection,
  coincidentAt,
  coincidentSuffix,
  ensurePointOrder,
  inPlot,
  inRange,
  numberText,
  opaquePaint,
  plotFor,
  plotGeometry,
  pointFocusCoords,
  pointKeyOf,
  prepareCloud,
  resolvePointKey,
  round,
  type CartesianOptions,
} from "./basic-cartesian.js";
import type { Domain, Plot } from "./cartesian-core.js";

export interface ScatterSeries {
  readonly name?: string;
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly color?: string;
  readonly radius?: number;
  readonly opacity?: number;
}
export interface ScatterOptions extends CartesianOptions {
  readonly series: readonly ScatterSeries[];
}
export interface ScatterPoint {
  readonly seriesIndex: number;
  readonly seriesName: string;
  readonly pointIndex: number;
  readonly x: number;
  readonly y: number;
}
interface Series extends ScatterSeries {
  readonly name: string;
  readonly color: string;
  readonly radius: number;
  readonly opacity: number;
}
interface ScatterState {
  readonly options: ScatterOptions;
  readonly formatX: NumberText;
  readonly sink: DiagnosticSink;
  readonly series: readonly Series[];
  readonly count: number;
  readonly seriesAt: Uint32Array | null;
  readonly rowAt: Uint32Array | null;
  order: Uint32Array | null;
  orderDirty: boolean;
  bits?: Uint8Array;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  plot: Plot | null;
}

function pointOf(s: ScatterState, rank: number): ScatterPoint {
  const [seriesIndex, { name, x, y }, i] = cloudPoint(s, rank);
  return { seriesIndex, seriesName: name, pointIndex: i, x: x[i]!, y: y[i]! };
}

// Wide integer keys stay unboxed. A saturated probe falls back to a separate fill.
function slot(cells: Float64Array, start: number, key: number): number {
  const mask = cells.length - 2;
  let i = (start << 1) & mask;
  for (let n = 0; n < 64; n++, i = (i + 2) & mask) if (!cells[i + 1] || cells[i] === key) return i;
  return -1;
}

export const scatterDriver: TableDriver<ScatterOptions, ScatterState, ScatterPoint> = {
  cssTheme: true,
  preservesOverlay: true,
  kind: "scatter",
  defaultLookupMode: "nearest",
  prepare: (options, sink) =>
    wrapPrepared(prepareCloud<ScatterOptions, Series>(options, sink, false)),
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
    const group = axes(svg, env, plot, s.options, s.sink, s.xDomain, s.yDomain) as SVGGElement,
      fin = Number.isFinite,
      ratio = env.dpr || svg.ownerDocument.defaultView?.devicePixelRatio || 1,
      stride = Math.ceil(env.width * ratio) + 1,
      height = Math.ceil(env.height * ratio) + 1,
      bytes = Math.ceil((stride * height) / 8),
      dense = s.count > 2_000,
      projectX = cloudProjection(s.xDomain, plot.left, plot.width, dense),
      projectY = cloudProjection(s.yDomain, plot.top + plot.height, -plot.height, dense);
    group.removeAttribute("data-axylo-dense");
    if (!dense) {
      const order = ensurePointOrder(s);
      // Use reading indices on marks while keeping coincident circles in source paint order.
      const ranks = order && new Uint32Array(order.length);
      ranks?.forEach((_, rank) => {
        ranks[order![rank]!] = rank;
      });
      for (let at = 0; at < s.count; at++) {
        const series = s.seriesAt?.[at] ?? 0,
          i = s.rowAt?.[at] ?? at,
          { x: xs, y: ys, color: fill, radius: r, opacity } = s.series[series]!,
          cx = projectX(xs[i]!),
          cy = projectY(ys[i]!);
        if (opacity && inPlot(plot, cx, cy, r))
          svgChild(group, "circle", {
            class: "axylo-point",
            "data-series": series,
            "data-index": ranks?.[at] ?? at,
            cx,
            cy,
            r,
            fill,
            "fill-opacity": opacity,
          });
      }
      return;
    }
    let heavy = false;
    for (let series = 0; series < s.series.length; series++) {
      const { x: xs, y: ys, color: fill, radius: r, opacity } = s.series[series]!;
      if (!opacity) continue;
      const opaque = opacity === 1 && opaquePaint(fill),
        pixels = opaque && bytes <= 1 << 20;
      if (pixels) {
        if ((s.bits?.length ?? 0) < bytes) s.bits = new Uint8Array(bytes);
        else s.bits!.fill(0, 0, bytes);
      }
      const bits = pixels ? s.bits! : null,
        radius = Math.max(0.01, round(r)),
        diameter = 2 * radius,
        arc = `a${radius},${radius} 0 1 0 `,
        tail = `${arc}${diameter},0${arc}${-diameter},0Z`,
        wholePixels = opaque && ratio === 1 && Number.isInteger(radius),
        size = diameter + 0.02,
        paths: Record<number, string> = {};
      let cells: Float64Array | null = null;
      for (let i = 0; i < xs.length; i++) {
        const ax = xs[i]!,
          ay = ys[i]!;
        if (!fin(ax) || !fin(ay)) continue;
        let x = projectX(ax),
          y = projectY(ay);
        if (!inPlot(plot, x, y, r)) continue;
        const px = opaque ? Math.round(x * ratio) : Math.floor(x / size),
          py = opaque ? Math.round(y * ratio) : Math.floor(y / size);
        let layer = 0;
        if (bits && px >= 0 && px < stride && py >= 0 && py < height) {
          const pixel = py * stride + px,
            idx = pixel >> 3,
            bit = 1 << (pixel & 7);
          if (bits[idx]! & bit) continue;
          bits[idx]! |= bit;
        } else {
          cells ??= new Float64Array(
            1 << Math.min(19, 3 + Math.ceil(Math.log2(Math.max(2, xs.length)))),
          );
          const key = px * 67108864 + py,
            idx =
              Math.abs(px) < 1 << 25 && Math.abs(py) < 1 << 25
                ? slot(cells, (Math.imul(px, 2654435761) ^ Math.imul(py, 2246822519)) >>> 0, key)
                : -1;
          if (idx < 0) layer = -i - 1;
          else {
            const depth = cells[idx + 1]!;
            if (opaque && depth) continue;
            // One slot per cell on each layer keeps same-band fills disjoint.
            layer = 4 * depth + (px & 1) + 2 * (py & 1);
            cells[idx] = key;
            cells[idx + 1] = depth + 1;
          }
        }
        let left: number;
        if (wholePixels) {
          left = px - radius;
          y = py;
        } else {
          if (opaque && fin(px + py)) ((x = px / ratio), (y = py / ratio));
          left = round(round(x) - radius);
          y = round(y);
        }
        paths[layer] = (paths[layer] ?? "") + `M${left},${y}${tail}`;
      }
      for (const d of Object.values(paths)) {
        heavy ||= d.length >= 65_536;
        svgChild(group, "path", {
          class: "axylo-point",
          "data-series": series,
          d,
          fill,
          "fill-opacity": opacity,
        });
      }
    }
    if (heavy) group.setAttribute("data-axylo-dense", "");
  },
  summary: (s) =>
    `${s.options.label ?? "Scatter chart"}: ${s.count} points, ${s.series.length} series.`,
  readPoint(s, index) {
    if (!inRange(index, s.count)) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${point.seriesName}: ${s.formatX(point.x)}, ${numberText(point.y)}${coincidentSuffix(s, point.x, point.y, index)}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.count, index, key),
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf(["Series", "X", "Y"], s.count, page, size, (i) => {
      const p = pointOf(s, i);
      return [p.seriesName, raw(p.x), raw(p.y)];
    }),
  createLookup: (s) =>
    cloudLookup(s, (rank, _, __, x, y) => rank + 1 < s.count && coincidentAt(s, x, y, rank + 1)),
  geometry: (s) => plotGeometry(s.plot, s.xDomain, s.yDomain),
  focusCoords(s, i) {
    if (!inRange(i, s.count)) return null;
    const p = pointOf(s, i);
    return pointFocusCoords(s.plot, p.x, p.y, s.xDomain, s.yDomain);
  },
  hoverColor: (s, i) => cloudPoint(s, i)[1].color,
  keyOf: pointKeyOf,
  resolveKey: resolvePointKey,
};

export type ScatterHost = ShellHost<ScatterOptions, ScatterPoint>;
type ScatterFeature = AnyFeature<ScatterHost>;

export function scatter<const Features extends readonly ScatterFeature[]>(
  element: HTMLElement,
  options: ScatterOptions,
  extra: Omit<MountOptions<ScatterOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<ScatterOptions, ScatterPoint, CapabilitiesOf<Features>>;
export function scatter<const Features extends readonly ScatterFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: ScatterOptions,
  extra?: Omit<
    MountOptions<ScatterOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<ScatterOptions, ScatterPoint>;
export function scatter(
  element: HTMLElement,
  options: ScatterOptions,
  extra?: Omit<MountOptions<ScatterOptions, readonly ScatterFeature[] | undefined>, "options">,
): ShellChart<ScatterOptions, ScatterPoint> {
  const chart = mount(element, scatterDriver, { ...extra, options }),
    inner = internalsOf(chart);
  inner?.onDestroy(() => {
    (inner.state() as ScatterState).bits = undefined;
  });
  return chart;
}
