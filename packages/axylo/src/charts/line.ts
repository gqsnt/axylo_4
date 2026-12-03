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
import { DIRTY_DATA } from "../shell/runtime.js";
import type { ColumnReading, TableDriver } from "../shell/runtime.js";
import {
  createAlignedLookup,
  formatNumber,
  fitYAxis,
  indexLine,
  linearTicks,
  niceDomain,
  project,
  renderFrame,
  renderLinePaths,
  renderXTicks,
  resolveNumericX,
  scanColumn,
  type Extent,
  xAt,
  xOrder,
  type Domain,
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
interface LineFrame extends FrameSpec {
  readonly series: Element;
  readonly xGroup: Element;
}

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
  formats?: readonly [FrameAxis["format"], FrameAxis["format"]];
  indices?: ReturnType<typeof indexLine>[] | null;
}

const isFinitePair = (d: readonly [number, number] | undefined): d is readonly [number, number] =>
  !!d && Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[1] > d[0];

const sameDomain = (a: Domain, b: Domain) => a[0] === b[0] && a[1] === b[1];

function xRange(first: number, last: number, n: number): Domain {
  return n > 1 ? [first, last] : [first - 1, first + 1];
}

function reportGaps(sink: DiagnosticSink, count: number): void {
  lineCallback(sink, () =>
    report(
      sink,
      { code: "AX103", severity: "warning", field: "series", count },
      __DEV__ ? `${count} values are NaN or infinite and are drawn as gaps.` : "",
    ),
  );
}

function scanSeries(
  ys: readonly ArrayLike<number>[],
  n: number,
  x: LineState["x"],
  sink?: DiagnosticSink,
  indices?: Int32Array[] | null,
) {
  let dataYMin = Infinity,
    dataYMax = -Infinity,
    gaps = 0;
  let sorted = !!indices;
  let ext: Extent | undefined;
  for (let i = 0; i < ys.length; i++) {
    const y = ys[i]!;
    if (
      !i &&
      !indices &&
      x instanceof Float64Array &&
      y instanceof Float64Array &&
      !isRegularX(x)
    ) {
      let last = -Infinity;
      sorted = true;
      for (let k = 0; k < n; k++) {
        const xv = x[k]!,
          v = y[k]!;
        if (!(xv > last)) sorted = false;
        last = xv;
        dataYMin = Math.min(dataYMin, v);
        dataYMax = Math.max(dataYMax, v);
      }
      sorted &&= last < Infinity;
      // A gap poisons an extremum. The exact scan also keeps the first zero's sign on ties.
      if (Number.isFinite(dataYMax - dataYMin) && dataYMin !== 0 && dataYMax !== 0) continue;
      dataYMin = Infinity;
      dataYMax = -Infinity;
    }
    ext = scanColumn(y, n, !!indices, ext);
    if (ext.blocks) indices!.push(ext.blocks);
    gaps += ext.count;
    dataYMin = Math.min(dataYMin, ext.min);
    dataYMax = Math.max(dataYMax, ext.max);
  }
  const order = sorted ? null : xOrder(x, sink, n);
  return { dataYMin, dataYMax, gaps, order };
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
  const ys = sameData ? prev.ys : [];
  const names: string[] = [],
    colors: string[] = [];
  for (let i = 0; i < series.length; i++) {
    const { values, name, color: ink } = series[i]!;
    names.push(nameOf(name, i));
    colors.push(ink ?? color(i));
    if (!sameData) {
      ys.push(values);
      if (values.length !== n) {
        report(
          sink,
          { code: "AX100", severity: "error", field: `series[${i}].values`, count: values.length },
          __DEV__ ? `x has ${n} values but series[${i}] has ${values.length}.` : "",
        );
        failed = true;
      }
    }
  }
  if (failed) return { ok: false };
  // Never reuse block offsets across views, even when both views borrow the same buffer.
  let indices = prev?.indices;
  if (!sameData) {
    const buffer = indices === null && (x as Float64Array).buffer;
    indices = buffer && buffer === (prev!.x as Float64Array).buffer ? null : undefined;
    // At most 264 KiB across all eager series. Smaller columns keep their lazy redraw index.
    if (indices !== null && n >= 65536 && n * ys.length <= 2 ** 21 && xOrder(x) === null)
      indices = [];
  }
  const {
    dataYMin: ymin,
    dataYMax: ymax,
    gaps,
    order,
  } = sameData ? prev : scanSeries(ys, n, x, sink, indices);
  if (order === false) return { ok: false };
  if (gaps) {
    reportGaps(sink, gaps);
    if (options.strict) return { ok: false };
  }
  const xDomain =
    options.xDomain ??
    (n ? xRange(xAt(x, order?.[0] ?? 0), xAt(x, order?.[n - 1] ?? n - 1), n) : [-1, 1]);
  const yDomain =
    options.yDomain ??
    (sameData && !prev.options.yDomain
      ? prev.yDomain
      : ymax >= ymin
        ? niceDomain(ymin, ymax, 5)
        : [0, 1]);
  return {
    ok: true,
    dirty: DIRTY_DATA,
    state: {
      options,
      sink,
      x,
      ys,
      order,
      n,
      names,
      colors,
      xDomain,
      yDomain,
      dataYMin: ymin,
      dataYMax: ymax,
      gaps,
      // A queued data update can be read before repaint. Keep the mounted plot's dimensions.
      plot: prev?.plot ?? null,
      // Fast patches use this only after data is painted. Repaints diff the last frame in accepted.
      spec: sameData ? prev.spec : null,
      locale: prev?.locale,
      indices,
    },
  };
}

function frameX(state: LineState, plot: Plot, domain = state.xDomain): FrameAxis {
  const [lo, hi] = domain,
    count = Math.max(2, Math.floor(plot.width / 80));
  const axis = state.options.xAxis,
    custom = axis?.ticks;
  let ticks: readonly number[] | undefined;
  if (custom)
    lineCallback(state.sink, () => {
      try {
        ticks = custom(lo, hi, count);
      } catch {
        report(
          state.sink,
          { code: "AX199", severity: "warning", field: "xAxis.ticks" },
          __DEV__ ? "xAxis.ticks threw an error; falling back to default linear ticks." : "",
        );
      }
    });
  return {
    ticks: ticks ?? linearTicks(lo, hi, count),
    format: formats(state)[0],
    label: axis?.label,
  };
}

function axisFormat(state: LineState, axis: "x" | "y", prev?: LineState): FrameAxis["format"] {
  const { options, sink, locale } = state;
  const key = `${axis}Format` as const,
    axisKey = `${axis}Axis` as const;
  const alias = options[key],
    raw = options[axisKey]?.format,
    custom = alias ?? raw;
  if (
    prev?.formats &&
    prev.locale === locale &&
    prev.sink === sink &&
    prev.options[key] === alias &&
    prev.options[axisKey]?.format === raw
  )
    return prev.formats[axis === "x" ? 0 : 1];
  let reported = false;
  return (v) => {
    if (!custom || !Number.isFinite(v)) return text(v, locale);
    return lineCallback(sink, () => {
      try {
        return String(custom(v));
      } catch {
        if (!reported) {
          reported = true;
          const field = alias ? key : axisKey + ".format";
          report(
            sink,
            { code: "AX160", severity: "warning", field },
            __DEV__ ? `${field} threw an error; falling back to default formatting.` : "",
          );
        }
        return formatNumber(v, locale);
      }
    });
  };
}

function formats(state: LineState, prev?: LineState) {
  return (state.formats ??= [axisFormat(state, "x", prev), axisFormat(state, "y", prev)]);
}

function viewSpec(state: LineState, spec: LineFrame, xDomain: FrameSpec["xDomain"]): LineFrame {
  return { ...spec, xDomain, x: frameX(state, spec.plot, xDomain) };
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

function paintView(state: LineState, frame: LineFrame) {
  const next = viewSpec(state, frame, state.xDomain);
  renderLinePaths(state, frame.series, frame.plot);
  renderXTicks(frame.xGroup, next);
  state.spec = next;
}

function mountedFrame(state: LineState, svg: Element) {
  const frame = state.spec;
  return state.plot &&
    frame &&
    frame.series === svg.children[4] &&
    frame.xGroup === svg.children[2] &&
    frame.series.children.length === state.ys.length
    ? frame
    : null;
}

export const lineDriver: TableDriver<LineOptions, LineState, LinePoint, LineStreamDelta> = {
  cssTheme: true,
  preservesOverlay: true,
  kind: "line",
  defaultLookupMode: "x",
  prepare,
  measureAndRender(state, env, svg, dirty) {
    const prev = accepted.get(svg),
      frame = prev?.spec;
    accepted.set(svg, state);
    const dpr = env.dpr ?? 1;
    if (!(dirty & 3) && state.plot && state.dpr === dpr) return;
    state.dpr = dpr;
    const w = env.width,
      h = env.height,
      width = w - 60,
      height = h - 40;
    if (!(width > 1 && height > 1) || !Number.isFinite(width + height)) {
      state.plot = state.spec = null;
      clearSvg(svg);
      return;
    }
    if (state.locale !== env.locale) {
      state.locale = env.locale;
      state.formats = undefined;
    }
    const { xDomain, yDomain, options } = state;
    const [, formatY] = formats(state, prev);
    const sameY =
      frame &&
      frame.plot.left + frame.plot.width === w - 12 &&
      frame.plot.height === height &&
      sameDomain(frame.yDomain, yDomain) &&
      frame.y.format === formatY &&
      frame.y.label === options.yAxis?.label;
    if (sameY) {
      state.plot = frame.plot;
      paintView(state, frame);
      return;
    }
    const plot = (state.plot = { left: 48, top: 12, width, height });
    const y = fitYAxis(plot, w, {
      ticks: linearTicks(...yDomain, Math.max(2, Math.floor(plot.height / 40))),
      format: formatY,
      label: options.yAxis?.label,
    });
    const spec = { plot, xDomain, yDomain, y, x: frameX(state, plot) };
    const vb = `0 0 ${w} ${h}`;
    if (svg.getAttribute("viewBox") !== vb) svg.setAttribute("viewBox", vb);
    const series = renderFrame(svg, spec);
    renderLinePaths(state, series, plot);
    state.spec = { ...spec, series, xGroup: svg.children[2]! };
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
      if (Number.isFinite(v))
        dots.push({
          x,
          y: project(v!, state.yDomain, plot.top + plot.height, -plot.height),
          color: state.colors[s]!,
        });
    }
    return { x, top: plot.top, height: plot.height, dots };
  },
  geometry: (s) => (s.plot ? { plot: s.plot, xDomain: s.xDomain, yDomain: s.yDomain } : null),
  viewFast(state, domain, svg) {
    const frame = mountedFrame(state, svg);
    if (!isFinitePair(domain) || !frame) return false;
    state.xDomain = [domain[0], domain[1]];
    paintView(state, frame);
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
    const spec = mountedFrame(state, svg);
    const [ylo, yhi] = state.yDomain;
    const { x: dx, series: ys, count: n, xMin, xMax, yMin, yMax } = delta;
    const fixedY = !!state.options.yDomain;
    const inY = yMin >= ylo && yMax <= yhi;
    if (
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
      if (ys.some((y) => y.length < n)) return false;
      const extent = scanSeries(ys, n, dx);
      ymin = extent.dataYMin;
      ymax = extent.dataYMax;
      if (extent.order !== null || extent.gaps || (!fixedY && (ymin < ylo || ymax > yhi)))
        return false;
    }
    if (gaps && state.options.strict) return false;
    const { series, xGroup, plot } = spec;
    const xDomain = state.options.xDomain ?? xRange(xMin, xMax, n);
    const nextSpec = sameDomain(xDomain, spec.xDomain) ? spec : viewSpec(state, spec, xDomain);
    const chunked = inY && trusted?.paint(state, series, xDomain);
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
      renderXTicks(xGroup, nextSpec);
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
