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
import { boxSummary, DEFAULT_WHISKER_FACTOR } from './stats/box';
import {
  doubles, estimate, extractSortedFinite, fail, finite, probability,
  reflectedDensity, sampleQuantile, sortedQuantileR7, type KdeSettings,
} from './stats/kde';

/** An x value as the transforms group it: a category, a number or an instant. */
export type XValue = number | string | Date;

/** Rows, or the same values as columns by field name (the structural input the transforms read). */
export type Data<Row> = readonly Row[] | { readonly columns: { readonly [K in keyof Row]: ArrayLike<Row[K]> } };

export const QUANTILE_CONVENTION = 'R-7' as const;
export const BOXPLOT_CONVENTION = {
  quantile: QUANTILE_CONVENTION,
  whisker: 'tukey-iqr',
  defaultWhiskerFactor: DEFAULT_WHISKER_FACTOR,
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

/** Computes a single R-7 quantile `p in [0, 1]` over finite values (ignores `null`/`undefined`/`NaN`/`±Infinity`). */
export function quantile(values: ArrayLike<number | null | undefined>, p: number): number {
  return probability(p) ? sampleQuantile(extractSortedFinite(values)[0], p) : NaN;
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

function kdeSettings(options: KdeOptions): KdeSettings {
  if (!options || typeof options !== 'object') fail();
  const { bandwidth: h, normalize = 'area', clamp = [-Infinity, Infinity], points = 128 } = options;
  // A non-array clamp reads as [undefined, undefined], so it fails the number checks before `length` is read.
  const [a, b]: readonly unknown[] = Array.isArray(clamp) ? clamp : [];
  if (
    (h !== undefined && !(finite(h) && h > 0))
    || (normalize !== 'area' && normalize !== 'width')
    || !Number.isInteger(points) || points < 2 || points > 4096
    || typeof a !== 'number' || typeof b !== 'number' || !(a < b) || clamp.length !== 2
  ) fail();
  return [h, normalize, a, b, points, reflectedDensity];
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

