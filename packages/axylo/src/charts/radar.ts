import { svgAttr } from "../shell/runtime.js";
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
import { color, dotFocus, inRange, nameOf, navigateIndex, noHit, pageOf, report, resolveLabel, svgChild, type BasicOptions } from "./basic-core.js";
import { fitTick } from "./cartesian-core.js";
import { DASHES, GRID_INK, TURN, beginSvg, circleGeom, clamp, clampSeries, finite, numberFormat, readOf, wrapPrepared, type Centre } from "./polar-core.js";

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
  readonly spokes: Float64Array;
  readonly longest: number;
  geometry: (Centre & { readonly radius: number; readonly vertices: Float64Array; readonly marks: Uint8Array }) | null;
}

export function prepareRadar(options: RadarOptions, sink: DiagnosticSink): RadarState | null {
  const n = options.axes.length, series = options.series;
  if (n < 3) return (report(sink, { code: "AX199", severity: "error", field: "axes", count: n }, __DEV__ ? "A radar chart needs at least three axes." : ""), null);
  const names: string[] = [], min = new Float64Array(n), max = new Float64Array(n);
  const spokes = new Float64Array(n * 2);
  let bad = 0, first = -1, clipped = 0, firstClipped = -1, longest = 0;
  for (let a = 0; a < n; a++) {
    const axis = options.axes[a]!, spec = typeof axis === "string" ? undefined : axis;
    const name = typeof axis === "string" ? axis : axis.name;
    names.push(name);
    longest = Math.max(longest, name.length);
    const angle = (a * TURN) / n;
    spokes[a * 2] = Math.sin(angle);
    spokes[a * 2 + 1] = Math.cos(angle);
    let high = -Infinity;
    for (let s = 0; s < series.length; s++) {
      const vals = series[s]!.values, v = vals[a];
      if (finite(v)) high = Math.max(high, v);
      else if (a < vals.length && !bad++) first = s;
    }
    const lo = min[a] = spec?.min ?? 0, hi = max[a] = spec?.max ?? (high > lo ? high : lo + 1);
    if (!(finite(lo) && finite(hi) && hi > lo))
      return (report(sink, { code: "AX150", severity: "error", field: "axes", index: a }, __DEV__ ? "A radar axis needs a finite minimum below its maximum." : ""), null);
    for (let s = 0; s < series.length; s++) {
      const v = series[s]!.values[a];
      if (finite(v) && (v < lo || v > hi) && !clipped++) firstClipped = s;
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
  return { options, names, min, max, spokes, longest, levels: clamp(Math.floor(options.levels ?? 4) || 4, 1, 10), values: numberFormat(options.locale), geometry: null };
}

const valueAt = (s: RadarState, series: number, axis: number): number | null => {
  const v = s.options.series[series]!.values[axis];
  return finite(v) ? v : null;
};
const CLIPPED = 1, DOT = 2;

function pointOf(s: RadarState, index: number): RadarPoint {
  const n = s.names.length, series = (index / n) | 0, axis = index % n;
  return { index, series, axis, seriesName: nameOf(s.options.series[series]!.name, series), axisName: s.names[axis]!, value: valueAt(s, series, axis) };
}
const pointText = (s: RadarState, p: RadarPoint): string =>
  `${p.seriesName}, ${p.axisName}: ${p.value === null ? "No data" : s.values.format(p.value)}`;

export function radarRender(s: RadarState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  if (!beginSvg(svg, width, height)) return;
  // Reserve room for the longest axis label at 3 and 9 o'clock, capped so the web stays readable.
  const cx = width / 2, cy = height / 2;
  const radius = Math.min(cy - 28, cx - Math.min(Math.max(28, s.longest * 6.5 + 18), cx * 0.4));
  if (!(radius > 0)) return;
  const { names, spokes, options, levels, min, max } = s, n = names.length;
  const vertices = new Float64Array(n * options.series.length * 2);
  // A clipped value shapes the outline and receives keyboard focus, but has no dot or pointer target.
  const marks = new Uint8Array(n * options.series.length);
  for (let level = 1; level <= levels; level++) {
    const r = (radius * level) / levels;
    if (options.grid === "circle") {
      svgChild(svg, "circle", { cx, cy, r, class: "axylo-grid", fill: "none", stroke: GRID_INK });
    } else {
      let points = "";
      for (let i = 0; i < spokes.length; i += 2)
        points += `${i ? " " : ""}${cx + spokes[i]! * r},${cy - spokes[i + 1]! * r}`;
      svgChild(svg, "polygon", { points, class: "axylo-grid", fill: "none", stroke: GRID_INK });
    }
  }
  for (let a = 0; a < n; a++) {
    const sin = spokes[a * 2]!, cos = spokes[a * 2 + 1]!;
    const lx = cx + sin * (radius + 14), ly = cy - cos * (radius + 14);
    svgChild(svg, "line", { x1: cx, y1: cy, x2: cx + sin * radius, y2: cy - cos * radius, class: "axylo-axis", stroke: GRID_INK });
    const mid = Math.abs(lx - cx) < 1, room = mid ? width - 4 : lx > cx ? width - lx - 4 : lx - 4;
    svgChild(svg, "text", {
      x: lx, y: Math.min(height - 8, Math.max(8, ly)), "text-anchor": mid ? "middle" : lx > cx ? "start" : "end",
      "dominant-baseline": "middle", class: "axylo-axis-label axylo-text-halo",
    }, fitTick(names[a]!, room));
  }
  options.series.forEach((series, k) => {
    const paint = series.color ?? color(k), opacity = series.fillOpacity ?? 0.2, dash = DASHES[k % DASHES.length]!;
    const base = k * n;
    let complete = true;
    for (let a = 0; a < n; a++) {
      const v = series.values[a], i = base + a;
      if (!finite(v)) { complete = false; continue; }
      const lo = min[a]!, hi = max[a]!;
      const r = clamp((v - lo) / (hi - lo), 0, 1) * radius;
      vertices[i * 2] = cx + spokes[a * 2]! * r;
      vertices[i * 2 + 1] = cy - spokes[a * 2 + 1]! * r;
      marks[i] = v < lo || v > hi ? CLIPPED : DOT;
    }
    let outline = "", pen = false;
    for (let i = base; i < base + n; i++) {
      if (!marks[i]) { pen = false; continue; }
      outline += `${complete ? (pen ? " " : "") : (pen ? "L" : "M")}${vertices[i * 2]},${vertices[i * 2 + 1]}`;
      pen = true;
    }
    if (complete || outline) {
      const shape = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", complete ? "polygon" : "path");
      svgAttr(shape, complete ? "points" : "d", outline);
      svgAttr(shape, "class", "axylo-area");
      svgAttr(shape, "data-series", k);
      svgAttr(shape, "fill", complete ? paint : "none");
      if (complete) svgAttr(shape, "fill-opacity", finite(opacity) ? clamp(opacity, 0, 1) : 0.2);
      svgAttr(shape, "stroke", paint);
      svgAttr(shape, "stroke-dasharray", dash);
      svg.appendChild(shape);
    }
    for (let i = base; i < base + n; i++) {
      if (marks[i] !== DOT) continue;
      const dot = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "circle");
      svgAttr(dot, "cx", vertices[i * 2]!);
      svgAttr(dot, "cy", vertices[i * 2 + 1]!);
      svgAttr(dot, "r", 3);
      svgAttr(dot, "class", "axylo-point");
      svgAttr(dot, "data-index", i);
      svgAttr(dot, "data-series", k);
      svgAttr(dot, "fill", paint);
      svg.appendChild(dot);
    }
  });
  s.geometry = { x: cx, y: cy, radius, vertices, marks };
}

export function radarSummary(s: RadarState): string {
  const series = s.options.series.map((x, k) => nameOf(x.name, k));
  return `${s.options.label ?? "Radar chart"}: ${series.length} series across ${s.names.length} axes (${s.names.join(", ")}).${series.length ? ` Series: ${series.join(", ")}.` : ""}`;
}
export const radarRead = (s: RadarState, index: number): KeyboardReading<RadarPoint> | null =>
  readOf(s.names.length * s.options.series.length, index, s, pointOf, pointText);
/** Left/Right walk the axes of one series (wrapping, as the axes form a ring); Up/Down switch series on the same axis. */
export function radarNavigate(s: RadarState, index: number, key: NavigationKey): number {
  const n = s.names.length, m = s.options.series.length;
  if (!m) return -1;
  if (index < 0) return 0;
  const series = (index / n) | 0, axis = index % n;
  if (key === "ArrowRight" || key === "ArrowLeft") return series * n + ((axis + (key === "ArrowRight" ? 1 : n - 1)) % n);
  if (key === "ArrowDown" || key === "ArrowUp") return clamp(series + (key === "ArrowDown" ? 1 : -1), 0, m - 1) * n + axis;
  return navigateIndex(n * m, index, key);
}
export function radarTable(s: RadarState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Axis", ...s.options.series.map((x, k) => nameOf(x.name, k))], s.names.length, page, size, (a) => [
    s.names[a]!,
    ...s.options.series.map((_, k) => {
      const v = valueAt(s, k, a);
      return v === null ? (format ? "" : "No data") : format ? format(v) : s.values.format(v);
    }),
  ]);
}
/** Nearest drawn vertex within a small radius; missing values have no mark and cannot be hit. */
export function radarLookup(s: RadarState): LookupIndex {
  if (!s.geometry) return { hit: noHit };
  const { vertices, marks } = s.geometry;
  return {
    hit(x, y) {
      let best = -1, bestD = 10;
      for (let i = 0; i < marks.length; i++) {
        if (marks[i] !== DOT) continue;
        const d = Math.hypot(x - vertices[i * 2]!, y - vertices[i * 2 + 1]!);
        if (d <= bestD) ((best = i), (bestD = d));
      }
      return best < 0 ? null : { index: best, distance: bestD };
    },
  };
}

export const radarDriver: TableDriver<RadarOptions, RadarState, RadarPoint> = {
  cssTheme: true,
  kind: "radar",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(prepareRadar(options, sink)),
  measureAndRender: radarRender,
  summary: radarSummary,
  readPoint: radarRead,
  seriesIndex: (s, index) => Math.floor(index / s.names.length),
  navigate: radarNavigate,
  table: radarTable,
  createLookup: radarLookup,
  geometry: circleGeom,
  focusCoords(s, index) {
    const g = s.geometry;
    return g && g.marks[index] ? dotFocus(g.vertices[index * 2]!, g.vertices[index * 2 + 1]!) : null;
  },
  keyOf: (s, index) => (inRange(index, s.names.length * s.options.series.length) ? s.names[index % s.names.length]! : null),
  resolveKey(s, key, seriesIndex) {
    const m = s.options.series.length, axis = resolveLabel(s.names, key);
    return m && axis >= 0 ? clampSeries(m, seriesIndex) * s.names.length + axis : -1;
  },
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
