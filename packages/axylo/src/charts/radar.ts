import { adoptRootCursor } from "./cursor.js";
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
import { mountCssChart as mount } from "./basic-core.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import {
  color,
  dotFocus,
  inRange,
  nameOf,
  navigateIndex,
  noHit,
  pageOf,
  report,
  resolveLabel,
  type BasicOptions,
} from "./basic-core.js";
import { fitTick } from "./cartesian-core.js";
import {
  DASHES,
  GRID_INK,
  TURN,
  circleGeom,
  clamp,
  clampSeries,
  finite,
  numberFormat,
  readOf,
  wrapPrepared,
  type Centre,
  cursorPass,
 
  open,
  put,
} from "./polar-core.js";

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
  geometry: (Centre & { readonly radius: number }) | null;
}

export function prepareRadar(options: RadarOptions, sink: DiagnosticSink): RadarState | null {
  const n = options.axes.length,
    series = options.series;
  if (n < 3)
    return (
      report(
        sink,
        { code: "AX199", severity: "error", field: "axes", count: n },
        __DEV__ ? "A radar chart needs at least three axes." : "",
      ),
      null
    );
  const names: string[] = [],
    min = new Float64Array(n),
    max = new Float64Array(n);
  const spokes = new Float64Array(n * 2);
  let bad = 0,
    first = -1,
    clipped = 0,
    firstClipped = -1;
  for (let a = 0; a < n; a++) {
    const axis = options.axes[a]!,
      spec = typeof axis === "string" ? undefined : axis;
    names.push(typeof axis === "string" ? axis : axis.name);
    const angle = (a * TURN) / n;
    spokes[a * 2] = Math.sin(angle);
    spokes[a * 2 + 1] = Math.cos(angle);
    let high = -Infinity;
    for (let s = 0; s < series.length; s++) {
      const vals = series[s]!.values,
        v = vals[a];
      if (finite(v)) high = Math.max(high, v);
      else if (a < vals.length && !bad++) first = s;
    }
    const lo = (min[a] = spec?.min ?? 0),
      hi = (max[a] = spec?.max ?? (high > lo ? high : lo + 1));
    if (!(finite(lo) && finite(hi) && hi > lo))
      return (
        report(
          sink,
          { code: "AX150", severity: "error", field: "axes", index: a },
          __DEV__ ? "A radar axis needs a finite minimum below its maximum." : "",
        ),
        null
      );
    for (let s = 0; s < series.length; s++) {
      const v = series[s]!.values[a];
      if (finite(v) && (v < lo || v > hi) && !clipped++) firstClipped = s;
    }
  }
  if (bad) {
    report(
      sink,
      { code: "AX103", severity: "warning", field: "values", index: first, count: bad },
      __DEV__ ? "Non-finite radar values are listed as No data." : "",
    );
    if (options.strict) return null;
  }
  if (clipped) {
    report(
      sink,
      { code: "AX150", severity: "warning", field: "values", index: firstClipped, count: clipped },
      __DEV__ ? "Radar values outside an axis range are clipped." : "",
    );
    if (options.strict) return null;
  }
  return {
    options,
    names,
    min,
    max,
    spokes,
    levels: clamp(Math.floor(options.levels ?? 4) || 4, 1, 10),
    values: numberFormat(options.locale),
    geometry: null,
  };
}

const valueAt = (s: RadarState, series: number, axis: number): number | null => {
  const v = s.options.series[series]!.values[axis];
  return finite(v) ? v : null;
};
const fraction = (s: RadarState, axis: number, v: number): number =>
  clamp((v - s.min[axis]!) / (s.max[axis]! - s.min[axis]!), 0, 1);
const pointX = (s: RadarState, c: Centre, a: number, r: number) => c.x + s.spokes[a * 2]! * r;
const pointY = (s: RadarState, c: Centre, a: number, r: number) => c.y - s.spokes[a * 2 + 1]! * r;

function pointOf(s: RadarState, index: number): RadarPoint {
  const n = s.names.length,
    series = (index / n) | 0,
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

export function radarRender(s: RadarState, env: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  cursorPass(radarDraw, s, env, svg, dirty);
}

function radarDraw(
  s: RadarState,
  { width, height }: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  if (!open(svg, width, height)) return;
  // Reserve room for the longest axis label at 3 and 9 o'clock, capped so the web stays readable.
  // Priced like fitTick (7px a character) plus the 14px gap, 4px edge and 1px rounding slack:
  // a 6.5px estimate cut the very label it was sized for ("Power" became "Po…r").
  let longest = 0;
  for (const name of s.names) longest = Math.max(longest, name.length);
  const c = { x: width / 2, y: height / 2 },
    radius = Math.min(c.y - 28, c.x - Math.min(Math.max(28, longest * 7 + 19), c.x * 0.4));
  if (!(radius > 0)) return;
  s.geometry = { ...c, radius };
  const n = s.names.length,
    circle = s.options.grid === "circle";
  for (let level = 1; level <= s.levels; level++) {
    const r = (radius * level) / s.levels;
    let points = "";
    if (!circle)
      for (let a = 0; a < n; a++)
        points += `${a ? " " : ""}${pointX(s, c, a, r)},${pointY(s, c, a, r)}`;
    put(circle ? "circle" : "polygon", {
      ...(circle ? { cx: c.x, cy: c.y, r } : { points }),
      class: "axylo-grid",
      fill: "none",
      stroke: GRID_INK,
    });
  }
  for (let a = 0; a < n; a++) {
    const lx = pointX(s, c, a, radius + 14),
      ly = pointY(s, c, a, radius + 14);
    put("line", {
      x1: c.x,
      y1: c.y,
      x2: pointX(s, c, a, radius),
      y2: pointY(s, c, a, radius),
      class: "axylo-axis",
      stroke: GRID_INK,
    });
    const mid = Math.abs(lx - c.x) < 1,
      room = mid ? width - 4 : lx > c.x ? width - lx - 4 : lx - 4,
      name = s.names[a]!,
      // A name too long for its room goes on two lines at its last word gap before fitTick cuts letters
      // ("Customer satisfaction" kept "Cus…ion"). Centred on the label point, 14px apart, both lines
      // stay clear of the spoke tip; no clamp, as radius <= height / 2 - 28 keeps that point 14px in.
      lines = name.length * 7 > room ? name.split(/ (?=\S+$)/) : [name];
    let ty = ly - 7 * (lines.length + 1);
    for (const line of lines)
      put(
        "text",
        {
          x: lx,
          y: (ty += 14),
          "text-anchor": mid ? "middle" : lx > c.x ? "start" : "end",
          "dominant-baseline": "middle",
          class: "axylo-axis-label axylo-text-halo",
        },
        fitTick(line, room),
      );
  }
  s.options.series.forEach((series, k) => {
    const paint = series.color ?? color(k),
      opacity = series.fillOpacity ?? 0.2,
      dash = DASHES[k % DASHES.length]!;
    let complete = true,
      d = "",
      pts = "",
      pen = false;
    for (let a = 0; a < n; a++) {
      const v = valueAt(s, k, a);
      if (v === null) {
        complete = pen = false;
        continue;
      }
      const r = fraction(s, a, v) * radius,
        x = pointX(s, c, a, r),
        y = pointY(s, c, a, r);
      pts += (a ? " " : "") + `${x},${y}`;
      d += `${pen ? "L" : "M"}${x},${y}`;
      pen = true;
    }
    if (complete)
      put("polygon", {
        points: pts,
        class: "axylo-area",
        "data-series": k,
        fill: paint,
        "fill-opacity": finite(opacity) ? clamp(opacity, 0, 1) : 0.2,
        stroke: paint,
        "stroke-dasharray": dash,
      });
    else if (d)
      put("path", {
        d,
        class: "axylo-area",
        "data-series": k,
        fill: "none",
        stroke: paint,
        "stroke-dasharray": dash,
      });
    for (let a = 0; a < n; a++) {
      const v = valueAt(s, k, a);
      if (v === null || v < s.min[a]! || v > s.max[a]!) continue;
      const r = fraction(s, a, v) * radius,
        x = pointX(s, c, a, r),
        y = pointY(s, c, a, r);
      put("circle", {
        cx: x,
        cy: y,
        r: 3,
        class: "axylo-point",
        "data-index": k * n + a,
        "data-series": k,
        fill: paint,
      });
    }
  });
}

export function radarSummary(s: RadarState): string {
  const series = s.options.series.map((x, k) => nameOf(x.name, k));
  return `${s.options.label ?? "Radar chart"}: ${series.length} series across ${s.names.length} axes (${s.names.join(", ")}).${series.length ? ` Series: ${series.join(", ")}.` : ""}`;
}
export const radarRead = (s: RadarState, index: number): KeyboardReading<RadarPoint> | null =>
  readOf(s.names.length * s.options.series.length, index, s, pointOf, pointText);
/** Left/Right walk the axes of one series (wrapping, as the axes form a ring); Up/Down switch series on the same axis. */
export function radarNavigate(s: RadarState, index: number, key: NavigationKey): number {
  const n = s.names.length,
    m = s.options.series.length;
  if (!m) return -1;
  if (index < 0) return 0;
  const series = (index / n) | 0,
    axis = index % n;
  if (key === "ArrowRight" || key === "ArrowLeft")
    return series * n + ((axis + (key === "ArrowRight" ? 1 : n - 1)) % n);
  if (key === "ArrowDown" || key === "ArrowUp")
    return clamp(series + (key === "ArrowDown" ? 1 : -1), 0, m - 1) * n + axis;
  return navigateIndex(n * m, index, key);
}
export function radarTable(
  s: RadarState,
  page: number,
  size: number,
  format?: NumberText,
): TablePage {
  return pageOf(
    ["Axis", ...s.options.series.map((x, k) => nameOf(x.name, k))],
    s.names.length,
    page,
    size,
    (a) => [
      s.names[a]!,
      ...s.options.series.map((_, k) => {
        const v = valueAt(s, k, a);
        return v === null ? (format ? "" : "No data") : format ? format(v) : s.values.format(v);
      }),
    ],
  );
}
/** Nearest drawn vertex within a small radius; missing values have no mark and cannot be hit. */
export function radarLookup(s: RadarState): LookupIndex {
  const g = s.geometry,
    n = s.names.length,
    m = s.options.series.length;
  if (!g || !m) return { hit: noHit };
  const xs = new Float64Array(n * m).fill(NaN),
    ys = new Float64Array(n * m).fill(NaN);
  for (let k = 0; k < m; k++)
    for (let a = 0; a < n; a++) {
      const v = valueAt(s, k, a);
      if (v === null || v < s.min[a]! || v > s.max[a]!) continue;
      const r = fraction(s, a, v) * g.radius;
      xs[k * n + a] = pointX(s, g, a, r);
      ys[k * n + a] = pointY(s, g, a, r);
    }
  return {
    hit(x, y) {
      let best = -1,
        bestD = 10;
      for (let i = 0; i < xs.length; i++) {
        const d = Math.hypot(x - xs[i]!, y - ys[i]!);
        if (d <= bestD) ((best = i), (bestD = d));
      }
      return best < 0 ? null : { index: best, distance: bestD };
    },
  };
}

export const radarDriver: TableDriver<RadarOptions, RadarState, RadarPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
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
    const g = s.geometry,
      n = s.names.length;
    if (!g || !inRange(index, n * s.options.series.length)) return null;
    const axis = index % n,
      v = valueAt(s, (index / n) | 0, axis);
    if (v === null) return null;
    const r = fraction(s, axis, v) * g.radius;
    return dotFocus(pointX(s, g, axis, r), pointY(s, g, axis, r));
  },
  keyOf: (s, index) =>
    inRange(index, s.names.length * s.options.series.length)
      ? s.names[index % s.names.length]!
      : null,
  resolveKey(s, key, seriesIndex) {
    const m = s.options.series.length,
      axis = resolveLabel(s.names, key);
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
  extra?: Omit<
    MountOptions<RadarOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<RadarOptions, RadarPoint>;
export function radar(
  element: HTMLElement,
  options: RadarOptions,
  extra?: Omit<MountOptions<RadarOptions, readonly RadarFeature[] | undefined>, "options">,
): ShellChart<RadarOptions, RadarPoint> {
  return mount(element, radarDriver, { ...extra, options });
}
