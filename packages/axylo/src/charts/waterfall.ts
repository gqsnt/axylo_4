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
import { boxPath, navigateIndex, pageOf, report, color } from "./basic-core.js";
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
  | {
      readonly categories: readonly string[];
      readonly values: ArrayLike<number>;
      readonly kinds?: readonly WaterfallKind[];
    };
interface WaterfallSettings extends CartesianOptions {
  readonly orientation?: "vertical" | "horizontal";
}
export type WaterfallOptions = WaterfallSettings &
  (WaterfallData | { readonly data: WaterfallData });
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
  readonly kinds: readonly (WaterfallKind | undefined)[];
  readonly colors: readonly (string | undefined)[];
  readonly delta: Float64Array;
  readonly total: Float64Array;
  readonly valueDomain: Domain;
  readonly bounds: Float64Array;
  readonly dense: boolean;
}

const DOWN_STROKE = 1.5;
// Null clears what a retained node carried when its step changed direction.
const outlinePaint = (outlined: boolean, fill: string) => ({
  "fill-opacity": outlined ? 0.28 : null,
  stroke: outlined ? fill : null,
  "stroke-width": outlined ? DOWN_STROKE : null,
});

const pointOf = (s: WaterfallState, index: number): WaterfallPoint => ({
  index,
  label: s.labels[index]!,
  kind: s.kinds[index] ?? "delta",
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
    if (
      !isSteps &&
      (data.values.length !== data.categories.length ||
        (data.kinds && data.kinds.length !== data.categories.length))
    ) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "values" },
        __DEV__ ? "categories, values and kinds must have the same length." : "",
      );
      return { ok: false };
    }
    const n = isSteps ? data.steps.length : data.categories.length,
      delta = new Float64Array(n),
      total = new Float64Array(n),
      labels = new Array<string>(n),
      kinds: (WaterfallKind | undefined)[] = [],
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
        checkpoint = rawKind === "total" || rawKind === "subtotal",
        raw = isSteps ? st!.value : data.values[i],
        // A bigint from an untyped caller throws in the float sums below; like any other non-number it is a gap.
        rawVal = typeof raw === "bigint" ? NaN : raw;
      // A step with no label (a SQL NULL group is JSON null) is blank in the axis, the reading and the table.
      labels[i] = String((isSteps ? st!.label : data.categories[i]) ?? "");
      if (st?.color !== undefined) colors[i] = st.color;
      const start = checkpoint ? 0 : running;
      if (checkpoint) {
        kinds[i] = rawKind;
        if (rawVal !== undefined && !(Math.abs(rawVal - running) <= 1e-9)) {
          if (!mismatches++) mismatch = i;
        }
      } else {
        const value = rawVal ?? NaN,
          end = running + value;
        // An overflowing step is a gap and leaves the next step's origin intact.
        if (Number.isFinite(end)) {
          running = end;
          delta[i] = value;
        } else delta[i] = NaN;
      }
      total[i] = running;
      low = Math.min(low, running);
      high = Math.max(high, running);
      if (
        Number.isFinite(delta[i]) &&
        Math.max(start, running) >= vlo &&
        Math.min(start, running) <= vhi
      )
        visible++;
    }
    reportGaps(sink, "values", delta);
    if (mismatches)
      report(
        sink,
        {
          code: "AX199",
          severity: options.strict ? "error" : "warning",
          field: "value",
          index: mismatch,
          count: mismatches,
        },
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
      // Solid and outlined batches stay apart so a dense waterfall keeps the decrease cue too.
      paths = s.dense ? [new Map<string, string>(), new Map<string, string>()] : null;
    let connectors = "";
    for (let i = 0; i < n; i++) {
      const c = project(i, categoryDomain, catStart, along),
        v0 = s.kinds[i] ? 0 : (s.total[i - 1] ?? 0),
        v1 = s.total[i]!,
        b = vp(v1);
      if (i < n - 1) {
        const from = round(c + band / 2),
          // vp clamps, so an off-scale total would draw on the plot edge and read as the bound itself. It
          // collapses to zero length (butt caps paint nothing) to keep the entrance's one segment per pair.
          to =
            v1 < vlo || v1 > vhi
              ? from
              : round(project(i + 1, categoryDomain, catStart, along) - band / 2);
        connectors += horizontal ? `M${round(b)},${from}V${to}` : `M${from},${round(b)}H${to}`;
      }
      if (!Number.isFinite(s.delta[i]) || Math.max(v0, v1) < vlo || Math.min(v0, v1) > vhi)
        continue;
      const a = vp(v0),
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
      // Colour alone does not tell a fall from a rise (WCAG 1.4.1): the default blue and orange share a
      // luminance, so they merge in grayscale, and forced colours paint every bar CanvasText. A decrease is
      // therefore drawn as an outline over a light tint. Its value edges stay on the values, so the stroke is
      // centred on the connector and the entrance still grows from the previous total; across the band it is
      // inset by half the stroke, so it looks as wide as a solid bar. Bars too thin for an outline stay solid.
      const down = s.delta[i]! < 0,
        inset = down && band > 3 * DOWN_STROKE && size > 2 * DOWN_STROKE ? DOWN_STROKE / 2 : 0,
        fill = s.colors[i] ?? color(s.kinds[i] ? 2 : down ? 1 : 0),
        x = round(horizontal ? rx : rx + inset),
        y = round(horizontal ? ry + inset : ry),
        width = round(horizontal ? rw : rw - 2 * inset),
        height = round(horizontal ? rh - 2 * inset : rh),
        outlined = inset > 0;
      if (paths) {
        const batch = paths[+outlined]!;
        batch.set(fill, (batch.get(fill) ?? "") + boxPath(x, y, width, height));
      } else
        marks.write("rect", {
          class: "axylo-bar",
          "data-index": i,
          x,
          y,
          width,
          height,
          fill,
          ...outlinePaint(outlined, fill),
        });
    }
    if (paths)
      paths.forEach((batch, outlined) => {
        for (const [fill, d] of batch)
          marks.write("path", {
            class: "axylo-bar",
            d,
            fill,
            "stroke-dasharray": null,
            "stroke-opacity": null,
            ...outlinePaint(outlined > 0, fill),
          });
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
      end = s.total[n - 1] ?? 0;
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
    categoryGeometry(
      s.plot,
      slotDomain(s.labels.length),
      s.valueDomain,
      s.options.orientation === "horizontal",
    ),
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
export function waterfall<
  const Features extends readonly WaterfallFeature[] | undefined = undefined,
>(
  element: HTMLElement,
  options: WaterfallOptions,
  extra?: Omit<
    MountOptions<WaterfallOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<WaterfallOptions, WaterfallPoint>;
export function waterfall(
  element: HTMLElement,
  options: WaterfallOptions,
  extra?: Omit<MountOptions<WaterfallOptions, readonly WaterfallFeature[] | undefined>, "options">,
): ShellChart<WaterfallOptions, WaterfallPoint> {
  return mount(element, waterfallDriver, { ...extra, options });
}
