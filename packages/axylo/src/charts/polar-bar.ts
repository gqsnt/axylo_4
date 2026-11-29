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
import { TURN, angleWithin, finite, numberFormat, polarPoint, sectorPath, toPolar, type Centre } from "./polar-core.js";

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
  const series = options.series ?? (options.values ? [{ values: options.values }] : []);
  const mode = options.mode ?? "radial";
  const n = options.categories.length;
  let max = 0,
    bad = 0,
    first = -1;
  const stack = new Float64Array(n);
  for (let k = 0; k < series.length; k++) {
    if (series[k]!.values.length !== n) {
      report(sink, { code: "AX100", severity: "error", field: "values", index: k }, __DEV__ ? "Each polar bar series must have one value per category." : "");
      return null;
    }
    for (let c = 0; c < n; c++) {
      const v = series[k]!.values[c];
      if (!finite(v)) {
        if (!bad) first = c;
        bad++;
        continue;
      }
      if (v < 0) {
        report(sink, { code: "AX120", severity: "error", field: "values", index: c }, __DEV__ ? "Polar bar values cannot be negative." : "");
        return null;
      }
      stack[c] = stack[c]! + v;
      max = Math.max(max, mode === "stacked" ? stack[c]! : v);
    }
  }
  if (bad) {
    report(sink, { code: "AX103", severity: "warning", field: "values", index: first, count: bad }, __DEV__ ? "Non-finite polar bar values are listed as No data." : "");
    if (options.strict) return null;
  }
  const start = finite(options.startAngle) ? options.startAngle : 0;
  return { options, series, mode, max, start, values: numberFormat(options.locale), geometry: null };
}

const valueAt = (s: PolarBarState, k: number, c: number): number | null => {
  const v = s.series[k]!.values[c];
  return finite(v) ? v : null;
};
const radiusOf = (s: PolarBarState, v: number, R: number): number =>
  s.max > 0 ? (s.options.scale === "radius" ? (v / s.max) * R : Math.sqrt(v / s.max) * R) : 0;

/**
 * Every mark as (index, inner, outer, from, to), angles relative to the start. Rose and stacked slots end
 * exactly on the next slot's start and the last on TURN, so the sweep closes with no float gap.
 */
export function polarBarMarks(
  s: PolarBarState,
  R: number,
  visit: (index: number, inner: number, outer: number, from: number, to: number) => void,
): void {
  const n = s.options.categories.length,
    m = s.series.length;
  if (!n || !m) return;
  if (s.mode === "radial") {
    const hole = R * 0.25,
      band = (R - hole) / (n * m);
    for (let i = 0; i < n * m; i++) {
      const v = valueAt(s, i % m, Math.floor(i / m));
      if (v === null) continue;
      const inner = hole + i * band;
      visit(i, inner + band * 0.1, inner + band * 0.9, 0, s.max > 0 ? (v / s.max) * TURN * 0.75 : 0);
    }
    return;
  }
  for (let c = 0; c < n; c++) {
    const from = (c * TURN) / n,
      to = c + 1 === n ? TURN : ((c + 1) * TURN) / n;
    let below = 0;
    for (let k = 0; k < m; k++) {
      const v = valueAt(s, k, c);
      if (v === null) continue;
      if (s.mode === "stacked") {
        visit(c * m + k, radiusOf(s, below, R), radiusOf(s, below + v, R), from, to);
        below += v;
      } else {
        const a = from + ((to - from) * k) / m,
          b = k + 1 === m ? to : from + ((to - from) * (k + 1)) / m;
        visit(c * m + k, 0, radiusOf(s, v, R), a, b);
      }
    }
  }
}

function pointOf(s: PolarBarState, index: number): PolarBarPoint {
  const m = s.series.length,
    category = Math.floor(index / m),
    series = index % m;
  return {
    index,
    category,
    series,
    categoryName: s.options.categories[category]!,
    seriesName: nameOf(s.series[series]!.name, series),
    value: valueAt(s, series, category),
  };
}
const text = (s: PolarBarState, p: PolarBarPoint): string =>
  `${s.series.length > 1 ? `${p.seriesName}, ` : ""}${p.categoryName}: ${p.value === null ? "No data" : s.values.format(p.value)}`;

export function polarBarRender(s: PolarBarState, { width, height }: RenderEnv, svg: SVGSVGElement, dirty: number): void {
  if (!(dirty & 3) && s.geometry) return;
  clearSvg(svg);
  s.geometry = null;
  if (!(width > 0 && height > 0 && Number.isFinite(width + height))) return;
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  const c = { x: width / 2, y: height / 2 };
  const R = Math.min(c.x, c.y) - 24;
  if (!(R > 0)) return;
  s.geometry = { ...c, radius: R };
  for (let ring = 1; ring <= 4; ring++)
    svgChild(svg, "circle", { cx: c.x, cy: c.y, r: (R * ring) / 4, class: "axylo-grid", fill: "none", stroke: "var(--axylo-grid, var(--axylo-default-grid, #ddd))" });
  const m = s.series.length;
  polarBarMarks(s, R, (i, inner, outer, from, to) => {
    if (!(outer > inner && to > from)) return;
    const k = i % m;
    svgChild(svg, "path", {
      d: sectorPath(c, inner, outer, s.start + from, s.start + to),
      class: "axylo-slice axylo-arc",
      "data-index": i,
      fill: s.series[k]!.color ?? color(s.mode !== "radial" && m === 1 ? Math.floor(i / m) : k),
      "fill-rule": "evenodd",
    });
  });
  const n = s.options.categories.length;
  if (!n || (s.mode === "radial" && !m)) return;
  for (let cat = 0; cat < n; cat++) {
    const [x, y] =
      s.mode === "radial"
        ? [c.x - 4, c.y - (R * 0.25 + ((cat * m + m / 2) * (R * 0.75)) / (n * m))]
        : polarPoint(c, R + 12, s.start + ((cat + 0.5) * TURN) / n);
    svgChild(svg, "text", {
      x,
      y,
      "text-anchor": s.mode === "radial" ? "end" : "middle",
      "dominant-baseline": "middle",
      class: "axylo-axis-label",
    }).textContent = s.options.categories[cat]!;
  }
}

export function polarBarSummary(s: PolarBarState): string {
  const label = s.options.label ?? (s.mode === "rose" ? "Rose chart" : "Polar bar chart");
  const n = s.options.categories.length;
  const parts: string[] = [];
  for (let i = 0; i < n * s.series.length; i++) parts.push(text(s, pointOf(s, i)));
  return `${label}: ${n} categories, ${s.series.length} series.${parts.length ? " " + parts.join(". ") + "." : ""}`;
}
export function polarBarRead(s: PolarBarState, index: number): KeyboardReading<PolarBarPoint> | null {
  if (!Number.isInteger(index) || index < 0 || index >= s.options.categories.length * s.series.length) return null;
  const point = pointOf(s, index);
  return { index, point, text: text(s, point) };
}
export function polarBarNavigate(s: PolarBarState, index: number, key: NavigationKey): number {
  return navigateIndex(s.options.categories.length * s.series.length, index, key);
}
export function polarBarTable(s: PolarBarState, page: number, size: number, format?: NumberText): TablePage {
  return pageOf(["Category", ...s.series.map((x, k) => nameOf(x.name, k))], s.options.categories.length, page, size, (c) => [
    s.options.categories[c]!,
    ...s.series.map((_, k) => {
      const v = valueAt(s, k, c);
      return format ? (v === null ? "" : format(v)) : v === null ? "No data" : s.values.format(v);
    }),
  ]);
}
/** Exact sector test: radius within the drawn ring (1 px tolerance) and angle inside the drawn sweep. */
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
      for (let at = 0; at < packed.length; at += 5) {
        if (r < packed[at + 1]! - 1 || r > packed[at + 2]! + 1) continue;
        if (angleWithin(a, packed[at + 3]!, packed[at + 4]!)) return { index: packed[at]!, distance: 0 };
      }
      return null;
    },
  };
}

export const polarBarDriver: TableDriver<PolarBarOptions, PolarBarState, PolarBarPoint> = {
  cssTheme: true,
  kind: "polarBar",
  prepare(options, sink) {
    const state = preparePolarBar(options, sink);
    return state ? { ok: true, dirty: 31, state } : { ok: false };
  },
  measureAndRender: polarBarRender,
  summary: polarBarSummary,
  readPoint: polarBarRead,
  navigate: polarBarNavigate,
  table: polarBarTable,
  createLookup: polarBarLookup,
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
  return mount(element, polarBarDriver, { ...extra, options: { mode: "rose", ...options } });
}
