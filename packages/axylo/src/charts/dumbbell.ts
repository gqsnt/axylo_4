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
import { navigateIndex, pageOf, report, svgChild, SERIES_PAINT } from "./basic-core.js";
import { numberText, validDomains, type CartesianOptions } from "./basic-cartesian.js";
import { domainOf, project, type Domain } from "./cartesian-core.js";
import { boxLookup, categoryFrame, reportGaps, round, setBox, slotDomain, type ExtensionState } from "./extension-core.js";

interface DumbbellData {
  readonly categories: readonly string[];
  readonly start: ArrayLike<number>;
  readonly end: ArrayLike<number>;
}
interface DumbbellSettings extends CartesianOptions {
  readonly startLabel?: string;
  readonly endLabel?: string;
  readonly orientation?: "horizontal" | "vertical";
}
export type DumbbellOptions = DumbbellSettings & (DumbbellData | { readonly data: DumbbellData });
export interface DumbbellPoint {
  readonly index: number;
  readonly category: string;
  readonly start: number | null;
  readonly end: number | null;
  /** end − start; null when either side is missing. */
  readonly change: number | null;
}
interface DumbbellState extends ExtensionState {
  readonly options: DumbbellOptions;
  readonly data: DumbbellData;
  readonly valueDomain: Domain;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly bounds: Float64Array;
}

const finite = (v: number): number | null => (Number.isFinite(v) ? v : null);
const pointOf = (s: DumbbellState, index: number): DumbbellPoint => {
  const start = finite(s.data.start[index]!),
    end = finite(s.data.end[index]!);
  return { index, category: s.data.categories[index]!, start, end, change: start === null || end === null ? null : end - start };
};
const signed = (v: number | null): string => (v === null ? "No data" : (v > 0 ? "+" : "") + numberText(v));
const valueText = (v: number | null): string => (v === null ? "No data" : numberText(v));

export const dumbbellDriver: TableDriver<DumbbellOptions, DumbbellState, DumbbellPoint> = {
  cssTheme: true,
  kind: "dumbbell",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options;
    const n = data.categories.length;
    if (data.start.length !== n || data.end.length !== n) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "start" },
        __DEV__ ? `categories has ${n} entries, start ${data.start.length} and end ${data.end.length}.` : "",
      );
      return { ok: false };
    }
    reportGaps(sink, "start", data.start);
    reportGaps(sink, "end", data.end);
    let low = Infinity,
      high = -Infinity;
    for (const column of [data.start, data.end])
      for (let i = 0; i < n; i++) {
        const v = column[i]!;
        if (Number.isFinite(v)) {
          low = Math.min(low, v);
          high = Math.max(high, v);
        }
      }
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        data,
        startLabel: options.startLabel ?? "Start",
        endLabel: options.endLabel ?? "End",
        valueDomain: options.yDomain ?? (low <= high ? domainOf(low, high) : [0, 1]),
        plot: null,
        cx: new Float64Array(n).fill(NaN),
        cy: new Float64Array(n).fill(NaN),
        bounds: new Float64Array(n * 4).fill(NaN),
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const n = s.data.categories.length;
    s.cx.fill(NaN);
    s.cy.fill(NaN);
    s.bounds.fill(NaN);
    const horizontal = s.options.orientation !== "vertical";
    const categoryDomain = slotDomain(n);
    const group = categoryFrame(s, svg, env, s.options, s.data.categories, categoryDomain, s.valueDomain, horizontal);
    const plot = s.plot;
    if (!group || !plot) return;
    const along = horizontal ? plot.height : plot.width;
    const catStart = horizontal ? plot.top : plot.left;
    const valStart = horizontal ? plot.left : plot.top + plot.height;
    const valSpan = horizontal ? plot.width : -plot.height;
    const [lo, hi] = s.valueDomain;
    const vp = (v: number): number => project(Math.min(hi, Math.max(lo, v)), s.valueDomain, valStart, valSpan);
    const xy = (c: number, v: number): readonly [number, number] => (horizontal ? [round(vp(v)), round(c)] : [round(c), round(vp(v))]);
    const stems = svgChild(group, "g", { class: "axylo-series" });
    const starts = svgChild(group, "g", { class: "axylo-series" });
    const ends = svgChild(group, "g", { class: "axylo-series" });
    let d = "";
    for (let i = 0; i < n; i++) {
      const c = project(i, categoryDomain, catStart, along);
      const p = pointOf(s, i);
      const a = p.start === null ? null : xy(c, p.start),
        b = p.end === null ? null : xy(c, p.end);
      if (!a && !b) continue;
      const mid = a && b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : (a ?? b)!;
      s.cx[i] = mid[0]!;
      s.cy[i] = mid[1]!;
      if (a && b) {
        setBox(s.bounds, i, Math.min(a[0], b[0]) - 5, Math.min(a[1], b[1]) - 5, Math.max(a[0], b[0]) + 5, Math.max(a[1], b[1]) + 5);
        d += `M${a[0]},${a[1]}L${b[0]},${b[1]}`;
      } else {
        const pt = (a ?? b)!;
        setBox(s.bounds, i, pt[0] - 5, pt[1] - 5, pt[0] + 5, pt[1] + 5);
      }
      if (a) svgChild(starts, "circle", { class: "axylo-point", cx: a[0], cy: a[1], r: 5, fill: SERIES_PAINT[0] });
      // The end marker is a ring so the two ends differ in shape as well as colour.
      if (b) svgChild(ends, "circle", { class: "axylo-point", cx: b[0], cy: b[1], r: 5, fill: SERIES_PAINT[1], stroke: "currentColor", "stroke-width": 1 });
    }
    if (d) svgChild(stems, "path", { class: "axylo-stem", d, fill: "none", stroke: "currentColor", "stroke-opacity": 0.5, "stroke-width": 2 });
  },
  summary(s) {
    let up = 0,
      down = 0;
    for (let i = 0; i < s.data.categories.length; i++) {
      const c = pointOf(s, i).change;
      if (c !== null && c > 0) up++;
      if (c !== null && c < 0) down++;
    }
    return `${s.options.label ?? "Dumbbell chart"}: ${s.data.categories.length} categories from ${s.startLabel} to ${s.endLabel}; ${up} increased, ${down} decreased.`;
  },
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.data.categories.length) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${point.category}: ${s.startLabel} ${valueText(point.start)}, ${s.endLabel} ${valueText(point.end)}, change ${signed(point.change)}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.data.categories.length, index, key),
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Category", s.startLabel, s.endLabel, "Change"], s.data.categories.length, page, size, (i) => {
      const p = pointOf(s, i);
      return raw
        ? [p.category, raw(p.start ?? NaN), raw(p.end ?? NaN), raw(p.change ?? NaN)]
        : [p.category, valueText(p.start), valueText(p.end), signed(p.change)];
    }),
  createLookup: (s) => boxLookup(s, 8),
};

export type DumbbellHost = ShellHost<DumbbellOptions, DumbbellPoint>;
type DumbbellFeature = AnyFeature<DumbbellHost>;

export function dumbbell<const Features extends readonly DumbbellFeature[]>(
  element: HTMLElement,
  options: DumbbellOptions,
  extra: Omit<MountOptions<DumbbellOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<DumbbellOptions, DumbbellPoint, CapabilitiesOf<Features>>;
export function dumbbell<const Features extends readonly DumbbellFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: DumbbellOptions,
  extra?: Omit<MountOptions<DumbbellOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<DumbbellOptions, DumbbellPoint>;
export function dumbbell(
  element: HTMLElement,
  options: DumbbellOptions,
  extra?: Omit<MountOptions<DumbbellOptions, readonly DumbbellFeature[] | undefined>, "options">,
): ShellChart<DumbbellOptions, DumbbellPoint> {
  return mount(element, dumbbellDriver, { ...extra, options });
}
