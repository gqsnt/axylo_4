import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  RenderEnv,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import type { TableDriver } from "../shell/runtime.js";
import { color, navigateIndex, nameOf, pageOf, report, wrapPrepared } from "./basic-core.js";
import {
  cloudLookup,
  cloudAxes,
  plotGeometry,
  pointKeyOf,
  resolvePointKey,
  cloudPoint,
  cloudProjection,
  coincidentSuffix,
  diskPath,
  inPlot,
  inRange,
  numberText,
  plotFor,
  pointFocusCoords,
  prepareCloud,
  hexPaint,
  hexAlpha,
  paintAlpha,
  cellIndex,
  round,
  type CartesianOptions,
} from "./basic-cartesian.js";
import type { Domain, Plot } from "./cartesian-core.js";
import { retainCircles } from "./cloud-retain.js";
import { beginMarks } from "./extension-core.js";

export interface BubbleSeries {
  readonly name?: string;
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly size: ArrayLike<number>;
  readonly labels?: readonly string[];
  readonly color?: string;
  readonly opacity?: number;
}
export interface BubbleOptions extends CartesianOptions {
  readonly series: readonly BubbleSeries[];
  /** Radius in CSS px of the largest size; area stays proportional to size (r ∝ √size). */
  readonly maxRadius?: number;
}
export interface BubblePoint {
  readonly seriesIndex: number;
  readonly seriesName: string;
  readonly pointIndex: number;
  readonly x: number;
  readonly y: number;
  readonly size: number;
}
interface Series extends BubbleSeries {
  readonly name: string;
  readonly paint: string;
  readonly literal: boolean;
  readonly alpha: number;
}
interface BubbleState {
  readonly options: BubbleOptions;
  readonly formatX: NumberText;
  readonly sink: DiagnosticSink;
  readonly series: readonly Series[];
  readonly count: number;
  readonly seriesAt: Uint32Array | null;
  readonly rowAt: Uint32Array | null;
  order: Uint32Array | null;
  orderDirty: boolean;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly maxSize: number;
  readonly omitted: number;
  readonly maxRadius: number;
  plot: Plot | null;
  bits?: Uint8Array;
  keys?: Float64Array;
}

/** Area-proportional: a bubble twice the size has twice the area, so r grows with √size. */
export function bubbleRadius(size: number, maxSize: number, maxRadius: number): number {
  return maxSize > 0 ? maxRadius * Math.sqrt(size / maxSize) : 0;
}

function pointOf(s: BubbleState, rank: number): BubblePoint {
  const [seriesIndex, { name, x, y, size }, i] = cloudPoint(s, rank);
  return { seriesIndex, seriesName: name, pointIndex: i, x: x[i]!, y: y[i]!, size: size[i]! };
}

function dense(s: BubbleState, plot: Plot, group: Element, env: RenderEnv): boolean {
  const marks = beginMarks(group);
  const fin = Number.isFinite,
    ratio = env.dpr || group.ownerDocument.defaultView?.devicePixelRatio || 1,
    stride = Math.ceil(env.width * ratio) + 1,
    rows = Math.ceil(env.height * ratio) + 1,
    bytes = Math.ceil((stride * rows) / 8),
    ring = !s.maxSize,
    projectX = cloudProjection(s.xDomain, plot.left, plot.width),
    projectY = cloudProjection(s.yDomain, plot.top + plot.height, -plot.height),
    cellSize = ring ? 6 : 2 * s.maxRadius + 2;
  let heavy = false;
  for (let series = 0; series < s.series.length; series++) {
    const item = s.series[series]!;
    const { paint, alpha, literal } = item;
    if (!alpha) continue;
    // Both factors are at most 1, so the product is 1 only when each is.
    const opaque = alpha * paintAlpha(paint, group, item.color == null && (series % 8) + 1) === 1,
      emit = (d: string, eff = alpha): void => {
        heavy ||= d.length >= 65_536;
        marks.write("path", {
          d,
          "data-series": series,
          class: "axylo-point",
          fill: ring ? "none" : paint,
          stroke: ring ? paint : "none",
          "fill-opacity": ring ? null : eff,
          "stroke-opacity": ring ? eff : null,
        });
      };
    let used = 0,
      table: Float64Array | undefined,
      wide: Map<string, number> | undefined;
    const pixels = opaque && bytes <= 1 << 18;
    if (pixels) {
      const need = 4 * bytes;
      if ((s.bits?.length ?? 0) < need) s.bits = new Uint8Array(need);
      else s.bits!.fill(0);
    }
    // A radius owns its plane so unequal disks never suppress one another.
    const radii: number[] = [],
      parts: string[] = [];
    for (let i = 0; i < item.x.length; i++) {
      const size = item.size[i]!;
      if (!fin(size) || size < 0) continue;
      const r = bubbleRadius(size, s.maxSize, s.maxRadius);
      if (!r && !ring) continue;
      let x = projectX(item.x[i]!),
        y = projectY(item.y[i]!);
      if (!inPlot(plot, x, y, r || 2.5)) continue;
      const radius = round(r || 2);
      let fresh = false;
      if (opaque) {
        const px = Math.round(x * ratio),
          py = Math.round(y * ratio);
        if (fin(px + py)) ((x = px / ratio), (y = py / ratio));
        if (pixels && px >= 0 && px < stride && py >= 0 && py < rows) {
          let plane = radii.indexOf(radius);
          if (plane < 0 && radii.length < 4) plane = radii.push(radius) - 1;
          if (plane >= 0) {
            const pixel = py * stride + px,
              idx = plane * bytes + (pixel >> 3),
              bit = 1 << (pixel & 7);
            if (s.bits![idx]! & bit) continue;
            s.bits![idx]! |= bit;
            fresh = true;
          }
        }
      }
      const left = round(round(x) - radius);
      y = round(y);
      if (fresh) {
        parts[0] = (parts[0] ?? "") + diskPath(left, y, radius);
        continue;
      }
      const col = Math.round(left * 100) + 524288,
        row = Math.round(y * 100) + 524288;
      // Two signed 20-bit coordinates and an unsigned 13-bit radius fit exactly in a double.
      if (col >= 0 && col < 1048576 && row >= 0 && row < 1048576 && radius < 81.92) {
        const key = (row * 1048576 + col) * 8192 + Math.round(radius * 100);
        if (opaque) {
          // Hashing the packed key dedups in O(n) when radii outnumber the pixel planes.
          if (!table) {
            const size = 8 << (31 - Math.clz32(item.x.length));
            if ((s.keys?.length ?? 0) < size) s.keys = new Float64Array(size);
            table = s.keys!.subarray(0, size).fill(0);
          }
          // A full probe run returns -1, whose typed-array slot reads undefined, so the disk is drawn.
          const at = cellIndex(table, key);
          if (table[at]) continue;
          table[at] = 1;
          parts[0] = (parts[0] ?? "") + diskPath(left, y, radius);
          continue;
        }
        if ((s.keys?.length ?? 0) < item.x.length) s.keys = new Float64Array(item.x.length);
        s.keys![used++] = key;
      } else {
        wide ??= new Map();
        const d = diskPath(left, y, radius);
        wide.set(d, (wide.get(d) ?? 0) + 1);
      }
    }

    let row: number | undefined;
    const layers: number[] = [],
      blend = literal && !opaque,
      // An unknown 8-bit paint alpha is at least 1/255; past this depth the stack is within half a step.
      cap = Math.ceil(-6.24 / Math.log1p(-alpha / 255));
    const add = (d: string, count: number, layer: number): void => {
      if (blend) {
        if (count > 1 || layer < 0) emit(d.repeat(count), -Math.expm1(count * Math.log1p(-alpha)));
        else parts[layer] = (parts[layer] ?? "") + d;
      } else {
        for (let i = 0; i < (opaque ? 1 : Math.min(count, cap)); i++)
          parts[i] = (parts[i] ?? "") + d;
      }
    };
    if (used) {
      const sorted = s.keys!.subarray(0, used).sort();
      for (let i = 0, j: number; i < used; i = j) {
        const key = sorted[i]!;
        for (j = i + 1; sorted[j] === key;) j++;
        const pos = Math.floor(key / 8192),
          left = ((pos & 1048575) - 524288) / 100,
          y = (((pos / 1048576) | 0) - 524288) / 100;
        let layer = 0;
        if (blend && j === i + 1) {
          const cy = Math.floor(y / cellSize);
          if (cy !== row) ((row = cy), (layers.length = 0));
          const cx = Math.floor((left + 5242.88) / cellSize),
            depth = layers[cx] ?? 0;
          layers[cx] = depth + 1;
          layer = 4 * depth + (cx & 1) + 2 * (cy & 1);
        }
        add(diskPath(left, y, (key & 8191) / 100), j - i, layer);
      }
    }
    wide?.forEach((count, d) => add(d, count, -1));
    parts.forEach((d) => emit(d));
  }
  marks.finish();
  return heavy;
}

function circles(s: BubbleState, plot: Plot, group: Element): void {
  const { count, maxSize, maxRadius } = s,
    projectX = cloudProjection(s.xDomain, plot.left, plot.width),
    projectY = cloudProjection(s.yDomain, plot.top + plot.height, -plot.height),
    ring = !maxSize,
    styles = s.series.map(({ paint, alpha }, i) => ({
      "data-series": "" + i,
      fill: ring ? "none" : paint,
      stroke: ring ? paint : "none",
      [ring ? "stroke-opacity" : "fill-opacity"]: "" + alpha,
    })),
    marks = retainCircles(group, styles, ring ? "fill-opacity" : "stroke-opacity"),
    sizeAt = (rank: number) => {
      const [, item, i] = cloudPoint(s, rank);
      return item.size[i]!;
    },
    // Opaque bubbles bury whatever they cover, so paint largest first; data-index keeps the x
    // reading rank, and ties keep x order.
    paintOrder = new Uint32Array(count)
      .map((_, k) => k)
      .sort((a, b) => sizeAt(b) - sizeAt(a) || a - b);
  for (const rank of paintOrder) {
    const [series, item, i] = cloudPoint(s, rank),
      r = bubbleRadius(item.size[i]!, maxSize, maxRadius);
    if (!item.alpha || (!r && !ring)) continue;
    const x = projectX(item.x[i]!),
      y = projectY(item.y[i]!);
    if (!inPlot(plot, x, y, r || 2.5)) continue;

    marks.add(series, rank, x, y, r || 2);
  }
  marks.finish();
}

/**
 * Largest bubble count drawn as individual retained circles. Above it one compound path per
 * paint run keeps the DOM small; the owner chose 200 to trade per-mark DOM identity for that.
 */
export const BUBBLE_RETAIN_CUTOFF = 200;

function reportSizes(
  sink: DiagnosticSink,
  neg: number,
  firstNeg: string,
  firstNegIdx: number,
  total: number,
  maxSize: number,
) {
  if (neg)
    report(
      sink,
      { code: "AX187", severity: "warning", field: firstNeg, index: firstNegIdx, count: neg },
      __DEV__ ? `${neg} bubbles have a negative or non-finite size and are not drawn.` : "",
    );
  if (total && !maxSize)
    report(
      sink,
      { code: "AX188", severity: "warning" },
      __DEV__ ? "Every bubble size is zero; check that the size field is the one intended." : "",
    );
  if (total > 10_000)
    report(
      sink,
      { code: "AX189", severity: "hint", count: total },
      __DEV__
        ? "More than 10,000 bubbles cover each other; consider aggregating, filtering or a heatmap."
        : "",
    );
}

export const bubbleDriver: TableDriver<BubbleOptions, BubbleState, BubblePoint> = {
  cssTheme: true,
  adoptSvg: true,
  dispose(_svg, state) {
    state.bits = state.keys = undefined;
  },
  preservesOverlay: true,
  kind: "bubble",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    const base = prepareCloud<BubbleOptions, Series>(
      options,
      sink,
      reportSizes,
      (entry, index, opacity) => {
        const paint = entry.color ?? color(index);
        const hex = hexPaint(paint);
        let rgb = paint;
        // Only #rgba and #rrggbbaa (lengths 5 and 9) carry an alpha digit to split off.
        if (hex && hex.length % 4 === 1) {
          rgb = hex.slice(0, hex.length < 6 ? 4 : 7);
          opacity *= hexAlpha(hex);
        }
        return {
          ...entry,
          name: nameOf(entry.name, index),
          paint: rgb,
          literal: !!hex,
          alpha: opacity,
        };
      },
    );
    return wrapPrepared(base && { ...base, maxRadius: Math.max(0, options.maxRadius!) || 24 });
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
    const group = cloudAxes(s, env, svg, plot);
    if (s.count <= BUBBLE_RETAIN_CUTOFF) circles(s, plot, group);
    else if (dense(s, plot, group, env)) group.setAttribute("data-axylo-dense", "");
  },
  summary: (s) =>
    `${s.options.label ?? "Bubble chart"}: ${s.count} bubbles, ${s.series.length} series` +
    (s.count
      ? `, x ${numberText(s.xDomain[0])} to ${numberText(s.xDomain[1])}, y ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}, largest size ${numberText(s.maxSize)}`
      : "") +
    (s.omitted ? `; ${s.omitted} omitted for invalid values.` : "."),
  readPoint(s, index) {
    if (!inRange(index, s.count)) return null;
    const point = pointOf(s, index),
      label = cloudPoint(s, index)[1].labels?.[point.pointIndex];
    return {
      index,
      point,
      text: `${point.seriesName}: ${label ? label + ", " : ""}${s.formatX(point.x)}, ${numberText(point.y)}, size ${numberText(point.size)}${coincidentSuffix(s, point.x, point.y, index)}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.count, index, key),
  table: (s, page, size, raw: NumberText = numberText) =>
    // Pages raw source rows (invalid ones included) straight from the borrowed columns.
    pageOf(
      ["Series", "X", "Y", "Size"],
      s.series.reduce((n, item) => n + item.x.length, 0),
      page,
      size,
      (i) => {
        let at = 0;
        while (i >= s.series[at]!.x.length) i -= s.series[at++]!.x.length;
        const item = s.series[at]!;
        return [item.name, raw(item.x[i]!), raw(item.y[i]!), raw(item.size[i]!)];
      },
    ),
  geometry: (s) => plotGeometry(s.plot, s.xDomain, s.yDomain),
  createLookup: (s) =>
    cloudLookup(s, (item, row) => !item.alpha || (!item.size[row] && s.maxSize > 0)),
  focusCoords(s, i) {
    if (!inRange(i, s.count)) return null;
    const { x, y, size } = pointOf(s, i);
    return pointFocusCoords(
      s.plot,
      x,
      y,
      s.xDomain,
      s.yDomain,
      (bubbleRadius(size, s.maxSize, s.maxRadius) || 2) + 3,
    );
  },
  keyOf: pointKeyOf,
  resolveKey: resolvePointKey,
  hoverColor: (s, i) => cloudPoint(s, i)[1].paint,
};

export type BubbleHost = ShellHost<BubbleOptions, BubblePoint>;
type BubbleFeature = AnyFeature<BubbleHost>;

export function bubble<const Features extends readonly BubbleFeature[]>(
  element: HTMLElement,
  options: BubbleOptions,
  extra: Omit<MountOptions<BubbleOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<BubbleOptions, BubblePoint, CapabilitiesOf<Features>>;
export function bubble<const Features extends readonly BubbleFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: BubbleOptions,
  extra?: Omit<
    MountOptions<BubbleOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<BubbleOptions, BubblePoint>;
export function bubble(
  element: HTMLElement,
  options: BubbleOptions,
  extra?: Omit<MountOptions<BubbleOptions, readonly BubbleFeature[] | undefined>, "options">,
): ShellChart<BubbleOptions, BubblePoint> {
  return mount(element, bubbleDriver, { ...extra, options });
}
