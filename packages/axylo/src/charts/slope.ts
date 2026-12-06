import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  RenderEnv,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { setAttr, type NumberText, type TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { color, nameOf, navigateIndex, pageOf, report } from "./basic-core.js";
import { clampIndex, validDomains, type CartesianOptions } from "./basic-cartesian.js";
import { domainOf, fitTick, project, type Domain } from "./cartesian-core.js";
import {
  beginMarks,
  categoryFrame,
  categoryGeometry,
  connectedPoints,
  denseMarkLimit,
  extensionFocusCoords,
  inRange,
  nanArray,
  nearestLookup,
  numberText,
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
    column: s.data.columns[columnIndex] ?? "",
    value: Number.isFinite(v) ? v : null,
  };
};

function slopeMarks(layer: ReturnType<typeof beginMarks>, paint: string, dash: string, dense: boolean) {
  const group = layer.write("g", { class: "axylo-series" });
  const writer = beginMarks(group);
  const dots = connectedPoints(writer, paint, 4, dense, "axylo-line", dash);
  return {
    writer,
    series: "",
    d: "",
    add: dots.add,
    finishLine() {
      if (group.getAttribute("data-series") !== this.series) group.removeAttribute("display");
      setAttr(group, "data-series", this.series);
      dots.finish(this.d);
    },
  };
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
    layers = beginMarks(group),
    px = (i: number): number => round(project(i, columnDomain, plot.left, plot.width)),
    right = px(m - 1),
    availRight = env.width - right - 12,
    // Sparse by series index: a series has a name label only if it has an entry here.
    labelY: number[] = [],
    want: number[] = [],
    order: number[] = [];
  // The names at the right end are the only key to which line is which, so crowded endpoints spread their
  // names apart (keeping their order, centred on the crowd) instead of dropping all but the first.
  if (availRight >= 28) {
    series.forEach((one, k) => {
      const v = one.values[m - 1]!;
      if (Number.isFinite(v)) (order.push(k), (want[k] = vp(v)));
    });
    order.sort((a, b) => want[a]! - want[b]!);
    // Too many names for the height: name every step-th line by value, so the kept names span the whole range.
    const step = Math.ceil(order.length / ((plot.height / 14 + 1) | 0)),
      kept = order.filter((_, r) => !(r % step)),
      bottom = plot.top + plot.height - (kept.length - 1) * 14,
      // Per rank, the shared y - 14 * rank of the run of touching names it belongs to.
      base: number[] = [];
    // Pool-adjacent-violators on y - 14 * rank: the least-squares placement with every gap at least 14 px.
    // A run only ever absorbs whole earlier runs, since each absorbed member raises the mean but stays above it.
    kept.forEach((k, r) => {
      let i = r,
        sum = (base[r] = want[k]! - 14 * r);
      while (i && base[i - 1]! > sum / (r - i + 1)) sum += base[--i]!;
      base.fill(sum / (r - i + 1), i);
    });
    kept.forEach(
      (k, r) => (labelY[k] = round(Math.min(Math.max(base[r]!, plot.top), bottom) + 14 * r)),
    );
  }
  let guides = "";
  for (let i = 0; i < m; i++) guides += `M${px(i)},${plot.top}v${plot.height}`;
  layers.write("path", {
    class: "axylo-guide",
    d: guides,
    fill: "none",
    stroke: "currentColor",
    "stroke-opacity": 0.25,
  });
  const batches =
    s.dense && !separateSeries ? new Map<string, ReturnType<typeof slopeMarks>>() : null;
  const layer = batches
    ? beginMarks(layers.write("g", { class: null, "data-series": null, display: null }))
    : layers;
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
      marks.add(at, x, y);
      pen = true;
    }
    if (!batches) marks.finishLine();
    if (k in labelY) {
      (batches ? layers : marks.writer).write(
        "text",
        {
          class: "axylo-label axylo-text-halo",
          x: right + 8,
          y: labelY[k]!,
          "dominant-baseline": "central",
          "data-series": batches ? k : null,
        },
        fitTick(nameOf(one.name, k), availRight),
      );
    }
    if (!batches) marks.writer.finish();
  });
  if (batches) {
    for (const marks of batches.values()) {
      marks.finishLine();
      marks.writer.finish();
    }
    layer.finish();
  }
  layers.finish();
}

export const slopeDriver: TableDriver<SlopeOptions, SlopeState, SlopePoint> = {
  cssTheme: true,
  adoptSvg: true,
  kind: "slope",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options,
      m = data.columns.length;
    if (m < 2) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "columns" },
        __DEV__ ? "A slope chart needs at least two columns." : "",
      );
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
      `${s.options.label ?? "Slope chart"}: ${s.data.series.length} series from ${cols[0] ?? ""} to ${cols.at(-1) ?? ""}. ` +
      `Largest increase: ${up < 0 ? "none" : `${name(up)} +${numberText(s.change[up]!)}`}. ` +
      `Largest decrease: ${down < 0 ? "none" : `${name(down)} ${numberText(s.change[down]!)}`}.`
    );
  },
  readPoint(s, index) {
    if (!inRange(index, s.cx.length)) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${point.series}, ${point.column}: ${numberText(point.value ?? NaN)}`,
    };
  },
  navigate(s, index, key) {
    const m = s.data.columns.length;
    if (!inRange(index, s.cx.length)) return navigateIndex(s.cx.length, index, key);
    const k = (index / m) | 0;
    if (key === "ArrowUp") return k > 0 ? index - m : index;
    if (key === "ArrowDown") return k < s.data.series.length - 1 ? index + m : index;
    return k * m + navigateIndex(m, index - k * m, key);
  },
  table: (s, page, size, raw?: NumberText) =>
    // A missing column name is empty text here, in the summary and in the readout, as the axis draws it.
    pageOf(["Series", ...s.data.columns.map((c) => c ?? ""), "Change"], s.data.series.length, page, size, (k) => {
      const one = s.data.series[k]!,
        text = raw ?? numberText;
      return [
        nameOf(one.name, k),
        ...s.data.columns.map((_, i) => text(one.values[i]!)),
        raw ? raw(s.change[k]!) : signedText(s.change[k]!),
      ];
    }),
  createLookup: (s) => nearestLookup(s),
  geometry: (s) =>
    categoryGeometry(s.plot, slotDomain(s.data.columns.length), s.valueDomain, false),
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
  extra?: Omit<
    MountOptions<SlopeOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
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
