// axylo/charts/line: the vNext line chart driver on axylo/shell. Columns are borrowed, never copied.
import { color } from "./basic-core.js";
import { isRegularX, type RegularX } from "../features/regular-x.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  ChartDriver,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  MountOptions,
  NavigationResult,
  ShellChart,
  ShellHost,
  TablePage,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import {
  createAlignedLookup,
  encodeLinePath,
  formatNumber,
  indexLine,
  linearTicks,
  niceDomain,
  project,
  renderCartesianFrame,
  renderSeriesPaths,
  renderXTicks,
  resolveNumericX,
  scanExtent,
  xAt,
  xOrder,
  type Extent,
  type FrameAxis,
  type FrameSpec,
  type Plot,
} from "./cartesian-core.js";

export interface LineSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}
export interface LineOptions {
  readonly data: { readonly x: ArrayLike<number> | RegularX; readonly series: readonly LineSeries[] };
  readonly label?: string;
  readonly xDomain?: readonly [number, number];
  readonly yDomain?: readonly [number, number];
  readonly xAxis?: {
    readonly label?: string;
    readonly format?: (v: number) => string;
    readonly ticks?: (min: number, max: number, count: number) => readonly number[];
  };
  readonly yAxis?: { readonly label?: string; readonly format?: (v: number) => string };
  readonly strict?: boolean;
}
export interface LinePoint {
  readonly seriesIndex: number;
  readonly seriesName: string;
  readonly pointIndex: number;
  readonly x: number;
  readonly y: number;
}
export interface LineStreamDelta {
  readonly x: Float64Array;
  readonly series: readonly Float64Array[];
  readonly count: number;
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

// Zoom and streaming reuse the axes and domains. Only the SVG needs the encoded paths.
type LineFrame = Omit<FrameSpec, "paths">;

/** Mutable only through patchFast, which the shell calls on the adopted state. */
export interface LineState {
  readonly options: LineOptions;
  readonly sink: DiagnosticSink;
  x: ArrayLike<number> | RegularX;
  ys: ArrayLike<number>[];
  order: Uint32Array | null;
  n: number;
  readonly names: readonly string[];
  readonly colors: readonly string[];
  xDomain: readonly [number, number];
  readonly yDomain: readonly [number, number];
  dataYMin: number;
  dataYMax: number;
  gaps: number;
  delta?: LineStreamDelta | null;
  plot: Plot | null;
  spec: LineFrame | null;
  dpr?: number;
  locale?: string;
  indices?: ReturnType<typeof indexLine>[] | null;
}

const isFinitePair = (d: readonly [number, number] | undefined): d is readonly [number, number] =>
  !!d && Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[1] > d[0];

function invalidDomain(sink: DiagnosticSink, field: string): void {
  sink.report(
    __DEV__
      ? {
          code: "AX199",
          severity: "error",
          field,
          message: `${field} must be two finite numbers in increasing order.`,
        }
      : { code: "AX199", severity: "error", field },
  );
}

export interface TrustedStreamDelta {
  readonly svg: Element;
  readonly gaps: number;
  paint(state: LineState, series: Element, domain: LineState["xDomain"]): boolean;
}

let trustedDeltas: WeakMap<LineStreamDelta, TrustedStreamDelta> | undefined;

/** Internal: only the stream feature brands one-use trusted deltas for patchFast. */
export function brandStreamDelta(delta: LineStreamDelta, info: TrustedStreamDelta | null): void {
  if (info) (trustedDeltas ??= new WeakMap()).set(delta, info);
  else trustedDeltas?.delete(delta);
}

function takeStreamDelta(delta: LineStreamDelta, svg: Element): TrustedStreamDelta | undefined {
  const info = trustedDeltas?.get(delta);
  if (!info || info.svg !== svg) return;
  trustedDeltas!.delete(delta);
  return info;
}

// A callback reached from shell FIFO replay cannot submit into the frame still being written.
let callbackSinks: DiagnosticSink[] | undefined;

export function inLineCallback(sink: DiagnosticSink): boolean {
  return callbackSinks?.includes(sink) ?? false;
}

function lineCallback<T>(sink: DiagnosticSink, call: () => T): T {
  const stack = (callbackSinks ??= []);
  stack.push(sink);
  try {
    return call();
  } finally {
    stack.pop();
  }
}

function reportGaps(sink: DiagnosticSink, count: number): void {
  const diagnostic = { code: "AX103", severity: "warning", field: "series", count } as const;
  lineCallback(sink, () =>
    sink.report(
      __DEV__
        ? { ...diagnostic, message: `${count} values are NaN or infinite and are drawn as gaps.` }
        : diagnostic,
    ),
  );
}

function prepare(
  options: LineOptions,
  sink: DiagnosticSink,
  prev?: LineState,
): ReturnType<ChartDriver<LineOptions, LineState, LinePoint>["prepare"]> {
  const { x, series } = options.data;
  const n = x.length;
  const reg = isRegularX(x);
  let failed = false;
  if (options.xDomain && !isFinitePair(options.xDomain)) {
    invalidDomain(sink, "xDomain");
    failed = true;
  }
  if (options.yDomain && !isFinitePair(options.yDomain)) {
    invalidDomain(sink, "yDomain");
    failed = true;
  }
  // O(1) reuse when borrowed columns are identical (zoom, pan, axis/label updates).
  const sameData =
    !!prev &&
    (prev.x === x ||
      (reg && isRegularX(prev.x) && prev.x.start === x.start && prev.x.step === x.step)) &&
    prev.n === n &&
    prev.ys.length === series.length &&
    series.every((s, i) => s.values === prev.ys[i]);
  let order: Uint32Array | null, ymin: number, ymax: number, gaps: number;
  if (sameData) {
    if (failed) return { ok: false };
    order = prev.order;
    ymin = prev.dataYMin;
    ymax = prev.dataYMax;
    gaps = prev.gaps;
  } else {
    for (let s = 0; s < series.length; s++)
      if (series[s]!.values.length !== n) {
        sink.report(
          __DEV__
            ? {
                code: "AX100",
                severity: "error",
                field: `series[${s}].values`,
                count: series[s]!.values.length,
                message: `x has ${n} values but series[${s}] has ${series[s]!.values.length}.`,
              }
            : {
                code: "AX100",
                severity: "error",
                field: `series[${s}].values`,
                count: series[s]!.values.length,
              },
        );
        failed = true;
      }
    if (failed) return { ok: false };
    const ext: Extent = { min: Infinity, max: -Infinity, count: 0 };
    ymin = Infinity;
    ymax = -Infinity;
    gaps = 0;
    for (let s = 0; s < series.length; s++) {
      scanExtent(series[s]!.values, null, ext, s === 0 ? x : undefined);
      ymin = Math.min(ymin, ext.min);
      ymax = Math.max(ymax, ext.max);
      gaps += ext.count;
    }
    const ord = ext.sorted ? null : xOrder(x, sink);
    if (ord === false) return { ok: false };
    order = ord;
  }
  if (gaps) {
    reportGaps(sink, gaps);
    if (options.strict) return { ok: false };
  }
  const first = n ? xAt(x, order ? order[0]! : 0) : 0,
    last = n ? xAt(x, order ? order[n - 1]! : n - 1) : 1;
  const xDomain =
    options.xDomain ?? (n > 1 ? ([first, last] as const) : ([first - 1, first + 1] as const));
  const yDomain =
    options.yDomain ??
    (sameData && prev.options.yDomain === undefined
      ? prev.yDomain
      : ymax >= ymin
        ? niceDomain(ymin, ymax, 5)
        : [0, 1]);
  return {
    ok: true,
    dirty: sameData ? 1 : 31,
    state: {
      options,
      sink,
      x,
      ys: sameData ? prev.ys : series.map((s) => s.values),
      order,
      n,
      names: series.map((s, i) => s.name ?? `Series ${i + 1}`),
      colors: series.map((s, i) => s.color ?? color(i)),
      xDomain,
      yDomain,
      dataYMin: ymin,
      dataYMax: ymax,
      gaps,
      plot: sameData ? prev.plot : null,
      spec: sameData ? prev.spec : null,
      indices: sameData
        ? prev.indices
        : prev?.indices === null &&
            (x as Float64Array).buffer &&
            (x as Float64Array).buffer === (prev.x as Float64Array).buffer
          ? null
          : undefined,
    },
  };
}

function xTicks(state: LineState, plot: Plot, [lo, hi] = state.xDomain): readonly number[] {
  const count = Math.max(2, Math.floor(plot.width / 80));
  const custom = state.options.xAxis?.ticks;
  if (!custom) return linearTicks(lo, hi, count);
  return lineCallback(state.sink, () => {
    try {
      return custom(lo, hi, count);
    } catch {
      const diagnostic = { code: "AX199", severity: "warning", field: "xAxis.ticks" } as const;
      state.sink.report(
        __DEV__
          ? {
              ...diagnostic,
              message: "xAxis.ticks threw an error; falling back to default linear ticks.",
            }
          : diagnostic,
      );
      return linearTicks(lo, hi, count);
    }
  });
}

function axis(state: LineState, plot: Plot, locale: string, horizontal: boolean): FrameAxis {
  const opts = horizontal ? state.options.xAxis : state.options.yAxis;
  const ticks = horizontal
    ? xTicks(state, plot)
    : linearTicks(...state.yDomain, Math.max(2, Math.floor(plot.height / 40)));
  const custom = opts?.format;
  let reported = false;
  return {
    ticks,
    format: custom
      ? (v) =>
          lineCallback(state.sink, () => {
            try {
              return String(custom(v));
            } catch {
              if (!reported) {
                reported = true;
                const field = horizontal ? "xAxis.format" : "yAxis.format";
                const diagnostic = { code: "AX160", severity: "warning", field } as const;
                state.sink.report(
                  __DEV__
                    ? {
                        ...diagnostic,
                        message: `${field} threw an error; falling back to default formatting.`,
                      }
                    : diagnostic,
                );
              }
              return formatNumber(v, locale);
            }
          })
      : (v) => formatNumber(v, locale),
    label: opts?.label,
  };
}

function linePaths(state: LineState, plot: Plot): string[] {
  // A fallback stream prepare owns fresh snapshots and takes the same cold path as any replacement.
  const cache = state.spec && state.indices !== null ? state : undefined;
  const dpr = state.dpr ?? 1;
  return state.ys.map((y, s) =>
    encodeLinePath(
      state.x,
      y,
      state.order,
      state.n,
      ...state.xDomain,
      ...state.yDomain,
      plot,
      cache,
      s,
      dpr,
    ),
  );
}

function repaintPaths(state: LineState, plot: Plot, series: Element): void {
  renderSeriesPaths(series, linePaths(state, plot), state.colors, true);
}

function repaintXView(state: LineState, plot: Plot, xg: Element, sg: Element, spec: LineFrame, locale: string): void {
  repaintPaths(state, plot, sg);
  state.spec = { ...spec, xDomain: state.xDomain, x: axis(state, plot, locale, true) };
  renderXTicks(xg, state.spec);
}

const at = (state: LineState, k: number): number => (state.order ? state.order[k]! : k);
const text = (v: number): string => (Number.isFinite(v) ? formatNumber(v) : "No data");

function readPoint(state: LineState, index: number): KeyboardReading<LinePoint> | null {
  const { n } = state;
  if (!n || index < 0 || index >= n * state.ys.length) return null;
  const s = Math.floor(index / n),
    k = index % n,
    i = at(state, k);
  const point: LinePoint = {
    seriesIndex: s,
    seriesName: state.names[s]!,
    pointIndex: i,
    x: xAt(state.x, i),
    y: state.ys[s]![i]!,
  };
  return { index, point, text: `${point.seriesName}, ${text(point.x)}: ${text(point.y)}` };
}

// The state a stage last drew, keyed by its <svg>. The shell's options() only advances on a full prepare, so a
// feature that rebuilds options (zoom) reads the columns a fast patch committed from here instead.
const accepted = new WeakMap<Element, LineState>();
/** Internal: the data the given stage currently shows, as views of the committed columns. */
export function acceptedData(svg: Element | null): LineOptions["data"] | null {
  const st = svg && accepted.get(svg);
  if (!st) return null;
  const n = st.n,
    cut = (c: ArrayLike<number>): ArrayLike<number> =>
      c.length === n
        ? c
        : c instanceof Float64Array
          ? c.subarray(0, n)
          : Array.prototype.slice.call(c, 0, n);
  const given = st.options.data.series;
  return {
    x: cut(st.x),
    series: st.ys.map((values, i) => ({
      name: st.names[i],
      values: cut(values),
      color: given[i]?.color,
    })),
  };
}

export const lineDriver: TableDriver<LineOptions, LineState, LinePoint, LineStreamDelta> = {
  cssTheme: true,
  kind: "line",
  defaultLookupMode: "x",
  prepare,
  measureAndRender(state, env, svg, dirty) {
    accepted.set(svg, state);
    state.dpr = env.dpr ?? 1;
    state.locale = env.locale;
    if (!(dirty & 3) && state.plot) return;
    const w = env.width,
      h = env.height;
    const plot: Plot = { left: 48, top: 12, width: w - 60, height: h - 40 };
    if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(plot.width + plot.height)) {
      state.plot = null;
      state.spec = null;
      while (svg.lastElementChild) svg.lastElementChild.remove();
      return;
    }
    const prevSpec = state.spec;
    const xg = svg.children[2],
      sg = svg.children[4];
    // Fast X-only update (zoom / pan): keep clipPath, grid, and Y axis untouched.
    if (
      dirty === 1 &&
      prevSpec &&
      xg &&
      sg &&
      sg.children.length === state.ys.length &&
      prevSpec.plot.width === plot.width &&
      prevSpec.plot.height === plot.height &&
      prevSpec.yDomain[0] === state.yDomain[0] &&
      prevSpec.yDomain[1] === state.yDomain[1] &&
      prevSpec.y.label === state.options.yAxis?.label &&
      !state.options.yAxis?.format &&
      prevSpec.colors.length === state.colors.length &&
      prevSpec.colors.every((c, i) => c === state.colors[i])
    ) {
      repaintXView(state, prevSpec.plot, xg, sg, prevSpec, env.locale);
      return;
    }
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    state.plot = plot;
    const { xDomain, yDomain, colors } = state;
    const spec = {
      plot,
      xDomain,
      yDomain,
      colors,
      x: axis(state, plot, env.locale, true),
      y: axis(state, plot, env.locale, false),
    };
    const paths = linePaths(state, plot);
    state.spec = spec;
    renderCartesianFrame(svg, { ...spec, paths, line: true });
  },
  summary(state) {
    const { n, xDomain, yDomain } = state;
    return `${state.options.label ?? "Line chart"}: ${state.ys.length} series, ${n} points each, x from ${text(xDomain[0])} to ${text(xDomain[1])}, y from ${text(yDomain[0])} to ${text(yDomain[1])}.`;
  },
  readPoint,
  navigate(state, current, key): NavigationResult {
    const { n } = state,
      count = state.ys.length;
    if (!n || !count) return -1;
    const c = current < 0 ? 0 : current;
    const s = Math.floor(c / n),
      k = c % n,
      page = Math.max(1, Math.floor(n / 10));
    const go = (kk: number, ss = s): number =>
      Math.min(count - 1, Math.max(0, ss)) * n + Math.min(n - 1, Math.max(0, kk));
    switch (key) {
      case "ArrowLeft":
        return go(k - 1);
      case "ArrowRight":
        return current < 0 ? 0 : go(k + 1);
      case "ArrowUp":
        return go(k, s - 1);
      case "ArrowDown":
        return go(k, s + 1);
      case "Home":
        return go(0);
      case "End":
        return go(n - 1);
      case "PageUp":
        return go(k - page);
      case "PageDown":
        return go(k + page);
      default:
        return c;
    }
  },
  table(state, page, pageSize, format = text): TablePage {
    const size = Math.max(1, Math.floor(pageSize)),
      total = state.n;
    const p = Math.min(Math.max(0, Math.floor(page)), Math.max(0, Math.ceil(total / size) - 1));
    const rows: string[][] = [];
    for (let k = p * size; k < Math.min(total, (p + 1) * size); k++) {
      const i = at(state, k);
      rows.push([format(xAt(state.x, i)), ...state.ys.map((y) => format(y[i]!))]);
    }
    return { columns: ["X", ...state.names], rows, page: p, pageSize: size, total };
  },
  createLookup(state) {
    const plot = state.plot ?? { left: 0, top: 0, width: 1, height: 1 };
    const index = createAlignedLookup(
      state.x,
      state.ys,
      state.order,
      state.n,
      state.xDomain,
      state.yDomain,
      plot,
    );
    // An extra structural member: pointer features read the hit through the same state the index was built
    // from, so a tooltip never shows data from before a redraw.
    return Object.assign(index, {
      read: (i: number): string | null => readPoint(state, i)?.text ?? null,
    });
  },
  geometry: (s) => (s.plot ? { plot: s.plot, xDomain: s.xDomain, yDomain: s.yDomain } : null),
  viewFast(state, domain, svg) {
    const { plot, spec } = state, xg = svg.children[2], sg = svg.children[4];
    if (!isFinitePair(domain) || !plot || !spec || !xg || !sg || sg.children.length !== state.ys.length) return false;
    state.xDomain = [domain[0], domain[1]];
    repaintXView(state, plot, xg, sg, spec, state.locale ?? "en");
    return true;
  },
  focusCoords(state, index) {
    const { plot, n } = state;
    if (!plot || !n || index < 0 || index >= n * state.ys.length) return null;
    const i = at(state, index % n), xv = xAt(state.x, i), yv = state.ys[Math.floor(index / n)]![i]!;
    return Number.isFinite(xv) && Number.isFinite(yv)
      ? { x: project(xv, state.xDomain, plot.left, plot.width), y: project(yv, state.yDomain, plot.top + plot.height, -plot.height), r: 5 }
      : null;
  },
  keyOf: (s, i) => {
    const xv = s.n && i >= 0 && i < s.n * s.ys.length ? xAt(s.x, at(s, i % s.n)) : NaN;
    return Number.isFinite(xv) ? xv : null;
  },
  resolveKey: (s, key, si = 0) => {
    const k = resolveNumericX(s.x, s.order, s.n, key);
    return k < 0 || !s.ys.length ? -1 : Math.min(s.ys.length - 1, Math.max(0, si)) * s.n + k;
  },
  patchFast(state, delta, svg) {
    const {
      plot,
      spec,
      yDomain: [ylo, yhi],
    } = state;
    const { x: dx, series: ys, count: n, xMin, xMax, yMin, yMax } = delta;
    const fixedY = !!state.options.yDomain;
    const inY = yMin >= ylo && yMax <= yhi;
    if (
      !plot ||
      !spec ||
      ys.length !== state.ys.length ||
      !Number.isInteger(n) ||
      n <= 0 ||
      (!fixedY && !inY) ||
      !(xMax >= xMin) ||
      dx.length < n ||
      dx[0] !== xMin ||
      dx[n - 1] !== xMax
    )
      return false;
    // Caller summaries cannot stand in for validation of the active columns.
    const trusted = takeStreamDelta(delta, svg);
    const gaps = trusted?.gaps ?? 0;
    let ymin = yMin;
    let ymax = yMax;
    if (!trusted) {
      if (xOrder(dx, undefined, n) !== null) return false;
      ymin = Infinity;
      ymax = -Infinity;
      for (const y of ys) {
        if (y.length < n) return false;
        for (let i = 0; i < n; i++) {
          const v = y[i]!;
          if (!Number.isFinite(v) || (!fixedY && (v < ylo || v > yhi))) return false;
          ymin = Math.min(ymin, v);
          ymax = Math.max(ymax, v);
        }
      }
    }
    if (gaps && state.options.strict) return false;
    const series = svg.children[4],
      xg = svg.children[2];
    if (!series || !xg || series.children.length !== state.ys.length) return false;
    const xDomain =
      state.options.xDomain ??
      (xMax > xMin ? ([xMin, xMax] as const) : ([xMin - 1, xMin + 1] as const));
    const nextSpec =
      xDomain[0] === spec.xDomain[0] && xDomain[1] === spec.xDomain[1]
        ? spec
        : { ...spec, xDomain, x: { ...spec.x, ticks: xTicks(state, plot, xDomain) } };
    const chunked = inY && trusted?.paint(state, series, xDomain);
    state.x = dx;
    state.indices = null;
    state.ys = ys as Float64Array[];
    state.order = null;
    state.n = n;
    state.xDomain = xDomain;
    state.dataYMin = ymin;
    state.dataYMax = ymax;
    state.gaps = gaps;
    state.delta = trusted ? delta : null;
    if (!chunked) repaintPaths(state, plot, series);
    accepted.set(svg, state);
    if (nextSpec !== spec) { state.spec = nextSpec; renderXTicks(xg, nextSpec); }
    if (gaps) reportGaps(state.sink, gaps);
    return true;
  },
};

export type LineHost = ShellHost<LineOptions, LinePoint, LineStreamDelta>;
type LineFeature = AnyFeature<LineHost>;

let lineSubmits: WeakMap<LineHost, LineHost["submit"]> | undefined;

/** Internal: opt-in features use the submit closure captured from the real mounted host. */
export function lineSubmit(host: LineHost): LineHost["submit"] | undefined {
  return lineSubmits?.get(host);
}

/** Mounts a line chart; the same two overloads as `mount`, so capabilities are promised only for fixed lists. */
export function line<const Features extends readonly LineFeature[]>(
  element: HTMLElement,
  options: LineOptions,
  extra: Omit<MountOptions<LineOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<LineOptions, LinePoint, CapabilitiesOf<Features>>;
export function line<const Features extends readonly LineFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: LineOptions,
  extra?: Omit<
    MountOptions<LineOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<LineOptions, LinePoint>;
export function line(
  element: HTMLElement,
  options: LineOptions,
  extra?: Omit<MountOptions<LineOptions, readonly LineFeature[] | undefined>, "options">,
): ShellChart<LineOptions, LinePoint> {
  // Shallow-clone so each mount has a distinct options identity even when callers reuse one object across hosts.
  const features = extra?.features;
  const first = features?.[0];
  return mount(element, lineDriver, {
    ...extra,
    options: { ...options },
    features: first
      ? [
          {
            id: first.id,
            setup(host: LineHost) {
              // Capture before any feature runs, without forcing construction of the hit-test index.
              (lineSubmits ??= new WeakMap()).set(host, host.submit);
              return first.setup(host);
            },
          },
          ...features!.slice(1),
        ]
      : features,
  });
}
