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
import { color, nameOf, navigateIndex, pageOf, report, svgChild } from "./basic-core.js";
import { numberText, validDomains, type CartesianOptions } from "./basic-cartesian.js";
import { domainOf, project, type Domain } from "./cartesian-core.js";
import { categoryFrame, nearestLookup, reportGaps, round, slotDomain, type ExtensionState } from "./extension-core.js";

export interface SlopeSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}
interface SlopeData {
  readonly columns: readonly string[];
  readonly series: readonly SlopeSeries[];
}
export type SlopeOptions = CartesianOptions & (SlopeData | { readonly data: SlopeData });
export interface SlopePoint {
  readonly seriesIndex: number;
  readonly columnIndex: number;
  readonly series: string;
  readonly column: string;
  readonly value: number | null;
}
interface SlopeState extends ExtensionState {
  readonly options: SlopeOptions;
  readonly data: SlopeData;
  readonly valueDomain: Domain;
  /** Last column minus first column per series; NaN when either endpoint is missing. */
  readonly change: Float64Array;
}

const DASHES = ["", "6 3", "2 2", "6 2 2 2"] as const;
const valueText = (v: number): string => (Number.isFinite(v) ? numberText(v) : "No data");
const pointOf = (s: SlopeState, index: number): SlopePoint => {
  const m = s.data.columns.length,
    seriesIndex = Math.floor(index / m),
    columnIndex = index - seriesIndex * m,
    v = s.data.series[seriesIndex]!.values[columnIndex]!;
  return {
    seriesIndex,
    columnIndex,
    series: nameOf(s.data.series[seriesIndex]!.name, seriesIndex),
    column: s.data.columns[columnIndex]!,
    value: Number.isFinite(v) ? v : null,
  };
};

export const slopeDriver: TableDriver<SlopeOptions, SlopeState, SlopePoint> = {
  cssTheme: true,
  kind: "slope",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options;
    const m = data.columns.length;
    if (m < 2) {
      report(sink, { code: "AX100", severity: "error", field: "columns" }, __DEV__ ? "A slope chart needs at least two columns." : "");
      return { ok: false };
    }
    let low = Infinity,
      high = -Infinity;
    const change = new Float64Array(data.series.length);
    for (let k = 0; k < data.series.length; k++) {
      const values = data.series[k]!.values;
      if (values.length !== m) {
        report(
          sink,
          { code: "AX100", severity: "error", field: "values" },
          __DEV__ ? `Series ${k + 1} has ${values.length} values; there are ${m} columns.` : "",
        );
        return { ok: false };
      }
      reportGaps(sink, "values", values);
      for (let i = 0; i < m; i++) {
        const v = values[i]!;
        if (!Number.isFinite(v)) continue;
        low = Math.min(low, v);
        high = Math.max(high, v);
      }
      // Change is named first column → last column; a missing endpoint means no change, not a nearer value's.
      const a = values[0]!,
        b = values[m - 1]!;
      change[k] = Number.isFinite(a) && Number.isFinite(b) ? b - a : NaN;
    }
    const count = data.series.length * m;
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        data,
        change,
        valueDomain: options.yDomain ?? (low <= high ? domainOf(low, high) : [0, 1]),
        plot: null,
        cx: new Float64Array(count).fill(NaN),
        cy: new Float64Array(count).fill(NaN),
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    s.cx.fill(NaN);
    s.cy.fill(NaN);
    const { columns, series } = s.data;
    const m = columns.length;
    const columnDomain = slotDomain(m);
    const group = categoryFrame(s, svg, env, s.options, columns, columnDomain, s.valueDomain, false);
    const plot = s.plot;
    if (!group || !plot) return;
    const [lo, hi] = s.valueDomain;
    const px = (i: number): number => round(project(i, columnDomain, plot.left, plot.width));
    const py = (v: number): number => round(project(Math.min(hi, Math.max(lo, v)), s.valueDomain, plot.top + plot.height, -plot.height));
    let guides = "";
    for (let i = 0; i < m; i++) guides += `M${px(i)},${plot.top}v${plot.height}`;
    svgChild(group, "path", { class: "axylo-guide", d: guides, fill: "none", stroke: "currentColor", "stroke-opacity": 0.25 });
    // Direct labels only attach to a visible final-column mark when horizontal room and vertical spacing allow.
    const labelled: number[] = [];
    const right = px(m - 1);
    const availRight = env.width - (right + 8) - 4;
    series.forEach((one, k) => {
      const g = svgChild(group, "g", { class: "axylo-series" });
      const paint = one.color ?? color(k);
      let d = "",
        pen = false;
      for (let i = 0; i < m; i++) {
        const at = k * m + i,
          v = one.values[i]!;
        if (!Number.isFinite(v)) {
          pen = false;
          continue;
        }
        const x = px(i),
          y = py(v);
        s.cx[at] = x;
        s.cy[at] = y;
        d += `${pen ? "L" : "M"}${x},${y}`;
        pen = true;
      }
      if (d) {
        const dash = DASHES[k % DASHES.length]!;
        const attrs: Record<string, string | number> = { class: "axylo-line", d, fill: "none", stroke: paint, "stroke-width": 2 };
        if (dash) attrs["stroke-dasharray"] = dash;
        svgChild(g, "path", attrs);
      }
      for (let i = 0; i < m; i++)
        if (Number.isFinite(one.values[i])) svgChild(g, "circle", { class: "axylo-point", cx: s.cx[k * m + i]!, cy: s.cy[k * m + i]!, r: 4, fill: paint });
      const endVal = one.values[m - 1]!;
      const endY = s.cy[k * m + (m - 1)]!;
      const label = nameOf(one.name, k);
      if (Number.isFinite(endVal) && Number.isFinite(endY) && availRight >= label.length * 6.5 && labelled.every((y) => Math.abs(y - endY) >= 14)) {
        labelled.push(endY);
        svgChild(g, "text", { class: "axylo-label", x: right + 8, y: endY, "dominant-baseline": "central" }).textContent = label;
      }
    });
  },
  summary(s) {
    let up = -1,
      down = -1;
    for (let k = 0; k < s.change.length; k++) {
      const c = s.change[k]!;
      if (c > 0 && (up < 0 || c > s.change[up]!)) up = k;
      if (c < 0 && (down < 0 || c < s.change[down]!)) down = k;
    }
    const name = (k: number): string => nameOf(s.data.series[k]!.name, k);
    const cols = s.data.columns;
    return (
      `${s.options.label ?? "Slope chart"}: ${s.data.series.length} series from ${cols[0]} to ${cols[cols.length - 1]}. ` +
      `Largest increase: ${up < 0 ? "none" : `${name(up)} +${numberText(s.change[up]!)}`}. ` +
      `Largest decrease: ${down < 0 ? "none" : `${name(down)} ${numberText(s.change[down]!)}`}.`
    );
  },
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.cx.length) return null;
    const point = pointOf(s, index);
    return { index, point, text: `${point.series}, ${point.column}: ${valueText(point.value ?? NaN)}` };
  },
  navigate(s, index, key) {
    const m = s.data.columns.length,
      count = s.cx.length;
    if (index < 0) return navigateIndex(count, index, key);
    const k = Math.floor(index / m),
      i = index - k * m;
    if (key === "ArrowUp") return k > 0 ? index - m : index;
    if (key === "ArrowDown") return k < s.data.series.length - 1 ? index + m : index;
    return k * m + navigateIndex(m, i, key);
  },
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Series", ...s.data.columns, "Change"], s.data.series.length, page, size, (k) => {
      const one = s.data.series[k]!;
      const text = raw ?? valueText;
      const cells = [nameOf(one.name, k)];
      for (let i = 0; i < s.data.columns.length; i++) cells.push(text(one.values[i]!));
      const c = s.change[k]!;
      cells.push(raw ? raw(c) : Number.isFinite(c) ? (c > 0 ? "+" : "") + numberText(c) : "No data");
      return cells;
    }),
  createLookup: (s) => nearestLookup(s),
};

export type SlopeHost = ShellHost<SlopeOptions, SlopePoint>;
type SlopeFeature = AnyFeature<SlopeHost>;

export function slope<const Features extends readonly SlopeFeature[]>(
  element: HTMLElement,
  options: SlopeOptions,
  extra: Omit<MountOptions<SlopeOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<SlopeOptions, SlopePoint, CapabilitiesOf<Features>>;
export function slope<const Features extends readonly SlopeFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: SlopeOptions,
  extra?: Omit<MountOptions<SlopeOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<SlopeOptions, SlopePoint>;
export function slope(
  element: HTMLElement,
  options: SlopeOptions,
  extra?: Omit<MountOptions<SlopeOptions, readonly SlopeFeature[] | undefined>, "options">,
): ShellChart<SlopeOptions, SlopePoint> {
  return mount(element, slopeDriver, { ...extra, options });
}
