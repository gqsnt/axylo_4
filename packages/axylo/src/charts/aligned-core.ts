import type {
  ChartGeometry,
  DiagnosticSink,
  FocusCoords,
  KeyboardReading,
  NavigationKey,
  SyncKey,
  TablePage,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { color, nameOf, navigateIndex, pageOf, report, resolveKeyMap } from "./basic-core.js";
import {
  numberText,
  plotGeometry,
  validDomains,
  xReadout,
  zeroDomain,
  type CartesianOptions,
} from "./basic-cartesian.js";
import { domainOf, project, resolveNumericX, xAt, xOrder, xValueText, type Domain, type Plot } from "./cartesian-core.js";

export interface AlignedSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}
export interface AlignedPoint {
  readonly seriesIndex: number;
  readonly seriesName: string;
  readonly pointIndex: number;
  readonly x: number;
  readonly y: number;
  readonly positiveTotal?: number;
  readonly negativeTotal?: number;
  readonly incomplete?: boolean;
}
interface Band {
  // Unstacked bands use the same zero at every position.
  readonly start: ArrayLike<number> | null;
  readonly end: ArrayLike<number>;
}

export interface AlignedState {
  readonly x: ArrayLike<number>;
  readonly categories?: readonly string[];
  readonly formatX: NumberText;
  readonly ys: readonly ArrayLike<number>[];
  readonly order: Uint32Array | null;
  readonly bands: readonly Band[];
  readonly names: readonly string[];
  readonly colors: readonly string[];
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  /** Visible magnitudes can fold at the data extent even when an axis is rounded or pinned. */
  readonly peak: number;
  readonly positive?: Float64Array;
  readonly negative?: Float64Array;
  readonly incomplete?: Uint8Array;
  readonly sink: DiagnosticSink;
  plot: Plot | null;
}

export const sourceIndex = (s: AlignedState, rank: number): number =>
  s.order ? s.order[rank]! : rank;

export function align(
  options: CartesianOptions,
  sink: DiagnosticSink,
  x: ArrayLike<number>,
  categories: readonly string[] | undefined,
  series: readonly AlignedSeries[],
  stacked: boolean,
  wiggle = false,
): AlignedState | null {
  const stack =
    stacked || wiggle
      ? (
          ys: readonly ArrayLike<number>[],
          n: number,
          at: (rank: number) => number,
          nonnegative: boolean,
        ) => stackBands(ys, n, at, sink, options.strict, wiggle, nonnegative)
      : undefined;
  return alignColumns(options, sink, x, categories, series, stack);
}

/** Prepare borrowed series for entries whose bundles do not need stacking. */
export function alignUnstacked(
  options: CartesianOptions,
  sink: DiagnosticSink,
  x: ArrayLike<number>,
  series: readonly AlignedSeries[],
): AlignedState | null {
  return alignColumns(options, sink, x, undefined, series);
}

function alignColumns(
  options: CartesianOptions,
  sink: DiagnosticSink,
  x: ArrayLike<number>,
  categories: readonly string[] | undefined,
  series: readonly AlignedSeries[],
  stack?: (
    ys: readonly ArrayLike<number>[],
    n: number,
    at: (rank: number) => number,
    nonnegative: boolean,
  ) => ReturnType<typeof stackBands>,
): AlignedState | null {
  if (!validDomains(options, sink)) return null;
  const order = xOrder(x, sink);
  if (order === false) return null;
  let gaps = 0,
    first = -1,
    gapSeries = -1,
    nonnegative = true,
    min = 0,
    max = 0;
  for (let s = 0; s < series.length; s++) {
    const { values } = series[s]!;
    if (values.length !== x.length) {
      report(
        sink,
        { code: "AX100", severity: "error", field: `series[${s}].values`, count: values.length },
        __DEV__ ? "Each series needs one value per x position." : "",
      );
      return null;
    }
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (Number.isFinite(value)) {
        if (!stack) {
          min = Math.min(min, value);
          max = Math.max(max, value);
        } else nonnegative &&= value >= 0;
      } else {
        if (!gaps) {
          first = i;
          gapSeries = s;
        }
        gaps++;
      }
    }
  }
  if (gaps)
    report(
      sink,
      {
        code: "AX103",
        severity: "warning",
        field: `series[${gapSeries}].values`,
        index: first,
        count: gaps,
      },
      __DEV__ ? "Non-finite values are drawn as gaps." : "",
    );
  if (series.length > 8)
    report(
      sink,
      { code: "AX130", severity: "warning", count: series.length },
      __DEV__ ? "The chart has more than eight series." : "",
    );
  const pinnedY = zeroDomain(options.yDomain, sink);
  if (options.strict && (gaps || series.length > 8 || pinnedY !== options.yDomain)) return null;
  const n = x.length;
  const at = (rank: number): number => (order ? order[rank]! : rank);
  const ys = series.map((item) => item.values);
  const stacked = stack?.(ys, n, at, nonnegative && !gaps);
  if (stacked === null) return null;
  if (stacked) ({ min, max } = stacked);
  return {
    x,
    categories,
    formatX: xReadout(options, sink, defaultXText),
    order,
    ys,
    bands: stacked?.bands ?? ys.map((end): Band => ({ start: null, end })),
    positive: stacked?.positive,
    negative: stacked?.negative,
    incomplete: stacked?.incomplete,
    sink,
    plot: null,
    names: series.map((s, i) => nameOf(s.name, i)),
    colors: series.map((s, i) => s.color ?? color(i)),
    xDomain: options.xDomain ?? (n ? domainOf(xAt(x, at(0)), xAt(x, at(n - 1)), false) : [0, 1]),
    yDomain: pinnedY ?? (min === 0 && max === 0 ? [0, 1] : domainOf(min, max)),
    peak: Math.max(-min, max) || 1,
  };
}

function stackBands(
  ys: readonly ArrayLike<number>[],
  n: number,
  at: (rank: number) => number,
  sink: DiagnosticSink,
  strict: boolean | undefined,
  wiggle: boolean,
  nonnegative: boolean,
) {
  const shared = nonnegative && !wiggle;
  const negative = new Float64Array(n);
  let positive = shared ? negative : new Float64Array(n);
  const incomplete = new Uint8Array(n);
  const offset = wiggle ? new Float64Array(n) : null;
  const maxNumber = Number.MAX_VALUE;
  let overflow = 0,
    min = 0,
    max = 0;
  if (offset) {
    // Weighted slopes in sorted x order. Scaling all magnitudes first avoids overflow in the weights.
    let scale = 0;
    for (const y of ys)
      for (let i = 0; i < n; i++)
        if (Number.isFinite(y[i])) scale = Math.max(scale, Math.abs(y[i]!));
    if (scale)
      for (let rank = 1; rank < n; rank++) {
        const i = at(rank),
          prev = at(rank - 1);
        let weight = 0,
          slope = 0,
          lowerSlope = 0;
        for (const y of ys) {
          const a = Number.isFinite(y[i]) ? y[i]! / scale : 0;
          const b = Number.isFinite(y[prev]) ? y[prev]! / scale : 0;
          const change = a - b;
          slope += (lowerSlope + change / 2) * Math.abs(a);
          lowerSlope += change;
          weight += Math.abs(a);
        }
        const value = offset[prev]! - (weight ? slope / weight : 0) * scale;
        if (!Number.isFinite(value)) overflow++;
        offset[i] = Math.max(-maxNumber, Math.min(maxNumber, value));
      }
  }
  const add = (a: number, b: number): number => {
    const result = a + b;
    if (Number.isFinite(result)) return result;
    overflow++;
    return Math.sign(result) * maxNumber;
  };
  const bands = ys.map((y): Band => {
    const start = shared ? positive : new Float64Array(n),
      end = new Float64Array(n);
    if (shared) {
      // Consecutive bands meet at exactly the same boundary in a complete nonnegative stack.
      for (let i = 0; i < n; i++) {
        const value = (end[i] = add(start[i]!, y[i]!));
        if (value > max) max = value;
      }
      positive = end;
      return { start, end };
    }
    for (let i = 0; i < n; i++) {
      const value = y[i]!;
      if (!Number.isFinite(value)) {
        end[i] = NaN;
        incomplete[i] = 1;
        continue;
      }
      const totals = value < 0 ? negative : positive;
      const total = totals[i]!;
      const next = (totals[i] = add(total, value));
      start[i] = offset ? add(offset[i]!, total) : total;
      end[i] = offset ? add(offset[i]!, next) : next;
      min = Math.min(min, start[i]!, end[i]!);
      max = Math.max(max, start[i]!, end[i]!);
    }
    return { start, end };
  });
  if (overflow) {
    report(
      sink,
      { code: "AX103", severity: "warning", field: "series", count: overflow },
      __DEV__
        ? "Some stack coordinates exceeded the numeric range and were limited to the largest finite magnitude."
        : "",
    );
    if (strict) return null;
  }
  return { bands, positive, negative, incomplete, min, max };
}

export function stackText(s: AlignedState, i: number, text: NumberText = numberText): string {
  if (!s.positive) return "";
  const positive = s.positive[i]!,
    negative = s.negative![i]!;
  const total =
    positive && negative
      ? `Positive ${text(positive)}, negative ${text(negative)}`
      : `Total ${text(positive + negative)}`;
  return total + (s.incomplete![i] ? " (incomplete)" : "");
}

const defaultXText = (v: number): string => xValueText(v, numberText);

export function alignedReading(
  s: AlignedState,
  index: number,
  selectedFirst = false,
): KeyboardReading<AlignedPoint> | null {
  const seriesCount = s.ys.length;
  if (!Number.isInteger(index) || index < 0 || index >= s.x.length * seriesCount) return null;
  const i = sourceIndex(s, Math.floor(index / seriesCount));
  const seriesIndex = index % seriesCount;
  const seriesName = s.names[seriesIndex]!;
  const y = s.ys[seriesIndex]![i]!;
  const point: AlignedPoint = { seriesIndex, seriesName, pointIndex: i, x: xAt(s.x, i), y };
  const total = stackText(s, i);
  const values = s.ys.map((column, j) => `${s.names[j]}: ${numberText(column[i]!)}`);
  if (selectedFirst && seriesIndex) values.unshift(values.splice(seriesIndex, 1)[0]!);
  return {
    index,
    point: s.positive
      ? {
          ...point,
          positiveTotal: s.positive[i]!,
          negativeTotal: s.negative![i]!,
          incomplete: !!s.incomplete![i],
        }
      : point,
    text: `${s.categories?.[i] ?? s.formatX(point.x)}: ${values.join(", ")}${total ? `; ${total}` : ""}`,
  };
}

export function alignedNavigate(s: AlignedState, current: number, key: NavigationKey): number {
  const c = s.ys.length, n = s.x.length * c;
  // Readings are rank-major, so with several series Left/Right step a whole column (along x) and Up/Down
  // walk the series inside it, the same as the line chart.
  if (c > 1 && current >= 0 && current < n && key.startsWith("Arrow")) {
    const across = key === "ArrowLeft" || key === "ArrowRight";
    const next = current + (key === "ArrowRight" ? c : key === "ArrowLeft" ? -c : key === "ArrowDown" ? 1 : -1);
    if (across) return next >= 0 && next < n ? next : current;
    return Math.floor(next / c) === Math.floor(current / c) ? next : current;
  }
  return navigateIndex(n, current, key);
}

export function alignedTable(
  s: AlignedState,
  page: number,
  size: number,
  format?: NumberText,
): TablePage {
  return pageOf(
    [s.categories ? "Category" : "X", ...s.names, ...(s.positive ? ["Stack"] : [])],
    s.x.length,
    page,
    size,
    (rank) => {
      const i = sourceIndex(s, rank);
      return [
        s.categories?.[i] ?? (format ?? s.formatX)(xAt(s.x, i)),
        ...s.ys.map((y) => (format ?? numberText)(y[i]!)),
        ...(s.positive ? [stackText(s, i, format)] : []),
      ];
    },
  );
}

export function alignedGeometry(
  s: AlignedState,
  xDomain: Domain = s.xDomain,
  yDomain: Domain = s.yDomain,
): ChartGeometry | null {
  return plotGeometry(s.plot, xDomain, yDomain);
}

export function alignedFocusCoords(
  s: AlignedState,
  index: number,
  xDomain: Domain = s.xDomain,
): FocusCoords | null {
  const { plot } = s;
  const count = s.ys.length;
  // The same indices alignedReading reads: a fractional one would select no band (`index % count`).
  if (!plot || !count || !Number.isInteger(index) || index < 0 || index >= s.x.length * count) return null;
  const i = sourceIndex(s, Math.floor(index / count));
  const xv = xAt(s.x, i),
    yv = s.bands[index % count]!.end[i]!;
  if (!Number.isFinite(xv) || !Number.isFinite(yv)) return null;
  return {
    x: project(xv, xDomain, plot.left, plot.width),
    y: project(yv, s.yDomain, plot.top + plot.height, -plot.height),
    r: 5,
  };
}

export function alignedKeyOf(s: AlignedState, index: number): SyncKey | null {
  const count = s.ys.length;
  if (!count || !Number.isInteger(index) || index < 0 || index >= s.x.length * count) return null;
  const i = sourceIndex(s, Math.floor(index / count));
  if (s.categories) return s.categories[i] ?? null;
  const xv = s.x[i]!;
  return Number.isFinite(xv) ? xv : null;
}

export function alignedResolveKey(s: AlignedState, key: SyncKey, seriesIndex = 0): number {
  const n = s.x.length,
    count = s.ys.length;
  if (!n || !count) return -1;
  const series = Math.min(count - 1, Math.max(0, seriesIndex));
  if (typeof key === "string") {
    const { categories } = s;
    if (!categories) return -1;
    // Ranks, not source rows: the first duplicate in x order wins, as the linear scan did.
    const rank = resolveKeyMap(s, n, (r) => categories[sourceIndex(s, r)]).get(key);
    return rank === undefined ? -1 : rank * count + series;
  }
  const lo = resolveNumericX(s.x, s.order, n, key);
  return lo < 0 ? -1 : lo * count + series;
}
