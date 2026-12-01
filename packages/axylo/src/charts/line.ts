// axylo/charts/line: the vNext line chart driver on axylo/shell. Columns are borrowed, never copied.
import { clearSvg, color, nameOf, noHit, pageOf, report } from "./basic-core.js";
import { lineCallback, takeTrustedDelta } from "./line-bridge.js";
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
import type { ColumnReading, TableDriver } from "../shell/runtime.js";
import {
  createAlignedLookup,
  encodeLinePath,
  formatNumber,
  fitYAxis,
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
  readonly dash?: string;
}
export interface LineOptions {
  readonly data: {
    readonly x: ArrayLike<number> | RegularX;
    readonly series: readonly LineSeries[];
  };
  readonly label?: string;
  readonly xDomain?: readonly [number, number];
  readonly yDomain?: readonly [number, number];
  readonly xAxis?: {
    readonly label?: string;
    readonly format?: (v: number) => string;
    readonly ticks?: (min: number, max: number, count: number) => readonly number[];
  };
  readonly yAxis?: { readonly label?: string; readonly format?: (v: number) => string };
  /** Shared axis and reading format, with precedence over xAxis.format. */
  readonly xFormat?: (v: number) => string;
  /** Shared axis and reading format, with precedence over yAxis.format. */
  readonly yFormat?: (v: number) => string;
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
  x: ArrayLike<number> | RegularX;
  ys: ArrayLike<number>[];
  order: Uint32Array | null;
  n: number;
  readonly dashed?: boolean;
  readonly names: readonly string[];
  readonly colors: readonly string[];
  xDomain: readonly [number, number];
  readonly yDomain: readonly [number, number];
  dataYMin: number;
  dataYMax: number;
  gaps: number;
  delta?: LineStreamDelta | null;
  plot: Plot | null;
  spec: FrameSpec | null;
  dpr?: number;
  locale?: string;
  formats?: readonly [FrameAxis["format"], FrameAxis["format"]];
  indices?: ReturnType<typeof indexLine>[] | null;
}

const isFinitePair = (d: readonly [number, number] | undefined): d is readonly [number, number] =>
  !!d && Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[1] > d[0];

function reportGaps(sink: DiagnosticSink, count: number): void {
  lineCallback(sink, () =>
    report(
      sink,
      { code: "AX103", severity: "warning", field: "series", count },
      __DEV__ ? `${count} values are NaN or infinite and are drawn as gaps.` : "",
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
  let failed = false;
  for (const field of ["xDomain", "yDomain"] as const)
    if (options[field] && !isFinitePair(options[field])) {
      report(
        sink,
        { code: "AX199", severity: "error", field },
        __DEV__ ? `${field} must be two finite numbers in increasing order.` : "",
      );
      failed = true;
    }
  // O(1) reuse when borrowed columns are identical (zoom, pan, axis/label updates).
  const sameData =
    !!prev &&
    (prev.x === x ||
      (isRegularX(x) &&
        isRegularX(prev.x) &&
        prev.x.start === x.start &&
        prev.x.step === x.step)) &&
    prev.n === n &&
    prev.ys.length === series.length &&
    series.every((s, i) => s.values === prev.ys[i]);
  let order: Uint32Array | null, ymin: number, ymax: number, gaps: number;
  if (sameData) {
    if (failed) return { ok: false };
    ({ order, dataYMin: ymin, dataYMax: ymax, gaps } = prev);
  } else {
    for (let s = 0; s < series.length; s++)
      if (series[s]!.values.length !== n) {
        report(
          sink,
          {
            code: "AX100",
            severity: "error",
            field: `series[${s}].values`,
            count: series[s]!.values.length,
          },
          __DEV__ ? `x has ${n} values but series[${s}] has ${series[s]!.values.length}.` : "",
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
    (sameData && !prev.options.yDomain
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
      dashed: series.some((item) => item.dash),
      names: series.map((s, i) => nameOf(s.name, i)),
      colors: series.map((s, i) => s.color ?? color(i)),
      xDomain,
      yDomain,
      dataYMin: ymin,
      dataYMax: ymax,
      gaps,
      // A queued data update can be read before repaint. Keep the mounted plot's dimensions.
      plot: prev?.plot ?? null,
      spec: sameData ? prev.spec : null,
      locale: prev?.locale,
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
      report(
        state.sink,
        { code: "AX199", severity: "warning", field: "xAxis.ticks" },
        __DEV__ ? "xAxis.ticks threw an error; falling back to default linear ticks." : "",
      );
      return linearTicks(lo, hi, count);
    }
  });
}

function axisFormat(state: LineState, axis: "x" | "y"): FrameAxis["format"] {
  const { options, sink } = state;
  const alias = options[`${axis}Format`];
  const custom = alias ?? options[`${axis}Axis`]?.format;
  let reported = false;
  return (v) => {
    if (!custom || !Number.isFinite(v)) return text(v, state.locale);
    return lineCallback(sink, () => {
      try {
        return String(custom(v));
      } catch {
        if (!reported) {
          reported = true;
          const field = alias ? `${axis}Format` : `${axis}Axis.format`;
          report(
            sink,
            { code: "AX160", severity: "warning", field },
            __DEV__ ? `${field} threw an error; falling back to default formatting.` : "",
          );
        }
        return formatNumber(v, state.locale);
      }
    });
  };
}

function formats(state: LineState) {
  return (state.formats ??= [axisFormat(state, "x"), axisFormat(state, "y")]);
}

function renderLinePaths(state: LineState, group: Element, plot: Plot): void {
  // A fallback stream prepare owns fresh snapshots and takes the same cold path as any replacement.
  const cache = state.spec && state.indices !== null ? state : undefined;
  const dpr = state.dpr ?? 1;
  const noGaps = !state.gaps;
  renderSeriesPaths(group, state.ys.length, state.colors, state.options.data.series, (s) => {
    const d = encodeLinePath(
      state.x,
      state.ys[s]!,
      state.order,
      state.n,
      ...state.xDomain,
      ...state.yDomain,
      plot,
      cache,
      s,
      dpr,
      noGaps,
    );
    // An explicit zero-length segment with round caps paints a dot at each isolated sample.
    return noGaps && state.n > 1 ? d : d.replace(/M([^ML]+)(?=M|$)/g, "$&L$1");
  });
}

function viewSpec(state: LineState, spec: FrameSpec, xDomain: FrameSpec["xDomain"]): FrameSpec {
  return { ...spec, xDomain, x: { ...spec.x, ticks: xTicks(state, spec.plot, xDomain) } };
}

const at = (state: LineState, k: number): number => (state.order ? state.order[k]! : k);
const text = (v: number, locale?: string): string =>
  Number.isFinite(v) ? formatNumber(v, locale) : "No data";

function pointOf(state: LineState, index: number): LinePoint | null {
  const { n } = state;
  if (!n || index < 0 || index >= n * state.ys.length) return null;
  const s = Math.floor(index / n),
    k = index % n,
    i = at(state, k);
  return {
    seriesIndex: s,
    seriesName: state.names[s]!,
    pointIndex: i,
    x: xAt(state.x, i),
    y: state.ys[s]![i]!,
  };
}

function readPoint(state: LineState, index: number): KeyboardReading<LinePoint> | null {
  const point = pointOf(state, index);
  if (!point) return null;
  const [x, y] = formats(state);
  return { index, point, text: `${point.seriesName}, ${x(point.x)}: ${y(point.y)}` };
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
      c.length === n ? c : c instanceof Float64Array ? c.subarray(0, n) : [].slice.call(c, 0, n);
  return {
    x: cut(st.x),
    series: st.ys.map((values, i) => ({
      ...st.options.data.series[i],
      name: st.names[i],
      values: cut(values),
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
    if (!(dirty & 3) && state.plot) return;
    const w = env.width,
      h = env.height;
    const plot: Plot = { left: 48, top: 12, width: w - 60, height: h - 40 };
    if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(plot.width + plot.height)) {
      state.plot = state.spec = null;
      clearSvg(svg);
      return;
    }
    if (state.locale !== env.locale) {
      state.locale = env.locale;
      state.formats = undefined;
    }
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    state.plot = plot;
    const { xDomain, yDomain } = state;
    const ticks = linearTicks(...yDomain, Math.max(2, Math.floor(plot.height / 40)));
    const [formatX, formatY] = formats(state);
    const y = fitYAxis(plot, w, { ticks, format: formatY, label: state.options.yAxis?.label });
    const spec = {
      plot,
      xDomain,
      yDomain,
      x: { ticks: xTicks(state, plot), format: formatX, label: state.options.xAxis?.label },
      y,
    };
    const series = renderCartesianFrame(svg, spec);
    renderLinePaths(state, series, plot);
    state.spec = spec;
    series.setAttribute("stroke-linecap", "round");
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
    let s = Math.floor(c / n),
      k = c % n;
    const page = Math.max(1, Math.floor(n / 10));
    if (key === "ArrowLeft") k--;
    else if (key === "ArrowRight") k = current < 0 ? 0 : k + 1;
    else if (key === "ArrowUp") s--;
    else if (key === "ArrowDown") s++;
    else if (key === "Home") k = 0;
    else if (key === "End") k = n - 1;
    else if (key === "PageUp") k -= page;
    else if (key === "PageDown") k += page;
    else return c;
    return Math.min(count - 1, Math.max(0, s)) * n + Math.min(n - 1, Math.max(0, k));
  },
  table(state, page, pageSize, format): TablePage {
    const [x, y] = format ? [format, format] : formats(state);
    return pageOf(["X", ...state.names], state.n, page, pageSize, (k) => {
      const i = at(state, k);
      return [x(xAt(state.x, i)), ...state.ys.map((col) => y(col[i]!))];
    });
  },
  createLookup(state) {
    if (!state.plot) return { hit: noHit };
    const lookup = createAlignedLookup(
      state.x,
      state.ys,
      state.order,
      state.n,
      state.xDomain,
      state.yDomain,
      state.plot,
    );
    // Private structural extension: the tooltip reads the whole x column from the hit's rank.
    return {
      hit: lookup.hit,
      describe(index: number): ColumnReading | null {
        const { n } = state;
        if (!n || index < 0 || index >= n * state.ys.length) return null;
        const k = index % n,
          i = at(state, k),
          [x, y] = formats(state);
        return {
          header: x(xAt(state.x, i)),
          rows: state.ys.map((col, s) => ({
            index: s * n + k,
            seriesIndex: s,
            color: state.colors[s]!,
            name: state.names[s]!,
            value: y(col[i]!),
          })),
        };
      },
    };
  },
  hoverColumn(state, index, series) {
    const { plot, n } = state;
    if (!plot || !n || index < 0) return null;
    const i = at(state, index % n),
      x = project(xAt(state.x, i), state.xDomain, plot.left, plot.width);
    if (!(x >= plot.left && x <= plot.left + plot.width)) return null;
    const dots = [];
    for (const s of series) {
      const v = state.ys[s]?.[i];
      if (v !== undefined && v - v === 0)
        dots.push({
          x,
          y: project(v, state.yDomain, plot.top + plot.height, -plot.height),
          color: state.colors[s]!,
        });
    }
    return { x, top: plot.top, height: plot.height, dots };
  },
  geometry: (s) => (s.plot ? { plot: s.plot, xDomain: s.xDomain, yDomain: s.yDomain } : null),
  viewFast(state, domain, svg) {
    const { plot, spec } = state,
      xg = svg.children[2],
      sg = svg.children[4];
    if (
      !isFinitePair(domain) ||
      !plot ||
      !spec ||
      !xg ||
      !sg ||
      sg.children.length !== state.ys.length
    )
      return false;
    state.xDomain = [domain[0], domain[1]];
    const next = (state.spec = viewSpec(state, spec, state.xDomain));
    renderLinePaths(state, sg, plot);
    renderXTicks(xg, next);
    return true;
  },
  focusCoords(state, index) {
    const { plot } = state,
      p = plot && pointOf(state, index);
    return p && Number.isFinite(p.x) && Number.isFinite(p.y)
      ? {
          x: project(p.x, state.xDomain, plot.left, plot.width),
          y: project(p.y, state.yDomain, plot.top + plot.height, -plot.height),
          r: 5,
        }
      : null;
  },
  hoverColor: (s, i) => s.colors[Math.floor(i / s.n)],
  keyOf: (s, i) => pointOf(s, i)?.x ?? null,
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
    const trusted = takeTrustedDelta(delta, svg);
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
          if (v - v !== 0 || (!fixedY && (v < ylo || v > yhi))) return false;
          if (v < ymin) ymin = v;
          if (v > ymax) ymax = v;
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
        : viewSpec(state, spec, xDomain);
    const chunked = inY && !state.dashed && trusted?.paint(state, series, xDomain);
    state.x = dx;
    state.indices = state.order = null;
    state.ys = ys as Float64Array[];
    state.n = n;
    state.xDomain = xDomain;
    state.dataYMin = ymin;
    state.dataYMax = ymax;
    state.gaps = gaps;
    state.delta = trusted ? delta : null;
    if (!chunked) renderLinePaths(state, series, plot);
    accepted.set(svg, state);
    if (nextSpec !== spec) {
      state.spec = nextSpec;
      renderXTicks(xg, nextSpec);
    }
    if (gaps) reportGaps(state.sink, gaps);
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
  return mount(element, lineDriver, { ...extra, options: { ...options } });
}
