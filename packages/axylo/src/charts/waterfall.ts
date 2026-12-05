import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { boxPath, navigateIndex, pageOf, report, SERIES_PAINT } from "./basic-core.js";
import { validDomains, type CartesianOptions } from "./basic-cartesian.js";
import { domainOf, project, type Domain } from "./cartesian-core.js";
import {
  beginMarks,
  boxLookup,
  categoryFrame,
  categoryGeometry,
  denseMarkLimit,
  extensionFocusCoords,
  inRange,
  labelKeyOf,
  nanArray,
  numberText,
  reportGaps,
  resolveLabel,
  round,
  setBox,
  signedText,
  slotDomain,
  type ExtensionState,
} from "./extension-core.js";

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
  readonly dense: boolean;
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
  adoptSvg: true,
  kind: "waterfall",
  defaultLookupMode: "x",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options,
      isSteps = "steps" in data;
    if (!isSteps && (data.values.length !== data.categories.length || (data.kinds && data.kinds.length !== data.categories.length))) {
      report(sink, { code: "AX100", severity: "error", field: "values" }, __DEV__ ? "categories, values and kinds must have the same length." : "");
      return { ok: false };
    }
    const n = isSteps ? data.steps.length : data.categories.length,
      delta = new Float64Array(n),
      start = new Float64Array(n),
      total = new Float64Array(n),
      given = new Float64Array(n),
      labels: string[] = [],
      kinds: WaterfallKind[] = [],
      colors: (string | undefined)[] = [],
      [vlo, vhi] = options.yDomain ?? [-Infinity, Infinity];
    let running = 0,
      low = 0,
      high = 0,
      visible = 0,
      mismatch = -1,
      mismatches = 0;
    for (let i = 0; i < n; i++) {
      const st = isSteps ? data.steps[i]! : null,
        rawKind = isSteps ? st!.kind : data.kinds?.[i],
        kind: WaterfallKind = rawKind === "subtotal" || rawKind === "total" ? rawKind : "delta",
        rawVal = isSteps ? st!.value : data.values[i];
      labels.push(String(isSteps ? st!.label : data.categories[i]!));
      kinds.push(kind);
      colors.push(st?.color);
      let value = rawVal ?? NaN;
      // A step that would overflow the running total is a gap, so later totals stay exact.
      if (kind === "delta" && !Number.isFinite(running + value)) value = NaN;
      given[i] = kind === "delta" ? value : 0;
      if (kind === "delta") {
        start[i] = running;
        delta[i] = value;
        if (Number.isFinite(value)) running += value;
      } else {
        start[i] = 0;
        delta[i] = i ? running - total[i - 1]! : running;
        if (rawVal !== undefined && !(Math.abs(rawVal - running) <= 1e-9)) {
          if (!mismatches++) mismatch = i;
        }
      }
      total[i] = running;
      low = Math.min(low, start[i]!, running);
      high = Math.max(high, start[i]!, running);
      if (
        Number.isFinite(given[i]) &&
        Math.max(start[i]!, running) >= vlo &&
        Math.min(start[i]!, running) <= vhi
      )
        visible++;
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
        valueDomain: options.yDomain ?? domainOf(low, high),
        plot: null,
        cx: nanArray(n),
        cy: nanArray(n),
        bounds: nanArray(n * 4),
        dense: visible > denseMarkLimit,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    const n = s.labels.length,
      horizontal = s.options.orientation === "horizontal",
      categoryDomain = slotDomain(n),
      frame = categoryFrame(
        s,
        env,
        svg,
        dirty,
        s.options,
        s.labels,
        categoryDomain,
        s.valueDomain,
        horizontal,
      );
    if (!frame) return;
    const [group, , along, catStart, vp] = frame,
      [vlo, vhi] = s.valueDomain,
      band = (0.7 * along) / Math.max(1, n),
      layers = beginMarks(group),
      marks = beginMarks(layers.write("g", { class: "axylo-series", "data-series": 0 })),
      paths = s.dense ? new Map<string, string>() : null;
    let connectors = "";
    for (let i = 0; i < n; i++) {
      const c = project(i, categoryDomain, catStart, along),
        v0 = s.start[i]!,
        v1 = s.kinds[i] === "delta" && Number.isFinite(s.delta[i]) ? v0 + s.delta[i]! : s.total[i]!;
      if (i < n - 1) {
        const t = vp(s.total[i]!),
          next = project(i + 1, categoryDomain, catStart, along);
        connectors += horizontal
          ? `M${round(t)},${round(c + band / 2)}V${round(next - band / 2)}`
          : `M${round(c + band / 2)},${round(t)}H${round(next - band / 2)}`;
      }
      if (
        (s.kinds[i] === "delta" && !Number.isFinite(s.delta[i])) ||
        Math.max(v0, v1) < vlo ||
        Math.min(v0, v1) > vhi
      )
        continue;
      const a = vp(v0),
        b = vp(v1),
        lo = Math.min(a, b),
        size = Math.max(Math.abs(b - a), 1),
        mid = (a + b) / 2,
        rx = horizontal ? lo : c - band / 2,
        ry = horizontal ? c - band / 2 : lo,
        rw = horizontal ? size : band,
        rh = horizontal ? band : size;
      s.cx[i] = horizontal ? mid : c;
      s.cy[i] = horizontal ? c : mid;
      setBox(s.bounds, i, rx, ry, rx + rw, ry + rh);
      const fill =
          s.colors[i] ?? SERIES_PAINT[s.kinds[i] !== "delta" ? 2 : s.delta[i]! < 0 ? 1 : 0],
        x = round(rx),
        y = round(ry),
        width = round(rw),
        height = round(rh);
      if (paths) paths.set(fill, (paths.get(fill) ?? "") + boxPath(x, y, width, height));
      else
        marks.write("rect", {
          class: "axylo-bar",
          "data-index": i,
          x,
          y,
          width,
          height,
          fill,
        });
    }
    if (paths)
      for (const [fill, d] of paths)
        marks.write("path", {
          class: "axylo-bar",
          d,
          fill,
          stroke: null,
          "stroke-dasharray": null,
          "stroke-opacity": null,
        });
    if (connectors)
      marks.write("path", {
        class: "axylo-connector",
        d: connectors,
        fill: "none",
        stroke: "currentColor",
        "stroke-dasharray": "3 3",
        "stroke-opacity": 0.6,
      });
    marks.finish();
    layers.finish();
  },
  summary(s) {
    const n = s.labels.length,
      end = n ? s.total[n - 1]! : 0;
    return `${s.options.label ?? "Waterfall chart"}: ${n} steps, starting at 0 and ending at ${numberText(end)}, net change ${numberText(end)}.`;
  },
  readPoint(s, index) {
    if (!inRange(index, s.labels.length)) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${point.label} (${point.kind}): change ${signedText(point.delta ?? NaN)}, total ${numberText(point.total)}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.labels.length, index, key),
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf(["Step", "Kind", "Delta", "Total"], s.labels.length, page, size, (i) => {
      const p = pointOf(s, i);
      return [p.label, p.kind, raw(p.delta ?? NaN), raw(p.total)];
    }),
  createLookup: (s) => boxLookup(s, 8),
  geometry: (s) =>
    categoryGeometry(s.plot, slotDomain(s.labels.length), s.valueDomain, s.options.orientation === "horizontal"),
  focusCoords: extensionFocusCoords,
  keyOf: (s, i) => labelKeyOf(s.labels, i),
  resolveKey: (s, key) => resolveLabel(s.labels, key),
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
