import { cachedNumberFormat, formatFixed, formatSig6 } from "../format/fast.js";
import { mount } from "../shell/index.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  ChartDriver,
  Diagnostic,
  DiagnosticSink,
  FeatureIdCheck,
  KeyboardReading,
  LookupIndex,
  MountOptions,
  RenderEnv,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import {
  clearSvg,
  color,
  nameOf,
  navigateIndex,
  pageOf,
  report,
  svgChild,
  type BasicOptions,
} from "./basic-core.js";
import {
  domainOf,
  linearTicks,
  lowerBound,
  project,
  renderCartesianFrame,
  xOrder,
  type Domain,
  type FrameAxis,
  type Plot,
} from "./cartesian-core.js";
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
  readonly group: Group;
  readonly count: number;
  readonly mean: number;
  readonly box?: Box;
  readonly violin?: Violin;
}
interface Layer {
  readonly input: CartesianLayer;
  readonly index: number;
  readonly name: string;
  readonly side: Side;
  readonly paint: string;
  readonly x: ArrayLike<number>;
  readonly y?: ArrayLike<number>;
  readonly low?: ArrayLike<number>;
  readonly high?: ArrayLike<number>;
  readonly groups?: readonly Distribution[];
  readonly groupRows?: readonly number[];
  readonly order: Uint32Array | null;
  readonly start: number;
  readonly end: number;
  readonly tableStart: number;
  readonly tableEnd: number;
  readonly usable: boolean;
  readonly radius: number;
  readonly opacity: number;
  readonly spacing: number;
  readonly min: number;
  readonly max: number;
  readonly last: number;
}

interface Axis {
  readonly raw: Domain;
  readonly domain: Domain;
  readonly scale: Scale;
  readonly options?: AxisOptions;
}
interface CartesianState {
  readonly options: CartesianOptions;
  readonly sink: DiagnosticSink;
  readonly layers: readonly Layer[];
  readonly total: number;
  readonly tableTotal: number;
  readonly xDomain: Domain;
  readonly left: Axis;
  readonly right: Axis | null;
  readonly labels: readonly string[];
  readonly error: boolean;
  readonly hasData: boolean;
  readonly note: string;
  locale: string;
  plot: Plot | null;
  focus: number;
  narrow: boolean;
}

const finite = (value: unknown): boolean => Number.isFinite(value);
const baseline = (kind: CartesianLayer["kind"]): boolean => kind === "bar" || kind === "area";
const floorOf = (scale: Scale): number => (scale === "log" ? 0 : -Infinity);
const valid = (value: number | undefined, floor: number): value is number =>
  finite(value) && value! > floor;
const rankAt = (layer: Layer, rank: number): number => layer.order?.[rank] ?? rank;
const midpoint = (a: number, b: number): number =>
  a === b ? a : finite(b - a) ? a + (b - a) / 2 : a / 2 + b / 2;

function sortedOrder(
  x: ArrayLike<number>,
  unique: boolean,
  missing: number,
  sink: DiagnosticSink,
): Uint32Array | null | false {
  if (unique && !missing) return xOrder(x, sink);
  let sorted = !missing;
  for (let i = 1; sorted && i < x.length; i++) sorted = x[i - 1]! <= x[i]!;
  if (sorted) return null;
  const order = Uint32Array.from({ length: x.length }, (_, i) => i);
  order.sort((a, b) => {
    const av = x[a]!,
      bv = x[b]!;
    return finite(av) ? (finite(bv) ? av - bv : -1) : finite(bv) ? 1 : 0;
  });
  if (unique)
    for (let j = 1; j < x.length - missing; j++) {
      const i = order[j]!;
      if (x[i] === x[order[j - 1]!]) {
        report(
          sink,
          { code: "AX108", severity: "error", field: "x", index: i },
          "Duplicate x positions cannot be drawn in this layer.",
        );
        return false;
      }
    }
  return order;
}

function logValue(v: number, origin: number): number {
  const delta = (v - origin) / origin;
  return Math.abs(delta) <= 0.5
    ? Math.log1p(delta) * Math.LOG10E
    : Math.log10(v) - Math.log10(origin);
}
const axisValue = (axis: Axis, v: number): number =>
  axis.scale === "log" ? logValue(v, axis.raw[0]) : v;
const yPixel = (axis: Axis, plot: Plot, value: number): number =>
  project(axisValue(axis, value), axis.domain, plot.top + plot.height, -plot.height);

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

function makeAxis(
  scale: Scale,
  pinned: Domain | undefined,
  options: AxisOptions | undefined,
  min: number,
  max: number,
  zero: boolean,
  side: Side,
  sink: DiagnosticSink,
): Axis {
  if (pinned) {
    if (
      !finite(pinned[0]) ||
      !finite(pinned[1]) ||
      !(pinned[1] > pinned[0]) ||
      pinned[0] <= floorOf(scale)
    ) {
      report(
        sink,
        { code: scale === "log" ? "AX170" : "AX199", severity: "error", field: side },
        "The axis domain needs two increasing finite values, both positive on a log scale.",
      );
      pinned = undefined;
    } else if (zero && (pinned[0] > 0 || pinned[1] < 0)) {
      report(
        sink,
        { code: "AX110", severity: "warning", field: side },
        "The value domain was widened to include zero.",
      );
      pinned = [Math.min(0, pinned[0]), Math.max(0, pinned[1])];
    }
  }
  const raw = pinned ?? (scale === "log" ? logDomain(min, max) : domainOf(min, max));
  return { scale, raw, options, domain: scale === "log" ? [0, logValue(raw[1], raw[0])] : raw };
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
  const warn = (diagnostic: Diagnostic, message: string): void =>
    report(validation, diagnostic, message);
  const scale = (value: Scale | undefined, field: string): Scale => {
    if (value !== undefined && value !== "linear" && value !== "log")
      warn({ code: "AX174", severity: "error", field }, "The axis scale must be linear or log.");
    return value === "log" ? "log" : "linear";
  };
  const scales = [scale(options.yScale, "left"), scale(options.yRightScale, "right")] as const;
  const ext = [
    { min: Infinity, max: -Infinity, zero: false, rows: 0 },
    { min: Infinity, max: -Infinity, zero: false, rows: 0 },
  ];
  // One ordinal per label keeps grouped layers aligned even when their group order differs.
  const labels: string[] = [],
    positions = new Map<string, number>();
  const layers: Layer[] = [];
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
      "More than eight layers share the chart.",
    );
  for (const [index, input] of options.layers.entries()) {
    const { kind } = input,
      side = input.yAxis ?? "left";
    const field = `layers[${index}]`;
    if (side !== "left" && side !== "right")
      warn(
        { code: "AX174", severity: "error", field },
        "The layer must use the left or right axis.",
      );
    const axisIndex = side === "right" ? 1 : 0;
    const floor = floorOf(scales[axisIndex]);
    const extent = ext[axisIndex]!;
    const name = nameOf(input.name, index);
    let usable = true,
      groups: Distribution[] | undefined,
      groupRows: number[] | undefined;
    let x: ArrayLike<number>,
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
      min = Math.min(min, v);
      max = Math.max(max, v);
    };
    const fieldNotes = (key: string, bad: number, nonpositive: number, first: number): void => {
      if (bad)
        warn(
          {
            code: "AX103",
            severity: "warning",
            field: `${field}.${key}`,
            count: bad,
            index: first,
          },
          "Non-finite values are gaps.",
        );
      if (nonpositive)
        warn(
          { code: "AX171", severity: "warning", field: `${field}.${key}`, count: nonpositive },
          "A log axis only plots positive values.",
        );
    };
    if ("groups" in input) {
      const groupX = new Float64Array(input.groups.length);
      groups = [];
      groupRows = [0];
      let missing = 0,
        nonpositive = 0,
        first = -1,
        positiveTotal = 0;
      for (const [i, group] of input.groups.entries()) {
        let position = positions.get(group.label);
        if (position === undefined) {
          positions.set(group.label, (position = labels.length));
          labels.push(group.label);
        }
        groupX[i] = position;
        const { values } = group;
        let count = 0,
          lo = Infinity,
          hi = -Infinity,
          mean = 0;
        for (let j = 0; j < values.length; j++) {
          const v = values[j]!;
          if (!finite(v)) {
            if (first < 0) first = j;
            missing++;
          } else if (v <= floor) nonpositive++;
          else {
            lo = Math.min(lo, v);
            hi = Math.max(hi, v);
            count++;
            const delta = v - mean;
            mean = finite(delta) ? mean + delta / count : mean * (1 - 1 / count) + v / count;
          }
        }
        const box = count && kind === "boxplot" ? boxOf(values, count, floor) : undefined;
        const violin =
          count && kind === "violin" ? violinOf(values, count, lo, hi, floor) : undefined;
        if (count) {
          include(lo);
          include(hi);
        }
        if (violin) {
          extent.min = Math.min(extent.min, violin.grid[0]!);
          extent.max = Math.max(extent.max, violin.grid[violin.grid.length - 1]!);
        }
        groups.push({ group, count, mean, box, violin });
        groupRows.push(groupRows[i]! + Math.max(1, values.length));
        n += values.length;
        positiveTotal += count;
      }
      x = groupX;
      fieldNotes("values", missing, nonpositive, first);
      extent.rows += n;
      hasData ||= positiveTotal > 0;
    } else {
      x = input.x;
      y = "y" in input ? input.y : undefined;
      low = "low" in input ? input.low : undefined;
      high = "high" in input ? input.high : undefined;
      for (const [key, column] of [
        ["x", x],
        ["y", y],
        ["low", low],
        ["high", high],
      ] as const) {
        if (!column) continue;
        if (column.length !== x.length) {
          warn(
            { code: "AX100", severity: "error", field: `${field}.${key}`, count: column.length },
            "The layer columns must have the same length.",
          );
          usable = false;
        }
        n = Math.max(n, column.length);
        let bad = 0,
          nonpositive = 0,
          first = -1;
        for (let i = 0; i < column.length; i++) {
          const v = column[i]!;
          if (!finite(v)) {
            if (!bad++) first = i;
          } else if (key !== "x" && v <= floor) nonpositive++;
          else if (key !== "x") include(v);
        }
        if (key === "x") missingX = bad;
        else extent.rows += column.length;
        fieldNotes(key, bad, nonpositive, first);
      }
      if (baseline(kind)) {
        if (floor === 0) {
          warn(
            { code: "AX173", severity: "error", field },
            "Bar and area layers require a linear axis with a zero baseline.",
          );
          usable = false;
        }
        extent.zero = true;
      }
      for (let i = 0; low && high && i < Math.min(low.length, high.length); i++)
        if (finite(low[i]) && finite(high[i]) && low[i]! > high[i]!) swapped++;
      if (swapped)
        warn(
          { code: "AX176", severity: "warning", field, count: swapped },
          "Reversed bounds are drawn in ascending order. The table retains the supplied order.",
        );
    }
    const order = sortedOrder(x, kind === "line" || baseline(kind), missingX, {
      report(d) {
        validation.report({ ...d, field: `${field}.x` });
      },
    });
    usable &&= order !== false;
    const sorted = order || null;
    let spacing = Infinity,
      previous = -Infinity;
    if (usable)
      for (let k = 0; k < x.length - missingX; k++) {
        const i = sorted?.[k] ?? k,
          v = x[i]!;
        if (v > previous) spacing = Math.min(spacing, v - previous);
        previous = v;
        xMin = Math.min(xMin, v);
        xMax = Math.max(xMax, v);
        const value = y
          ? y[i]!
          : groups
            ? (groups[i]!.box?.median ?? groups[i]!.mean)
            : midpoint(low![i]!, high![i]!);
        if (
          valid(value, floor) &&
          (!low || (valid(low[i], floor) && valid(high?.[i], floor))) &&
          (!groups || groups[i]!.count > 0)
        ) {
          last = value;
          hasData = true;
        }
      }
    if (kind === "bar" && usable && x.length > missingX)
      barPad = Math.min(barPad, finite(spacing) ? spacing : 1);
    if (usable) {
      extent.min = Math.min(extent.min, min);
      extent.max = Math.max(extent.max, max);
    }
    const size = groups ? x.length : n,
      tableSize = groupRows?.[groupRows.length - 1] ?? n;
    let radius = 3,
      opacity = 1;
    if (kind === "scatter") {
      if (input.radius !== undefined) {
        if (finite(input.radius) && input.radius > 0) radius = input.radius;
        else
          warn(
            { code: "AX150", severity: "warning", field: `${field}.radius` },
            "Scatter radius must be finite and positive.",
          );
      }
      if (input.opacity !== undefined) {
        if (finite(input.opacity) && input.opacity >= 0 && input.opacity <= 1)
          opacity = input.opacity;
        else
          warn(
            { code: "AX150", severity: "warning", field: `${field}.opacity` },
            "Scatter opacity must be between zero and one.",
          );
      }
    }
    layers.push({
      input,
      index,
      name,
      side,
      paint: input.color ?? color(index),
      x,
      y,
      low,
      high,
      groups,
      groupRows,
      order: sorted,
      start: total,
      end: (total += size),
      tableStart: tableTotal,
      tableEnd: (tableTotal += tableSize),
      usable,
      radius,
      opacity,
      spacing,
      min,
      max,
      last,
    });
  }
  const hasRight = layers.some((layer) => layer.side === "right");
  const axisFor = (
    i: 0 | 1,
    pinned: Domain | undefined,
    settings: AxisOptions | undefined,
  ): Axis => {
    const { min, max, zero, rows } = ext[i]!,
      side = i ? "right" : "left",
      log = scales[i] === "log";
    if (log && !pinned && rows && !(max > 0))
      warn(
        { code: "AX172", severity: "error", field: side },
        "A log axis needs a positive value or a positive pinned domain.",
      );
    return makeAxis(
      scales[i],
      pinned,
      settings,
      zero && !log ? Math.min(0, min) : min,
      zero && !log ? Math.max(0, max) : max,
      zero && !log,
      side,
      validation,
    );
  };
  const left = axisFor(0, options.yDomain, options.yAxis);
  const right = hasRight ? axisFor(1, options.yRightDomain, options.yRightAxis) : null;
  let pinnedX = options.xDomain;
  if (pinnedX && (!finite(pinnedX[0]) || !finite(pinnedX[1]) || pinnedX[1] <= pinnedX[0])) {
    warn(
      { code: "AX199", severity: "error", field: "xDomain" },
      "The x domain needs two increasing finite values.",
    );
    pinnedX = undefined;
  }
  if (options.strict && flagged) return { ok: false };
  const padding = Math.max(labels.length ? 0.5 : 0, finite(barPad) ? barPad / 2 : 0);
  const xDomain =
    pinnedX ??
    domainOf(
      Math.max(-Number.MAX_VALUE, xMin - padding),
      Math.min(Number.MAX_VALUE, xMax + padding),
      false,
    );
  const note = [
    omitted ? `Values not shown: ${omitted}. See table.` : "",
    reversed ? `Reversed ranges drawn in ascending order: ${reversed}. See table.` : "",
    layers.some((l) => !l.usable) ? "Some layers could not be drawn. See table." : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      sink,
      layers,
      total,
      tableTotal,
      xDomain,
      left,
      right,
      labels,
      error,
      hasData,
      note,
      locale: "en",
      plot: null,
      focus: -1,
      narrow: false,
    },
  };
}

function axisOf(state: CartesianState, layer: Layer): Axis {
  return (layer.side === "right" ? state.right : null) ?? state.left;
}
const pxOf = (state: CartesianState, plot: Plot, value: number): number =>
  project(value, state.xDomain, plot.left, plot.width);

function yAt(layer: Layer, i: number, floor: number): number {
  const group = layer.groups?.[i];
  if (layer.groups) return group?.count ? (group.box?.median ?? group.mean) : NaN;
  const lo = layer.low?.[i],
    hi = layer.high?.[i];
  if (layer.low && (!valid(lo, floor) || !valid(hi, floor))) return NaN;
  const y = layer.y ? layer.y[i] : midpoint(lo!, hi!);
  return valid(y, floor) ? y : NaN;
}

const round = (value: number): number => Math.round(value * 100) / 100;
const coord = (x: number, y: number): string => `${round(x)},${round(y)}`;
const disk = (x: number, y: number, radius: number): string =>
  `M${coord(x - radius, y)}a${radius},${radius} 0 1 0 ${2 * radius},0a${radius},${radius} 0 1 0 ${-2 * radius},0Z`;

function symbol(x: number, y: number, shape: number): string {
  switch (shape % 4) {
    case 0:
      return disk(x, y, 2.5);
    case 1:
      return `M${coord(x - 2.5, y - 2.5)}h5v5h-5Z`;
    case 2:
      return `M${coord(x, y - 3.5)}l3.5,3.5l-3.5,3.5l-3.5,-3.5Z`;
    default:
      return `M${coord(x, y - 3)}l3.5,6h-7Z`;
  }
}

function envelope(
  state: CartesianState,
  layer: Layer,
  plot: Plot,
  ratio: number,
): { d: string; markers: string } {
  const axis = axisOf(state, layer),
    floor = floorOf(axis.scale);
  const kind = layer.input.kind,
    filled = kind !== "line";
  const count = layer.x.length;
  const sortedX = (k: number): number => {
    const x = layer.x[rankAt(layer, k)]!;
    return finite(x) ? x : Infinity;
  };
  const start = Math.max(0, lowerBound(count, state.xDomain[0], sortedX) - 1);
  let end = lowerBound(count, state.xDomain[1], sortedX);
  while (end < count && sortedX(end) === state.xDomain[1]) end++;
  end = Math.min(count, end + 1);
  const dense = end - start > 2 * plot.width * ratio;
  const witnesses = new Uint32Array(6);
  let run = "",
    reverse = "",
    d = "",
    markers = "";
  let column = Infinity,
    first = -1,
    last = -1,
    markerX = -Infinity,
    markerRank = -1;
  let lowMin = Infinity,
    lowMax = -Infinity,
    highMin = Infinity,
    highMax = -Infinity;

  const upper = (i: number): number =>
    kind === "band" ? Math.max(layer.low![i]!, layer.high![i]!) : layer.y![i]!;
  const lower = (i: number): number =>
    kind === "band" ? Math.min(layer.low![i]!, layer.high![i]!) : 0;
  const mark = (rank: number): void => {
    const i = rankAt(layer, rank),
      x = pxOf(state, plot, layer.x[i]!);
    const y = yPixel(
      axis,
      plot,
      kind === "band" ? midpoint(layer.low![i]!, layer.high![i]!) : upper(i),
    );
    if (finite(x) && finite(y)) markers += symbol(x, y, layer.index);
    markerX = x;
    markerRank = rank;
  };
  const append = (rank: number): void => {
    const i = rankAt(layer, rank),
      x = pxOf(state, plot, layer.x[i]!);
    run += (run ? "L" : "M") + coord(x, yPixel(axis, plot, upper(i)));
    if (filled) reverse = "L" + coord(x, yPixel(axis, plot, lower(i))) + reverse;
  };
  const flush = (): void => {
    if (first < 0) return;
    witnesses.sort();
    for (let j = 0; j < witnesses.length; j++)
      if (j === 0 || witnesses[j] !== witnesses[j - 1]) append(witnesses[j]!);
    first = -1;
  };
  const close = (): void => {
    flush();
    if (run) {
      d += run + (filled ? reverse + "Z" : "");
      if (last !== markerRank) mark(last);
    }
    run = reverse = "";
    last = -1;
    markerX = -Infinity;
  };
  for (let k = start; k < end; k++) {
    const i = rankAt(layer, k),
      x = pxOf(state, plot, layer.x[i]!);
    const lo = lower(i),
      hi = upper(i);
    if (
      !finite(x) ||
      !valid(hi, floor) ||
      (filled && !valid(lo, floor)) ||
      !finite(yPixel(axis, plot, hi)) ||
      (filled && !finite(yPixel(axis, plot, lo)))
    ) {
      close();
      continue;
    }
    last = k;
    if (kind !== "band" && x - markerX >= 52) mark(k);
    if (!dense) {
      append(k);
      continue;
    }
    const pixel = Math.floor(x * ratio);
    if (first < 0 || pixel !== column) {
      flush();
      first = k;
      column = pixel;
      witnesses.fill(k);
      lowMin = lowMax = lo;
      highMin = highMax = hi;
      continue;
    }
    if (lo < lowMin) {
      lowMin = lo;
      witnesses[1] = k;
    }
    if (lo > lowMax) {
      lowMax = lo;
      witnesses[2] = k;
    }
    if (hi < highMin) {
      highMin = hi;
      witnesses[3] = k;
    }
    if (hi > highMax) {
      highMax = hi;
      witnesses[4] = k;
    }
    witnesses[5] = k;
  }
  close();
  return { d, markers };
}

// Culling coincident marks is exact only for paint confirmed opaque at the mark. Only a whole
// literal opaque hex is: a var() resolves at the SVG element, where a host ancestor may override
// it with a translucent value that the shell's theme root never sees, so variables keep every mark.
const opaquePaint = (paint: string): boolean =>
  /^#(?:[\da-f]{3}f?|[\da-f]{6}(?:ff)?)$/i.test(paint.trim());

function scatterPaths(
  state: CartesianState,
  layer: Layer,
  plot: Plot,
  ratio: number,
  paint: string,
): string[] {
  const paths: string[] = [];
  if (!layer.opacity) return paths;
  const axis = axisOf(state, layer),
    floor = floorOf(axis.scale);
  const opaque = layer.opacity === 1 && opaquePaint(paint);
  const occupied = new Map<string, number>();
  const r = Math.max(0.01, round(Math.min(layer.radius, Math.max(plot.width, plot.height) * 2)));
  for (let k = 0; k < layer.x.length; k++) {
    const i = rankAt(layer, k),
      v = layer.y![i]!;
    if (!valid(v, floor)) continue;
    let x = pxOf(state, plot, layer.x[i]!),
      y = yPixel(axis, plot, v);
    if (
      !finite(x) ||
      !finite(y) ||
      x + r < plot.left ||
      x - r > plot.left + plot.width ||
      y + r < plot.top ||
      y - r > plot.top + plot.height
    )
      continue;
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
      // SVG fills coincident subpaths once. Separate potentially overlapping disks to preserve their alpha.
      const size = 2 * r + 0.02,
        cx = Math.floor(x / size),
        cy = Math.floor(y / size);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          bank = Math.max(bank, (occupied.get(`${cx + dx},${cy + dy}`) ?? -1) + 1);
      occupied.set(`${cx},${cy}`, bank);
    }
    paths[bank] = (paths[bank] ?? "") + disk(x, y, r);
  }
  return paths;
}

function layerPaths(
  state: CartesianState,
  layer: Layer,
  plot: Plot,
  ratio: number,
  group: Element,
  env: RenderEnv,
): void {
  const { kind } = layer.input,
    axis = axisOf(state, layer),
    floor = floorOf(axis.scale);
  const paint = env.theme.forcedColors
    ? "CanvasText"
    : (layer.input.color ??
      env.theme.values[`--axylo-series-${(layer.index % 8) + 1}`] ??
      layer.paint);
  const path = (
    d: string,
    fill: string,
    stroke: string,
    opacity = 1,
    cls = `axylo-${kind}`,
  ): SVGElement | undefined =>
    d
      ? svgChild(group, "path", {
          class: cls,
          d,
          fill,
          stroke,
          "stroke-width": 1.5,
          "fill-opacity": opacity,
        })
      : undefined;
  if (kind === "line" || kind === "area" || kind === "band") {
    const { d, markers } = envelope(state, layer, plot, ratio);
    const ink = path(d, kind === "line" ? "none" : paint, paint, 0.19);
    if (env.theme.forcedColors || layer.index >= 8)
      ink?.setAttribute(
        "stroke-dasharray",
        `${2 + 2 * (layer.index % 8)} ${2 + (Math.floor(layer.index / 8) % 4)}`,
      );
    path(markers, paint, "none", 1, "axylo-cartesian-marker");
    return;
  }
  if (kind === "scatter") {
    for (const d of scatterPaths(state, layer, plot, ratio, paint))
      path(d, paint, "none", layer.opacity);
    return;
  }
  const py = (value: number): number => yPixel(axis, plot, value);
  const cap = Math.min(
    12,
    Math.max(3, Math.abs(pxOf(state, plot, 1) - pxOf(state, plot, 0)) * 0.22),
  );
  const zero = kind === "bar" ? py(0) : 0;
  const spacing = finite(layer.spacing) ? layer.spacing : 1;
  const width =
    kind === "bar"
      ? Math.max(
          0.5,
          Math.min(
            plot.width * 0.8,
            Math.abs(
              project(spacing, state.xDomain, 0, plot.width) -
                project(0, state.xDomain, 0, plot.width),
            ) * 0.75 || 1 / ratio,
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
    if (kind === "bar") {
      if (!finite(v)) {
        stroke += `M${coord(x - width / 4, zero + 2)}l${round(width / 2)},-4`;
        continue;
      }
      const y = py(v),
        h = Math.max(0.75, Math.abs(y - zero));
      if (finite(y) && finite(zero) && finite(h))
        body += `M${coord(x - width / 2, Math.min(y, zero))}h${round(width)}v${round(h)}h${-round(width)}Z`;
      continue;
    }
    if (!finite(v)) continue;
    if (kind === "errorBar") {
      const y = py(v),
        lo = py(layer.low![i]!),
        hi = py(layer.high![i]!);
      if (!finite(y) || !finite(lo) || !finite(hi)) continue;
      const w = Math.min(5, cap);
      stroke += `M${coord(x, lo)}L${coord(x, hi)}M${coord(x - w, lo)}h${2 * w}M${coord(x - w, hi)}h${2 * w}`;
      marks += disk(x, y, 2.75);
    } else {
      const distribution = layer.groups![i]!;
      if (distribution.box) {
        const { q1, median, q3, low, high, outliers } = distribution.box;
        const a = py(q3),
          b = py(q1),
          middle = py(median),
          lo = py(low),
          hi = py(high);
        if (!finite(a) || !finite(b) || !finite(middle) || !finite(lo) || !finite(hi)) continue;
        body += `M${coord(x - cap, a)}h${round(2 * cap)}V${round(b)}h${-round(2 * cap)}Z`;
        stroke += `M${coord(x, a)}V${round(hi)}M${coord(x, b)}V${round(lo)}M${coord(x - cap / 2, hi)}h${round(cap)}M${coord(x - cap / 2, lo)}h${round(cap)}M${coord(x - cap, middle)}h${round(2 * cap)}`;
        for (const outlier of outliers) {
          const y = py(outlier);
          if (finite(y)) marks += disk(x, y, 2.5);
        }
      } else if (distribution.violin) {
        const { grid, density, peak } = distribution.violin;
        if (!peak) continue;
        let forward = "",
          reverse = "";
        for (let j = 0; j < grid.length; j++) {
          const y = py(grid[j]!),
            w = (cap * 1.5 * density[j]!) / peak;
          if (!finite(y)) continue;
          forward += (forward ? "L" : "M") + coord(x + w, y);
          reverse = "L" + coord(x - w, y) + reverse;
        }
        if (forward) body += forward + reverse + "Z";
      }
    }
  }
  path(body, paint, kind === "bar" ? "none" : paint, kind === "bar" ? 1 : 0.22);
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
  const { raw, domain, options } = axis;
  const ticks = axis.scale === "linear" ? linearTicks(...domain, count) : [];
  const rawAt = (t: number): number =>
    axis.scale === "linear"
      ? t
      : t === 0
        ? raw[0]
        : t === domain[1]
          ? raw[1]
          : 10 ** (Math.log10(raw[0]) + t);
  if (axis.scale === "log") {
    const first = Math.ceil(Math.log10(raw[0])),
      last = Math.floor(Math.log10(raw[1]));
    const step = Math.max(1, Math.ceil((last - first + 1) / count));
    for (let p = first; p <= last; p += step) {
      const v = 10 ** p;
      if (v >= raw[0] && v <= raw[1]) ticks.push(axisValue(axis, v));
    }
    if (ticks.length < 2) ticks.splice(0, ticks.length, ...domain);
  } else if (!ticks.length) ticks.push(...domain);
  let warned = false;
  return {
    ticks,
    label: options?.unit ? `${options.label ?? field} (${options.unit})` : options?.label,
    format(t) {
      const v = rawAt(t);
      if (options?.format)
        try {
          return options.format(v);
        } catch {
          if (!warned)
            report(
              sink,
              { code: "AX160", severity: "warning", field },
              "The axis formatter threw. Default formatting is used.",
            );
          warned = true;
        }
      // Looked up only here, so an axis that always uses its own formatter never builds one.
      const out = cachedNumberFormat(locale, "c4", {
        maximumSignificantDigits: 4,
        notation: "compact",
      }).format(v);
      return out === "0" && v !== 0 ? v.toExponential(1) : out;
    },
  };
}

function focusMark(state: CartesianState, svg: SVGSVGElement): void {
  const root = svg.children[5];
  if (!root) return;
  clearSvg(root);
  const plot = state.plot,
    layer = layerAt(state.layers, state.focus, false);
  if (!plot || !layer || !layer.usable) return;
  const i = rankAt(layer, state.focus - layer.start),
    axis = axisOf(state, layer);
  const x = pxOf(state, plot, layer.x[i]!),
    y = yPixel(axis, plot, yAt(layer, i, floorOf(axis.scale)));
  if (x >= plot.left && x <= plot.left + plot.width && y >= plot.top && y <= plot.top + plot.height)
    svgChild(root, "circle", {
      cx: x,
      cy: y,
      r: 6,
      fill: "none",
      stroke: "var(--axylo-focus, currentColor)",
      "stroke-width": 2,
    });
}

function measureAndRender(
  state: CartesianState,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
): void {
  if (dirty === 8) {
    focusMark(state, svg);
    return;
  }
  state.locale = env.locale;
  const w = finite(env.width) ? Math.max(0, env.width) : 0;
  const h =
    finite(env.height) && env.height > 40 ? env.height : Math.max(160, Math.min(480, (w * 9) / 16));
  const bottom = 56 + (state.note ? 18 : 0);
  const left = state.left.options?.label || state.left.options?.unit ? 82 : 66;
  const right = state.right
    ? state.right.options?.label || state.right.options?.unit
      ? 82
      : 66
    : 16;
  const plot: Plot = { left, top: 16, width: w - left - right, height: h - 16 - bottom };
  state.plot = null;
  svg.setAttribute("viewBox", `0 0 ${Math.max(1, w)} ${h}`);
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  // Keep the SVG in the stage's flow so an auto-height host reserves space for the chart and its table.
  svg.style.position = "relative";
  svg.style.display = "block";
  svg.style.outlineOffset = "-2px";
  svg.setAttribute("font-size", "12");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-label", state.options.label ?? "Cartesian chart");
  const narrow = plot.width < 120 || plot.height < 80;
  if (narrow && !state.narrow)
    report(state.sink, { code: "AX142", severity: "hint" }, "The plot is too small to draw.");
  state.narrow = narrow;
  if (narrow || state.error || !state.hasData) {
    clearSvg(svg);
    if (w > 0) {
      svgChild(svg, "text", { x: 8, y: Math.min(24, h / 2) }).textContent = state.error
        ? "Chart data could not be plotted."
        : state.hasData
          ? "View the data in the table."
          : "No data to plot.";
      if (state.note)
        svgChild(svg, "text", { x: 8, y: Math.min(42, h * 0.75) }).textContent = state.note;
    }
    return;
  }
  state.plot = plot;
  const x = frameAxis(
    { raw: state.xDomain, domain: state.xDomain, scale: "linear", options: state.options.xAxis },
    Math.max(2, Math.floor(plot.width / 85)),
    env.locale,
    state.sink,
    "X",
  );
  if (state.labels.length) {
    const stride = Math.max(
      1,
      Math.ceil(state.labels.length / Math.max(1, Math.floor(plot.width / 95))),
    );
    const ticks = [];
    for (let i = 0; i < state.labels.length; i += stride) ticks.push(i);
    const limit = Math.max(7, Math.floor(plot.width / Math.max(1, ticks.length) / 7));
    const short = (label: string): string =>
      label.length <= limit
        ? label
        : label.slice(0, Math.floor(limit / 2)) + "…" + label.slice(-Math.floor(limit / 2) + 1);
    Object.assign(x, { ticks, format: (v: number) => short(state.labels[v] ?? "") });
  }
  const tickCount = Math.max(2, Math.floor(plot.height / 36));
  const y = frameAxis(state.left, tickCount, env.locale, state.sink, "Left Y");
  renderCartesianFrame(svg, {
    plot,
    xDomain: state.xDomain,
    yDomain: state.left.domain,
    x,
    y,
    paths: [],
    colors: [],
  });
  const root = svg.children[4]!;
  const deviceRatio = svg.ownerDocument.defaultView?.devicePixelRatio ?? 1;
  const ratio = finite(deviceRatio) && deviceRatio > 0 ? deviceRatio : 1;
  for (const layer of state.layers)
    if (layer.usable)
      layerPaths(
        state,
        layer,
        plot,
        ratio,
        svgChild(root, "g", {
          class: "axylo-cartesian-layer",
          "data-kind": layer.input.kind,
          "data-y-axis": layer.side,
        }),
        env,
      );
  svgChild(svg, "g", { class: "axylo-cartesian-focus", "aria-hidden": "true" });
  focusMark(state, svg);
  const axisLine = (root: Element, at: number): void => {
    svgChild(root, "path", {
      d: `M${at},${plot.top}v${plot.height}`,
      stroke: "currentColor",
      fill: "none",
    });
  };
  axisLine(svg, plot.left);
  if (state.right) {
    const rightAxis = frameAxis(state.right, tickCount, env.locale, state.sink, "Right Y");
    const edge = plot.left + plot.width,
      center = plot.top + plot.height / 2;
    const g = svgChild(svg, "g", { class: "axylo-axis axylo-y-right", "data-axis": "right" });
    axisLine(g, edge);
    for (const t of rightAxis.ticks) {
      const cy = project(t, state.right.domain, plot.top + plot.height, -plot.height);
      svgChild(g, "text", { x: edge + 6, y: cy + 4 }).textContent = rightAxis.format(t);
    }
    if (rightAxis.label)
      svgChild(g, "text", {
        x: w - 12,
        y: center,
        "text-anchor": "middle",
        class: "axylo-axis-title",
        transform: `rotate(90 ${w - 12} ${center})`,
      }).textContent = rightAxis.label;
  }
  if (state.note)
    svgChild(svg, "text", { class: "axylo-note", x: 8, y: h - 25 }).textContent = state.note;
}

function exact(value: number | undefined, locale: string): string {
  if (!finite(value)) return "No data";
  const fraction = Math.abs(value! % 1);
  const digits = fraction ? Math.min(100, 5 - Math.floor(Math.log10(fraction))) : 0;
  try {
    return formatFixed(value!, digits, locale);
  } catch {
    return formatSig6(value!, locale);
  }
}

function valueText(state: CartesianState, axis: Axis, value: number | undefined): string {
  const unit = axis.options?.unit;
  return finite(value) && unit
    ? `${exact(value, state.locale)} ${unit}`
    : exact(value, state.locale);
}

function layerAt(layers: readonly Layer[], index: number, table: boolean): Layer | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  const position = lowerBound(layers.length, index + 1, (i) =>
    table ? layers[i]!.tableEnd : layers[i]!.end,
  );
  return layers[position];
}

function readPoint(state: CartesianState, index: number): KeyboardReading<CartesianPoint> | null {
  const layer = layerAt(state.layers, index, false);
  if (!layer) return null;
  const rank = index - layer.start,
    i = rankAt(layer, rank),
    axis = axisOf(state, layer);
  const distribution = layer.groups?.[i],
    box = distribution?.box;
  const x = layer.x[i]!,
    low = layer.low?.[i],
    high = layer.high?.[i];
  const y = layer.y
    ? layer.y[i]
    : distribution?.count
      ? (box?.median ?? distribution.mean)
      : undefined;
  const plotted =
    !state.error && layer.usable && finite(x) && finite(yAt(layer, i, floorOf(axis.scale)));
  const point: CartesianPoint = {
    layerIndex: layer.index,
    layerName: layer.name,
    pointIndex: i,
    kind: layer.input.kind,
    yAxis: layer.side,
    x,
    y,
    low,
    high,
    label: distribution?.group.label,
    values: distribution?.group.values,
    box,
    plotted,
  };
  const format = (n?: number): string => valueText(state, axis, n);
  const title = point.label ?? exact(x, state.locale);
  const stats = distribution
    ? box
      ? `Q1 ${format(box.q1)}, median ${format(box.median)}, Q3 ${format(box.q3)}, whiskers ${format(box.low)} to ${format(box.high)}, ${box.outliers.length} outliers`
      : `${distribution.count} samples, mean ${format(y)}`
    : layer.low
      ? `${layer.y ? `center ${format(y)}, ` : ""}low ${format(low)}, high ${format(high)}`
      : format(y);
  return {
    index,
    point,
    text: `${layer.name}, ${layer.side} axis, ${title}: ${stats}${plotted ? "" : " (not plotted)"}. Point ${rank + 1} of ${layer.end - layer.start}.`,
  };
}

function tableRow(state: CartesianState, index: number, raw?: NumberText): readonly string[] {
  const layer = layerAt(state.layers, index, true)!;
  const at = index - layer.tableStart,
    axis = axisOf(state, layer),
    floor = floorOf(axis.scale);
  const format = (value: number | undefined): string => raw ? raw(value ?? NaN) : valueText(state, axis, value);
  if (layer.groups && layer.groupRows) {
    const k = lowerBound(layer.groups.length, at + 1, (i) => layer.groupRows![i + 1]!);
    const group = layer.groups[k]!.group,
      value = group.values[at - layer.groupRows[k]!];
    return [
      group.label,
      layer.name,
      layer.side,
      format(value),
      "—",
      "—",
      !state.error && layer.usable && valid(value, floor) ? "" : "Not plotted",
    ];
  }
  const i = rankAt(layer, at),
    x = layer.x[i]!;
  const plotted = !state.error && layer.usable && finite(x) && finite(yAt(layer, i, floor));
  return [
    raw ? raw(x) : exact(x, state.locale),
    layer.name,
    layer.side,
    layer.y ? format(layer.y[i]) : "—",
    layer.low ? format(layer.low[i]) : "—",
    layer.high ? format(layer.high[i]) : "—",
    plotted ? "" : "Not plotted",
  ];
}

function createLookup(state: CartesianState): LookupIndex {
  const plot = state.plot,
    size = 32;
  const read = (index: number): string | null => readPoint(state, index)?.text ?? null;
  if (!plot) return Object.assign({ hit: () => null }, { read });
  const columns = Math.floor(plot.width / size) + 1;
  const heads = new Map<number, number>(),
    next = new Int32Array(state.total);
  const xs = new Float64Array(state.total),
    ys = new Float64Array(state.total);
  for (const layer of state.layers) {
    if (!layer.usable || !layer.opacity) continue;
    const axis = axisOf(state, layer),
      floor = floorOf(axis.scale);
    for (let rank = 0; rank < layer.end - layer.start; rank++) {
      const i = rankAt(layer, rank),
        x = pxOf(state, plot, layer.x[i]!) - plot.left;
      const y = yPixel(axis, plot, yAt(layer, i, floor)) - plot.top;
      if (!(x >= 0 && x <= plot.width && y >= 0 && y <= plot.height)) continue;
      const cell = Math.floor(y / size) * columns + Math.floor(x / size),
        j = layer.start + rank;
      xs[j] = x;
      ys[j] = y;
      next[j] = heads.get(cell) ?? -1;
      heads.set(cell, j);
    }
  }
  return Object.assign(
    {
      hit(px: number, py: number) {
        const x = px - plot.left,
          y = py - plot.top;
        if (!(x >= 0 && x <= plot.width && y >= 0 && y <= plot.height)) return null;
        const col = Math.floor(x / size),
          row = Math.floor(y / size);
        let index = -1,
          best = size * size;
        for (let dy = -1; dy <= 1; dy++)
          for (let xx = Math.max(0, col - 1); xx <= Math.min(columns - 1, col + 1); xx++)
            for (let i = heads.get((row + dy) * columns + xx) ?? -1; i >= 0; i = next[i]!) {
              const distance = (xs[i]! - x) ** 2 + (ys[i]! - y) ** 2;
              if (distance < best || (distance === best && i > index)) {
                index = i;
                best = distance;
              }
            }
        return index < 0 ? null : { index, distance: Math.sqrt(best) };
      },
    },
    { read },
  );
}

export const cartesianDriver: TableDriver<CartesianOptions, CartesianState, CartesianPoint> = {
  kind: "cartesian",
  prepare,
  measureAndRender,
  summary(state) {
    const text = (value: number): string => exact(value, state.locale);
    const describe = (axis: Axis, name: string): string =>
      `${axis.options?.label ?? name} axis (${axis.scale}), ${valueText(state, axis, axis.raw[0])} to ${valueText(state, axis, axis.raw[1])}.`;
    const label = state.options.label ?? "Cartesian chart";
    if (state.error || !state.hasData)
      return `${label}. ${state.error ? "Chart data could not be plotted." : "No data to plot."} ${state.note}`.trim();
    const ranges = state.layers.map((l) => {
      const axis = axisOf(state, l);
      const format = (value: number): string => valueText(state, axis, value);
      return `${l.name} (${l.input.kind}, ${l.side}): ${l.end - l.start} points, minimum ${format(l.min)}, maximum ${format(l.max)}, last ${format(l.last)}.`;
    });
    const x = state.labels.length
      ? `X groups from ${state.labels[0]} to ${state.labels[state.labels.length - 1]}.`
      : `X from ${text(state.xDomain[0])} to ${text(state.xDomain[1])}.`;
    return [
      `${label}. ${state.layers.length} layers, ${state.total} points.`,
      x,
      describe(state.left, "Left"),
      state.right ? describe(state.right, "Right") : "",
      ...ranges,
      state.note,
    ]
      .filter(Boolean)
      .join(" ");
  },
  readPoint,
  navigate(state, index, key) {
    const layer = layerAt(state.layers, index, false);
    if (!layer) return navigateIndex(state.total, -1, key);
    const rank = index - layer.start;
    if (key === "ArrowUp" || key === "ArrowDown") {
      const step = key === "ArrowUp" ? -1 : 1;
      for (let j = layer.index + step; j >= 0 && j < state.layers.length; j += step) {
        const next = state.layers[j]!;
        if (next.start < next.end) return next.start + Math.min(rank, next.end - next.start - 1);
      }
      return index;
    }
    return layer.start + navigateIndex(layer.end - layer.start, rank, key);
  },
  table: (s, p, size, raw) =>
    pageOf(["X", "Layer", "Y axis", "Value", "Low", "High", "Status"], s.tableTotal, p, size, (i) =>
      tableRow(s, i, raw),
    ),
  createLookup,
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
  const driver: typeof cartesianDriver = {
    ...cartesianDriver,
    measureAndRender(state, env, svg, dirty) {
      state.focus = chart.readout()?.index ?? -1;
      measureAndRender(state, env, svg, dirty);
      if (!tableButton && svg.parentElement) {
        const button = svg.ownerDocument.createElement("button");
        button.type = "button";
        button.textContent = "View as table";
        button.style.position = "absolute";
        button.style.right = "0";
        button.style.bottom = "0";
        button.addEventListener("click", () => chart.openTable());
        svg.parentElement.insertBefore(button, svg);
        tableButton = button;
      }
      svg.parentElement?.parentElement?.setAttribute(
        "aria-label",
        state.options.label ?? "Cartesian chart",
      );
    },
  };
  const chart = mount(element, driver, { ...extra, options });
  return chart;
}
