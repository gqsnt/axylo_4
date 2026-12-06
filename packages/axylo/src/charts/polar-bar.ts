import { adoptRootCursor } from "./cursor.js";
import { ringLabel, ringRadius } from "./ring-label.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  FocusCoords,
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
import { color, explainPreset, inRange, nameOf, navigateIndex, noHit, pageOf, report, resolveLabel, type BasicOptions } from "./basic-core.js";
import { GRID_INK, TURN, angleWithin, circleGeom, clampSeries, finite, numberFormat, polarFocus, polarPoint, readOf, sectorPath, toPolar, wrapPrepared, type Centre, cursorPass, open, put } from "./polar-core.js";

export interface PolarBarSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}
export interface PolarBarOptions extends BasicOptions {
  readonly categories: readonly string[];
  readonly values?: ArrayLike<number>;
  readonly series?: readonly PolarBarSeries[];
  readonly mode?: "rose" | "radial" | "stacked";
  /** Rose and stacked radius: `area` (default) keeps wedge area proportional to value, `radius` is linear. */
  readonly scale?: "area" | "radius";
  /** Clockwise offset from 12 o'clock, radians. */
  readonly startAngle?: number;
  readonly locale?: string;
}
export interface PolarBarPoint {
  readonly index: number;
  readonly category: number;
  readonly series: number;
  readonly categoryName: string;
  readonly seriesName: string;
  readonly value: number | null;
}
export interface PolarBarState {
  readonly options: PolarBarOptions;
  readonly series: readonly PolarBarSeries[];
  readonly mode: "rose" | "radial" | "stacked";
  readonly max: number;
  readonly start: number;
  readonly values: { format(value: number): string };
  geometry: (Centre & { readonly radius: number }) | null;
}

export function preparePolarBar(options: PolarBarOptions, sink: DiagnosticSink): PolarBarState | null {
  const series = options.series ?? (options.values ? [{ values: options.values }] : []), mode = options.mode ?? "radial", n = options.categories.length;
  let max = 0, bad = 0, first = -1;
  const stack = new Float64Array(n);
  for (let k = 0; k < series.length; k++) {
    const vals = series[k]!.values;
    if (vals.length !== n) return (report(sink, { code: "AX100", severity: "error", field: "values", index: k }, __DEV__ ? "Each polar bar series must have one value per category." : ""), null);
    for (let c = 0; c < n; c++) {
      const v = vals[c];
      if (!finite(v)) { if (!bad++) first = c; continue; }
      if (v < 0) return (report(sink, { code: "AX120", severity: "error", field: "values", index: c }, __DEV__ ? "Polar bar values cannot be negative." : ""), null);
      max = Math.max(max, mode === "stacked" ? (stack[c]! += v) : v);
    }
  }
  if (bad) {
    report(sink, { code: "AX103", severity: "warning", field: "values", index: first, count: bad }, __DEV__ ? "Non-finite polar bar values are listed as No data." : "");
    if (options.strict) return null;
  }
  return { options, series, mode, max, start: finite(options.startAngle) ? options.startAngle : 0, values: numberFormat(options.locale), geometry: null };
}

const valueAt = (s: PolarBarState, k: number, c: number): number | null => {
  const v = s.series[k]!.values[c];
  return finite(v) ? v : null;
};
const radiusOf = (s: PolarBarState, v: number, R: number): number =>
  s.max > 0 ? (s.options.scale === "radius" ? v / s.max : Math.sqrt(v / s.max)) * R : 0;

export function polarBarMarks(
  s: PolarBarState,
  R: number,
  visit: (index: number, inner: number, outer: number, from: number, to: number) => void,
): void {
  const n = s.options.categories.length, m = s.series.length;
  if (!n || !m) return;
  if (s.mode === "radial") {
    const hole = R * 0.25, band = (R - hole) / (n * m);
    for (let i = 0; i < n * m; i++) {
      const v = valueAt(s, i % m, (i / m) | 0);
      if (v !== null) {
        const inner = hole + i * band;
        visit(i, inner + band * 0.1, inner + band * 0.9, 0, s.max > 0 ? (v / s.max) * TURN * 0.75 : 0);
      }
    }
    return;
  }
  for (let c = 0; c < n; c++) {
    const from = (c * TURN) / n, to = c + 1 === n ? TURN : ((c + 1) * TURN) / n;
    let below = 0;
    for (let k = 0; k < m; k++) {
      const v = valueAt(s, k, c);
      if (v === null) continue;
      if (s.mode === "stacked") {
        visit(c * m + k, radiusOf(s, below, R), radiusOf(s, (below += v), R), from, to);
      } else {
        visit(c * m + k, 0, radiusOf(s, v, R), from + ((to - from) * k) / m, k + 1 === m ? to : from + ((to - from) * (k + 1)) / m);
      }
    }
  }
}

function pointOf(s: PolarBarState, index: number): PolarBarPoint {
  const m = s.series.length, category = (index / m) | 0, series = index % m;
  return { index, category, series, categoryName: s.options.categories[category]!, seriesName: nameOf(s.series[series]!.name, series), value: valueAt(s, series, category) };
}
const text = (s: PolarBarState, p: PolarBarPoint): string =>
  `${s.series.length > 1 ? `${p.seriesName}, ` : ""}${p.categoryName}: ${p.value === null ? "No data" : s.values.format(p.value)}`;

export function polarBarRender(s: PolarBarState, env: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  cursorPass(polarBarDraw, s, env, svg, dirty);
}

function polarBarDraw(s: PolarBarState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  s.geometry = null;
  if (!open(svg, width, height)) return;
  const n = s.options.categories.length, m = s.series.length, radial = s.mode === "radial";
  // Ring labels grow outward from R + 12 (see below), so the longest needs its width beside the dial, as on
  // radar: on a square chart the old 24px margin cut "East" to "E…". Radial-mode labels sit inside the dial.
  const c = { x: width / 2, y: height / 2 },
    R = ringRadius(c, radial ? [] : s.options.categories, 24);
  if (!(R > 0)) return;
  s.geometry = { ...c, radius: R };
  for (let ring = 1; ring <= 4; ring++)
    put("circle", { cx: c.x, cy: c.y, r: (R * ring) / 4, class: "axylo-grid", fill: "none", stroke: GRID_INK });
  polarBarMarks(s, R, (i, inner, outer, from, to) => {
    if (outer > inner && to > from) {
      const k = i % m;
      put("path", {
        d: sectorPath(c, inner, outer, s.start + from, s.start + to), class: "axylo-slice axylo-arc",
        "data-index": i, "data-series": k, fill: s.series[k]!.color ?? color(!radial && m === 1 ? (i / m) | 0 : k), "fill-rule": "evenodd",
      });
    }
  });
  if (!n || (radial && !m)) return;
  // Radial labels share one column, a category band (0.75R / n) apart: twelve months on a 320×240 tile set
  // 12px text 6px apart. Every step-th category keeps its label so each keeps a 14px box, as ring labels do.
  for (let cat = 0, step = radial ? Math.ceil((14 * n) / (R * 0.75)) : 1; cat < n; cat += step) {
    // Ring labels grow away from the dial, as radar's do: start-anchored on the right, end-anchored on the left,
    // centred only on the vertical axis. A centred label at 3 o'clock spilled half its width back over the bars;
    // a 14px box anchored at R + 12 clears the rim at any angle. Radial-mode labels end at the centre. The dial
    // keeps every label at least 12px inside the canvas, so no clamp is needed.
    const [x, y] = radial
      ? [c.x - 4, c.y - (R * 0.25 + ((cat * m + m / 2) * (R * 0.75)) / (n * m))]
      : polarPoint(c, R + 12, s.start + ((cat + 0.5) * TURN) / n);
    ringLabel(c, x, y, s.options.categories[cat]!, width);
  }
}

export function polarBarSummary(s: PolarBarState): string {
  const n = s.options.categories.length, m = s.series.length, parts: string[] = [];
  for (let i = 0; i < n * m; i++) parts.push(text(s, pointOf(s, i)));
  return `${s.options.label ?? (s.mode === "rose" ? "Rose chart" : "Polar bar chart")}: ${n} categories, ${m} series.${parts.length ? " " + parts.join(". ") + "." : ""}`;
}
export const polarBarRead = (s: PolarBarState, index: number): KeyboardReading<PolarBarPoint> | null =>
  readOf(s.options.categories.length * s.series.length, index, s, pointOf, text);
export const polarBarNavigate = (s: PolarBarState, index: number, key: NavigationKey): number =>
  navigateIndex(s.options.categories.length * s.series.length, index, key);
export function polarBarTable(s: PolarBarState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Category", ...s.series.map((x, k) => nameOf(x.name, k))], s.options.categories.length, page, size, (c) => [
    s.options.categories[c]!,
    ...s.series.map((_, k) => {
      const v = valueAt(s, k, c);
      return v === null ? (format ? "" : "No data") : format ? format(v) : s.values.format(v);
    }),
  ]);
}
export function polarBarLookup(s: PolarBarState): LookupIndex {
  const g = s.geometry;
  if (!g) return { hit: noHit };
  const marks: number[] = [];
  polarBarMarks(s, g.radius, (i, inner, outer, from, to) => {
    if (outer > inner && to > from) marks.push(i, inner, outer, from, to);
  });
  const packed = Float64Array.from(marks);
  return {
    hit(x, y) {
      const [r, a] = toPolar(g, x, y, s.start);
      for (let at = 0; at < packed.length; at += 5)
        if (r >= packed[at + 1]! - 1 && r <= packed[at + 2]! + 1 && angleWithin(a, packed[at + 3]!, packed[at + 4]!))
          return { index: packed[at]!, distance: 0 };
      return null;
    },
  };
}

export const polarBarDriver: TableDriver<PolarBarOptions, PolarBarState, PolarBarPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  seriesIndex: (s, index) => index % s.series.length,
  kind: "polarBar",
  defaultLookupMode: "nearest",
  prepare: (options, sink) => wrapPrepared(preparePolarBar(options, sink)),
  measureAndRender: polarBarRender,
  summary: polarBarSummary,
  readPoint: polarBarRead,
  navigate: polarBarNavigate,
  table: polarBarTable,
  createLookup: polarBarLookup,
  geometry: circleGeom,
  focusCoords(s, index) {
    const g = s.geometry;
    if (!g || !inRange(index, s.options.categories.length * s.series.length)) return null;
    let out: FocusCoords | null = null;
    polarBarMarks(s, g.radius, (i, inner, outer, from, to) => {
      if (i === index && outer > inner && to > from) out = polarFocus(g, (inner + outer) / 2, s.start + (from + to) / 2, 5);
    });
    return out;
  },
  keyOf: (s, index) => (inRange(index, s.options.categories.length * s.series.length) ? s.options.categories[(index / s.series.length) | 0]! : null),
  resolveKey(s, key, seriesIndex) {
    const m = s.series.length, cat = resolveLabel(s.options.categories, key);
    return m && cat >= 0 ? cat * m + clampSeries(m, seriesIndex) : -1;
  },
};

export type PolarBarHost = ShellHost<PolarBarOptions, PolarBarPoint>;
type PolarBarFeature = AnyFeature<PolarBarHost>;

export function polarBar<const Features extends readonly PolarBarFeature[]>(
  element: HTMLElement,
  options: PolarBarOptions,
  extra: Omit<MountOptions<PolarBarOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<PolarBarOptions, PolarBarPoint, CapabilitiesOf<Features>>;
export function polarBar<const Features extends readonly PolarBarFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: PolarBarOptions,
  extra?: Omit<MountOptions<PolarBarOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<PolarBarOptions, PolarBarPoint>;
export function polarBar(
  element: HTMLElement,
  options: PolarBarOptions,
  extra?: Omit<MountOptions<PolarBarOptions, readonly PolarBarFeature[] | undefined>, "options">,
): ShellChart<PolarBarOptions, PolarBarPoint> {
  return mount(element, polarBarDriver, { ...extra, options });
}

/** Nightingale rose preset: equal angular slots, area-proportional radius unless `scale: 'radius'`. */
export function rose<const Features extends readonly PolarBarFeature[]>(
  element: HTMLElement,
  options: PolarBarOptions,
  extra: Omit<MountOptions<PolarBarOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<PolarBarOptions, PolarBarPoint, CapabilitiesOf<Features>>;
export function rose<const Features extends readonly PolarBarFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: PolarBarOptions,
  extra?: Omit<MountOptions<PolarBarOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<PolarBarOptions, PolarBarPoint>;
export function rose(
  element: HTMLElement,
  options: PolarBarOptions,
  extra?: Omit<MountOptions<PolarBarOptions, readonly PolarBarFeature[] | undefined>, "options">,
): ShellChart<PolarBarOptions, PolarBarPoint> {
  const chart = mount(element, polarBarDriver, { ...extra, options: { mode: "rose", ...options } });
  if (__DEV__) explainPreset(chart, "rose", { mode: "rose" });
  return chart;
}
