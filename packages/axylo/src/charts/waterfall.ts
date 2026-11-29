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

export type WaterfallKind = "delta" | "subtotal" | "total";
export interface WaterfallStep {
  readonly label: string;
  readonly value?: number;
  readonly kind?: WaterfallKind;
  readonly color?: string;
}
type WaterfallData =
  | { readonly steps: readonly WaterfallStep[] }
  | { readonly categories: readonly string[]; readonly values: ArrayLike<number>; readonly kinds?: readonly WaterfallKind[] };
interface WaterfallSettings extends CartesianOptions {
  readonly orientation?: "vertical" | "horizontal";
}
export type WaterfallOptions = WaterfallSettings & (WaterfallData | { readonly data: WaterfallData });
export interface WaterfallPoint {
  readonly index: number;
  readonly label: string;
  readonly kind: WaterfallKind;
  /** Change this step adds; for a subtotal or total, the change since the previous bar. */
  readonly delta: number | null;
  /** Running total after this step, always the computed sum (never an explicit checkpoint value). */
  readonly total: number;
}
interface WaterfallState extends ExtensionState {
  readonly options: WaterfallOptions;
  readonly labels: readonly string[];
  readonly kinds: readonly WaterfallKind[];
  readonly colors: readonly (string | undefined)[];
  readonly delta: Float64Array;
  readonly start: Float64Array;
  readonly total: Float64Array;
  readonly valueDomain: Domain;
  readonly bounds: Float64Array;
}

const pointOf = (s: WaterfallState, index: number): WaterfallPoint => ({
  index,
  label: s.labels[index]!,
  kind: s.kinds[index]!,
  delta: Number.isFinite(s.delta[index]) ? s.delta[index]! : null,
  total: s.total[index]!,
});

export const waterfallDriver: TableDriver<WaterfallOptions, WaterfallState, WaterfallPoint> = {
  cssTheme: true,
  kind: "waterfall",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options;
    const isSteps = "steps" in data;
    if (!isSteps && (data.values.length !== data.categories.length || (data.kinds && data.kinds.length !== data.categories.length))) {
      report(sink, { code: "AX100", severity: "error", field: "values" }, __DEV__ ? "categories, values and kinds must have the same length." : "");
      return { ok: false };
    }
    const n = isSteps ? data.steps.length : data.categories.length;
    const delta = new Float64Array(n),
      start = new Float64Array(n),
      total = new Float64Array(n),
      given = new Float64Array(n);
    const labels: string[] = [],
      kinds: WaterfallKind[] = [],
      colors: (string | undefined)[] = [];
    let running = 0,
      low = 0,
      high = 0,
      mismatch = -1,
      mismatches = 0;
    for (let i = 0; i < n; i++) {
      const rawKind = isSteps ? data.steps[i]!.kind : data.kinds?.[i];
      const kind: WaterfallKind = rawKind === "subtotal" || rawKind === "total" ? rawKind : "delta";
      const rawVal = isSteps ? data.steps[i]!.value : data.values[i];
      labels.push(String(isSteps ? data.steps[i]!.label : data.categories[i]!));
      kinds.push(kind);
      colors.push(isSteps ? data.steps[i]!.color : undefined);
      let value = rawVal ?? NaN;
      // A step that would overflow the running total is a gap, so later totals stay exact.
      if (kind === "delta" && !Number.isFinite(running + value)) value = NaN;
      given[i] = kind === "delta" ? value : 0;
      if (kind === "delta") {
        start[i] = running;
        delta[i] = value;
        if (Number.isFinite(value)) running += value;
      } else {
        // A checkpoint keeps the computed total so the chart never hides a gap between the steps and a stated sum.
        start[i] = 0;
        delta[i] = i ? running - total[i - 1]! : running;
        if (rawVal !== undefined && !(Math.abs(rawVal - running) <= 1e-9)) {
          if (mismatch < 0) mismatch = i;
          mismatches++;
        }
      }
      total[i] = running;
      low = Math.min(low, start[i]!, running);
      high = Math.max(high, start[i]!, running);
    }
    reportGaps(sink, "values", given, n);
    if (mismatches)
      report(
        sink,
        { code: "AX199", severity: options.strict ? "error" : "warning", field: "value", index: mismatch, count: mismatches },
        __DEV__
          ? `Step ${mismatch + 1} states a ${kinds[mismatch]} that differs from the running total ${numberText(total[mismatch]!)}; the running total is drawn.`
          : "",
      );
    if (options.strict && mismatches) return { ok: false };
    const valueDomain = options.yDomain ?? domainOf(low, high);
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        labels,
        kinds,
        colors,
        delta,
        start,
        total,
        valueDomain,
        plot: null,
        cx: new Float64Array(n).fill(NaN),
        cy: new Float64Array(n).fill(NaN),
        bounds: new Float64Array(n * 4).fill(NaN),
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const n = s.labels.length;
    s.cx.fill(NaN);
    s.cy.fill(NaN);
    s.bounds.fill(NaN);
    const horizontal = s.options.orientation === "horizontal";
    const categoryDomain = slotDomain(n);
    const group = categoryFrame(s, svg, env, s.options, s.labels, categoryDomain, s.valueDomain, horizontal);
    const plot = s.plot;
    if (!group || !plot) return;
    const along = horizontal ? plot.height : plot.width;
    const catStart = horizontal ? plot.top : plot.left;
    const valStart = horizontal ? plot.left : plot.top + plot.height;
    const valSpan = horizontal ? plot.width : -plot.height;
    const [vlo, vhi] = s.valueDomain;
    const vp = (v: number): number => project(Math.min(vhi, Math.max(vlo, v)), s.valueDomain, valStart, valSpan);
    const band = (0.7 * along) / Math.max(1, n);
    const series = svgChild(group, "g", { class: "axylo-series" });
    let connectors = "";
    for (let i = 0; i < n; i++) {
      const c = project(i, categoryDomain, catStart, along);
      const v0 = s.start[i]!,
        v1 = s.kinds[i] === "delta" && Number.isFinite(s.delta[i]) ? v0 + s.delta[i]! : s.total[i]!;
      if (i < n - 1) {
        const t = vp(s.total[i]!),
          next = project(i + 1, categoryDomain, catStart, along);
        connectors += horizontal
          ? `M${round(t)},${round(c + band / 2)}V${round(next - band / 2)}`
          : `M${round(c + band / 2)},${round(t)}H${round(next - band / 2)}`;
      }
      if (s.kinds[i] === "delta" && !Number.isFinite(s.delta[i])) continue;
      // Exclude bars completely outside an explicit yDomain from hit-testing and drawing.
      if (Math.max(v0, v1) < vlo || Math.min(v0, v1) > vhi) continue;
      const a = vp(v0),
        b = vp(v1);
      const lo = Math.min(a, b),
        size = Math.max(Math.abs(b - a), 1);
      s.cx[i] = horizontal ? (a + b) / 2 : c;
      s.cy[i] = horizontal ? c : (a + b) / 2;
      const rx = horizontal ? lo : c - band / 2,
        ry = horizontal ? c - band / 2 : lo,
        rw = horizontal ? size : band,
        rh = horizontal ? band : size;
      setBox(s.bounds, i, rx, ry, rx + rw, ry + rh);
      const fill =
        s.colors[i] ??
        SERIES_PAINT[s.kinds[i] !== "delta" ? 2 : s.delta[i]! < 0 ? 1 : 0];
      svgChild(series, "rect", { class: "axylo-bar", x: round(rx), y: round(ry), width: round(rw), height: round(rh), fill });
    }
    if (connectors)
      svgChild(group, "path", {
        class: "axylo-connector",
        d: connectors,
        fill: "none",
        stroke: "currentColor",
        "stroke-dasharray": "3 3",
        "stroke-opacity": 0.6,
      });
  },
  summary(s) {
    const n = s.labels.length;
    const end = n ? s.total[n - 1]! : 0;
    return `${s.options.label ?? "Waterfall chart"}: ${n} steps, starting at 0 and ending at ${numberText(end)}, net change ${numberText(end)}.`;
  },
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.labels.length) return null;
    const point = pointOf(s, index);
    const change = point.delta === null ? "No data" : (point.delta > 0 ? "+" : "") + numberText(point.delta);
    return { index, point, text: `${point.label} (${point.kind}): change ${change}, total ${numberText(point.total)}` };
  },
  navigate: (s, index, key) => navigateIndex(s.labels.length, index, key),
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Step", "Kind", "Delta", "Total"], s.labels.length, page, size, (i) => {
      const p = pointOf(s, i);
      const text = raw ?? numberText;
      return [p.label, p.kind, p.delta === null ? (raw ? raw(NaN) : "No data") : text(p.delta), text(p.total)];
    }),
  createLookup: (s) => boxLookup(s, 8),
};

export type WaterfallHost = ShellHost<WaterfallOptions, WaterfallPoint>;
type WaterfallFeature = AnyFeature<WaterfallHost>;

export function waterfall<const Features extends readonly WaterfallFeature[]>(
  element: HTMLElement,
  options: WaterfallOptions,
  extra: Omit<MountOptions<WaterfallOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<WaterfallOptions, WaterfallPoint, CapabilitiesOf<Features>>;
export function waterfall<const Features extends readonly WaterfallFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: WaterfallOptions,
  extra?: Omit<MountOptions<WaterfallOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<WaterfallOptions, WaterfallPoint>;
export function waterfall(
  element: HTMLElement,
  options: WaterfallOptions,
  extra?: Omit<MountOptions<WaterfallOptions, readonly WaterfallFeature[] | undefined>, "options">,
): ShellChart<WaterfallOptions, WaterfallPoint> {
  return mount(element, waterfallDriver, { ...extra, options });
}
