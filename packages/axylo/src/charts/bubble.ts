import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import { internalsOf, type TableDriver } from "../shell/runtime.js";
import type { ChartDriver, DiagnosticSink, RenderEnv } from "../shell/contracts.js";
import { color, nameOf, navigateIndex, noHit, pageOf, report, svgChild } from "./basic-core.js";
import {
  axes,
  coincidentSuffix,
  ensurePointOrder,
  numberText,
  plotFor,
  pointGridLookup,
  validDomains,
  type CartesianOptions,
} from "./basic-cartesian.js";
import { domainOf, project, type Domain, type Plot } from "./cartesian-core.js";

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

function prepare(
  options: BubbleOptions,
  sink: DiagnosticSink,
): ReturnType<ChartDriver<BubbleOptions, BubbleState, BubblePoint>["prepare"]> {
  if (!validDomains(options, sink)) return { ok: false };
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity;
  let sorted = true,
    lastX = -Infinity,
    lastY = -Infinity;
  let total = 0,
    bad = 0,
    first = -1,
    field = "",
    invalidStyle = false,
    negative = 0,
    firstNegative = "",
    firstNegativeIndex = 0,
    maxSize = 0;
  const series: Series[] = [];
  for (let s = 0; s < options.series.length; s++) {
    const entry = options.series[s]!;
    const { x, y, size, opacity = 1 } = entry;
    if (x.length !== y.length || x.length !== size.length) {
      report(
        sink,
        { code: "AX100", severity: "error", field: `series[${s}]` },
        __DEV__ ? "The x, y and size columns must have the same length." : "",
      );
      return { ok: false };
    }
    if (!(Number.isFinite(opacity) && opacity >= 0 && opacity <= 1)) {
      invalidStyle = true;
      report(
        sink,
        { code: "AX150", severity: "warning", field: `series[${s}]` },
        __DEV__ ? "Use an opacity between zero and one." : "",
      );
    }
    const paint = entry.color ?? color(s);
    let alpha = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
    // Only literal hex has a fixed alpha at the mark. CSS paints stay live.
    const hex = /^#(?:[\da-f]{3,4}|[\da-f]{6}(?:[\da-f]{2})?)$/i.exec(paint.trim())?.[0];
    let rgb = paint;
    if (hex?.length === 5 || hex?.length === 9) {
      rgb = hex.slice(0, hex.length === 5 ? 4 : 7);
      alpha *= parseInt(hex.slice(rgb.length), 16) / (hex.length === 5 ? 15 : 255);
    }
    series.push({
      ...entry,
      name: nameOf(entry.name, s),
      paint: rgb,
      literal: !!hex,
      alpha,
    });
    for (let i = 0; i < x.length; i++) {
      const a = x[i]!,
        b = y[i]!,
        z = size[i]!;
      if (!(Number.isFinite(z) && z >= 0)) {
        if (!negative) {
          firstNegative = `series[${s}].size`;
          firstNegativeIndex = i;
        }
        negative++;
        continue;
      }
      if (!(Number.isFinite(a) && Number.isFinite(b))) {
        if (!bad) {
          first = i;
          field = `series[${s}].${Number.isFinite(a) ? "y" : "x"}`;
        }
        bad++;
        continue;
      }
      if (a < lastX || (a === lastX && b < lastY)) sorted = false;
      lastX = a;
      lastY = b;
      xmin = Math.min(xmin, a);
      xmax = Math.max(xmax, a);
      ymin = Math.min(ymin, b);
      ymax = Math.max(ymax, b);
      maxSize = Math.max(maxSize, z);
      total++;
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field, index: first, count: bad },
      __DEV__ ? "Points with a non-finite coordinate are omitted." : "",
    );
  if (negative)
    report(
      sink,
      {
        code: "AX187",
        severity: "warning",
        field: firstNegative,
        index: firstNegativeIndex,
        count: negative,
      },
      __DEV__ ? `${negative} bubbles have a negative or non-finite size and are not drawn.` : "",
    );
  if (total && maxSize === 0)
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
  if (series.length > 8)
    report(
      sink,
      { code: "AX130", severity: "warning", count: series.length },
      __DEV__ ? "The chart has more than eight series." : "",
    );
  if (total > 50_000)
    report(
      sink,
      { code: "AX133", severity: "hint", count: total },
      __DEV__ ? "Drawing more than 50,000 points may be slow." : "",
    );
  if (options.strict && (bad || negative || invalidStyle || series.length > 8))
    return { ok: false };

  const seriesAt = series.length > 1 ? new Uint32Array(total) : null;
  const rowAt = seriesAt || bad || negative ? new Uint32Array(total) : null;
  if (rowAt) {
    let n = 0;
    for (let s = 0; s < series.length; s++) {
      const { x, y, size } = series[s]!;
      for (let i = 0; i < x.length; i++) {
        const z = size[i]!;
        if (!Number.isFinite(x[i]) || !Number.isFinite(y[i]) || !(Number.isFinite(z) && z >= 0))
          continue;
        if (seriesAt) seriesAt[n] = s;
        rowAt[n++] = i;
      }
    }
  }
  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      sink,
      series,
      count: total,
      seriesAt,
      rowAt,
      order: null,
      orderDirty: !sorted,
      plot: null,
      xDomain: options.xDomain ?? domainOf(xmin, xmax),
      yDomain: options.yDomain ?? domainOf(ymin, ymax),
      maxSize,
      omitted: bad + negative,
      maxRadius: Math.max(0, options.maxRadius ?? 24) || 24,
    },
  };
}

const ensureOrder = ensurePointOrder;

function pointOf(s: BubbleState, rank: number): BubblePoint {
  const order = ensureOrder(s);
  const at = order?.[rank] ?? rank,
    seriesIndex = s.seriesAt?.[at] ?? 0,
    i = s.rowAt?.[at] ?? at;
  const { name, x, y, size } = s.series[seriesIndex]!;
  return { seriesIndex, seriesName: name, pointIndex: i, x: x[i]!, y: y[i]!, size: size[i]! };
}
/** Area-proportional: a bubble twice the size has twice the area, so r grows with √size. */
export function bubbleRadius(size: number, maxSize: number, maxRadius: number): number {
  return maxSize > 0 ? maxRadius * Math.sqrt(size / maxSize) : 0;
}
const round = (v: number): number => (Math.abs(v) < 1e14 ? Math.round(v * 100) / 100 : v);
function disk(left: number, y: number, r: number): string {
  const arc = `a${r},${r} 0 1 0 `,
    diameter = 2 * r;
  return `M${left},${y}${arc}${diameter},0${arc}${-diameter},0Z`;
}

function mark(
  group: Element,
  tag: "path" | "circle",
  geometry: Record<string, string | number>,
  paint: string,
  alpha: number,
  ring: boolean,
): void {
  svgChild(group, tag, {
    ...geometry,
    class: "axylo-point",
    fill: ring ? "none" : paint,
    stroke: ring ? paint : "none",
    [ring ? "stroke-opacity" : "fill-opacity"]: alpha,
  });
}

function visible(plot: Plot, x: number, y: number, extent: number): boolean {
  return (
    Number.isFinite(x + y + extent) &&
    x + extent >= plot.left &&
    x - extent <= plot.left + plot.width &&
    y + extent >= plot.top &&
    y - extent <= plot.top + plot.height
  );
}

function dense(s: BubbleState, plot: Plot, group: Element, env: RenderEnv): boolean {
  const { width, height } = env;
  const ratio = env.dpr || group.ownerDocument.defaultView?.devicePixelRatio || 1;
  const stride = Math.ceil(width * ratio) + 1,
    rows = Math.ceil(height * ratio) + 1;
  const bytes = Math.ceil((stride * rows) / 8);
  const ring = s.maxSize === 0;
  const bottom = plot.top + plot.height;
  const cellSize = ring ? 6 : 2 * s.maxRadius + 2;
  let heavy = false;
  for (const item of s.series) {
    const { paint, alpha, literal } = item;
    if (!alpha) continue;
    const opaque = literal && alpha === 1;
    const emit = (d: string, effective = alpha): void => {
      heavy ||= d.length >= 65_536;
      mark(group, "path", { d }, paint, effective, ring);
    };
    let used = 0;
    let wide: Map<string, number> | undefined;
    const pixels = opaque && bytes <= 2 ** 18;
    if (pixels) {
      const used = 4 * bytes;
      if ((s.bits?.length ?? 0) < used) s.bits = new Uint8Array(used);
      else s.bits!.fill(0);
    }
    // A radius owns its plane so unequal disks never suppress one another.
    const radii: number[] = [];
    const parts: string[] = [];
    for (let i = 0; i < item.x.length; i++) {
      const size = item.size[i]!;
      if (!Number.isFinite(size) || size < 0) continue;
      const r = bubbleRadius(size, s.maxSize, s.maxRadius);
      if (!r && !ring) continue;
      let x = project(item.x[i]!, s.xDomain, plot.left, plot.width);
      let y = project(item.y[i]!, s.yDomain, bottom, -plot.height);
      if (!visible(plot, x, y, r || 2.5)) continue;
      const radius = round(r || 2);
      let fresh = false;
      if (opaque) {
        const px = Math.round(x * ratio),
          py = Math.round(y * ratio);
        if (Number.isFinite(px + py)) {
          x = px / ratio;
          y = py / ratio;
        }
        if (pixels && px >= 0 && px < stride && py >= 0 && py < rows) {
          let plane = radii.indexOf(radius);
          if (plane < 0 && radii.length < 4) plane = radii.push(radius) - 1;
          if (plane >= 0) {
            const pixel = py * stride + px;
            const index = plane * bytes + (pixel >> 3);
            const bit = 1 << (pixel & 7);
            if (s.bits![index]! & bit) continue;
            s.bits![index] = s.bits![index]! | bit;
            fresh = true;
          }
        }
      }
      const left = round(round(x) - radius);
      y = round(y);
      if (fresh) {
        parts[0] = (parts[0] ?? "") + disk(left, y, radius);
        continue;
      }
      const col = Math.round(left * 100) + 524288;
      const row = Math.round(y * 100) + 524288;
      // Two signed 20-bit coordinates and an unsigned 13-bit radius fit exactly in a double.
      if (col >= 0 && col < 1048576 && row >= 0 && row < 1048576 && radius < 81.92) {
        const key = (row * 1048576 + col) * 8192 + Math.round(radius * 100);
        if (!s.keys || s.keys.length < item.x.length) s.keys = new Float64Array(item.x.length);
        s.keys[used++] = key;
      } else {
        wide ??= new Map();
        const d = disk(left, y, radius);
        wide.set(d, (wide.get(d) ?? 0) + 1);
      }
    }

    let row: number | undefined;
    const layers: number[] = [];
    const blend = literal && !opaque;
    const add = (d: string, count: number, layer: number): void => {
      if (blend) {
        if (count > 1 || layer < 0) emit(d.repeat(count), -Math.expm1(count * Math.log1p(-alpha)));
        else parts[layer] = (parts[layer] ?? "") + d;
      } else {
        // Each layer holds one of every distinct geometry, as in the baseline.
        for (let i = 0; i < (opaque ? 1 : count); i++) parts[i] = (parts[i] ?? "") + d;
      }
    };
    if (used) {
      const sorted = s.keys!.subarray(0, used).sort();
      for (let i = 0; i < used;) {
        const key = sorted[i]!;
        let j = i + 1;
        while (sorted[j] === key) j++;
        const pos = Math.floor(key / 8192);
        const left = ((pos & 1048575) - 524288) / 100;
        const y = (((pos / 1048576) | 0) - 524288) / 100;
        let layer = 0;
        if (blend && j === i + 1) {
          // Numeric keys sort by y. Recycle the counters each time we enter a new cell row.
          const cy = Math.floor(y / cellSize);
          if (cy !== row) {
            row = cy;
            layers.length = 0;
          }
          const cx = Math.floor((left + 524288 / 100) / cellSize);
          const depth = layers[cx] ?? 0;
          layers[cx] = depth + 1;
          layer = 4 * depth + (cx & 1) + 2 * (cy & 1);
        }
        add(disk(left, y, (key & 8191) / 100), j - i, layer);
        i = j;
      }
    }
    wide?.forEach((count, d) => add(d, count, -1));
    parts.forEach((d) => emit(d));
  }
  return heavy;
}

export const bubbleDriver: TableDriver<BubbleOptions, BubbleState, BubblePoint> = {
  cssTheme: true,
  kind: "bubble",
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env));
    if (!plot) {
      report(
        s.sink,
        { code: "AX142", severity: "hint" },
        __DEV__ ? "The plot is too small to draw." : "",
      );
      return;
    }
    const group = axes(svg, env, plot, s.options, s.sink, s.xDomain, s.yDomain) as SVGGElement;
    if (s.count > 1_000) {
      group.style.willChange = dense(s, plot, group, env) ? "transform" : "";
      return;
    }
    const order = ensureOrder(s);
    for (let rank = 0; rank < s.count; rank++) {
      const at = order?.[rank] ?? rank;
      const item = s.series[s.seriesAt?.[at] ?? 0]!,
        i = s.rowAt?.[at] ?? at;
      const x = project(item.x[i]!, s.xDomain, plot.left, plot.width);
      const y = project(item.y[i]!, s.yDomain, plot.top + plot.height, -plot.height);
      const r = bubbleRadius(item.size[i]!, s.maxSize, s.maxRadius);
      if (!item.alpha || (!r && s.maxSize) || !visible(plot, x, y, r || 2.5)) continue;
      mark(group, "circle", { cx: x, cy: y, r: r || 2 }, item.paint, item.alpha, !r);
    }
  },
  summary: (s) =>
    `${s.options.label ?? "Bubble chart"}: ${s.count} bubbles, ${s.series.length} series` +
    (s.count
      ? `, x ${numberText(s.xDomain[0])} to ${numberText(s.xDomain[1])}, y ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}, largest size ${numberText(s.maxSize)}`
      : "") +
    (s.omitted ? `; ${s.omitted} omitted for invalid values.` : "."),
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.count) return null;
    const point = pointOf(s, index);
    const label = s.series[point.seriesIndex]!.labels?.[point.pointIndex];
    return {
      index,
      point,
      text: `${point.seriesName}: ${label ? `${label}, ` : ""}${numberText(point.x)}, ${numberText(point.y)}, size ${numberText(point.size)}${coincidentSuffix(s, point.x, point.y, index)}`,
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
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    const order = ensureOrder(s);
    const { left, top, width, height } = plot,
      bottom = top + height;
    return pointGridLookup(plot, s.count, order, (add) => {
      for (let rank = 0; rank < s.count; rank++) {
        const at = order?.[rank] ?? rank,
          item = s.series[s.seriesAt?.[at] ?? 0]!,
          row = s.rowAt?.[at] ?? at;
        if (item.alpha === 0 || (item.size[row] === 0 && s.maxSize > 0)) continue;
        add(rank, project(item.x[row]!, s.xDomain, left, width), project(item.y[row]!, s.yDomain, bottom, -height));
      }
    });
  },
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
  const chart = mount(element, bubbleDriver, { ...extra, options });
  const inner = internalsOf(chart);
  inner?.onDestroy(() => {
    const state = inner.state() as BubbleState;
    state.bits = state.keys = undefined;
  });
  return chart;
}
