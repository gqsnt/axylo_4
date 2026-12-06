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
import { mountCssChart as mount } from "./basic-core.js";
import type { TableDriver } from "../shell/runtime.js";
import { color, navigateIndex, nameOf, pageOf, wrapPrepared } from "./basic-core.js";
import {
  cloudLookup,
  cloudAxes,
  plotGeometry,
  pointKeyOf,
  resolvePointKey,
  cloudPoint,
  cloudProjection,
  coincidentSuffix,
  ensurePointOrder,
  inPlot,
  inRange,
  numberText,
  plotFor,
  pointFocusCoords,
  prepareCloud,
  hexPaint,
  hexAlpha,
  round,
  type CartesianOptions,
} from "./basic-cartesian.js";
import type { Domain, Plot } from "./cartesian-core.js";
import { retainCircles } from "./cloud-retain.js";
import { beginMarks } from "./extension-core.js";

/**
 * A palette variable is only known opaque once read where the marks inherit it, since any host ancestor may
 * override it. An unread or empty value (SSR, fake DOM, no stylesheet) stays unknown and keeps alpha stacking.
 */
function paintAlpha(fill: string, group: Element, slot: number | false) {
  if (!slot) return alphaOf(fill);
  const style = group.ownerDocument.defaultView?.getComputedStyle?.(group),
    paint =
      style?.getPropertyValue(`--axylo-series-${slot}`).trim() ||
      style?.getPropertyValue(`--axylo-default-series-${slot}`).trim() ||
      "";
  // The stock sheet pairs a light and a dark hex; both must be opaque.
  const pair = /^light-dark\(([^,()]+),([^,()]+)\)$/i.exec(paint);
  return pair
    ? Math.min(alphaOf(pair[1]!), alphaOf(pair[2]!))
    : /^rgb\(\s*[\d.]+%?(\s*,?\s*[\d.]+%?){2}\s*\)$/i.test(paint)
      ? 1
      : alphaOf(paint);
}
function alphaOf(paint: string) {
  const hex = hexPaint(paint);
  return hex ? hexAlpha(hex) : 0;
}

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
  /**
   * Coalesce filled interiors of dense radius-three clouds at device pixel ratio 1.
   * Applies to Float64Array columns with an opaque hex fill. Use with fill-only marks.
   */
  readonly pixelCull?: boolean;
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
  readonly slot: number | false;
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

// Within these bounds the packed coordinates are exact, including negative clip neighbors.
function cellKey(x: number, y: number): number {
  return Math.abs(x) < 1 << 25 && Math.abs(y) < 1 << 25 ? x * 67108864 + y : NaN;
}

function cellIndex(cells: Float64Array, key: number): number {
  if (Number.isNaN(key)) return -1;
  const mask = cells.length - 2,
    x = Math.round(key / 67108864),
    hash = Math.imul(x, 2654435761) ^ Math.imul(key, 2246822519);
  let i = (hash << 1) & mask;
  for (let n = 0; n < 64; n++, i = (i + 2) & mask) {
    if (cells[i] === key) return i + 1;
    if (!cells[i + 1]) {
      cells[i] = key;
      return i + 1;
    }
  }
  return -1;
}

const skipPoint = -1,
  markerLayer = -2;

function scatterLayers(
  width: number,
  height: number,
  size: number,
  length: number,
  opaque: boolean,
  bounded: boolean,
  maxDepth: number,
) {
  const capCopies = maxDepth < length,
    capacity = 1 << Math.min(18, 2 + Math.ceil(Math.log2(Math.max(2, length)))),
    cellStride = Math.floor(width / size) + 1,
    gridSize = cellStride * (Math.floor(height / size) + 1),
    countLimit = bounded ? (capCopies ? Math.max(8, maxDepth) : 8) : length,
    Counts = countLimit <= 255 ? Uint8Array : countLimit <= 65535 ? Uint16Array : Uint32Array,
    grid = !opaque && gridSize <= 1 << 18 ? new Counts(gridSize) : null,
    firstKey = grid && capCopies ? new Float64Array(gridSize) : null;
  let cells: Float64Array | null = null,
    copies: Float64Array | null = null;
  return (px: number, py: number, x: number, y: number) => {
    const position = py * cellStride + px,
      cell =
        grid && px >= 0 && py >= 0 && px < cellStride && position < grid.length ? position : -1;
    const counts = cell >= 0 ? grid! : (cells ??= new Float64Array(capacity * 2));
    // Hash slots interleave keys and counts. A missing slot must still paint its point.
    const index = cell >= 0 ? cell : cellIndex(cells!, cellKey(px, py));
    const depth = index >= 0 ? counts[index]! : 0;
    if (opaque && depth) return skipPoint;
    if (capCopies) {
      // A whole coarse cell can share a counter only while its rendered centers coincide.
      const key = cellKey(Math.round(x * 100), Math.round(y * 100));
      if (firstKey && cell >= 0 && (!depth || firstKey[cell] === key)) {
        if (depth >= maxDepth) return skipPoint;
        if (!depth) firstKey[cell] = key;
      } else {
        copies ??= new Float64Array(capacity);
        if (firstKey && cell >= 0 && !Number.isNaN(firstKey[cell]!)) {
          const previous = cellIndex(copies, firstKey[cell]!);
          if (previous >= 0) copies[previous] = depth;
          firstKey[cell] = NaN;
        }
        const slot = cellIndex(copies, key);
        if (slot >= 0) {
          if (copies[slot]! >= maxDepth) return skipPoint;
          copies[slot]!++;
        }
      }
    }
    if (index < 0) return opaque ? 4 : markerLayer;
    if (depth < countLimit) counts[index] = depth + 1;
    // One slot per cell on each layer keeps same-band fills disjoint.
    return bounded && depth >= 8 ? markerLayer : 4 * depth + (px & 1) + 2 * (py & 1);
  };
}

const circleLimit = 2_000;
let markerId = 0;

function culledPath(
  xs: Float64Array,
  ys: Float64Array,
  projectX: (value: number) => number,
  projectY: (value: number) => number,
  plot: Plot,
  stride: number,
  rows: number,
  tail: string,
): string {
  const words = (stride + 31) >> 5,
    centers = new Uint32Array(words * rows);
  // The dense SVG projection, so culled and drawn centers round to the same device pixel.
  for (let i = 0; i < xs.length; i++) {
    const x = projectX(xs[i]!),
      y = projectY(ys[i]!);
    if (!inPlot(plot, x, y, 3)) continue;
    // Clip limits keep both coordinates positive and below the int32 range.
    const px = (x + 0.5) | 0,
      at = ((y + 0.5) | 0) * words + (px >> 5);
    centers[at]! |= 1 << (px & 31);
  }
  let d = "";
  // Every occupied center covers its inscribed 4 × 4 square.
  const filled = (i: number) => {
    const v = centers[i - words]! | centers[i]! | centers[i + words]! | centers[i + 2 * words]!;
    return (v | (v << 1) | (v >>> 1) | (v >>> 2)) === -1;
  };
  for (let col = 0; col + 1 < words; col += 2) {
    let start = 3;
    for (let y = 3; y < rows - 4; y++) {
      const i = y * words + col;
      if (filled(i) && filled(i + 1)) continue;
      const h = y - start;
      if (h >= 6) {
        d += `M${col << 5},${start}v${h}h64v${-h}Z`;
        // Only erase centers whose entire disk fits inside the rectangle.
        for (let j = (start + 3) * words + col; j <= i - 3 * words; j += words) {
          centers[j]! &= 7;
          centers[j + 1]! &= 0xe0000000;
        }
      }
      start = y + 1;
    }
  }
  for (let i = 0; i < centers.length; i++) {
    let bits = centers[i]!;
    while (bits) {
      const x = ((i % words) << 5) + 31 - Math.clz32(bits & -bits);
      d += `M${x - 3},${(i / words) | 0}${tail}`;
      bits &= bits - 1;
    }
  }
  return d;
}

export const scatterDriver: TableDriver<ScatterOptions, ScatterState, ScatterPoint> = {
  cssTheme: true,
  adoptSvg: true,
  dispose(_svg, state) {
    state.bits = undefined;
  },
  preservesOverlay: true,
  kind: "scatter",
  defaultLookupMode: "nearest",
  prepare: (options, sink) =>
    wrapPrepared(
      prepareCloud<ScatterOptions, Series>(
        options,
        sink,
        undefined,
        (entry, index, opacity, radius) => ({
          ...entry,
          name: nameOf(entry.name, index),
          color: entry.color ?? color(index),
          slot: entry.color == null && (index % 8) + 1,
          opacity,
          radius,
        }),
      ),
    ),
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
    const dense = s.count > circleLimit,
      group = cloudAxes(s, env, svg, plot),
      projectX = cloudProjection(s.xDomain, plot.left, plot.width),
      projectY = cloudProjection(s.yDomain, plot.top + plot.height, -plot.height);
    // A fitted domain holds every point, so the plot clip could only cut those on its edge to half or quarter disks.
    if (!s.options.xDomain && !s.options.yDomain) group.removeAttribute("clip-path");
    if (!dense) {
      const order = ensurePointOrder(s);
      // Use reading indices on marks while keeping coincident circles in source paint order.
      const ranks = order && new Uint32Array(order.length);
      order?.forEach((i, rank) => (ranks![i] = rank));
      const marks = retainCircles(
        group,
        s.series.map(({ color, opacity }, series) => ({
          "data-series": String(series),
          fill: color,
          "fill-opacity": String(opacity),
        })),
      );
      for (let at = 0; at < s.count; at++) {
        const series = s.seriesAt?.[at] ?? 0,
          i = s.rowAt?.[at] ?? at,
          { x: xs, y: ys, radius: r, opacity } = s.series[series]!,
          cx = projectX(xs[i]!),
          cy = projectY(ys[i]!);
        if (opacity && inPlot(plot, cx, cy, r)) marks.add(series, ranks?.[at] ?? at, cx, cy, r);
      }
      marks.finish();
      return;
    }
    const marks = beginMarks(group),
      ratio = env.dpr || svg.ownerDocument.defaultView?.devicePixelRatio || 1,
      stride = Math.ceil(env.width * ratio) + 1,
      rows = Math.ceil(env.height * ratio) + 1,
      bytes = Math.ceil((stride * rows) / 8),
      fin = Number.isFinite;
    let heavy = false;
    for (let series = 0; series < s.series.length; series++) {
      const { x: xs, y: ys, color: fill, radius: r, opacity, slot } = s.series[series]!;
      if (!opacity) continue;
      const attrs = {
        class: "axylo-point",
        "data-series": series,
        fill,
        "fill-opacity": opacity,
        d: "",
      };
      const writePath = (d: string) => {
        if (!d) return;
        heavy ||= d.length >= 65_536;
        attrs.d = d;
        marks.write("path", attrs);
      };
      const alpha = paintAlpha(fill, group, slot) * opacity,
        opaque = alpha === 1,
        radius = Math.max(0.01, round(r)),
        diameter = 2 * radius,
        arc = `a${radius},${radius} 0 1 0 `,
        tail = `${arc}${diameter},0${arc}${-diameter},0Z`,
        pixels = opaque && bytes <= 1 << 20,
        // Keep the existing individual alpha layers at the first batched count.
        bounded = s.count > circleLimit + 1 && !opaque,
        maxDepth = bounded && alpha ? Math.ceil(Math.log(1 / 255) / Math.log1p(-alpha)) : Infinity,
        hollow = bounded && fill.trim() === "none";
      if (
        s.options.pixelCull &&
        xs.length >= 50_000 &&
        xs instanceof Float64Array &&
        ys instanceof Float64Array &&
        opaque &&
        r === 3 &&
        ratio === 1 &&
        stride * rows <= 1 << 20 &&
        fin(s.xDomain[1] - s.xDomain[0] + (s.yDomain[1] - s.yDomain[0]))
      ) {
        writePath(culledPath(xs, ys, projectX, projectY, plot, stride, rows, tail));
        continue;
      }
      if (pixels) {
        if ((s.bits?.length ?? 0) < bytes) s.bits = new Uint8Array(bytes);
        else s.bits!.fill(0, 0, bytes);
      }
      const bits = pixels ? s.bits! : null,
        wholePixels = opaque && ratio === 1 && Number.isInteger(radius),
        size = diameter + 0.02,
        layerFor = hollow
          ? null
          : scatterLayers(env.width, env.height, size, xs.length, opaque, bounded, maxDepth),
        paths: string[] = [];
      let overflow = "";
      for (let i = 0; i < xs.length; i++) {
        const ax = xs[i]!,
          ay = ys[i]!;
        if (!fin(ax) || !fin(ay)) continue;
        let x = projectX(ax),
          y = projectY(ay);
        if (!inPlot(plot, x, y, r)) continue;
        let layer = 0,
          left: number;
        if (opaque) {
          const px = Math.round(x * ratio),
            py = Math.round(y * ratio);
          if (bits && px >= 0 && px < stride && py >= 0 && py < rows) {
            const pixel = py * stride + px,
              byte = pixel >> 3,
              bit = 1 << (pixel & 7);
            if (bits[byte]! & bit) continue;
            bits[byte]! |= bit;
          } else {
            layer = layerFor!(px, py, x, y);
            if (layer < 0) continue;
          }
          if (wholePixels || fin(px + py)) {
            x = px / ratio;
            y = py / ratio;
          }
          left = wholePixels ? x - radius : round(round(x) - radius);
          if (!wholePixels) y = round(y);
        } else {
          x = round(x);
          y = round(y);
          layer = layerFor?.(Math.floor(x / size), Math.floor(y / size), x, y) ?? markerLayer;
          if (layer === skipPoint) continue;
          if (layer === markerLayer) {
            overflow += `${overflow ? "L" : "M"}${x},${y}`;
            continue;
          }
          left = round(x - radius);
        }
        paths[layer] = (paths[layer] ?? "") + `M${left},${y}${tail}`;
      }
      for (const d of paths) writePath(d);
      if (overflow) {
        // Each vertex paints its own disk. Filling one compound disk path would merge overlaps
        // into one fill and lose source-over layers, especially for live paint or strokes.
        const id = `axylo-scatter-marker-${++markerId}`,
          ref = `url(#${id})`,
          run = beginMarks(marks.write("g", { "data-series": series, fill })),
          marker = beginMarks(
            run.write("marker", {
              id,
              markerUnits: "userSpaceOnUse",
              overflow: "visible",
            }),
          );
        marker.write("circle", {
          class: "axylo-point",
          r: radius,
          fill,
          "fill-opacity": opacity,
        });
        // End the path with an unmarked vertex so even a single overflow position has a segment.
        run.write("path", {
          d: `${overflow}h1`,
          fill: "none",
          stroke: "none",
          "marker-start": ref,
          "marker-mid": ref,
        });
        heavy ||= overflow.length >= 65_536;
      }
    }
    marks.finish();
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
  geometry: (s) => plotGeometry(s.plot, s.xDomain, s.yDomain),
  createLookup: cloudLookup,
  focusCoords(s, i) {
    if (!inRange(i, s.count)) return null;
    const p = pointOf(s, i);
    return pointFocusCoords(s.plot, p.x, p.y, s.xDomain, s.yDomain);
  },
  keyOf: pointKeyOf,
  resolveKey: resolvePointKey,
  hoverColor: (s, i) => cloudPoint(s, i)[1].color,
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
  return mount(element, scatterDriver, { ...extra, options });
}
