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
import { mount } from "../shell/index.js";
import { internalsOf, type TableDriver } from "../shell/runtime.js";
import { clearSvg, navigateIndex, pageOf, svgChild, wrapPrepared } from "./basic-core.js";
import {
  axes,
  cloudLookup,
  cloudPoint,
  cloudProjection,
  coincidentSuffix,
  diskPath,
  ensurePointOrder,
  inPlot,
  inRange,
  numberText,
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

function pointOf(s: BubbleState, rank: number): BubblePoint {
  const [seriesIndex, { name, x, y, size }, i] = cloudPoint(s, rank);
  return { seriesIndex, seriesName: name, pointIndex: i, x: x[i]!, y: y[i]!, size: size[i]! };
}
/** Area-proportional: a bubble twice the size has twice the area, so r grows with √size. */
export function bubbleRadius(size: number, maxSize: number, maxRadius: number): number {
  return maxSize > 0 ? maxRadius * Math.sqrt(size / maxSize) : 0;
}

function dense(s: BubbleState, plot: Plot, group: Element, env: RenderEnv): boolean {
  const fin = Number.isFinite,
    ratio = env.dpr || group.ownerDocument.defaultView?.devicePixelRatio || 1,
    stride = Math.ceil(env.width * ratio) + 1,
    rows = Math.ceil(env.height * ratio) + 1,
    bytes = Math.ceil((stride * rows) / 8),
    ring = !s.maxSize,
    projectX = cloudProjection(s.xDomain, plot.left, plot.width, true),
    projectY = cloudProjection(s.yDomain, plot.top + plot.height, -plot.height, true),
    cellSize = ring ? 6 : 2 * s.maxRadius + 2;
  let heavy = false;
  for (let series = 0; series < s.series.length; series++) {
    const item = s.series[series]!;
    const { paint, alpha, literal } = item;
    if (!alpha) continue;
    const opaque = literal && alpha === 1,
      emit = (d: string, eff = alpha): void => {
        heavy ||= d.length >= 65_536;
        svgChild(group, "path", {
          d,
          "data-series": series,
          class: "axylo-point",
          fill: ring ? "none" : paint,
          stroke: ring ? paint : "none",
          [ring ? "stroke-opacity" : "fill-opacity"]: eff,
        });
      };
    let used = 0,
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
        if (!s.keys || s.keys.length < item.x.length) s.keys = new Float64Array(item.x.length);
        s.keys[used++] = (row * 1048576 + col) * 8192 + Math.round(radius * 100);
      } else {
        wide ??= new Map();
        const d = diskPath(left, y, radius);
        wide.set(d, (wide.get(d) ?? 0) + 1);
      }
    }

    let row: number | undefined;
    const layers: number[] = [],
      blend = literal && !opaque;
    const add = (d: string, count: number, layer: number): void => {
      if (blend) {
        if (count > 1 || layer < 0) emit(d.repeat(count), -Math.expm1(count * Math.log1p(-alpha)));
        else parts[layer] = (parts[layer] ?? "") + d;
      } else {
        for (let i = 0; i < (opaque ? 1 : count); i++) parts[i] = (parts[i] ?? "") + d;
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
  return heavy;
}

function circleAttribute(
  circle: Element,
  old: Element | undefined,
  name: string,
  value: string,
): void {
  if (old?.getAttribute(name) !== value) circle.setAttribute(name, value);
}

function circles(s: BubbleState, plot: Plot, group: Element): void {
  const children = group.children;
  if (children[0] && children[0].localName !== "circle") clearSvg(group);
  const existing = children.length,
    { count, maxSize, maxRadius } = s,
    doc = group.ownerDocument,
    projectX = cloudProjection(s.xDomain, plot.left, plot.width, false),
    projectY = cloudProjection(s.yDomain, plot.top + plot.height, -plot.height, false),
    order = ensurePointOrder(s),
    ring = !maxSize,
    styles = s.series.map(({ paint, alpha }, i) => ({
      "data-series": String(i),
      fill: ring ? "none" : paint,
      stroke: ring ? paint : "none",
      [ring ? "stroke-opacity" : "fill-opacity"]: String(alpha),
    })),
    templates: Element[] = [];
  let used = 0,
    target: Element | DocumentFragment = group;
  for (let rank = 0; rank < count; rank++) {
    const at = order?.[rank] ?? rank,
      series = s.seriesAt?.[at] ?? 0,
      item = s.series[series]!,
      i = s.rowAt?.[at] ?? at,
      r = bubbleRadius(item.size[i]!, maxSize, maxRadius);
    if (!item.alpha || (!r && !ring)) continue;
    const x = projectX(item.x[i]!),
      y = projectY(item.y[i]!);
    if (!inPlot(plot, x, y, r || 2.5)) continue;

    // Visible ranks are written in paint order, even when clipping leaves gaps.
    const old = used < existing ? children[used] : undefined;
    let circle = old ?? templates[series];
    if (old || !circle) {
      circle ??= doc.createElementNS("http://www.w3.org/2000/svg", "circle");
      const style = styles[series]!;
      for (const name in style) {
        const value = style[name]!;
        if (old?.getAttribute(name) === value) continue;
        // A recycled circle can move to a series with no matching legend item.
        if (old && name === "data-series") old.removeAttribute("display");
        circle.setAttribute(name, value);
      }
      if (old) circle.removeAttribute(ring ? "fill-opacity" : "stroke-opacity");
      else {
        circle.setAttribute("class", "axylo-point");
        if (typeof circle.cloneNode === "function") templates[series] = circle;
      }
    }
    // Keep rank and geometry off the detached template so clones share only the series attributes.
    if (circle === templates[series]) circle = circle.cloneNode(false) as Element;
    circle.setAttribute("cx", String(x));
    circle.setAttribute("cy", String(y));
    circleAttribute(circle, old, "r", String(r || 2));
    circleAttribute(circle, old, "data-index", String(rank));
    if (!old) {
      if (used === existing && typeof doc.createDocumentFragment === "function") {
        target = doc.createDocumentFragment();
      }
      target.appendChild(circle);
    }
    used++;
  }
  if (target !== group) group.appendChild(target);
  for (let i = existing; i > used; i--) group.lastElementChild!.remove();
}

/**
 * Largest bubble count drawn as individual retained circles. Above it one compound path per
 * paint run keeps the DOM small; the owner chose 200 to trade per-mark DOM identity for that.
 */
export const BUBBLE_RETAIN_CUTOFF = 200;

export const bubbleDriver: TableDriver<BubbleOptions, BubbleState, BubblePoint> = {
  cssTheme: true,
  preservesOverlay: true,
  kind: "bubble",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    const base = prepareCloud<BubbleOptions, Series>(options, sink, true);
    return wrapPrepared(base && { ...base, maxRadius: Math.max(0, options.maxRadius ?? 24) || 24 });
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
    const retain = s.count <= BUBBLE_RETAIN_CUTOFF;
    const group = axes(
      svg,
      env,
      plot,
      s.options,
      s.sink,
      s.xDomain,
      s.yDomain,
      undefined,
      undefined,
      undefined,
      undefined,
      retain,
    );
    group.removeAttribute("data-axylo-dense");
    if (retain) circles(s, plot, group);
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
      label = s.series[point.seriesIndex]!.labels?.[point.pointIndex];
    return {
      index,
      point,
      text: `${point.seriesName}: ${label ? `${label}, ` : ""}${s.formatX(point.x)}, ${numberText(point.y)}, size ${numberText(point.size)}${coincidentSuffix(s, point.x, point.y, index)}`,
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
  createLookup: (s) =>
    cloudLookup(s, (_, item, row) => !item.alpha || (!item.size[row] && s.maxSize > 0)),
  geometry: (s) => plotGeometry(s.plot, s.xDomain, s.yDomain),
  focusCoords(s, i) {
    if (!inRange(i, s.count)) return null;
    const p = pointOf(s, i);
    return pointFocusCoords(
      s.plot,
      p.x,
      p.y,
      s.xDomain,
      s.yDomain,
      (bubbleRadius(p.size, s.maxSize, s.maxRadius) || 2) + 3,
    );
  },
  hoverColor: (s, i) => cloudPoint(s, i)[1].paint,
  keyOf: pointKeyOf,
  resolveKey: resolvePointKey,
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
  const chart = mount(element, bubbleDriver, { ...extra, options }),
    inner = internalsOf(chart);
  inner?.onDestroy(() => {
    const s = inner.state() as BubbleState;
    s.bits = s.keys = undefined;
  });
  return chart;
}
