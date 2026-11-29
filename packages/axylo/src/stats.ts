/**
 * Opt-in statistical transforms for Axylo (`axylo/stats`, C5.1).
 *
 * Explicitly documented statistical conventions:
 * - Quantiles: Hyndman & Fan Type 7 (R-7 / NumPy / Excel PERCENTILE.INC default):
 *   for sorted finite values x[0..n-1] (n >= 1) and probability p in [0, 1],
 *   h = p * (n - 1), i = floor(h), f = h - i, Q(p) = x[i] + f * (x[Math.min(i+1, n-1)] - x[i]).
 * - Box-plot whiskers (Tukey fence):
 *   Q1 = Q(0.25), median = Q(0.5), Q3 = Q(0.75), IQR = Q3 - Q1.
 *   Fences: lower = Q1 - k * IQR, upper = Q3 + k * IQR (default k = 1.5).
 *   whiskerLow = smallest observed finite value >= lower fence (clamped <= Q1).
 *   whiskerHigh = largest observed finite value <= upper fence (clamped >= Q3).
 *   outliers = sorted Float64Array of finite values strictly < whiskerLow or > whiskerHigh.
 * - Extreme finite inputs: the interpolation never overflows (see `sortedQuantileR7`), so every quantile of finite values
 *   is finite and ordered. IQR is reported as computed: two finite quartiles of opposite sign can be further
 *   apart than Number.MAX_VALUE, and then `iqr` is `Infinity` rather than a made-up finite number. Such fences
 *   are unbounded (no outliers) for k > 0; k = 0 puts the fences on Q1 and Q3 themselves (0 × ∞ is not read as NaN).
 *   The mean of values whose sum overflows is computed from the scaled values instead.
 *
 * - Kernel density (`kde`, `violinData`): see `kdeConvention()` for the frozen defaults and their documented edge rules.
 *
 * Zero DOM access, zero runtime dependencies, zero top-level side effects (0 B bare import).
 */
import { clamp, densityOnGrid, doubles, interpolate } from './stats/kde';

/** An x value as the transforms group it: a category, a number or an instant. */
export type XValue = number | string | Date;

/** Rows, or the same values as columns by field name (the structural input the transforms read). */
export type Data<Row> = readonly Row[] | { readonly columns: { readonly [K in keyof Row]: ArrayLike<Row[K]> } };

export const QUANTILE_CONVENTION = 'R-7' as const;
export const BOXPLOT_CONVENTION = {
  quantile: QUANTILE_CONVENTION,
  whisker: 'tukey-iqr',
  defaultWhiskerFactor: 1.5,
} as const;

export interface BoxPlotOptions {
  /** Multiplier `k` for Tukey fences `[Q1 - k * IQR, Q3 + k * IQR]`. Default `1.5`. Must be finite and `>= 0`. */
  readonly whiskerFactor?: number;
}

export interface BoxSummary {
  readonly count: number;
  readonly missing: number;
  readonly min: number;
  readonly whiskerLow: number;
  readonly q1: number;
  readonly median: number;
  readonly q3: number;
  readonly whiskerHigh: number;
  readonly max: number;
  readonly iqr: number;
  readonly mean: number;
  readonly outliers: Float64Array;
}

export interface BoxGroup {
  readonly x: XValue;
  readonly label: string;
  readonly summary: BoxSummary;
}

export interface BoxPlotColumns {
  readonly x: readonly XValue[];
  readonly min: Float64Array;
  readonly whiskerLow: Float64Array;
  readonly q1: Float64Array;
  readonly median: Float64Array;
  readonly q3: Float64Array;
  readonly whiskerHigh: Float64Array;
  readonly max: Float64Array;
  readonly mean: Float64Array;
  readonly count: Float64Array;
}

export interface BoxPlotOutlierColumns {
  readonly x: readonly XValue[];
  readonly y: Float64Array;
}

export interface BoxPlotResult {
  readonly convention: typeof BOXPLOT_CONVENTION;
  readonly whiskerFactor: number;
  readonly groups: readonly BoxGroup[];
  /**
   * Columnar dataset ready to pass as `data` to `axylo/cartesian`. A native `boxplot` layer reads it as
   * `{ type: 'boxplot', min: 'whiskerLow', q1: 'q1', median: 'median', q3: 'q3', max: 'whiskerHigh', outliers }`,
   * where `outliers` names a column of per-group arrays the caller adds, e.g.
   * `{ columns: { ...result.data.columns, outliers: result.groups.map(g => g.summary.outliers) } }`.
   */
  readonly data: { readonly columns: BoxPlotColumns };
  /** Columnar outlier coordinates `(x, y)` for optional scatter/point overlay. */
  readonly outliers: { readonly columns: BoxPlotOutlierColumns };
}

export interface BoxPlotTransformOptions<Row> extends BoxPlotOptions {
  /** Grouping field (category, number, or date/time). */
  readonly x: Extract<keyof Row, string>;
  /** Numeric value field to summarize within each group. */
  readonly y: Extract<keyof Row, string>;
}

function finite(value: unknown): value is number {
  return Number.isFinite(value);
}

/** Filter before sorting so a clamp's discarded samples never enter the moments or quantiles. */
function extractSortedFinite(values: ArrayLike<number | null | undefined>, a = -Infinity, b = Infinity) {
  const all = doubles(values.length);
  let k = 0, missing = 0, sum = 0;
  for (let i = 0; i < all.length; i++) {
    const v = values[i];
    if (!finite(v)) missing++;
    else if (v >= a && v <= b) sum += all[k++] = v;
  }
  return [all.subarray(0, k).sort(), missing, sum, all.length - missing - k] as const;
}

const probability = (p: number) => finite(p) && p >= 0 && p <= 1;

function sortedQuantileR7(sorted: Float64Array, p: number): number {
  if (!sorted.length || !probability(p)) return NaN;
  const pos = p * (sorted.length - 1), i = Math.floor(pos), t = pos - i;
  const a = sorted[i]!, b = sorted[i + 1] ?? a;
  if (p === 0 || a === b) return a;
  // Opposite signs can overflow the difference even though the interpolation is finite.
  return clamp(interpolate(a, b, t), a, b);
}

function quartiles(sorted: Float64Array) {
  return {
    min: sortedQuantileR7(sorted, 0), q1: sortedQuantileR7(sorted, 0.25), median: sortedQuantileR7(sorted, 0.5),
    q3: sortedQuantileR7(sorted, 0.75), max: sortedQuantileR7(sorted, 1),
  };
}

/** Computes a single R-7 quantile `p in [0, 1]` over finite values (ignores `null`/`undefined`/`NaN`/`±Infinity`). */
export function quantile(values: ArrayLike<number | null | undefined>, p: number): number {
  if (!probability(p)) return NaN;
  const [sorted] = extractSortedFinite(values);
  return sortedQuantileR7(sorted, p);
}

/** Computes multiple R-7 quantiles in one sort pass, returning a `Float64Array` aligned to `probs`. */
export function quantiles(values: ArrayLike<number | null | undefined>, probs: readonly number[]): Float64Array {
  const [sorted] = extractSortedFinite(values);
  return Float64Array.from(probs, p => sortedQuantileR7(sorted, p));
}

function whiskerFactor(options: BoxPlotOptions): number {
  const k = options.whiskerFactor ?? BOXPLOT_CONVENTION.defaultWhiskerFactor;
  if (!finite(k) || k < 0) {
    fail(`: whiskerFactor must be finite and >= 0 (received ${String(k)})`);
  }
  return k;
}

/** Summarizes a numeric sample into a deterministic R-7 + Tukey IQR box summary. */
export function summarizeBox(values: ArrayLike<number | null | undefined>, options: BoxPlotOptions = {}): BoxSummary {
  return boxSummary(values, whiskerFactor(options));
}

function boxSummary(values: ArrayLike<number | null | undefined>, k: number): BoxSummary {
  const [sorted, missing, sum] = extractSortedFinite(values);
  const n = sorted.length;
  const stats = quartiles(sorted);
  const { q1, q3 } = stats;
  const iqr = q3 - q1;
  // k = 0 means the fences are the quartiles, also when the IQR itself overflowed (0 * Infinity is NaN). When
  // k * iqr overflows (either an infinite IQR or finite IQR * k past Number.MAX_VALUE), evaluate at half scale
  // so finite fences such as q1 - 1.5 * iqr in [-MAX, MAX] still cancel back into range; ordinary inputs keep
  // q1 - spread and q3 + spread unchanged.
  const spread = k === 0 ? 0 : k * iqr;
  const divisor = finite(spread) ? 1 : 2;
  const margin = divisor === 1 ? spread : k * (finite(iqr) ? iqr / 2 : q3 / 2 - q1 / 2);
  const lowerFence = (q1 / divisor - margin) * divisor;
  const upperFence = (q3 / divisor + margin) * divisor;

  // Starting at the quartiles also covers a fence containing no observations (e.g. k = 0).
  let whiskerLow = q1, whiskerHigh = q3;
  const outliers = sorted.filter(v => {
    if (v < lowerFence || v > upperFence) return true;
    whiskerLow = Math.min(whiskerLow, v);
    whiskerHigh = Math.max(whiskerHigh, v);
    return false;
  });

  return {
    count: n,
    missing,
    ...stats,
    whiskerLow,
    whiskerHigh,
    iqr,
    mean: meanOf(sorted, sum),
    outliers,
  };
}

/**
 * The mean of sorted finite values. When their sum overflowed, it is the running mean, stepped by halves so no
 * difference exceeds Number.MAX_VALUE, and kept inside [min, max] where rounding would step past a bound.
 */
function meanOf(sorted: Float64Array, sum: number): number {
  const n = sorted.length;
  if (finite(sum)) return sum / n;
  const lo = sorted[0]!, hi = sorted[n - 1]!;
  let mean = lo;
  for (let i = 1; i < n; i++) {
    mean += ((sorted[i]! / 2 - mean / 2) / (i + 1)) * 2;
    mean = clamp(mean, lo, hi);
  }
  return mean;
}

/**
 * Assign an id per row so both transforms can build compact typed samples in input order.
 * A nonnumeric observation takes one NaN slot: extractSortedFinite counts every missing value once.
 */
function mapGroups<Row, Group>(
  data: Data<Row>, xKey: string, yKey: string, transform: (values: Float64Array) => Group,
): ({ x: XValue; label: string } & Group)[] {
  const rows: readonly Record<string, unknown>[] | undefined = Array.isArray(data) ? data : undefined;
  const columns = rows ? undefined : (data as { columns?: Record<string, ArrayLike<unknown>> } | null)?.columns;
  const xCol = columns?.[xKey], yCol = columns?.[yKey];
  const length = rows?.length ?? Math.min(xCol?.length ?? 0, yCol?.length ?? 0);
  const ids = new Int32Array(length), counts: number[] = [], keys: XValue[] = [];
  const categories = new Map<string | number, number>(), others = new Map<string | number, number>();
  for (let i = 0; i < length; i++) {
    const x = (rows ? rows[i]?.[xKey] : xCol![i]) as XValue;
    // Group primitive categories directly, dates by time, and keep their namespaces distinct.
    const primitive = typeof x === 'string' || typeof x === 'number';
    const map = primitive ? categories : others;
    const key = primitive ? x : x instanceof Date ? x.getTime() : `${typeof x}:${String(x)}`;
    if (x == null || (typeof key === 'number' && !finite(key))) {
      ids[i] = -1;
      continue;
    }
    let id = map.get(key);
    if (id === undefined) {
      id = keys.length;
      map.set(key, id);
      keys.push(x);
      counts.push(0);
    }
    ids[i] = id;
    counts[id]!++;
  }
  const samples = counts.map(doubles);
  counts.fill(0);
  for (let i = 0; i < length; i++) {
    const id = ids[i]!;
    if (id >= 0) {
      const y = rows ? rows[i]?.[yKey] : yCol![i];
      samples[id]![counts[id]!++] = finite(y) ? y : NaN;
    }
  }
  return keys.map((x, i) => ({ x, label: x instanceof Date ? x.toISOString() : String(x), ...transform(samples[i]!) }));
}

function groupColumns<Group extends { x: XValue }, Key extends string>(
  groups: Group[], summary: (group: Group) => Record<Key, number>, keys: readonly Key[],
) {
  const columns = Object.fromEntries(keys.map(key => [key, Float64Array.from(groups, group => summary(group)[key])]));
  return { x: groups.map(group => group.x), ...columns as Record<Key, Float64Array> };
}

/**
 * Transforms row or columnar data into grouped R-7 / Tukey box-plot summaries + typed columnar output
 * ready for the `boxplot` layer of `axylo/cartesian` (see `BoxPlotResult.data`).
 */
export function boxplot<Row>(data: Data<Row>, options: BoxPlotTransformOptions<Row>): BoxPlotResult {
  const k = whiskerFactor(options);
  const groups = mapGroups(data, options.x, options.y, values =>
    ({ summary: boxSummary(values, k) }));
  const columns = groupColumns(groups, g => g.summary, ['min', 'whiskerLow', 'q1', 'median', 'q3', 'whiskerHigh', 'max', 'mean', 'count']);
  const outlierXs: XValue[] = [], outlierYs: number[] = [];
  for (const { x, summary } of groups) {
    for (const y of summary.outliers) {
      outlierXs.push(x);
      outlierYs.push(y);
    }
  }
  return {
    convention: BOXPLOT_CONVENTION,
    whiskerFactor: k,
    groups,
    data: { columns },
    outliers: {
      columns: {
        x: outlierXs,
        y: Float64Array.from(outlierYs),
      },
    },
  };
}

/**
 * Defaults of `kde()` and `violinData()`, frozen (see `kdeConvention()`):
 * - kernel: Gaussian.
 * - bandwidth: Silverman's rule of thumb h = 0.9 · Math.min(sd, IQR / 1.34) · n^(-1/5) (sd with n − 1, IQR from R-7
 *   quartiles), computed per sample (per group in `violinData`). When Math.min(sd, IQR / 1.34) is 0 the scale falls back
 *   to sd, then to |x| of a constant sample, then to 1 (R's bw.nrd0 chain), so h is always finite and > 0. The sd,
 *   IQR and their minimum are taken at 2^-64 of their size when the sample reaches 2^960, so a rule value that is
 *   representable is returned even when sd or IQR alone is not; a rule value past Number.MAX_VALUE or below
 *   Number.MIN_VALUE is held there. An explicit `bandwidth` (a finite number > 0) is used exactly as given.
 * - mean: compensated (Neumaier) sum at the same scale, with values below 2^-900 summed unscaled apart, so
 *   [-1e16, 1, 1e16] has mean 1/3 and [-MAX, 1e-307, MAX] mean 1e-307 / 3; sd: two-pass about the
 *   rounded mean with its correction term, relative to the largest deviation, so it neither overflows nor loses
 *   the deviations of values near 1e16.
 * - grid: `points` (128) evenly spaced values from min − cut · h to max + cut · h (cut = 3), cut to `clamp` and to
 *   ±Number.MAX_VALUE (each end computed without overflow). A grid narrower than 2^12 ulps a step at its own
 *   magnitude (or than 2^-960 a step) is widened to that width around its centre, inside `clamp`, so it stays
 *   strictly increasing and evenly spaced within 0.05 %; the bandwidth is not changed. A finite `clamp` narrower
 *   than that width is the grid: it is accepted when its `points` values are strictly increasing and its density is
 *   finite, and rejected (RangeError) otherwise. Two values 8 ulps apart, [1, 1 + 2^-44] (128 values ~2 ulps apart)
 *   and [0, 1e-306] (area density 1e306) are estimated; [1, 1 + 2^-52] at 3 points (no third value) is not, nor is
 *   [0, 1e-320] by area (1e320 is past Number.MAX_VALUE), which `normalize: 'width'` estimates. A cell whose half
 *   steps round onto its grid value (steps of one ulp) has no width and takes the point value there.
 * - density: each value is the estimate's mean over its grid cell (half steps around it), computed from the normal
 *   CDF (relative accuracy ~1e-6), so a bandwidth narrower than a step is not missed. `normalize: 'area'` scales it to
 *   unit trapezoid area over the returned grid (the < 0.3 % of mass past cut · h is given back to the grid);
 *   `'width'` scales its largest value to 1.
 * - clamp [a, b] (a < b; −Infinity / Infinity for an open side): samples outside it are dropped and counted as
 *   `outside`; the summary and bandwidth describe the retained samples only. The kernels are reflected in each
 *   finite bound (every image that reaches the support, or the equivalent cosine series when h > b − a is wide),
 *   so no mass is placed past a bound and none is lost there.
 * - empty sample (no finite value inside `clamp`): empty grid and density, NaN summary values (n 0) and, unless
 *   given, a NaN bandwidth: nothing can be estimated, and nothing is thrown.
 */
export interface KdeConvention {
  readonly kernel: 'gaussian';
  readonly bandwidth: 'silverman';
  readonly normalize: 'area';
  readonly points: 128;
  readonly cut: 3;
  readonly quantile: typeof QUANTILE_CONVENTION;
}

let convention: KdeConvention | undefined;

/** The frozen defaults of `kde()` and `violinData()` (one object; the estimates never read it). */
export function kdeConvention(): KdeConvention {
  return convention ??= Object.freeze({ kernel: 'gaussian', bandwidth: 'silverman', normalize: 'area', points: 128, cut: 3, quantile: QUANTILE_CONVENTION });
}

export interface KdeOptions {
  /** Kernel standard deviation, a finite number > 0. Default: Silverman's rule per sample. */
  readonly bandwidth?: number;
  /** `'area'` (default): unit integral. `'width'`: largest value 1, to compare shapes side by side. */
  readonly normalize?: 'area' | 'width';
  /** Support `[min, max]`, two numbers: samples outside are dropped, kernels are reflected in each finite bound. */
  readonly clamp?: readonly [number, number];
  /** Grid size, an integer from 2 to 4096. Default 128. */
  readonly points?: number;
}

/** Exact R-7 summary of the retained samples (the finite values inside `clamp`). */
export interface KdeSummary {
  readonly n: number;
  /** Values that are not finite numbers. */
  readonly missing: number;
  /** Finite values outside `clamp`, left out of the estimate and the summary. */
  readonly outside: number;
  readonly min: number;
  readonly q1: number;
  readonly median: number;
  readonly q3: number;
  readonly max: number;
  readonly mean: number;
}

export interface KdeResult {
  /** Strictly increasing evaluation positions. */
  readonly grid: Float64Array;
  /** Density at each grid position (>= 0), aligned to `grid`. */
  readonly density: Float64Array;
  readonly bandwidth: number;
  readonly normalize: 'area' | 'width';
  readonly summary: KdeSummary;
}

/** [bandwidth or undefined for the rule, normalize, clamp low, clamp high, points] */
type KdeSettings = readonly [h: number | undefined, normalize: 'area' | 'width', a: number, b: number, points: number];

function fail(detail = ''): never {
  throw new RangeError('axylo/stats' + detail);
}
// Number.MAX_VALUE as a literal: a property read at the top level would keep `import 'axylo/stats'` from being empty.
const MAX = 1.7976931348623157e308;


function kdeSettings(options: KdeOptions): KdeSettings {
  if (!options || typeof options !== 'object') fail();
  const { bandwidth: h, normalize = 'area', clamp = [-Infinity, Infinity], points = 128 } = options;
  if (
    (h !== undefined && !(finite(h) && h > 0))
    || (normalize !== 'area' && normalize !== 'width')
    || !Number.isInteger(points) || points < 2 || points > 4096
  ) fail();
  if (!Array.isArray(clamp) || clamp.length !== 2) fail();
  const [a, b] = clamp;
  if (typeof a !== 'number' || typeof b !== 'number' || !(a < b)) fail();
  return [h, normalize, a, b, points];
}

/**
 * [mean, Silverman bandwidth] of the sorted finite sample (n >= 1), with the bw.nrd0 fallbacks. Every sum runs at
 * scale p (a power of two, exact) so that n values near Number.MAX_VALUE cannot overflow it.
 */
function moments(sorted: Float64Array, q1: number, q3: number, given: number | undefined): [mean: number, h: number] {
  const n = sorted.length;
  const top = Math.max(-sorted[0]!, sorted[n - 1]!), p = top > 2 ** 960 ? 2 ** -64 : 1;
  // Deviations are taken relative to the largest magnitude, so their squares cannot overflow; the deviations that
  // matter to the sd are not far below it, so they do not underflow either.
  // Values below 2^-900 would lose bits at scale p: they are summed unscaled in a bucket of their own (each bucket
  // compensated), so [-MAX, 1e-307, MAX] keeps its mean 1e-307 / 3.
  // [sum, compensation] of the scaled values, then of the small ones: one Neumaier step serves both buckets.
  const acc = doubles(4);
  let e = 0, f = 0;
  const d = top * p || 1;
  for (const x of sorted) {
    const j = Math.abs(x) < 2 ** -900 ? 2 : 0, v = j ? x : x * p, s = acc[j]!, w = s + v;
    acc[j + 1]! += Math.abs(s) >= Math.abs(v) ? s - w + v : v - w + s;
    acc[j] = w;
  }
  const big = (acc[0]! + acc[1]!) / n, small = (acc[2]! + acc[3]!) / n, m = big + small * p;
  // Deviations from the rounded mean, with the correction term for its rounding (corrected two-pass).
  for (const x of sorted) {
    const r = (x * p - m) / d;
    e += r;
    f += r * r;
  }
  // NaN for one value, which the fallback below reads as no spread.
  const sd = d * Math.sqrt(Math.max(0, f - (e * e) / n) / (n - 1));
  const scale = Math.min(sd, (q3 * p - q1 * p) / 1.34) || sd || d;
  return [big / p + small, given ?? Math.min(MAX, (0.9 * scale * n ** -0.2) / p || 5e-324)];
}

function estimate(values: ArrayLike<number | null | undefined>, settings: KdeSettings): KdeResult {
  const [given, normalize, a, b, points] = settings;
  const [sample, missing, , outside] = extractSortedFinite(values, a, b);
  const n = sample.length, stats = quartiles(sample);
  const [mean, h] = n ? moments(sample, stats.q1, stats.q3, given) : [NaN, given ?? NaN];
  const summary: KdeSummary = { n, missing, outside, ...stats, mean };
  let grid: Float64Array, density: Float64Array;
  if (n) {
    // Three steps of h: each partial end lies between the sample and the true end, so none overflows unless it does,
    // where 3 · h alone could.
    let lo = Math.max(a, -MAX, summary.min - h - h - h);
    let hi = Math.min(b, MAX, summary.max + h + h + h);
    // The width a data-driven grid is widened to: 2^12 ulps a step at its magnitude, and never below 2^-960 a step
    // (2^-920 · 2^-40). A finite clamp narrower than that is the grid itself (accepted by `kdeSettings`).
    const least = Math.max(-lo, hi, 2 ** -920) * 2 ** -40 * points;
    if (!(hi - lo >= least)) {
      // Too narrow to hold the grid at this magnitude (a constant sample with a tiny bandwidth): widen it.
      hi = Math.min(b, MAX, lo / 2 + hi / 2 + least / 2);
      lo = Math.max(a, -MAX, hi - least);
      hi = Math.min(b, MAX, lo + least);
    }
    [grid, density] = densityOnGrid(sample, h, lo, hi, a, b, points, normalize === 'width');
    // Only a finite clamp can be too tight for the grid (a data-driven grid is widened above): its values must be
    // distinct and its density finite. A peak-normalized density is at most 1; an area density past Number.MAX_VALUE
    // (a support far below 2^-1022 a step) cannot be represented.
    if (grid.some((g, k) => g <= grid[k - 1]! || !(density[k]! <= MAX))) fail();
  } else {
    grid = doubles();
    density = doubles();
  }
  return { grid, density, bandwidth: h, normalize, summary };
}

/** Gaussian kernel density estimate of the finite values (see `kdeConvention()`). Throws RangeError on invalid options. */
export function kde(values: ArrayLike<number | null | undefined>, options: KdeOptions = {}): KdeResult {
  return estimate(values, kdeSettings(options));
}

export interface ViolinTransformOptions<Row> extends KdeOptions {
  /** Grouping field (category, number, or date/time). */
  readonly group: Extract<keyof Row, string>;
  /** Numeric value field to estimate within each group. */
  readonly value: Extract<keyof Row, string>;
}

/**
 * One row per group, ready as `data` for the `violin` layer of `axylo/cartesian`, whose field names default to
 * these column names: `{ type: 'violin', yAxis }` with `x: 'x'`. `grid` and `density` hold each group's own arrays.
 */
export interface ViolinColumns {
  readonly x: readonly XValue[];
  readonly n: Float64Array;
  readonly min: Float64Array;
  readonly q1: Float64Array;
  readonly median: Float64Array;
  readonly q3: Float64Array;
  readonly max: Float64Array;
  readonly mean: Float64Array;
  readonly bandwidth: Float64Array;
  readonly grid: readonly Float64Array[];
  readonly density: readonly Float64Array[];
}

export interface ViolinGroup {
  readonly x: XValue;
  readonly label: string;
  readonly kde: KdeResult;
}

export interface ViolinResult {
  readonly convention: KdeConvention;
  readonly normalize: 'area' | 'width';
  readonly groups: readonly ViolinGroup[];
  readonly data: { readonly columns: ViolinColumns };
}

/**
 * Groups row or columnar data and estimates each group's density and R-7 summary (see `kdeConvention()`). Data
 * with no valid group (as for `boxplot()`) gives empty columns; a group with no finite value has n 0, NaN summary
 * and empty grid and density. Throws RangeError on invalid options.
 */
export function violinData<Row>(data: Data<Row>, options: ViolinTransformOptions<Row>): ViolinResult {
  const settings = kdeSettings(options);
  const groups = mapGroups(data, options.group, options.value, values =>
    ({ kde: estimate(values, settings) }));
  const results = groups.map(g => g.kde);
  const columns = groupColumns(groups, g => g.kde.summary, ['n', 'min', 'q1', 'median', 'q3', 'max', 'mean']);
  return {
    convention: kdeConvention(), normalize: settings[1], groups,
    data: { columns: {
      ...columns, bandwidth: Float64Array.from(results, r => r.bandwidth),
      grid: results.map(r => r.grid), density: results.map(r => r.density),
    } },
  };
}

