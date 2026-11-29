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
import type { TableDriver } from "../shell/runtime.js";
import type { ChartDriver, DiagnosticSink } from "../shell/contracts.js";
import { color, nameOf, navigateIndex, noHit, pageOf, report, svgChild } from "./basic-core.js";
import {
  axes,
  numberText,
  plotFor,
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
  readonly color: string;
  readonly opacity: number;
  // Hex alpha folded into opacity, with an opaque RGB paint, for batched source-over math.
  readonly paint: string;
  readonly alpha: number;
}
interface BubbleState {
  readonly options: BubbleOptions;
  readonly sink: DiagnosticSink;
  readonly series: readonly Series[];
  readonly seriesAt: Uint32Array;
  readonly rowAt: Uint32Array;
  readonly order: Uint32Array;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly maxSize: number;
  readonly omitted: number;
  readonly maxRadius: number;
  plot: Plot | null;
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
  let total = 0,
    bad = 0,
    first = -1,
    field = "",
    invalidStyle = false,
    negative = 0,
    firstNegative = "",
    firstNegativeIndex = 0,
    maxSize = 0,
    sized = 0;
  const series: Series[] = [];
  for (let s = 0; s < options.series.length; s++) {
    const entry = options.series[s]!;
    const { x, y, size, opacity = 1 } = entry;
    if (x.length !== y.length || x.length !== size.length) {
      report(
        sink,
        { code: "AX100", severity: "error", field: `series[${s}]` },
        "The x, y and size columns must have the same length.",
      );
      return { ok: false };
    }
    if (!(Number.isFinite(opacity) && opacity >= 0 && opacity <= 1)) {
      invalidStyle = true;
      report(
        sink,
        { code: "AX150", severity: "warning", field: `series[${s}]` },
        "Use an opacity between zero and one.",
      );
    }
    const paint = entry.color ?? color(s),
      clamped = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
    const [rgb, hexAlpha] = splitAlpha(paint);
    series.push({
      ...entry,
      name: nameOf(entry.name, s),
      color: paint,
      opacity: clamped,
      paint: rgb,
      alpha: clamped * hexAlpha,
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
      xmin = Math.min(xmin, a);
      xmax = Math.max(xmax, a);
      ymin = Math.min(ymin, b);
      ymax = Math.max(ymax, b);
      maxSize = Math.max(maxSize, z);
      sized++;
      total++;
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field, index: first, count: bad },
      "Points with a non-finite coordinate are omitted.",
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
      `${negative} bubbles have a negative or non-finite size and are not drawn.`,
    );
  if (sized && maxSize === 0)
    report(
      sink,
      { code: "AX188", severity: "warning" },
      "Every bubble size is zero; check that the size field is the one intended.",
    );
  if (sized > 10_000)
    report(
      sink,
      { code: "AX189", severity: "hint", count: sized },
      "More than 10,000 bubbles cover each other; consider aggregating, filtering or a heatmap.",
    );
  if (series.length > 8)
    report(
      sink,
      { code: "AX130", severity: "warning", count: series.length },
      "The chart has more than eight series.",
    );
  if (total > 50_000)
    report(
      sink,
      { code: "AX133", severity: "hint", count: total },
      "Drawing more than 50,000 points may be slow.",
    );
  if (options.strict && (bad || negative || invalidStyle || series.length > 8))
    return { ok: false };

  const seriesAt = new Uint32Array(total),
    rowAt = new Uint32Array(total),
    order = new Uint32Array(total);
  let n = 0;
  for (let s = 0; s < series.length; s++) {
    const { x, y } = series[s]!;
    for (let i = 0; i < x.length; i++) {
      const z = series[s]!.size[i]!;
      if (!Number.isFinite(x[i]) || !Number.isFinite(y[i]) || !(Number.isFinite(z) && z >= 0))
        continue;
      seriesAt[n] = s;
      rowAt[n] = i;
      order[n] = n;
      n++;
    }
  }
  let sorted = true;
  const compare = (a: number, b: number): number => {
    const A = series[seriesAt[a]!]!,
      B = series[seriesAt[b]!]!;
    const i = rowAt[a]!,
      j = rowAt[b]!;
    return A.x[i]! - B.x[j]! || A.y[i]! - B.y[j]! || a - b;
  };
  for (let i = 1; i < total && sorted; i++) sorted = compare(i - 1, i) <= 0;
  if (!sorted) order.sort(compare);
  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      sink,
      series,
      seriesAt,
      rowAt,
      order,
      plot: null,
      xDomain: options.xDomain ?? domainOf(xmin, xmax),
      yDomain: options.yDomain ?? domainOf(ymin, ymax),
      maxSize,
      omitted: bad + negative,
      maxRadius: options.maxRadius && options.maxRadius > 0 ? options.maxRadius : 24,
    },
  };
}

function pointOf(s: BubbleState, rank: number): BubblePoint {
  const at = s.order[rank]!,
    seriesIndex = s.seriesAt[at]!,
    i = s.rowAt[at]!;
  const { name, x, y, size } = s.series[seriesIndex]!;
  return { seriesIndex, seriesName: name, pointIndex: i, x: x[i]!, y: y[i]!, size: size[i]! };
}
/** Area-proportional: a bubble twice the size has twice the area, so r grows with √size. */
export function bubbleRadius(size: number, maxSize: number, maxRadius: number): number {
  return maxSize > 0 ? maxRadius * Math.sqrt(size / maxSize) : 0;
}
const round = (v: number): number => Math.round(v * 100) / 100;
function disk(x: number, y: number, radius: number, arc: string): string {
  return `M${round(x - radius)},${y}${arc}${round(2 * radius)},0${arc}${-round(2 * radius)},0Z`;
}

// #RGBA / #RRGGBBAA carry alpha the batched groups must compose; other paints pass through.
function splitAlpha(paint: string): [string, number] {
  const hex = /^#([\da-f]{3}|[\da-f]{6})([\da-f]{1,2})$/i.exec(paint);
  if (!hex || (hex[1]!.length === 3) !== (hex[2]!.length === 1)) return [paint, 1];
  const a = hex[2]!.length === 1 ? hex[2]! + hex[2]! : hex[2]!;
  return ["#" + hex[1]!, parseInt(a, 16) / 255];
}

// Culling coincident marks is exact only for paint confirmed opaque at the mark. Only a whole
// literal opaque hex is: a var() resolves at the SVG element, where a host ancestor may override
// it with a translucent value that the shell's theme root never sees, so variables keep every mark.
const opaquePaint = (paint: string): boolean =>
  /^#(?:[\da-f]{3}f?|[\da-f]{6}(?:ff)?)$/i.test(paint.trim());

export const bubbleDriver: TableDriver<BubbleOptions, BubbleState, BubblePoint> = {
  cssTheme: true,
  kind: "bubble",
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env));
    if (!plot) {
      report(s.sink, { code: "AX142", severity: "hint" }, "The plot is too small to draw.");
      return;
    }
    const group = axes(svg, env, plot, s.options, s.sink, s.xDomain, s.yDomain) as SVGGElement;
    const batched = s.order.length > 1_000;
    const ratio = svg.ownerDocument.defaultView?.devicePixelRatio || 1;
    const paths = s.series.map((): string[] => []);
    const occupancy = s.series.map(() => new Map<string, number>());
    let heavy = false;
    // Hex paints were split into opaque RGB plus a known alpha; anything else unconfirmed has an
    // unknown alpha, so its coincident copies go to separate paths that source-over composite.
    const known = s.series.map((item) => opaquePaint(item.paint));
    for (let rank = 0; rank < s.order.length; rank++) {
      const at = s.order[rank]!,
        series = s.seriesAt[at]!,
        i = s.rowAt[at]!;
      const item = s.series[series]!;
      let x = project(item.x[i]!, s.xDomain, plot.left, plot.width);
      let y = project(item.y[i]!, s.yDomain, plot.top + plot.height, -plot.height);
      const r = bubbleRadius(item.size[i]!, s.maxSize, s.maxRadius);
      if (
        !Number.isFinite(x + y) ||
        x + r < plot.left ||
        x - r > plot.left + plot.width ||
        y + r < plot.top ||
        y - r > plot.top + plot.height ||
        item.alpha === 0 ||
        (r === 0 && s.maxSize > 0)
      )
        continue;
      if (!batched) {
        svgChild(group, "circle", {
          class: "axylo-point",
          cx: x,
          cy: y,
          r: r || 2,
          fill: r ? item.color : "none",
          stroke: r ? "none" : item.color,
          "fill-opacity": item.opacity,
          "stroke-opacity": item.opacity,
        });
        continue;
      }
      const cells = occupancy[series]!;
      const radius = r ? round(r) : 2;
      if (item.alpha >= 1 && known[series]) {
        // Quantize before culling so every removed disk has identical rendered geometry.
        x = Math.round(x * ratio) / ratio;
        y = Math.round(y * ratio) / ratio;
        const key = `${x},${y},${round(r)}`;
        if (cells.has(key)) continue;
        cells.set(key, 0);
      }
      const sub = disk(round(x), round(y), radius, `a${radius},${radius} 0 1 0 `);
      // Translucent disks: count identical rendered geometry so the second pass can give each
      // repeat group its cumulative source-over alpha (a compound fill only paints a union).
      const key = r ? sub : "o" + sub;
      cells.set(key, (cells.get(key) ?? 0) + 1);
      paths[series]!.push(key);
    }
    paths.forEach((keys, series) => {
      const { paint: color, alpha } = s.series[series]!;
      const cells = occupancy[series]!;
      // At most 2 × 256 paths per series: fill and hollow ring, by quantized effective alpha.
      const groups = new Map<number, [string, number]>();
      const copies = new Map<string, number>();
      for (const key of keys) {
        const count = cells.get(key)!;
        // Later copies still emit their subpath; they share the group's single fill.
        const ring = key[0] === "o";
        let effective = alpha,
          bucket: number;
        if (known[series]) {
          if (alpha < 1 && count > 1) effective = -Math.expm1(count * Math.log1p(-alpha));
          bucket = (ring ? 512 : 0) + Math.round(effective * 255);
        } else {
          // The n-th copy of a geometry joins layer n; layers never hold two identical disks.
          const n = copies.get(key) ?? 0;
          copies.set(key, n + 1);
          bucket = 1024 + 2 * n + (ring ? 1 : 0);
        }
        const group = groups.get(bucket);
        if (group) group[0] += ring ? key.slice(1) : key;
        else groups.set(bucket, [ring ? key.slice(1) : key, effective]);
      }
      groups.forEach(([d, effective], bucket) => {
        heavy ||= d.length >= 65_536;
        const ring = bucket < 1024 ? bucket >= 512 : (bucket & 1) === 1;
        // Disks that only partly overlap within one bucket still paint their union once; only
        // identical rendered geometry composes exactly (remaining visual approximation).
        svgChild(group, "path", {
          class: "axylo-point",
          d,
          fill: ring ? "none" : color,
          stroke: ring ? color : "none",
          "fill-opacity": effective,
          "stroke-opacity": effective,
        });
      });
    });
    group.style.willChange = heavy ? "transform" : "";
  },
  summary: (s) =>
    `${s.options.label ?? "Bubble chart"}: ${s.order.length} bubbles, ${s.series.length} series` +
    (s.order.length
      ? `, x ${numberText(s.xDomain[0])} to ${numberText(s.xDomain[1])}, y ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}, largest size ${numberText(s.maxSize)}`
      : "") +
    (s.omitted ? `; ${s.omitted} omitted for invalid values.` : "."),
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.order.length) return null;
    const point = pointOf(s, index);
    const coincident: string[] = [];
    let first = 0,
      last = index;
    while (first < last) {
      const mid = first + Math.floor((last - first) / 2);
      if (coincidentAt(s, point.x, point.y, mid)) last = mid;
      else first = mid + 1;
    }
    for (
      let i = first;
      i < s.order.length && coincident.length < 8 && coincidentAt(s, point.x, point.y, i);
      i++
    ) {
      if (i !== index) coincident.push(s.series[s.seriesAt[s.order[i]!]!]!.name);
    }
    const label = s.series[point.seriesIndex]!.labels?.[point.pointIndex];
    return {
      index,
      point,
      text: `${point.seriesName}: ${label ? `${label}, ` : ""}${numberText(point.x)}, ${numberText(point.y)}, size ${numberText(point.size)}${coincident.length ? `. Also at this position: ${coincident.join(", ")}.` : ""}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.order.length, index, key),
  table: (s, page, size, raw?: NumberText) =>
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
        return [
          item.name,
          (raw ?? numberText)(item.x[i]!),
          (raw ?? numberText)(item.y[i]!),
          (raw ?? numberText)(item.size[i]!),
        ];
      },
    ),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    const radius = 24;
    const cells = new Map<string, number>();
    const next = new Int32Array(s.order.length);
    const xs = new Float64Array(s.order.length),
      ys = new Float64Array(s.order.length);
    for (let rank = 0; rank < s.order.length; rank++) {
      const at = s.order[rank]!,
        item = s.series[s.seriesAt[at]!]!,
        row = s.rowAt[at]!;
      const x = item.x[row]!,
        y = item.y[row]!;
      // Only painted disks are pickable; ties among them resolve by source order in hit().
      if (item.alpha === 0 || (item.size[row] === 0 && s.maxSize > 0)) continue;
      const px = project(x, s.xDomain, plot.left, plot.width);
      const py = project(y, s.yDomain, plot.top + plot.height, -plot.height);
      if (
        !(
          px >= plot.left &&
          px <= plot.left + plot.width &&
          py >= plot.top &&
          py <= plot.top + plot.height
        )
      )
        continue;
      const key = `${Math.floor(px / radius)},${Math.floor(py / radius)}`;
      xs[rank] = px;
      ys[rank] = py;
      next[rank] = cells.get(key) ?? -1;
      cells.set(key, rank);
    }
    return {
      hit(x, y) {
        if (
          x < plot.left ||
          x > plot.left + plot.width ||
          y < plot.top ||
          y > plot.top + plot.height
        )
          return null;
        const cx = Math.floor(x / radius),
          cy = Math.floor(y / radius);
        let best = -1,
          distance = radius * radius;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            for (let i = cells.get(`${cx + dx},${cy + dy}`) ?? -1; i >= 0; i = next[i]!) {
              const d = (x - xs[i]!) ** 2 + (y - ys[i]!) ** 2;
              if (d < distance || (d === distance && (best < 0 || s.order[i]! > s.order[best]!))) {
                distance = d;
                best = i;
              }
            }
          }
        return best < 0 ? null : { index: best, distance: Math.sqrt(distance) };
      },
    };
  },
};

function coincidentAt(s: BubbleState, x: number, y: number, rank: number): boolean {
  const at = s.order[rank]!,
    series = s.series[s.seriesAt[at]!]!,
    row = s.rowAt[at]!;
  return series.x[row] === x && series.y[row] === y;
}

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
