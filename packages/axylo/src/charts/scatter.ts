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
import type { ChartDriver, DiagnosticSink } from "../shell/contracts.js";
import { color, nameOf, navigateIndex, noHit, pageOf, report, svgChild } from "./basic-core.js";
import {
  axes,
  coincidentAt,
  coincidentSuffix,
  ensurePointOrder,
  numberText,
  opaquePaint,
  plotFor,
  pointGridLookup,
  validDomains,
  type CartesianOptions,
} from "./basic-cartesian.js";
import { domainOf, project, type Domain, type Plot } from "./cartesian-core.js";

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

function prepare(
  options: ScatterOptions,
  sink: DiagnosticSink,
): ReturnType<ChartDriver<ScatterOptions, ScatterState, ScatterPoint>["prepare"]> {
  if (!validDomains(options, sink)) return { ok: false };
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity;
  let sorted = true,
    previousX = -Infinity,
    previousY = -Infinity;
  let total = 0,
    bad = 0,
    first = -1,
    field = "",
    invalidStyle = false;
  const series: Series[] = [];
  for (let s = 0; s < options.series.length; s++) {
    const entry = options.series[s]!;
    const { x, y, radius = 3, opacity = 1 } = entry;
    if (x.length !== y.length) {
      report(
        sink,
        { code: "AX100", severity: "error", field: `series[${s}]` },
        __DEV__ ? "The x and y columns must have the same length." : "",
      );
      return { ok: false };
    }
    if (
      !(
        radius > 0 &&
        Number.isFinite(radius) &&
        Number.isFinite(opacity) &&
        opacity >= 0 &&
        opacity <= 1
      )
    ) {
      invalidStyle = true;
      report(
        sink,
        { code: "AX150", severity: "warning", field: `series[${s}]` },
        __DEV__ ? "Use a finite positive radius and an opacity between zero and one." : "",
      );
    }
    series.push({
      ...entry,
      name: nameOf(entry.name, s),
      color: entry.color ?? color(s),
      radius: Number.isFinite(radius) && radius > 0 ? radius : 3,
      opacity: Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1,
    });
    for (let i = 0; i < x.length; i++) {
      const a = x[i]!,
        b = y[i]!;
      if (!(Number.isFinite(a) && Number.isFinite(b))) {
        if (!bad) {
          first = i;
          field = `series[${s}].${Number.isFinite(a) ? "y" : "x"}`;
        }
        bad++;
        continue;
      }
      if (a < previousX || (a === previousX && b < previousY)) sorted = false;
      previousX = a;
      previousY = b;
      xmin = Math.min(xmin, a);
      xmax = Math.max(xmax, a);
      ymin = Math.min(ymin, b);
      ymax = Math.max(ymax, b);
      total++;
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field, index: first, count: bad },
      __DEV__ ? "Points with a non-finite coordinate are omitted." : "",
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
  if (options.strict && (bad || invalidStyle || series.length > 8)) return { ok: false };

  const seriesAt = series.length > 1 ? new Uint32Array(total) : null;
  const rowAt = seriesAt || bad ? new Uint32Array(total) : null;
  if (rowAt) {
    let n = 0;
    for (let s = 0; s < series.length; s++) {
      const { x, y } = series[s]!;
      for (let i = 0; i < x.length; i++) {
        if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) continue;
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
    },
  };
}

const ensureOrder = ensurePointOrder;

function pointOf(s: ScatterState, rank: number): ScatterPoint {
  const order = ensureOrder(s);
  const at = order?.[rank] ?? rank,
    seriesIndex = s.seriesAt?.[at] ?? 0,
    i = s.rowAt?.[at] ?? at;
  const { name, x, y } = s.series[seriesIndex]!;
  return { seriesIndex, seriesName: name, pointIndex: i, x: x[i]!, y: y[i]! };
}
const round = (v: number): number => (Math.abs(v) < 1e14 ? Math.round(v * 100) / 100 : v);

// Wide integer keys stay unboxed. A saturated probe falls back to a separate fill.
function slot(cells: Float64Array, start: number, key: number): number {
  const mask = cells.length - 2;
  let i = (start << 1) & mask;
  for (let n = 0; n < 64; n++, i = (i + 2) & mask) if (!cells[i + 1] || cells[i] === key) return i;
  return -1;
}

export const scatterDriver: TableDriver<ScatterOptions, ScatterState, ScatterPoint> = {
  cssTheme: true,
  kind: "scatter",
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
    const ratio = env.dpr || svg.ownerDocument.defaultView?.devicePixelRatio || 1;
    const stride = Math.ceil(env.width * ratio) + 1;
    const height = Math.ceil(env.height * ratio) + 1;
    const bytes = Math.ceil((stride * height) / 8);
    const dense = s.count > 2_000;
    const right = plot.left + plot.width;
    const bottom = plot.top + plot.height;
    let heavy = false;
    for (let si = 0; si < s.series.length; si++) {
      const item = s.series[si]!;
      const { x: xs, y: ys, color: fill, radius: r, opacity } = item;
      if (opacity === 0) continue;
      if (!dense) {
        for (let i = 0; i < xs.length; i++) {
          const ax = xs[i]!,
            ay = ys[i]!;
          if (!Number.isFinite(ax) || !Number.isFinite(ay)) continue;
          const x = project(ax, s.xDomain, plot.left, plot.width);
          const y = project(ay, s.yDomain, bottom, -plot.height);
          if (
            !Number.isFinite(x + y) ||
            x + r < plot.left ||
            x - r > right ||
            y + r < plot.top ||
            y - r > bottom
          )
            continue;
          svgChild(group, "circle", {
            class: "axylo-point",
            cx: x,
            cy: y,
            r,
            fill,
            "fill-opacity": opacity,
          });
        }
        continue;
      }
      const opaque = opacity === 1 && opaquePaint(fill);
      const pixels = opaque && bytes <= 1 << 20;
      if (pixels) {
        if ((s.bits?.length ?? 0) < bytes) s.bits = new Uint8Array(bytes);
        else s.bits!.fill(0, 0, bytes);
      }
      const bits = pixels ? s.bits! : null;
      let cells: Float64Array | null = null;
      const radius = Math.max(0.01, round(r));
      const arc = `a${radius},${radius} 0 1 0 `;
      const disk = `${arc}${2 * radius},0${arc}${-2 * radius},0Z`;
      const size = 2 * radius + 0.02;
      const paths: Record<number, string> = {};
      for (let i = 0; i < xs.length; i++) {
        const ax = xs[i]!,
          ay = ys[i]!;
        if (!Number.isFinite(ax) || !Number.isFinite(ay)) continue;
        let x = project(ax, s.xDomain, plot.left, plot.width);
        let y = project(ay, s.yDomain, bottom, -plot.height);
        if (
          !Number.isFinite(x + y) ||
          x + r < plot.left ||
          x - r > right ||
          y + r < plot.top ||
          y - r > bottom
        )
          continue;
        const px = opaque ? Math.round(x * ratio) : Math.floor(x / size);
        const py = opaque ? Math.round(y * ratio) : Math.floor(y / size);
        let layer = 0;
        if (bits && px >= 0 && px < stride && py >= 0 && py < height) {
          const pixel = py * stride + px;
          const idx = pixel >> 3;
          const bit = 1 << (pixel & 7);
          if (bits[idx]! & bit) continue;
          bits[idx] = bits[idx]! | bit;
        } else {
          cells ??= new Float64Array(
            1 << Math.min(19, 3 + Math.ceil(Math.log2(Math.max(2, xs.length)))),
          );
          const key = px * 67108864 + py;
          const idx =
            Math.abs(px) < 2 ** 25 && Math.abs(py) < 2 ** 25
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
        if (opaque && Number.isFinite(px + py)) {
          x = px / ratio;
          y = py / ratio;
        }
        paths[layer] = (paths[layer] ?? "") + `M${round(round(x) - radius)},${round(y)}${disk}`;
      }
      for (const d of Object.values(paths)) {
        heavy ||= d.length >= 65_536;
        svgChild(group, "path", {
          class: "axylo-point",
          d,
          fill,
          "fill-opacity": opacity,
        });
      }
    }
    group.style.willChange = heavy ? "transform" : "";
  },
  summary: (s) =>
    `${s.options.label ?? "Scatter chart"}: ${s.count} points, ${s.series.length} series.`,
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.count) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${point.seriesName}: ${numberText(point.x)}, ${numberText(point.y)}${coincidentSuffix(s, point.x, point.y, index)}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.count, index, key),
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf(["Series", "X", "Y"], s.count, page, size, (i) => {
      const p = pointOf(s, i);
      return [p.seriesName, raw(p.x), raw(p.y)];
    }),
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
        const x = item.x[row]!,
          y = item.y[row]!;
        if (rank + 1 < s.count && coincidentAt(s, x, y, rank + 1)) continue;
        add(rank, project(x, s.xDomain, left, width), project(y, s.yDomain, bottom, -height));
      }
    });
  },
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
  const chart = mount(element, scatterDriver, { ...extra, options });
  const inner = internalsOf(chart);
  inner?.onDestroy(() => {
    const state = inner.state() as ScatterState;
    state.bits = undefined;
  });
  return chart;
}
