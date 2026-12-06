import { cachedNumberFormat, formatReadout, tickText } from "../format/fast.js";
import { mount } from "../shell/index.js";
import { initialAttrs } from "../shell/dom.js";
import { adoptCursors, beginCursor, type SvgCursor } from "./cursor.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  ChartDriver,
  Diagnostic,
  DiagnosticSink,
  FeatureIdCheck,
  FocusCoords,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  RenderEnv,
  ShellChart,
  ShellHost,
  SyncKey,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import {
  boxPath,
  clampIndex,
  categoryTicks,
  diskPath,
  inPlot,
  opaquePaint,
  pointGridLookup,
  resolveOrderedX,
  round,
  safeFormat,
  sortFiniteX,
  xReadout,
} from "./basic-cartesian.js";
import {
  clearSvg,
  color,
  dotFocus,
  nameOf,
  navigateIndex,
  noHit,
  pageOf,
  report,
  type BasicOptions,
} from "./basic-core.js";
import {
  domainOf,
  linearTicks,
  lowerBound,
  project,
  renderLineFrame,
  zeroGridPath,
  fitTick,
  fitYAxis,
  validDomain,
  type Domain,
  type FrameAxis,
  type Plot,
} from "./cartesian-core.js";
import { doubles, finite } from "../stats/numeric.js";
import { isRegularX } from "../features/regular-x.js";
import { boxOf, violinOf, type Box, type Violin } from "./cartesian-density.js";

type Side = "left" | "right";
type Scale = "linear" | "log";
interface LayerStyle {
  readonly name?: string;
  readonly yAxis?: Side;
  readonly color?: string;
}
interface XY {
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
}
interface Range {
  readonly low: ArrayLike<number>;
  readonly high: ArrayLike<number>;
}
interface Group {
  readonly label: string;
  readonly values: ArrayLike<number>;
}
type BaselineLayer = LayerStyle & XY & { readonly kind: "area" | "bar" };
type OtherLayer = LayerStyle &
  (
    | (XY & { readonly kind: "line" })
    | (XY & { readonly kind: "scatter"; readonly radius?: number; readonly opacity?: number })
    | (Range & { readonly kind: "band"; readonly x: ArrayLike<number> })
    | (XY & Range & { readonly kind: "errorBar" })
    | { readonly kind: "boxplot" | "violin"; readonly groups: readonly Group[] }
  );

export type CartesianLayer = BaselineLayer | OtherLayer;

interface AxisOptions {
  readonly label?: string;
  readonly unit?: string;
  readonly format?: (value: number) => string;
}
interface CartesianBase extends BasicOptions {
  readonly xDomain?: Domain;
  readonly yDomain?: Domain;
  readonly yRightDomain?: Domain;
  readonly xAxis?: AxisOptions;
  readonly yAxis?: AxisOptions;
  readonly yRightAxis?: AxisOptions;
}

export type CartesianOptions = CartesianBase &
  (
    | {
        readonly yScale?: "linear";
        readonly yRightScale?: "linear";
        readonly layers: readonly CartesianLayer[];
      }
    | {
        readonly yScale: "log";
        readonly yRightScale?: "linear";
        readonly layers: readonly (OtherLayer | (BaselineLayer & { readonly yAxis: "right" }))[];
      }
    | {
        readonly yScale?: "linear";
        readonly yRightScale: "log";
        readonly layers: readonly (OtherLayer | (BaselineLayer & { readonly yAxis?: "left" }))[];
      }
    | {
        readonly yScale: "log";
        readonly yRightScale: "log";
        readonly layers: readonly OtherLayer[];
      }
  );

export interface CartesianPoint {
  readonly kind: CartesianLayer["kind"];
  readonly layerIndex: number;
  readonly layerName: string;
  readonly pointIndex: number;
  readonly yAxis: Side;
  readonly x: number;
  readonly y?: number;
  readonly low?: number;
  readonly high?: number;
  readonly label?: string;
  readonly values?: ArrayLike<number>;
  readonly box?: Box;
  readonly plotted: boolean;
}

interface Distribution {
  readonly g: Group;
  readonly n: number;
  readonly m: number;
  readonly b?: Box;
  readonly violin?: Violin;
}
/** Internal prepared layer. */
interface Layer {
  readonly k: CartesianLayer["kind"];
  readonly c?: string;
  readonly i: number;
  readonly nm: string;
  readonly s: Side;
  readonly x: ArrayLike<number>;
  readonly y?: ArrayLike<number>;
  readonly lo?: ArrayLike<number>;
  readonly hi?: ArrayLike<number>;
  readonly groups?: readonly Distribution[];
  readonly gr?: readonly number[];
  readonly o: Uint32Array | null;
  readonly a: number;
  readonly b: number;
  readonly ta: number;
  readonly tb: number;
  readonly u: boolean;
  readonly r: number;
  readonly op: number;
  readonly sp: number;
  readonly mn: number;
  readonly mx: number;
  readonly lt: number;
}
/** Internal axis state (r=raw, d=domain, s=scale, o=options). */
interface Axis {
  readonly r: Domain;
  readonly d: Domain;
  readonly s: Scale;
  readonly o?: AxisOptions;
}
/** Internal driver state. */
interface CartesianState {
  readonly o: CartesianOptions;
  readonly sk: DiagnosticSink;
  readonly layers: readonly Layer[];
  readonly n: number;
  readonly tn: number;
  readonly xd: Domain;
  readonly l: Axis;
  readonly r: Axis | null;
  readonly lb: readonly string[];
  readonly error: boolean;
  readonly hd: boolean;
  readonly nt: string;
  lc: string;
  formatX?: NumberText;
  plot: Plot | null;
  nr: boolean;
}

const baseline = (k: CartesianLayer["kind"]): boolean => k === "bar" || k === "area";
const floorOf = (s: Scale): number => (s === "log" ? 0 : -Infinity);
const valid = (v: number | undefined, floor: number): v is number => finite(v) && v! > floor;
const rankAt = (l: Layer, rank: number): number => l.o?.[rank] ?? rank;
const sortedX = (l: Layer, rank: number): number => {
  const x = l.x[rankAt(l, rank)]!;
  return finite(x) ? x : Infinity;
};
const midpoint = (a: number, b: number): number =>
  a === b ? a : finite(b - a) ? a + (b - a) / 2 : a / 2 + b / 2;

function logValue(v: number, origin: number): number {
  const delta = (v - origin) / origin;
  return Math.abs(delta) <= 0.5
    ? Math.log1p(delta) * Math.LOG10E
    : Math.log10(v) - Math.log10(origin);
}
const yPixel = (axis: Axis, plot: Plot, value: number): number =>
  project(
    axis.s === "log" ? logValue(value, axis.r[0]) : value,
    axis.d,
    plot.top + plot.height,
    -plot.height,
  );

function logDomain(min: number, max: number): Domain {
  if (min > max) return [1, 10];
  let lo = Math.min(min, Math.max(Number.MIN_VALUE, 10 ** Math.floor(Math.log10(min))));
  let hi = Math.max(max, Math.min(Number.MAX_VALUE, 10 ** Math.ceil(Math.log10(max))));
  if (lo === hi) {
    lo = Math.max(Number.MIN_VALUE, lo / 10);
    hi = Math.min(Number.MAX_VALUE, hi * 10);
  }
  return [lo, hi];
}

function yAt(
  layer: Pick<Layer, "groups" | "lo" | "hi" | "y">,
  i: number,
  floor: number,
): number {
  if (layer.groups) {
    const g = layer.groups[i];
    return g?.n ? (g.b?.median ?? g.m) : NaN;
  }
  const lo = layer.lo?.[i],
    hi = layer.hi?.[i];
  if (layer.lo && (!valid(lo, floor) || !valid(hi, floor))) return NaN;
  const y = layer.y ? layer.y[i] : midpoint(lo!, hi!);
  return valid(y, floor) ? y : NaN;
}

function prepare(
  options: CartesianOptions,
  sink: DiagnosticSink,
): ReturnType<ChartDriver<CartesianOptions, CartesianState, CartesianPoint>["prepare"]> {
  let flagged = false,
    error = false,
    omitted = 0,
    reversed = 0;
  const validation: DiagnosticSink = {
    report(d) {
      flagged ||= d.severity !== "hint";
      error ||= d.severity === "error" && d.code !== "AX108";
      if (d.code === "AX171" || d.code === "AX103") omitted += d.count ?? 1;
      if (d.code === "AX176") reversed += d.count ?? 1;
      sink.report(d);
    },
  };
  const emit = (
    severity: Diagnostic["severity"],
    code: Diagnostic["code"],
    field: string,
    msg: string,
    count?: number,
    index?: number,
  ): void => {
    const d: Record<string, unknown> = { code, severity, field };
    if (count !== undefined) d.count = count;
    if (index !== undefined) d.index = index;
    report(validation, d as unknown as Diagnostic, msg);
  };
  const err = emit.bind(null, "error");
  const wrn = emit.bind(null, "warning");
  const scale = (v: Scale | undefined, f: string): Scale => {
    if (v !== undefined && v !== "linear" && v !== "log")
      err("AX174", f, __DEV__ ? "The axis scale must be linear or log." : "");
    return v === "log" ? "log" : "linear";
  };
  const scales = [scale(options.yScale, "left"), scale(options.yRightScale, "right")] as const;
  const ext = [0, 1].map(() => ({ min: Infinity, max: -Infinity, zero: false, rows: 0 }));
  // One ordinal per label keeps grouped layers aligned even when their group order differs.
  const labels: string[] = [],
    positions = new Map<string, number>(),
    layers: Layer[] = [];
  let total = 0,
    tableTotal = 0,
    xMin = Infinity,
    xMax = -Infinity,
    barPad = Infinity,
    hasData = false;
  if (options.layers.length > 8)
    report(
      sink,
      { code: "AX130", severity: "warning", count: options.layers.length },
      __DEV__ ? "More than eight layers share the chart." : "",
    );
  for (let index = 0; index < options.layers.length; index++) {
    const input = options.layers[index]!,
      { kind } = input,
      side = input.yAxis ?? "left",
      field = `layers[${index}]`;
    // An untyped caller's misspelt kind has no drawing branch: unreported, it reaches the distribution renderer
    // without groups and throws mid-render. Reported, the chart shows its error state and the table keeps the rows.
    if (!/^(line|area|bar|scatter|band|errorBar|boxplot|violin)$/.test(kind))
      err("AX199", field, __DEV__ ? `Unknown layer kind ${JSON.stringify(kind)}.` : "");
    if (side !== "left" && side !== "right")
      err("AX174", field, __DEV__ ? "The layer must use the left or right axis." : "");
    const axisIndex = side === "right" ? 1 : 0,
      floor = floorOf(scales[axisIndex]),
      extent = ext[axisIndex]!;
    let usable = true,
      groups: Distribution[] | undefined,
      groupRows: number[] | undefined,
      x: ArrayLike<number>,
      y: ArrayLike<number> | undefined,
      low: ArrayLike<number> | undefined,
      high: ArrayLike<number> | undefined;
    let min = Infinity,
      max = -Infinity,
      last = NaN,
      missingX = 0,
      n = 0,
      swapped = 0;
    const include = (v: number): void => {
      if (v < min) min = v;
      if (v > max) max = v;
    };
    const fieldNotes = (key: string, bad: number, nonpos: number, first: number): void => {
      const f = `${field}.${key}`;
      if (bad) wrn("AX103", f, __DEV__ ? "Non-finite values are gaps." : "", bad, first);
      if (nonpos) wrn("AX171", f, __DEV__ ? "A log axis only plots positive values." : "", nonpos);
    };
    if ("groups" in input) {
      const groupX = new Float64Array(input.groups.length);
      groups = [];
      groupRows = [0];
      let missing = 0,
        nonpos = 0,
        first = -1;
      for (let i = 0; i < input.groups.length; i++) {
        const group = input.groups[i]!;
        let pos = positions.get(group.label);
        if (pos === undefined) positions.set(group.label, (pos = labels.push(group.label) - 1));
        groupX[i] = pos;
        const { values } = group;
        // The drawn samples are kept once here, in input order, so the box and violin skip a second filtering scan.
        const kept = doubles(values.length);
        let count = 0,
          lo = Infinity,
          hi = -Infinity,
          mean = 0;
        for (let j = 0; j < values.length; j++) {
          const v = values[j]!;
          if (!finite(v)) {
            if (first < 0) first = j;
            missing++;
          } else if (v <= floor) nonpos++;
          else {
            if (v < lo) lo = v;
            if (v > hi) hi = v;
            kept[count++] = v;
            const delta = v - mean;
            mean = finite(delta) ? mean + delta / count : mean * (1 - 1 / count) + v / count;
          }
        }
        const samples = kept.subarray(0, count);
        const b = count && kind === "boxplot" ? boxOf(samples) : undefined;
        const violin = count && kind === "violin" ? violinOf(samples, lo, hi, floor) : undefined;
        if (count) {
          include(lo);
          include(hi);
          hasData = true;
        }
        if (violin) {
          extent.min = Math.min(extent.min, violin.grid[0]!);
          extent.max = Math.max(extent.max, violin.grid.at(-1)!);
        }
        groups.push({ g: group, n: count, m: mean, b, violin });
        groupRows.push(groupRows[i]! + Math.max(1, values.length));
        n += values.length;
      }
      x = groupX;
      fieldNotes("values", missing, nonpos, first);
      extent.rows += n;
    } else {
      const rec = input as Partial<Record<"x" | "y" | "low" | "high", ArrayLike<number>>>;
      x = input.x;
      y = rec.y;
      low = rec.low;
      high = rec.high;
      for (const key of ["x", "y", "low", "high"] as const) {
        const col = rec[key];
        if (!col) continue;
        if (col.length !== x.length) {
          err("AX100", `${field}.${key}`, __DEV__ ? "The layer columns must have the same length." : "", col.length);
          usable = false;
        }
        n = Math.max(n, col.length);
        let bad = 0,
          nonpos = 0,
          first = -1;
        for (let i = 0; i < col.length; i++) {
          const v = col[i]!;
          if (!finite(v)) {
            if (!bad++) first = i;
          } else if (key !== "x") v <= floor ? nonpos++ : include(v);
        }
        if (key === "x") missingX = bad;
        else extent.rows += col.length;
        fieldNotes(key, bad, nonpos, first);
      }
      if (baseline(kind)) {
        if (!floor) {
          err("AX173", field, __DEV__ ? "Bar and area layers require a linear axis with a zero baseline." : "");
          usable = false;
        }
        extent.zero = true;
      }
      if (low && high) {
        for (let i = 0; i < Math.min(low.length, high.length); i++)
          if (finite(low[i]) && finite(high[i]) && low[i]! > high[i]!) swapped++;
        if (swapped)
          wrn("AX176", field, __DEV__ ? "Reversed bounds are drawn in ascending order. The table retains the supplied order." : "", swapped);
      }
    }
    const unique = kind === "line" || baseline(kind);
    const regular = unique && !missingX && isRegularX(x);
    let sorted = regular ? null : sortFiniteX(x);
    if (unique && !regular) {
      for (let rank = 1; rank < x.length - missingX; rank++) {
        const i = sorted?.[rank] ?? rank;
        if (x[i] !== x[sorted?.[rank - 1] ?? rank - 1]) continue;
        err(
          "AX108",
          `${field}.x`,
          __DEV__
            ? missingX
              ? "Duplicate x positions cannot be drawn in this layer."
              : `x holds the value ${x[i]} twice; a line cannot pass through both.`
            : "",
          undefined,
          i,
        );
        usable = false;
        sorted = null;
        break;
      }
    }
    let spacing = Infinity,
      prev = -Infinity;
    const probe = { groups, lo: low, hi: high, y };
    if (usable) {
      for (let k = 0; k < x.length - missingX; k++) {
        const i = sorted?.[k] ?? k,
          v = x[i]!;
        if (v > prev) spacing = Math.min(spacing, v - prev);
        prev = v;
        if (v < xMin) xMin = v;
        if (v > xMax) xMax = v;
        const val = yAt(probe, i, floor);
        if (valid(val, floor)) (last = val), (hasData = true);
      }
      if (kind === "bar" && x.length > missingX) barPad = Math.min(barPad, finite(spacing) ? spacing : 1);
      extent.min = Math.min(extent.min, min);
      extent.max = Math.max(extent.max, max);
    }
    const size = groups ? x.length : n,
      tableSize = groupRows?.at(-1) ?? n;
    let radius = 3,
      opacity = 1;
    if (kind === "scatter") {
      if (input.radius !== undefined)
        if (finite(input.radius) && input.radius > 0) radius = input.radius;
        else wrn("AX150", `${field}.radius`, __DEV__ ? "Scatter radius must be finite and positive." : "");
      if (input.opacity !== undefined)
        if (finite(input.opacity) && input.opacity >= 0 && input.opacity <= 1) opacity = input.opacity;
        else wrn("AX150", `${field}.opacity`, __DEV__ ? "Scatter opacity must be between zero and one." : "");
    }
    layers.push({
      k: kind,
      c: input.color,
      i: index,
      nm: nameOf(input.name, index),
      s: side,
      x,
      y,
      lo: low,
      hi: high,
      groups,
      gr: groupRows,
      o: sorted,
      a: total,
      b: (total += size),
      ta: tableTotal,
      tb: (tableTotal += tableSize),
      u: usable,
      r: radius,
      op: opacity,
      sp: spacing,
      mn: min,
      mx: max,
      lt: last,
    });
  }
  const axisFor = (i: 0 | 1, pinned: Domain | undefined, opt: AxisOptions | undefined): Axis => {
    const { min, max, zero, rows } = ext[i]!,
      side: Side = i ? "right" : "left",
      sc = scales[i],
      log = sc === "log";
    if (log && !pinned && rows && !(max > 0))
      err("AX172", side, __DEV__ ? "A log axis needs a positive value or a positive pinned domain." : "");
    if (pinned) {
      if (!validDomain(pinned) || pinned[0] <= floorOf(sc)) {
        err(
          log ? "AX170" : "AX199",
          side,
          __DEV__ ? "The axis domain needs two increasing finite values, both positive on a log scale." : "",
        );
        pinned = undefined;
      } else if (zero && !log && (pinned[0] > 0 || pinned[1] < 0)) {
        wrn("AX110", side, __DEV__ ? "The value domain was widened to include zero." : "");
        pinned = [Math.min(0, pinned[0]), Math.max(0, pinned[1])];
      }
    }
    const raw =
      pinned ?? (log ? logDomain(min, max) : domainOf(zero ? Math.min(0, min) : min, zero ? Math.max(0, max) : max));
    return { s: sc, r: raw, o: opt, d: log ? [0, logValue(raw[1], raw[0])] : raw };
  };
  const left = axisFor(0, options.yDomain, options.yAxis);
  const right = layers.some((l) => l.s === "right")
    ? axisFor(1, options.yRightDomain, options.yRightAxis)
    : null;
  let pinnedX = options.xDomain;
  if (pinnedX && !validDomain(pinnedX)) {
    err("AX199", "xDomain", __DEV__ ? "The x domain needs two increasing finite values." : "");
    pinnedX = undefined;
  }
  if (options.strict && flagged) return { ok: false };
  const pad = Math.max(labels.length ? 0.5 : 0, finite(barPad) ? barPad / 2 : 0),
    xDomain =
      pinnedX ?? domainOf(Math.max(-Number.MAX_VALUE, xMin - pad), Math.min(Number.MAX_VALUE, xMax + pad), false),
    note = [
      omitted && `Values not shown: ${omitted}. See table.`,
      reversed && `Reversed ranges drawn in ascending order: ${reversed}. See table.`,
      layers.some((l) => !l.u) && "Some layers could not be drawn. See table.",
    ]
      .filter(Boolean)
      .join(" ");
  return {
    ok: true,
    dirty: 31,
    state: {
      o: options,
      sk: sink,
      layers,
      n: total,
      tn: tableTotal,
      xd: xDomain,
      l: left,
      r: right,
      lb: labels,
      error,
      hd: hasData,
      nt: note,
      lc: "en",
      plot: null,
      nr: false,
    },
  };
}

const axisOf = (s: CartesianState, l: Layer): Axis => (l.s === "right" ? s.r : null) ?? s.l;
// An untyped caller's bigint cell is already an AX103 gap, but float arithmetic on it throws mid-render and blanks
// every layer. Reading it as NaN leaves it the one-cell gap the diagnostic promised.
const num = (v: number): number => (finite(v) ? v : NaN);
const pxOf = (s: CartesianState, plot: Plot, v: number): number =>
  project(num(v), s.xd, plot.left, plot.width);
const layerY = (s: CartesianState, l: Layer, plot: Plot, i: number): number => {
  const a = axisOf(s, l);
  return yPixel(a, plot, yAt(l, i, floorOf(a.s)));
};

const coord = (x: number, y: number): string => `${round(x)},${round(y)}`;
const disk = (x: number, y: number, r: number): string => diskPath(round(x - r), round(y), r);

function symbol(x: number, y: number, shape: number): string {
  const s = shape & 3;
  return !s
    ? disk(x, y, 2.5)
    : s === 1
      ? boxPath(round(x - 2.5), round(y - 2.5), 5, 5)
      : `M${coord(x, y - (s === 2 ? 3.5 : 3))}${s === 2 ? "l3.5,3.5l-3.5,3.5l-3.5,-3.5Z" : "l3.5,6h-7Z"}`;
}

function envelope(
  state: CartesianState,
  layer: Layer,
  plot: Plot,
  ratio: number,
): readonly [string, string] {
  const axis = axisOf(state, layer),
    floor = floorOf(axis.s),
    band = layer.k === "band",
    filled = layer.k !== "line",
    count = layer.x.length;
  const at = (k: number): number => sortedX(layer, k);
  const start = Math.max(0, lowerBound(count, state.xd[0], at) - 1);
  const end = Math.min(count, lowerBound(count, state.xd[1], at, true) + 1);
  const dense = end - start > 2 * plot.width * ratio;
  const w = new Uint32Array(6);
  let run = "",
    rev = "",
    d = "",
    markers = "",
    col = Infinity,
    first = -1,
    last = -1,
    markerX = -Infinity,
    markerRank = -1,
    loMin = Infinity,
    loMax = -Infinity,
    hiMin = Infinity,
    hiMax = -Infinity;

  const upper = (i: number): number =>
    band ? Math.max(num(layer.lo![i]!), num(layer.hi![i]!)) : layer.y![i]!;
  const lower = (i: number): number =>
    band ? Math.min(num(layer.lo![i]!), num(layer.hi![i]!)) : 0;
  const px = (i: number): number => pxOf(state, plot, layer.x[i]!);
  const py = (v: number): number => yPixel(axis, plot, v);
  const mark = (rank: number): void => {
    const i = rankAt(layer, rank),
      x = px(i),
      y = py(band ? midpoint(layer.lo![i]!, layer.hi![i]!) : upper(i));
    if (finite(x) && finite(y)) markers += symbol(x, y, layer.i);
    markerX = x;
    markerRank = rank;
  };
  const append = (rank: number): void => {
    const i = rankAt(layer, rank),
      x = px(i);
    run += (run ? "L" : "M") + coord(x, py(upper(i)));
    if (filled) rev = "L" + coord(x, py(lower(i))) + rev;
  };
  const flush = (): void => {
    if (first < 0) return;
    w.sort();
    for (let j = 0; j < 6; j++) if (!j || w[j] !== w[j - 1]) append(w[j]!);
    first = -1;
  };
  const close = (): void => {
    flush();
    if (run) {
      d += run + (filled ? rev + "Z" : "");
      if (last !== markerRank) mark(last);
    }
    run = rev = "";
    last = -1;
    markerX = -Infinity;
  };
  for (let k = start; k < end; k++) {
    const i = rankAt(layer, k),
      x = px(i),
      lo = lower(i),
      hi = upper(i);
    if (
      !finite(x) ||
      !valid(hi, floor) ||
      (filled && !valid(lo, floor)) ||
      !finite(py(hi)) ||
      (filled && !finite(py(lo)))
    ) {
      close();
      continue;
    }
    last = k;
    if (!band && x - markerX >= 52) mark(k);
    if (!dense) {
      append(k);
      continue;
    }
    const pixel = Math.floor(x * ratio);
    if (first < 0 || pixel !== col) {
      flush();
      first = k;
      col = pixel;
      w.fill(k);
      loMin = loMax = lo;
      hiMin = hiMax = hi;
      continue;
    }
    if (lo < loMin) (loMin = lo), (w[1] = k);
    if (lo > loMax) (loMax = lo), (w[2] = k);
    if (hi < hiMin) (hiMin = hi), (w[3] = k);
    if (hi > hiMax) (hiMax = hi), (w[4] = k);
    w[5] = k;
  }
  close();
  return [d, markers];
}

function layerPaths(
  state: CartesianState,
  layer: Layer,
  plot: Plot,
  ratio: number,
  group: SvgCursor,
  env: RenderEnv,
): void {
  const kind = layer.k,
    axis = axisOf(state, layer),
    floor = floorOf(axis.s),
    py = (v: number): number => yPixel(axis, plot, v),
    paint = env.theme.forcedColors
      ? "CanvasText"
      : (layer.c ?? env.theme.values[`--axylo-series-${(layer.i % 8) + 1}`] ?? color(layer.i));
  const path = (
    d: string,
    fill: string,
    stroke: string,
    opacity = 1,
    cls = `axylo-${kind}`,
    dash: string | null = null,
  ): void => {
    // The dash rides in the same write so a retained path loses it when the next pass no longer dashes.
    if (d)
      group.write("path", {
        class: cls,
        d,
        fill,
        stroke,
        "stroke-width": 1.5,
        "fill-opacity": opacity,
        "stroke-dasharray": dash,
      });
  };
  if (kind === "line" || kind === "area" || kind === "band") {
    const [d, markers] = envelope(state, layer, plot, ratio);
    path(
      d,
      kind === "line" ? "none" : paint,
      paint,
      0.19,
      undefined,
      env.theme.forcedColors || layer.i >= 8
        ? `${2 + 2 * (layer.i % 8)} ${2 + ((layer.i >> 3) & 3)}`
        : null,
    );
    path(markers, paint, "none", 1, "axylo-cartesian-marker");
    return;
  }
  if (kind === "scatter") {
    if (!layer.op) return;
    const opaque = layer.op === 1 && opaquePaint(paint),
      occupied = new Map<string, number>(),
      r = Math.max(0.01, round(Math.min(layer.r, Math.max(plot.width, plot.height) * 2))),
      paths: string[] = [];
    for (let k = 0; k < layer.x.length; k++) {
      const i = rankAt(layer, k),
        v = layer.y![i]!;
      if (!valid(v, floor)) continue;
      let x = pxOf(state, plot, layer.x[i]!),
        y = py(v);
      if (!inPlot(plot, x, y, r)) continue;
      let bank = 0;
      if (opaque) {
        const ix = Math.round(x * ratio),
          iy = Math.round(y * ratio),
          key = `${ix},${iy}`;
        if (occupied.has(key)) continue;
        occupied.set(key, 0);
        x = ix / ratio;
        y = iy / ratio;
      } else {
        const sz = 2 * r + 0.02,
          cx = Math.floor(x / sz),
          cy = Math.floor(y / sz);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++)
            bank = Math.max(bank, (occupied.get(`${cx + dx},${cy + dy}`) ?? -1) + 1);
        occupied.set(`${cx},${cy}`, bank);
      }
      paths[bank] = (paths[bank] ?? "") + disk(x, y, r);
    }
    for (const d of paths) path(d, paint, "none", layer.op);
    return;
  }
  const bar = kind === "bar",
    cap = Math.min(12, Math.max(3, Math.abs(pxOf(state, plot, 1) - pxOf(state, plot, 0)) * 0.22)),
    zero = bar ? py(0) : 0,
    sp = finite(layer.sp) ? layer.sp : 1,
    width =
      bar
        ? Math.max(
            0.5,
            Math.min(
              plot.width * 0.8,
              Math.abs(project(sp, state.xd, 0, plot.width) - project(0, state.xd, 0, plot.width)) * 0.75 || 1 / ratio,
            ),
          )
        : 0;
  let body = "",
    stroke = "",
    marks = "";
  for (let k = 0; k < layer.x.length; k++) {
    const i = rankAt(layer, k),
      x = pxOf(state, plot, layer.x[i]!);
    if (!finite(x)) continue;
    const v = yAt(layer, i, floor);
    if (bar) {
      if (!finite(v)) {
        stroke += `M${coord(x - width / 4, zero + 2)}l${round(width / 2)},-4`;
        continue;
      }
      const y = py(v),
        h = Math.max(0.75, Math.abs(y - zero));
      if (finite(y) && finite(zero) && finite(h))
        body += boxPath(round(x - width / 2), round(Math.min(y, zero)), round(width), round(h));
      continue;
    }
    if (!finite(v)) continue;
    if (kind === "errorBar") {
      const y = py(v),
        lo = py(layer.lo![i]!),
        hi = py(layer.hi![i]!);
      if (!finite(y) || !finite(lo) || !finite(hi)) continue;
      const w = Math.min(5, cap);
      stroke += `M${coord(x, lo)}L${coord(x, hi)}M${coord(x - w, lo)}h${2 * w}M${coord(x - w, hi)}h${2 * w}`;
      marks += disk(x, y, 2.75);
    } else {
      const dist = layer.groups![i]!;
      if (dist.b) {
        const { q1, median, q3, low, high, outliers } = dist.b,
          a = py(q3),
          b = py(q1),
          mid = py(median),
          lo = py(low),
          hi = py(high);
        if (!finite(a + b + mid + lo + hi)) continue;
        const rx = round(x),
          rh = round(hi),
          rl = round(lo),
          rc = round(cap),
          c2 = round(2 * cap),
          cx2 = round(x - cap / 2);
        body += boxPath(round(x - cap), round(a), c2, round(b - a));
        stroke += `M${rx},${round(a)}V${rh}M${rx},${round(b)}V${rl}M${cx2},${rh}h${rc}M${cx2},${rl}h${rc}M${round(x - cap)},${round(mid)}h${c2}`;
        for (const out of outliers) {
          const y = py(out);
          if (finite(y)) marks += disk(x, y, 2.5);
        }
      } else if (dist.violin?.peak) {
        const { grid, density, peak } = dist.violin;
        let fwd = "",
          rev = "";
        for (let j = 0; j < grid.length; j++) {
          const y = py(grid[j]!),
            w = (cap * 1.5 * density[j]!) / peak;
          if (!finite(y)) continue;
          fwd += (fwd ? "L" : "M") + coord(x + w, y);
          rev = "L" + coord(x - w, y) + rev;
        }
        if (fwd) body += fwd + rev + "Z";
      }
    }
  }
  path(body, paint, bar ? "none" : paint, bar ? 1 : 0.22);
  path(stroke, "none", paint, 1, kind === "errorBar" ? "axylo-errorBar" : `axylo-${kind}-stroke`);
  path(marks, paint, "none", 1, `axylo-${kind}-point`);
}

function frameAxis(
  axis: Axis,
  count: number,
  locale: string,
  sink: DiagnosticSink,
  field: string,
): FrameAxis {
  const { r: [lo, hi], d: domain, o: opt, s: scale } = axis;
  const ticks = scale === "linear" ? linearTicks(...domain, count) : [];
  if (scale === "log") {
    const first = Math.ceil(Math.log10(lo)),
      last = Math.floor(Math.log10(hi)),
      step = Math.max(1, Math.ceil((last - first + 1) / count));
    for (let p = first; p <= last; p += step) {
      const v = 10 ** p;
      if (v >= lo && v <= hi) ticks.push(logValue(v, lo));
    }
    if (ticks.length < 2) ticks.splice(0, ticks.length, ...domain);
  } else if (!ticks.length) ticks.push(...domain);
  const fmt = safeFormat(opt?.format, sink, field, (v) =>
    tickText(
      v,
      locale,
      cachedNumberFormat(locale, "c4", {
        maximumSignificantDigits: 4,
        notation: "compact",
      }).format,
    ),
  );
  return {
    ticks,
    label: opt?.unit ? `${opt.label ?? field} (${opt.unit})` : opt?.label,
    format: (t) =>
      fmt(
        scale === "linear"
          ? t
          : t === 0
            ? lo
            : t === domain[1]
              ? hi
              : 10 ** (Math.log10(lo) + t),
      ),
  };
}

function focusCoords(state: CartesianState, index: number): FocusCoords | null {
  const plot = state.plot,
    l = layerAt(state.layers, index, false);
  if (!plot || !l?.u) return null;
  const i = rankAt(l, index - l.a),
    x = l.x[i]!;
  return finite(x) ? dotFocus(pxOf(state, plot, x), layerY(state, l, plot, i)) : null;
}

const chartLabel = (s: CartesianState): string => s.o.label ?? "Cartesian chart";

function measureAndRender(
  state: CartesianState,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (!(dirty & 7) && state.plot) return;
  state.lc = env.locale;
  const w = finite(env.width) ? Math.max(0, env.width) : 0,
    h = finite(env.height) && env.height > 40 ? env.height : Math.max(160, Math.min(480, (w * 9) / 16)),
    axisW = (a: Axis | null): number => (a ? (a.o?.label || a.o?.unit ? 82 : 66) : 16),
    left = axisW(state.l),
    right = axisW(state.r),
    plot: Plot = { left, top: 16, width: w - left - right, height: h - 72 - (state.nt ? 18 : 0) },
    tickCount = Math.max(2, Math.floor(plot.height / 36)),
    y = fitYAxis(plot, w, frameAxis(state.l, tickCount, env.locale, state.sk, "Left Y")),
    rightAxis = state.r && frameAxis(state.r, tickCount, env.locale, state.sk, "Right Y"),
    // Long right ticks widen their margin like the left axis, or they print over the title and past the edge.
    rightTitle = rightAxis?.label ? 26 : 12,
    rightWidth = Math.max(
      right,
      Math.min(w * 0.35, Math.max(0, ...(rightAxis?.ticks.map((t) => rightAxis.format(t).length) ?? [])) * 7 + rightTitle),
    );
  plot.width -= rightWidth - right;
  state.plot = null;
  initialAttrs(svg, {
    viewBox: `0 0 ${Math.max(1, w)} ${h}`,
    width: w,
    height: h,
    "font-size": 12,
    fill: "currentColor",
    "aria-label": chartLabel(state),
  });
  const narrow = plot.width < 120 || plot.height < 80;
  if (narrow && !state.nr)
    report(state.sk, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
  state.nr = narrow;
  if (narrow || state.error || !state.hd) {
    if (svg.children[0]?.localName === "defs") clearSvg(svg);
    const notes = beginCursor(svg);
    if (w > 0) {
      notes.write(
        "text",
        { x: 8, y: Math.min(24, h / 2) },
        state.error ? "Chart data could not be plotted." : state.hd ? "View the data in the table." : "No data to plot.",
      );
      if (state.nt) notes.write("text", { x: 8, y: Math.min(42, h * 0.75) }, state.nt);
    }
    notes.finish();
    return;
  }
  state.plot = plot;
  const x = frameAxis(
    { r: state.xd, d: state.xd, s: "linear", o: state.o.xAxis },
    Math.max(2, Math.floor(plot.width / 85)),
    env.locale,
    state.sk,
    "X",
  );
  if (state.lb.length) {
    const ticks = categoryTicks(state.lb.length, Math.max(1, Math.floor(plot.width / 95)));
    const lim = Math.max(7, Math.floor(plot.width / Math.max(1, ticks.length) / 7)),
      half = lim >> 1;
    Object.assign(x, {
      ticks,
      format: (v: number) => {
        const s = state.lb[v] ?? "";
        return s.length <= lim ? s : s.slice(0, half) + "…" + s.slice(1 - half);
      },
    });
  }
  const root = renderLineFrame(svg, {
    plot,
    xDomain: state.xd,
    yDomain: state.l.d,
    x,
    y,
  }, zeroGridPath, undefined, true);
  const marks = beginCursor(root);
  const dpr = svg.ownerDocument.defaultView?.devicePixelRatio ?? 1,
    ratio = finite(dpr) && dpr > 0 ? dpr : 1;
  for (const l of state.layers)
    if (l.u) {
      const layer = beginCursor(
        marks.write("g", {
          class: "axylo-cartesian-layer",
          "data-kind": l.k,
          "data-series": l.i,
          "data-y-axis": l.s,
        }),
      );
      layerPaths(state, l, plot, ratio, layer, env);
      layer.finish();
    }
  marks.finish();
  const tail = beginCursor(svg);
  const axisLine = (out: SvgCursor, at: number): void => {
    out.write("path", {
      d: `M${at},${plot.top}v${plot.height}`,
      stroke: "currentColor",
      fill: "none",
    });
  };
  axisLine(tail, plot.left);
  if (state.r && rightAxis) {
    const edge = plot.left + plot.width,
      center = plot.top + plot.height / 2;
    const g = tail.write("g", { class: "axylo-axis axylo-y-right", "data-axis": "right" });
    const right = beginCursor(g);
    axisLine(right, edge);
    for (const t of rightAxis.ticks)
      right.write(
        "text",
        { x: edge + 6, y: project(t, state.r.d, plot.top + plot.height, -plot.height) + 4 },
        fitTick(rightAxis.format(t), rightWidth - rightTitle),
      );
    if (rightAxis.label)
      right.write(
        "text",
        {
          x: w - 12,
          y: center,
          "text-anchor": "middle",
          class: "axylo-axis-title",
          transform: `rotate(90 ${w - 12} ${center})`,
        },
        rightAxis.label,
      );
    right.finish();
  }
  if (state.nt) tail.write("text", { class: "axylo-note", x: 8, y: h - 25 }, state.nt);
  tail.finish();
}

const exact = (v: number | undefined, locale: string): string =>
  finite(v) ? formatReadout(v!, locale) : "No data";
const valueText = (s: CartesianState, axis: Axis, v: number | undefined): string =>
  finite(v) && axis.o?.unit ? `${exact(v, s.lc)} ${axis.o.unit}` : exact(v, s.lc);

function readX(s: CartesianState, x: number): string {
  s.formatX ??= xReadout(s.o, s.sk, (v) => exact(v, s.lc));
  return s.formatX(x);
}

function layerAt(layers: readonly Layer[], index: number, table: boolean): Layer | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  return layers[lowerBound(layers.length, index + 1, (i) => (table ? layers[i]!.tb : layers[i]!.b))];
}

function readPoint(state: CartesianState, index: number): KeyboardReading<CartesianPoint> | null {
  const l = layerAt(state.layers, index, false);
  if (!l) return null;
  const rank = index - l.a,
    i = rankAt(l, rank),
    axis = axisOf(state, l),
    dist = l.groups?.[i],
    box = dist?.b,
    x = l.x[i]!,
    low = l.lo?.[i],
    high = l.hi?.[i],
    y = l.y ? l.y[i] : dist?.n ? (box?.median ?? dist.m) : undefined,
    plotted = !state.error && l.u && finite(x) && finite(yAt(l, i, floorOf(axis.s)));
  const point: CartesianPoint = {
    layerIndex: l.i,
    layerName: l.nm,
    pointIndex: i,
    kind: l.k,
    yAxis: l.s,
    x,
    y,
    low,
    high,
    label: dist?.g.label,
    values: dist?.g.values,
    box,
    plotted,
  };
  const fmt = (n?: number): string => valueText(state, axis, n);
  const stats = dist
    ? box
      ? `Q1 ${fmt(box.q1)}, median ${fmt(box.median)}, Q3 ${fmt(box.q3)}, whiskers ${fmt(box.low)} to ${fmt(box.high)}, ${box.outliers.length} outliers`
      : `${dist.n} samples, mean ${fmt(y)}`
    : l.lo
      ? `${l.y ? `center ${fmt(y)}, ` : ""}low ${fmt(low)}, high ${fmt(high)}`
      : fmt(y);
  return {
    index,
    point,
    text: `${l.nm}, ${l.s} axis, ${point.label ?? readX(state, x)}: ${stats}${plotted ? "" : " (not plotted)"}. Point ${rank + 1} of ${l.b - l.a}.`,
  };
}

function tableRow(state: CartesianState, index: number, raw?: NumberText): readonly string[] {
  const l = layerAt(state.layers, index, true)!,
    at = index - l.ta,
    axis = axisOf(state, l),
    floor = floorOf(axis.s),
    fmt = (v: number | undefined): string => (raw ? raw(v ?? NaN) : valueText(state, axis, v));
  let col0: string,
    // CSV leaves a column the layer does not have empty: a dash there turns the whole column into text.
    val = raw ? "" : "—",
    lo = val,
    hi = val,
    ok: boolean;
  if (l.groups && l.gr) {
    const k = lowerBound(l.groups.length, at + 1, (i) => l.gr![i + 1]!),
      g = l.groups[k]!.g,
      v = g.values[at - l.gr[k]!];
    col0 = g.label;
    val = fmt(v);
    ok = !state.error && l.u && valid(v, floor);
  } else {
    const i = rankAt(l, at),
      x = l.x[i]!;
    col0 = raw ? raw(x) : readX(state, x);
    if (l.y) val = fmt(l.y[i]);
    if (l.lo) lo = fmt(l.lo[i]);
    if (l.hi) hi = fmt(l.hi[i]);
    ok = !state.error && l.u && finite(x) && finite(yAt(l, i, floor));
  }
  return [col0, l.nm, l.s, val, lo, hi, ok ? "" : "Not plotted"];
}

function createLookup(state: CartesianState): LookupIndex & { read(index: number): string | null } {
  const { plot, layers } = state;
  const read = (i: number): string | null => readPoint(state, i)?.text ?? null;
  if (!plot) return { hit: noHit, read };
  // Use projected bounds so inclusion at a rounded plot edge matches the grid's own test.
  let count = 0;
  const ends: number[] = [];
  const offsets = layers.map((l) => {
    const position = (rank: number): number => pxOf(state, plot, sortedX(l, rank));
    const n = l.u && l.op ? l.x.length : 0;
    const first = lowerBound(n, plot.left, position);
    // Adding the offset translates a compact rank back to this layer's original rank.
    const offset = first - count;
    count += lowerBound(n, plot.left + plot.width, position, true, first) - first;
    ends.push(count);
    return offset;
  });
  const end = (i: number): number => ends[i]!;
  const locate = (index: number): number => lowerBound(ends.length, index, end, true);
  const { hit } = pointGridLookup(
    plot,
    count,
    null,
    (index, xy) => {
      const k = locate(index), l = layers[k]!;
      const i = rankAt(l, index + offsets[k]!);
      xy[0] = pxOf(state, plot, l.x[i]!);
      xy[1] = layerY(state, l, plot, i);
      return true;
    },
    32,
  );
  return {
    read,
    hit(x, y) {
      const found = hit(x, y);
      // The compact ranks retain layer and row order, including the grid's last-point tie break.
      if (!found) return null;
      const k = locate(found.index);
      return { index: layers[k]!.a + found.index + offsets[k]!, distance: found.distance };
    },
  };
}

export const cartesianDriver: TableDriver<CartesianOptions, CartesianState, CartesianPoint> = {
  kind: "cartesian",
  adoptSvg(svg, _state, seeds) {
    const framed = svg.children[0]?.localName === "defs";
    if (framed && svg.children[4]) adoptCursors(svg.children[4], seeds);
    adoptCursors(svg, seeds, framed ? 5 : 0);
  },
  defaultLookupMode: "nearest",
  seriesIndex: (s, i) => layerAt(s.layers, i, false)?.i ?? -1,
  prepare,
  measureAndRender,
  summary(s) {
    const label = chartLabel(s);
    if (s.error || !s.hd)
      return `${label}. ${s.error ? "Chart data could not be plotted." : "No data to plot."} ${s.nt}`.trim();
    const describe = (a: Axis, name: string): string =>
      `${a.o?.label ?? name} axis (${a.s}), ${valueText(s, a, a.r[0])} to ${valueText(s, a, a.r[1])}.`;
    const ranges = s.layers.map((l) => {
      const a = axisOf(s, l),
        f = (v: number): string => valueText(s, a, v);
      return `${l.nm} (${l.k}, ${l.s}): ${l.b - l.a} points, minimum ${f(l.mn)}, maximum ${f(l.mx)}, last ${f(l.lt)}.`;
    });
    const x = s.lb.length
      ? `X groups from ${s.lb[0]} to ${s.lb.at(-1)}.`
      : `X from ${exact(s.xd[0], s.lc)} to ${exact(s.xd[1], s.lc)}.`;
    return [
      `${label}. ${s.layers.length} layers, ${s.n} points.`,
      x,
      describe(s.l, "Left"),
      s.r && describe(s.r, "Right"),
      ...ranges,
      s.nt,
    ]
      .filter(Boolean)
      .join(" ");
  },
  readPoint,
  navigate(s, index, key) {
    const l = layerAt(s.layers, index, false);
    if (!l) return navigateIndex(s.n, -1, key);
    const rank = index - l.a;
    if (key === "ArrowUp" || key === "ArrowDown") {
      const step = key === "ArrowUp" ? -1 : 1;
      for (let j = l.i + step; j >= 0 && j < s.layers.length; j += step) {
        const next = s.layers[j]!;
        if (next.a < next.b) return next.a + Math.min(rank, next.b - next.a - 1);
      }
      return index;
    }
    return l.a + navigateIndex(l.b - l.a, rank, key);
  },
  table: (s, p, size, raw) =>
    pageOf(["X", "Layer", "Y axis", "Value", "Low", "High", "Status"], s.tn, p, size, (i) =>
      tableRow(s, i, raw),
    ),
  createLookup,
  geometry(s) {
    const p = s.plot,
      l = s.l;
    return p
      ? Object.assign(
          { plot: p, xDomain: s.xd, yDomain: l.r },
          l.s === "log" && {
            projectY: (v: number) => (v > 0 && finite(v) ? yPixel(l, p, v) : NaN),
            invertY: (py: number) => l.r[0] * 10 ** (((p.top + p.height - py) / p.height) * l.d[1]),
          },
        )
      : null;
  },
  focusCoords,
  keyOf(s, index) {
    const l = layerAt(s.layers, index, false);
    if (!l) return null;
    const i = rankAt(l, index - l.a),
      xv = l.x[i]!;
    return l.groups ? (l.groups[i]?.g.label ?? null) : finite(xv) ? xv : null;
  },
  resolveKey(s, key: SyncKey, si?: number) {
    const ls = s.layers,
      t = si == null ? -1 : clampIndex(ls.length, si);
    for (let p = 0; p < 2; p++)
      for (let i = 0; i < ls.length; i++) {
        if ((p === 0) !== (i === t)) continue;
        const l = ls[i]!,
          n = l.b - l.a,
          r = !n
            ? -1
            : l.groups
              ? typeof key === "string"
                ? l.groups.findIndex((_, k) => l.groups![rankAt(l, k)]!.g.label === key)
                : -1
              : resolveOrderedX(l.x, l.o, n, key);
        if (r >= 0) return l.a + r;
      }
    return -1;
  },
};

export type CartesianHost = ShellHost<CartesianOptions, CartesianPoint>;
type CartesianFeature = AnyFeature<CartesianHost>;

export function cartesian<const Features extends readonly CartesianFeature[]>(
  element: HTMLElement,
  options: CartesianOptions,
  extra: Omit<MountOptions<CartesianOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<CartesianOptions, CartesianPoint, CapabilitiesOf<Features>>;
export function cartesian<
  const Features extends readonly CartesianFeature[] | undefined = undefined,
>(
  element: HTMLElement,
  options: CartesianOptions,
  extra?: Omit<
    MountOptions<CartesianOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<CartesianOptions, CartesianPoint>;
export function cartesian(
  element: HTMLElement,
  options: CartesianOptions,
  extra?: Omit<MountOptions<CartesianOptions, readonly CartesianFeature[] | undefined>, "options">,
): ShellChart<CartesianOptions, CartesianPoint> {
  let tableButton: HTMLButtonElement | undefined;
  const chart = mount(
    element,
    {
      ...cartesianDriver,
      measureAndRender(state, env, svg, dirty) {
        measureAndRender(state, env, svg, dirty);
        if (!tableButton && svg.parentElement) {
          const b = svg.ownerDocument.createElement("button");
          b.type = "button";
          b.textContent = "View as table";
          b.className = "axylo-cartesian-table-button";
          b.addEventListener("click", () => chart.openTable());
          svg.parentElement.insertBefore((tableButton = b), svg);
        }
        svg.parentElement?.parentElement?.setAttribute("aria-label", chartLabel(state));
      },
    },
    { ...extra, options },
  );
  return chart;
}
