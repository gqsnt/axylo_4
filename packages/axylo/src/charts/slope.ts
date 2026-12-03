import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  RenderEnv,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import { color, nameOf, navigateIndex, pageOf, report, svgChild } from "./basic-core.js";
import { clampIndex, validDomains, type CartesianOptions } from "./basic-cartesian.js";
import { domainOf, fitTick, project, type Domain } from "./cartesian-core.js";
import {
  categoryFrame,
  categoryGeometry,
  denseMarkLimit,
  extensionFocusCoords,
  inRange,
  nanArray,
  nearestLookup,
  numberText,
  pointMarks,
  reportGaps,
  resolveLabel,
  round,
  signedText,
  slotDomain,
  type ExtensionState,
} from "./extension-core.js";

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
  readonly dense: boolean;
}

const DASHES = ["", "6 3", "2 2", "6 2 2 2"] as const;
const pointOf = (s: SlopeState, index: number): SlopePoint => {
  const m = s.data.columns.length,
    seriesIndex = (index / m) | 0,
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

function slopeMarks(parent: Element, paint: string, dash: string, dense: boolean) {
  const group = svgChild(parent, "g", { class: "axylo-series" });
  return { group, paint, dash, series: "", d: "", dots: pointMarks(group, paint, 4, dense) };
}

function finishSlope(marks: ReturnType<typeof slopeMarks>): void {
  const { group, series, d, dash, paint, dots } = marks;
  group.setAttribute("data-series", series);
  if (d) {
    const attrs: Record<string, string | number> = {
      class: "axylo-line",
      d,
      fill: "none",
      stroke: paint,
      "stroke-width": 2,
    };
    if (dash) attrs["stroke-dasharray"] = dash;
    const before = group.children[0];
    const line = svgChild(group, "path", attrs);
    if (before) group.insertBefore(line, before);
  }
  dots.finish();
}

function renderSlope(
  s: SlopeState,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
  separateSeries = false,
): void {
  const { columns, series } = s.data,
    m = columns.length,
    columnDomain = slotDomain(m),
    frame = categoryFrame(
      s,
      env,
      svg,
      dirty,
      s.options,
      columns,
      columnDomain,
      s.valueDomain,
      false,
    );
  if (!frame) return;
  const [group, plot, , , vp] = frame,
    px = (i: number): number => round(project(i, columnDomain, plot.left, plot.width)),
    labelled: number[] = [],
    right = px(m - 1),
    availRight = env.width - right - 12;
  let guides = "";
  for (let i = 0; i < m; i++) guides += `M${px(i)},${plot.top}v${plot.height}`;
  svgChild(group, "path", {
    class: "axylo-guide",
    d: guides,
    fill: "none",
    stroke: "currentColor",
    "stroke-opacity": 0.25,
  });
  const batches =
    s.dense && !separateSeries ? new Map<string, ReturnType<typeof slopeMarks>>() : null;
  const layer = batches ? svgChild(group, "g", {}) : group;
  series.forEach((one, k) => {
    const paint = one.color ?? color(k),
      dash = DASHES[k & 3]!,
      key = (k & 3) + paint;
    let marks = batches?.get(key);
    if (!marks) {
      marks = slopeMarks(layer, paint, dash, s.dense);
      batches?.set(key, marks);
    }
    marks.series += marks.series ? ` ${k}` : String(k);
    let pen = false;
    for (let i = 0; i < m; i++) {
      const at = k * m + i,
        v = one.values[i]!;
      if (!Number.isFinite(v)) {
        pen = false;
        continue;
      }
      const x = px(i),
        y = round(vp(v));
      s.cx[at] = x;
      s.cy[at] = y;
      marks.d += `${pen ? "L" : "M"}${x},${y}`;
      marks.dots.add(at, x, y);
      pen = true;
    }
    if (!batches) finishSlope(marks);
    const endY = s.cy[k * m + m - 1]!;
    if (
      Number.isFinite(endY) &&
      availRight >= 28 &&
      labelled.every((y) => Math.abs(y - endY) >= 14)
    ) {
      labelled.push(endY);
      const label = svgChild(
        batches ? group : marks.group,
        "text",
        {
          class: "axylo-label axylo-text-halo",
          x: right + 8,
          y: endY,
          "dominant-baseline": "central",
        },
        fitTick(nameOf(one.name, k), availRight),
      );
      if (batches) label.setAttribute("data-series", String(k));
    }
  });
  if (batches) for (const marks of batches.values()) finishSlope(marks);
}

export const slopeDriver: TableDriver<SlopeOptions, SlopeState, SlopePoint> = {
  cssTheme: true,
  kind: "slope",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options,
      m = data.columns.length;
    if (m < 2) {
      report(sink, { code: "AX100", severity: "error", field: "columns" }, __DEV__ ? "A slope chart needs at least two columns." : "");
      return { ok: false };
    }
    const ext: [number, number] = [Infinity, -Infinity],
      change = new Float64Array(data.series.length);
    let visible = 0;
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
      visible += m - reportGaps(sink, "values", values, m, ext);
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
        dense: visible > denseMarkLimit,
        valueDomain: options.yDomain ?? (ext[0] <= ext[1] ? domainOf(ext[0], ext[1]) : [0, 1]),
        plot: null,
        cx: nanArray(count),
        cy: nanArray(count),
      },
    };
  },
  measureAndRender: renderSlope,
  summary(s) {
    let up = -1,
      down = -1;
    for (let k = 0; k < s.change.length; k++) {
      const c = s.change[k]!;
      if (c > 0 && (up < 0 || c > s.change[up]!)) up = k;
      if (c < 0 && (down < 0 || c < s.change[down]!)) down = k;
    }
    const name = (k: number): string => nameOf(s.data.series[k]!.name, k),
      cols = s.data.columns;
    return (
      `${s.options.label ?? "Slope chart"}: ${s.data.series.length} series from ${cols[0]} to ${cols[cols.length - 1]}. ` +
      `Largest increase: ${up < 0 ? "none" : `${name(up)} +${numberText(s.change[up]!)}`}. ` +
      `Largest decrease: ${down < 0 ? "none" : `${name(down)} ${numberText(s.change[down]!)}`}.`
    );
  },
  readPoint(s, index) {
    if (!inRange(index, s.cx.length)) return null;
    const point = pointOf(s, index);
    return { index, point, text: `${point.series}, ${point.column}: ${numberText(point.value ?? NaN)}` };
  },
  navigate(s, index, key) {
    const m = s.data.columns.length;
    if (index < 0) return navigateIndex(s.cx.length, index, key);
    const k = (index / m) | 0;
    if (key === "ArrowUp") return k > 0 ? index - m : index;
    if (key === "ArrowDown") return k < s.data.series.length - 1 ? index + m : index;
    return k * m + navigateIndex(m, index - k * m, key);
  },
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Series", ...s.data.columns, "Change"], s.data.series.length, page, size, (k) => {
      const one = s.data.series[k]!,
        text = raw ?? numberText,
        cells = [nameOf(one.name, k)];
      for (let i = 0; i < s.data.columns.length; i++) cells.push(text(one.values[i]!));
      cells.push(raw ? raw(s.change[k]!) : signedText(s.change[k]!));
      return cells;
    }),
  createLookup: (s) => nearestLookup(s),
  geometry: (s) => categoryGeometry(s.plot, slotDomain(s.data.columns.length), s.valueDomain, false),
  focusCoords: extensionFocusCoords,
  keyOf: (s, i) => (inRange(i, s.cx.length) ? s.data.columns[i % s.data.columns.length]! : null),
  resolveKey(s, key, si = 0) {
    const { columns, series } = s.data,
      m = columns.length,
      k = series.length;
    if (typeof key !== "string" || !k) return -1;
    const c = resolveLabel(columns, key);
    if (c >= 0) return clampIndex(k, si) * m + c;
    const r = series.findIndex((one, j) => nameOf(one.name, j) === key);
    return r < 0 ? -1 : r * m;
  },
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
  // These features address a single series element at a time for visibility and emphasis.
  const separateSeries = extra?.features?.some(({ id }) => id === "legend" || id === "tooltip");
  const driver: typeof slopeDriver = separateSeries
    ? {
        ...slopeDriver,
        measureAndRender: (s, env, svg, dirty) => renderSlope(s, env, svg, dirty, true),
      }
    : slopeDriver;
  return mount(element, driver, { ...extra, options });
}
