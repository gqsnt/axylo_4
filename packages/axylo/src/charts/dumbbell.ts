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
import { navigateIndex, pageOf, report, SERIES_PAINT } from "./basic-core.js";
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
  pointMarks,
  reportGaps,
  resolveLabel,
  round,
  setBox,
  signedText,
  slotDomain,
  type ExtensionState,
} from "./extension-core.js";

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
  readonly dense: boolean;
}

const finite = (v: number): number | null => (Number.isFinite(v) ? v : null);
const pointOf = (s: DumbbellState, index: number): DumbbellPoint => {
  const start = finite(s.data.start[index]!),
    end = finite(s.data.end[index]!);
  return { index, category: s.data.categories[index] ?? "", start, end, change: start === null || end === null ? null : end - start };
};

export const dumbbellDriver: TableDriver<DumbbellOptions, DumbbellState, DumbbellPoint> = {
  cssTheme: true,
  adoptSvg: true,
  kind: "dumbbell",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options,
      n = data.categories.length;
    if (data.start.length !== n || data.end.length !== n) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "start" },
        __DEV__ ? `categories has ${n} entries, start ${data.start.length} and end ${data.end.length}.` : "",
      );
      return { ok: false };
    }
    const ext: [number, number] = [Infinity, -Infinity];
    const gaps =
      reportGaps(sink, "start", data.start, n, ext) + reportGaps(sink, "end", data.end, n, ext);
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        data,
        startLabel: options.startLabel ?? "Start",
        endLabel: options.endLabel ?? "End",
        valueDomain: options.yDomain ?? (ext[0] <= ext[1] ? domainOf(ext[0], ext[1]) : [0, 1]),
        plot: null,
        cx: nanArray(n),
        cy: nanArray(n),
        bounds: nanArray(n * 4),
        dense: 2 * n - gaps > denseMarkLimit,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    const n = s.data.categories.length,
      horizontal = s.options.orientation !== "vertical",
      categoryDomain = slotDomain(n),
      frame = categoryFrame(
        s,
        env,
        svg,
        dirty,
        s.options,
        s.data.categories,
        categoryDomain,
        s.valueDomain,
        horizontal,
      );
    if (!frame) return;
    const [group, , along, catStart, vp] = frame,
      layers = beginMarks(group),
      stems = beginMarks(layers.write("g", { class: "axylo-series" })),
      startMarks = beginMarks(layers.write("g", { class: "axylo-series" })),
      endMarks = beginMarks(layers.write("g", { class: "axylo-series" })),
      starts = pointMarks(startMarks, SERIES_PAINT[0], 5, s.dense),
      ends = pointMarks(endMarks, SERIES_PAINT[1], 5, s.dense, "currentColor"),
      // Within one diameter the end dot would bury the start dot, so an unchanged row reads as "end only"; a
      // smaller end dot keeps the start visible as a ring around it without moving either value.
      tightEnds = pointMarks(endMarks, SERIES_PAINT[1], 3, s.dense, "currentColor");
    group.setAttribute("data-series", "0");
    let d = "";
    for (let i = 0; i < n; i++) {
      const a = s.data.start[i]!,
        b = s.data.end[i]!,
        hasStart = Number.isFinite(a),
        hasEnd = Number.isFinite(b);
      if (!hasStart && !hasEnd) continue;
      const c = round(project(i, categoryDomain, catStart, along)),
        p = round(vp(hasStart ? a : b)),
        q = hasStart && hasEnd ? round(vp(b)) : p,
        x0 = horizontal ? p : c,
        y0 = horizontal ? c : p,
        x1 = horizontal ? q : c,
        y1 = horizontal ? c : q;
      s.cx[i] = (x0 + x1) / 2;
      s.cy[i] = (y0 + y1) / 2;
      setBox(
        s.bounds,
        i,
        Math.min(x0, x1) - 5,
        Math.min(y0, y1) - 5,
        Math.max(x0, x1) + 5,
        Math.max(y0, y1) + 5,
      );
      if (hasStart && hasEnd) d += `M${x0},${y0}L${x1},${y1}`;
      if (hasStart) starts.add(i, x0, y0);
      if (hasEnd) (hasStart && Math.abs(q - p) < 10 ? tightEnds : ends).add(i, x1, y1);
    }
    if (d)
      stems.write("path", {
        class: "axylo-stem",
        d,
        fill: "none",
        stroke: "currentColor",
        "stroke-opacity": 0.5,
        "stroke-width": 2,
      });
    starts.finish();
    ends.finish();
    tightEnds.finish();
    stems.finish();
    startMarks.finish();
    endMarks.finish();
    layers.finish();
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
    if (!inRange(index, s.data.categories.length)) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${point.category}: ${s.startLabel} ${numberText(point.start ?? NaN)}, ${s.endLabel} ${numberText(point.end ?? NaN)}, change ${signedText(point.change ?? NaN)}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.data.categories.length, index, key),
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Category", s.startLabel, s.endLabel, "Change"], s.data.categories.length, page, size, (i) => {
      const p = pointOf(s, i),
        t = raw ?? numberText;
      return [p.category, t(p.start ?? NaN), t(p.end ?? NaN), raw ? raw(p.change ?? NaN) : signedText(p.change ?? NaN)];
    }),
  createLookup: (s) => boxLookup(s, 8),
  geometry: (s) =>
    categoryGeometry(s.plot, slotDomain(s.data.categories.length), s.valueDomain, s.options.orientation !== "vertical"),
  focusCoords: extensionFocusCoords,
  keyOf: (s, i) => labelKeyOf(s.data.categories, i),
  resolveKey: (s, key) => resolveLabel(s.data.categories, key),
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
