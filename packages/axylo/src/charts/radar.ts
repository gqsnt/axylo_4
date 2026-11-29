import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  NavigationKey,
  RenderEnv,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { clearSvg, color, nameOf, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { DASHES, TURN, finite, numberFormat, polarPoint, polygonPoints, type Centre } from "./polar-core.js";

export interface RadarAxis {
  readonly name: string;
  readonly min?: number;
  readonly max?: number;
}
export interface RadarSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
  readonly fillOpacity?: number;
}
export interface RadarOptions extends BasicOptions {
  readonly axes: readonly (string | RadarAxis)[];
  readonly series: readonly RadarSeries[];
  readonly grid?: "polygon" | "circle";
  readonly levels?: number;
  readonly locale?: string;
}
export interface RadarPoint {
  readonly index: number;
  readonly series: number;
  readonly axis: number;
  readonly seriesName: string;
  readonly axisName: string;
  readonly value: number | null;
}
export interface RadarState {
  readonly options: RadarOptions;
  readonly names: readonly string[];
  readonly min: Float64Array;
  readonly max: Float64Array;
  readonly levels: number;
  readonly values: { format(value: number): string };
  geometry: (Centre & { readonly radius: number }) | null;
}

export function prepareRadar(options: RadarOptions, sink: DiagnosticSink): RadarState | null {
  const n = options.axes.length;
  if (n < 3) {
    report(sink, { code: "AX199", severity: "error", field: "axes", count: n }, __DEV__ ? "A radar chart needs at least three axes." : "");
    return null;
  }
  const names: string[] = [];
  const min = new Float64Array(n),
    max = new Float64Array(n);
  let bad = 0,
    first = -1,
    clipped = 0,
    firstClipped = -1;
  for (let a = 0; a < n; a++) {
    const axis = options.axes[a]!;
    const spec: RadarAxis = typeof axis === "string" ? { name: axis } : axis;
    names.push(spec.name);
    let high = -Infinity;
    for (let s = 0; s < options.series.length; s++) {
      const v = options.series[s]!.values[a];
      if (finite(v)) high = Math.max(high, v);
      else if (a < options.series[s]!.values.length) {
        if (!bad) first = s;
        bad++;
      }
    }
    min[a] = spec.min ?? 0;
    max[a] = spec.max ?? (high > min[a]! ? high : min[a]! + 1);
    if (!(Number.isFinite(min[a]!) && Number.isFinite(max[a]!) && max[a]! > min[a]!)) {
      report(sink, { code: "AX150", severity: "error", field: "axes", index: a }, __DEV__ ? "A radar axis needs a finite minimum below its maximum." : "");
      return null;
    }
    for (let s = 0; s < options.series.length; s++) {
      const v = options.series[s]!.values[a];
      if (finite(v) && (v < min[a]! || v > max[a]!)) {
        if (!clipped) firstClipped = s;
        clipped++;
      }
    }
  }
  if (bad) {
    report(sink, { code: "AX103", severity: "warning", field: "values", index: first, count: bad }, __DEV__ ? "Non-finite radar values are listed as No data." : "");
    if (options.strict) return null;
  }
  if (clipped) {
    report(sink, { code: "AX150", severity: "warning", field: "values", index: firstClipped, count: clipped }, __DEV__ ? "Radar values outside an axis range are clipped." : "");
    if (options.strict) return null;
  }
  const levels = Math.max(1, Math.min(10, Math.floor(options.levels ?? 4) || 4));
  return { options, names, min, max, levels, values: numberFormat(options.locale), geometry: null };
}

const valueAt = (s: RadarState, series: number, axis: number): number | null => {
  const v = s.options.series[series]!.values[axis];
  return finite(v) ? v : null;
};
/** Fraction of the axis range, clamped to the plot so an out-of-range value sits on the rim, never outside. */
const fraction = (s: RadarState, axis: number, v: number): number =>
  Math.max(0, Math.min(1, (v - s.min[axis]!) / (s.max[axis]! - s.min[axis]!)));
const angleOf = (s: RadarState, axis: number): number => (axis * TURN) / s.names.length;

function pointOf(s: RadarState, index: number): RadarPoint {
  const n = s.names.length,
    series = Math.floor(index / n),
    axis = index % n;
  return {
    index,
    series,
    axis,
    seriesName: nameOf(s.options.series[series]!.name, series),
    axisName: s.names[axis]!,
    value: valueAt(s, series, axis),
  };
}
const pointText = (s: RadarState, p: RadarPoint): string =>
  `${p.seriesName}, ${p.axisName}: ${p.value === null ? "No data" : s.values.format(p.value)}`;

export function radarRender(s: RadarState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  clearSvg(svg);
  s.geometry = null;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const c = { x: width / 2, y: height / 2 };
  const radius = Math.min(c.x, c.y) - 28;
  if (!(radius > 0)) return;
  const g = { ...c, radius };
  s.geometry = g;
  const n = s.names.length;
  for (let level = 1; level <= s.levels; level++) {
    const r = (radius * level) / s.levels;
    if (s.options.grid === "circle")
      svgChild(svg, "circle", { cx: c.x, cy: c.y, r, class: "axylo-grid", fill: "none", stroke: "var(--axylo-grid, var(--axylo-default-grid, #ddd))" });
    else svgChild(svg, "polygon", { points: polygonPoints(c, n, 0, () => r), class: "axylo-grid", fill: "none", stroke: "var(--axylo-grid, var(--axylo-default-grid, #ddd))" });
  }
  for (let a = 0; a < n; a++) {
    const [x, y] = polarPoint(c, radius, angleOf(s, a));
    svgChild(svg, "line", { x1: c.x, y1: c.y, x2: x, y2: y, class: "axylo-axis", stroke: "var(--axylo-grid, var(--axylo-default-grid, #ddd))" });
    const [lx, ly] = polarPoint(c, radius + 14, angleOf(s, a));
    svgChild(svg, "text", {
      x: lx,
      y: ly,
      "text-anchor": Math.abs(lx - c.x) < 1 ? "middle" : lx > c.x ? "start" : "end",
      "dominant-baseline": "middle",
      class: "axylo-axis-label",
    }).textContent = s.names[a]!;
  }
  s.options.series.forEach((series, k) => {
    const paint = series.color ?? color(k);
    const opacity = series.fillOpacity ?? 0.2;
    let complete = true;
    for (let a = 0; a < n; a++) if (valueAt(s, k, a) === null) complete = false;
    if (complete) {
      svgChild(svg, "polygon", {
        points: polygonPoints(c, n, 0, (a) => fraction(s, a, valueAt(s, k, a)!) * radius),
        class: "axylo-area",
        "data-series": k,
        fill: paint,
        "fill-opacity": Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0.2,
        stroke: paint,
        "stroke-dasharray": DASHES[k % DASHES.length]!,
      });
    } else {
      // Missing vertices break the outline instead of inventing a zero point at the centre.
      let d = "",
        pen = false;
      for (let a = 0; a < n; a++) {
        const v = valueAt(s, k, a);
        if (v === null) {
          pen = false;
          continue;
        }
        const [x, y] = polarPoint(c, fraction(s, a, v) * radius, angleOf(s, a));
        d += `${pen ? "L" : "M"}${x},${y}`;
        pen = true;
      }
      if (d)
        svgChild(svg, "path", {
          d,
          class: "axylo-area",
          "data-series": k,
          fill: "none",
          stroke: paint,
          "stroke-dasharray": DASHES[k % DASHES.length]!,
        });
    }
    for (let a = 0; a < n; a++) {
      const v = valueAt(s, k, a);
      if (v === null || v < s.min[a]! || v > s.max[a]!) continue;
      const [x, y] = polarPoint(c, fraction(s, a, v) * radius, angleOf(s, a));
      svgChild(svg, "circle", { cx: x, cy: y, r: 3, class: "axylo-point", "data-index": k * n + a, fill: paint });
    }
  });
}

export function radarSummary(s: RadarState): string {
  const label = s.options.label ?? "Radar chart";
  const series = s.options.series.map((x, k) => nameOf(x.name, k));
  return `${label}: ${series.length} series across ${s.names.length} axes (${s.names.join(", ")}).${series.length ? ` Series: ${series.join(", ")}.` : ""}`;
}
export function radarRead(s: RadarState, index: number): KeyboardReading<RadarPoint> | null {
  if (!Number.isInteger(index) || index < 0 || index >= s.names.length * s.options.series.length) return null;
  const point = pointOf(s, index);
  return { index, point, text: pointText(s, point) };
}
/** Left/Right walk the axes of one series (wrapping, as the axes form a ring); Up/Down switch series on the same axis. */
export function radarNavigate(s: RadarState, index: number, key: NavigationKey): number {
  const n = s.names.length,
    m = s.options.series.length;
  if (!m) return -1;
  if (index < 0) return 0;
  const series = Math.floor(index / n),
    axis = index % n;
  switch (key) {
    case "ArrowRight":
      return series * n + ((axis + 1) % n);
    case "ArrowLeft":
      return series * n + ((axis + n - 1) % n);
    case "ArrowDown":
      return Math.min(m - 1, series + 1) * n + axis;
    case "ArrowUp":
      return Math.max(0, series - 1) * n + axis;
    default:
      return navigateIndex(n * m, index, key);
  }
}
export function radarTable(s: RadarState, page: number, size: number, format?: NumberText): TablePage {
  const columns = ["Axis", ...s.options.series.map((x, k) => nameOf(x.name, k))];
  return pageOf(columns, s.names.length, page, size, (a) => [
    s.names[a]!,
    ...s.options.series.map((_, k) => {
      const v = valueAt(s, k, a);
      return format ? (v === null ? "" : format(v)) : v === null ? "No data" : s.values.format(v);
    }),
  ]);
}
/** Nearest drawn vertex within a small radius; missing values have no mark and cannot be hit. */
export function radarLookup(s: RadarState): LookupIndex {
  const g = s.geometry;
  const n = s.names.length;
  if (!g || !s.options.series.length) return { hit: noHit };
  const xs = new Float64Array(n * s.options.series.length).fill(NaN),
    ys = new Float64Array(xs.length).fill(NaN);
  for (let k = 0; k < s.options.series.length; k++)
    for (let a = 0; a < n; a++) {
      const v = valueAt(s, k, a);
      if (v === null || v < s.min[a]! || v > s.max[a]!) continue;
      [xs[k * n + a], ys[k * n + a]] = polarPoint(g, fraction(s, a, v) * g.radius, angleOf(s, a));
    }
  return {
    hit(x, y) {
      let best = -1,
        bestD = 10;
      for (let i = 0; i < xs.length; i++) {
        const d = Math.hypot(x - xs[i]!, y - ys[i]!);
        if (d <= bestD) {
          best = i;
          bestD = d;
        }
      }
      return best < 0 ? null : { index: best, distance: bestD };
    },
  };
}

export const radarDriver: TableDriver<RadarOptions, RadarState, RadarPoint> = {
  cssTheme: true,
  kind: "radar",
  prepare(options, sink) {
    const state = prepareRadar(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: radarRender,
  summary: radarSummary,
  readPoint: radarRead,
  navigate: radarNavigate,
  table: radarTable,
  createLookup: radarLookup,
};

export type RadarHost = ShellHost<RadarOptions, RadarPoint>;
type RadarFeature = AnyFeature<RadarHost>;

export function radar<const Features extends readonly RadarFeature[]>(
  element: HTMLElement,
  options: RadarOptions,
  extra: Omit<MountOptions<RadarOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<RadarOptions, RadarPoint, CapabilitiesOf<Features>>;
export function radar<const Features extends readonly RadarFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: RadarOptions,
  extra?: Omit<MountOptions<RadarOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<RadarOptions, RadarPoint>;
export function radar(
  element: HTMLElement,
  options: RadarOptions,
  extra?: Omit<MountOptions<RadarOptions, readonly RadarFeature[] | undefined>, "options">,
): ShellChart<RadarOptions, RadarPoint> {
  return mount(element, radarDriver, { ...extra, options });
}
