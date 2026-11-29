// axylo/charts/line: the vNext line chart driver on axylo/shell. Columns are borrowed, never copied.
import { color } from "./basic-core.js";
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
  linearTicks,
  niceDomain,
  renderCartesianFrame,
  renderXTicks,
  scanExtent,
  xOrder,
  type Extent,
  type FrameSpec,
  type Plot,
} from "./cartesian-core.js";

export interface LineSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}
export interface LineOptions {
  readonly data: { readonly x: ArrayLike<number>; readonly series: readonly LineSeries[] };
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

/** Mutable only through patchFast, which the shell calls on the adopted state. */
export interface LineState {
  readonly options: LineOptions;
  readonly sink: DiagnosticSink;
  x: ArrayLike<number>;
  ys: ArrayLike<number>[];
  order: Uint32Array | null;
  n: number;
  readonly names: readonly string[];
  readonly colors: readonly string[];
  xDomain: readonly [number, number];
  readonly yDomain: readonly [number, number];
  readonly dataYMin: number;
  readonly dataYMax: number;
  readonly gaps: number;
  plot: Plot | null;
  spec: FrameSpec | null;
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

function prepare(
  options: LineOptions,
  sink: DiagnosticSink,
  prev?: LineState,
): ReturnType<ChartDriver<LineOptions, LineState, LinePoint>["prepare"]> {
  const { x, series } = options.data;
  const n = x.length;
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
    prev.x === x &&
    prev.n === n &&
    prev.ys.length === series.length &&
    series.every((s, i) => s.values === prev.ys[i]);
  let order: Uint32Array | null,
    ymin: number,
    ymax: number,
    gaps: number;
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
    const ord = xOrder(x, sink);
    if (ord === false) return { ok: false };
    order = ord;
    const ext: Extent = { min: 0, max: 0, count: 0 };
    ymin = Infinity;
    ymax = -Infinity;
    gaps = 0;
    for (const s of series) {
      scanExtent(s.values, null, ext);
      ymin = Math.min(ymin, ext.min);
      ymax = Math.max(ymax, ext.max);
      gaps += ext.count;
    }
  }
  if (gaps) {
    sink.report(
      __DEV__
        ? {
            code: "AX103",
            severity: "warning",
            field: "series",
            count: gaps,
            message: `${gaps} values are NaN or infinite and are drawn as gaps.`,
          }
        : { code: "AX103", severity: "warning", field: "series", count: gaps },
    );
    if (options.strict) return { ok: false };
  }
  const first = n ? x[order ? order[0]! : 0]! : 0,
    last = n ? x[order ? order[n - 1]! : n - 1]! : 1;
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
    },
  };
}

function safeTicks(
  fn: ((min: number, max: number, count: number) => readonly number[]) | undefined,
  min: number,
  max: number,
  count: number,
  sink: DiagnosticSink,
): readonly number[] {
  if (!fn) return linearTicks(min, max, count);
  try {
    return fn(min, max, count);
  } catch {
    sink.report(
      __DEV__
        ? {
            code: "AX199",
            severity: "warning",
            field: "xAxis.ticks",
            message: "xAxis.ticks threw an error; falling back to default linear ticks.",
          }
        : { code: "AX199", severity: "warning", field: "xAxis.ticks" },
    );
    return linearTicks(min, max, count);
  }
}

function safeFormat(
  fn: ((v: number) => string) | undefined,
  fallback: (v: number) => string,
  sink: DiagnosticSink,
  field: string,
): (v: number) => string {
  if (!fn) return fallback;
  let reported = false;
  return (v: number): string => {
    try {
      return String(fn(v));
    } catch {
      if (!reported) {
        reported = true;
        sink.report(
          __DEV__
            ? {
                code: "AX160",
                severity: "warning",
                field,
                message: `${field} threw an error; falling back to default formatting.`,
              }
            : { code: "AX160", severity: "warning", field },
        );
      }
      return fallback(v);
    }
  };
}

function frame(state: LineState, plot: Plot, locale: string): FrameSpec {
  const { options, sink, xDomain, yDomain } = state;
  const fmt = (v: number): string => formatNumber(v, locale);
  const xCount = Math.max(2, Math.floor(plot.width / 80)),
    yCount = Math.max(2, Math.floor(plot.height / 40));
  return {
    plot,
    xDomain,
    yDomain,
    x: {
      ticks: safeTicks(options.xAxis?.ticks, xDomain[0], xDomain[1], xCount, sink),
      format: safeFormat(options.xAxis?.format, fmt, sink, "xAxis.format"),
      label: options.xAxis?.label,
    },
    y: {
      ticks: linearTicks(yDomain[0], yDomain[1], yCount),
      format: safeFormat(options.yAxis?.format, fmt, sink, "yAxis.format"),
      label: options.yAxis?.label,
    },
    paths: state.ys.map((y) =>
      encodeLinePath(
        state.x,
        y,
        state.order,
        state.n,
        xDomain[0],
        xDomain[1],
        yDomain[0],
        yDomain[1],
        plot,
      ),
    ),
    colors: state.colors,
  };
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
    x: state.x[i]!,
    y: state.ys[s]![i]!,
  };
  return { index, point, text: `${point.seriesName}, ${text(point.x)}: ${text(point.y)}` };
}

// The state a stage last drew, keyed by its <svg>. The shell's options() only advances on a full prepare, so a
// feature that rebuilds options (zoom) reads the columns a fast patch committed from here instead.
const accepted = new WeakMap<Element, LineState>();
// Each feature host of a line() mount, to the svg that mount's driver last drew: options identity can change
// before first paint (update) or after a queued stream fallback, the host object cannot.
const stages = new WeakMap<object, { svg: SVGSVGElement | null }>();
// Fast-patched deltas acknowledged by patchFast, so stream can distinguish synchronous fast commit from queued.
const acceptedDeltas = new WeakMap<LineStreamDelta, true>();

/** Internal: true if patchFast synchronously adopted this delta. */
export function deltaAccepted(delta: LineStreamDelta): boolean {
  return acceptedDeltas.has(delta);
}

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

/**
 * Internal: the stage <svg> drawn from exactly these options. A container can hold several charts, so the
 * first svg.axylo-svg may belong to a sibling; the accepted options object identifies this mount's own stage.
 */
export function ownSvg(element: Element, options: unknown, host?: object): SVGSVGElement | null {
  const cell = host && stages.get(host);
  if (cell) return cell.svg;
  for (const svg of Array.from(element.querySelectorAll<SVGSVGElement>("svg.axylo-svg")))
    if (accepted.get(svg)?.options === options) return svg;
  return null;
}

export const lineDriver: TableDriver<LineOptions, LineState, LinePoint, LineStreamDelta> = {
  kind: "line",
  prepare,
  measureAndRender(state, env, svg, dirty) {
    accepted.set(svg, state);
    if (!(dirty & 7) && state.plot) return;
    const w = env.width,
      h = env.height;
    const plot: Plot = { left: 48, top: 12, width: w - 60, height: h - 40 };
    if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(plot.width + plot.height)) {
      state.plot = null;
      state.spec = null;
      while (svg.lastElementChild) svg.lastElementChild.remove();
      return;
    }
    const prevPlot = state.plot,
      prevSpec = state.spec;
    const xg = svg.children[2],
      sg = svg.children[4];
    // Fast X-only update (zoom / pan): keep clipPath, grid, and Y axis untouched.
    if (
      dirty === 1 &&
      prevPlot &&
      prevSpec &&
      xg &&
      sg &&
      sg.children.length === state.ys.length &&
      prevPlot.width === plot.width &&
      prevPlot.height === plot.height &&
      prevSpec.yDomain[0] === state.yDomain[0] &&
      prevSpec.yDomain[1] === state.yDomain[1] &&
      prevSpec.y.label === state.options.yAxis?.label &&
      !state.options.yAxis?.format &&
      prevSpec.colors.length === state.colors.length &&
      prevSpec.colors.every((c, i) => c === state.colors[i])
    ) {
      const [x0, x1] = state.xDomain,
        [y0, y1] = state.yDomain;
      const paths = state.ys.map((y) =>
        encodeLinePath(state.x, y, state.order, state.n, x0, x1, y0, y1, prevPlot),
      );
      for (let s = 0; s < paths.length; s++) sg.children[s]!.setAttribute("d", paths[s]!);
      const xCount = Math.max(2, Math.floor(prevPlot.width / 80));
      const fmt = (v: number): string => formatNumber(v, env.locale);
      const nextSpec: FrameSpec = {
        ...prevSpec,
        xDomain: state.xDomain,
        paths,
        x: {
          ticks: safeTicks(state.options.xAxis?.ticks, x0, x1, xCount, state.sink),
          format: safeFormat(state.options.xAxis?.format, fmt, state.sink, "xAxis.format"),
          label: state.options.xAxis?.label,
        },
      };
      state.spec = nextSpec;
      renderXTicks(xg, nextSpec);
      return;
    }
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    state.plot = plot;
    state.spec = frame(state, plot, env.locale);
    renderCartesianFrame(svg, state.spec);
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
      rows.push([format(state.x[i]!), ...state.ys.map((y) => format(y[i]!))]);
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
  patchFast(state, delta, svg) {
    const { plot, spec } = state;
    if (
      !plot ||
      !spec ||
      delta.series.length !== state.ys.length ||
      !Number.isInteger(delta.count) ||
      delta.count <= 0
    )
      return false;
    const hasExplicitY = !!state.options.yDomain;
    const fixedY =
      hasExplicitY || (delta.yMin >= state.yDomain[0] && delta.yMax <= state.yDomain[1]);
    if (!fixedY || !(delta.xMax >= delta.xMin)) return false;
    // The delta's summary fields are caller claims: re-check the active prefix before touching state or DOM,
    // so anything a full prepare would diagnose (gaps, unsorted X, out-of-range Y) takes that validated path.
    const dx = delta.x,
      n = delta.count;
    if (dx.length < n || dx[0] !== delta.xMin || dx[n - 1] !== delta.xMax) return false;
    for (let i = 0; i < n; i++) {
      const v = dx[i]!;
      if (!Number.isFinite(v) || (i > 0 && !(v > dx[i - 1]!))) return false;
    }
    const [ylo, yhi] = state.yDomain;
    for (const y of delta.series) {
      if (y.length < n) return false;
      for (let i = 0; i < n; i++) {
        const v = y[i]!;
        if (!Number.isFinite(v) || (!hasExplicitY && (v < ylo || v > yhi))) return false;
      }
    }
    const series = svg.children[4],
      xg = svg.children[2];
    if (!series || !xg || series.children.length !== state.ys.length) return false;
    const xDomain =
      state.options.xDomain ??
      (delta.xMax > delta.xMin
        ? ([delta.xMin, delta.xMax] as const)
        : ([delta.xMin - 1, delta.xMin + 1] as const));
    const xChanged = xDomain[0] !== spec.xDomain[0] || xDomain[1] !== spec.xDomain[1];
    let nextSpec = spec;
    if (xChanged) {
      const xCount = Math.max(2, Math.floor(plot.width / 80));
      nextSpec = {
        ...spec,
        xDomain,
        x: {
          ...spec.x,
          ticks: safeTicks(state.options.xAxis?.ticks, xDomain[0], xDomain[1], xCount, state.sink),
        },
      };
    }
    state.x = delta.x;
    state.ys = delta.series as Float64Array[];
    state.order = null;
    state.n = delta.count;
    state.xDomain = xDomain;
    const [y0, y1] = state.yDomain;
    for (let s = 0; s < state.ys.length; s++) {
      series.children[s]!.setAttribute(
        "d",
        encodeLinePath(state.x, state.ys[s]!, null, state.n, xDomain[0], xDomain[1], y0, y1, plot),
      );
    }
    if (xChanged) {
      state.spec = nextSpec;
      renderXTicks(xg, nextSpec);
    }
    // Marks the delta as consumed so a stream knows its bank is now borrowed by the chart.
    acceptedDeltas.set(delta, true);
    accepted.set(svg, state);
    return true;
  },
};

export type LineHost = ShellHost<LineOptions, LinePoint, LineStreamDelta>;
type LineFeature = AnyFeature<LineHost>;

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
  if (!features) return mount(element, lineDriver, { ...extra, options: { ...options } });
  const cell: { svg: SVGSVGElement | null } = { svg: null };
  const driver: typeof lineDriver = {
    ...lineDriver,
    measureAndRender(state, env, svg, ...rest) {
      cell.svg = svg;
      return lineDriver.measureAndRender(state, env, svg, ...rest);
    },
  };
  return mount(element, driver, {
    ...extra,
    options: { ...options },
    features: features.map(
      (f): LineFeature => ({
        // Read `id` explicitly: a spread drops prototype getters, so class-based plugins would lose their key.
        id: f.id,
        setup(host: LineHost) {
          stages.set(host, cell);
          return f.setup(host);
        },
      }),
    ),
  });
}
