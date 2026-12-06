/**
 * Numeric core for sorting samples, taking quantiles and estimating Gaussian kernel density.
 * Internal: the public types and option checks live in `stats.ts`, so the packed `dist/stats.d.ts` names nothing
 * from this file. Every top-level statement is a declaration, so `import 'axylo/stats'` bundles to 0 raw bytes.
 */

import { bell, deposit, doubles, finite, interpolate } from './numeric';
export { doubles, finite, interpolate } from './numeric';

import type { KdeResult, KdeSummary } from '../stats';

/**
 * Four stable 16-bit radix passes order finite doubles by their IEEE bits. This puts nonnegative values in
 * ascending order, followed by negative values in descending order. Reversing the nonnegative run, then the
 * entire result, gives ascending numeric order, including −0 before +0. The count table pays off on large samples.
 */
export function sortDoubles(values: Float64Array): Float64Array {
  const n = values.length;
  // The digit view below visits the least significant word first on little-endian hosts.
  if (n < 32768 || !new Uint8Array(Uint16Array.of(1).buffer)[0]) return values.sort();
  const counts = new Uint32Array(65536);
  let from: Float64Array = values, to: Float64Array = doubles(n), split = n;
  for (let digit = 0; digit < 4; digit++) {
    const keys = new Uint16Array(from.buffer, from.byteOffset, 4 * n);
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[keys[4 * i + digit]!]!++;
    const first = keys[digit]!;
    if (counts[first] === n) {
      if (digit === 3 && first >= 32768) split = 0;
      continue;
    }
    let sum = 0;
    for (let k = 0; k < counts.length; k++) {
      const count = counts[k]!;
      counts[k] = sum;
      sum += count;
    }
    if (digit === 3) split = counts[32768]!;
    for (let i = 0; i < n; i++) to[counts[keys[4 * i + digit]!]!++] = from[i]!;
    [from, to] = [to, from];
  }
  if (split < n) {
    from.subarray(0, split).reverse();
    from.reverse();
  }
  if (from !== values) values.set(from);
  return values;
}

export function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/**
 * The direct evaluator includes whole cells intersecting this open window. Q(8.3) ≈ 5e-17,
 * but omitting a cell at this boundary can still affect its relative density or make it exactly zero.
 */
const REACH = 8.3;

/**
 * Upper tail Q(z) = 1 − Φ(z) of the standard normal, for z >= 0, from the Chebyshev fit of erfc in Numerical
 * Recipes (erfcc, fractional error below 1.2e-7 everywhere). A fractional error keeps small tail masses accurate,
 * and the fit is monotone, so cell masses (differences of Q) are never negative by more than rounding.
 */
function upperTail(z: number): number {
  const x = z * Math.SQRT1_2;
  const t = 1 / (1 + 0.5 * x);
  return 0.5 * t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806
    + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
}

/**
 * Φ(v) − Φ(u) for u <= v, each tail taken on its own side so neither is a difference of two values near 1. A cell
 * narrower than a tenth of the bandwidth is integrated by Simpson's rule instead (relative error below 1e-7): the
 * difference of two nearly equal tails would keep only the tails' own error there. For u = v (a cell of no width)
 * it is the standard normal density at u, the limit of the mass per standard unit, which the caller scales as such.
 */
function between(u: number, v: number): number {
  const w = v - u;
  if (w < 0.1) return (w || 1) * 0.06649038006690546 * (bell(u) + 4 * bell(u / 2 + v / 2) + bell(v));
  if (v <= 0) [u, v] = [-v, -u];
  const m = (u >= 0 ? upperTail(u) : 1 - upperTail(-u)) - upperTail(v);
  return m > 0 ? m : 0;
}

/** (p − q) / h without overflow: two finite values of opposite sign can be further apart than Number.MAX_VALUE. */
function gap(p: number, q: number, h: number): number {
  const d = p - q;
  return finite(d) ? d / h : p / h - q / h;
}

type VisitImages = (visit: (origin: number, displacement: number) => void) => void;

/**
 * Tabulate the integrated kernel once for whole cells and once for each half-cell at the ends.
 * A lattice aligned to the output stride makes every interior cell an integer shift of the same weights.
 * In bandwidth units the pitch d is at most 1/128. For the Gaussian φ, φ'''(z) = (3z − z³)φ(z).
 * With the three nearest nodes, the quadratic interpolation remainder has a factor of at most d³/16.
 * Even at a far cell edge (|z| ≤ 8.3 + 1), accounting for φ changing over 1.5d bounds the smooth
 * kernel's relative error below 3e-5. Integrating the pointwise bound gives the same bound on cell mass.
 * The reach cutoff is discontinuous, so cells where its absolute error matters use the direct evaluator.
 */
function binned(
  n: number, h: number, lo: number, hi: number, rho: Float64Array, images: VisitImages, done: Uint8Array,
): void {
  const last = rho.length - 1, step = (hi - lo) / last, width = step / h;
  const stride = Math.ceil(128 * width), pitch = width / stride;
  const reach = Math.ceil(REACH / pitch + stride / 2);
  const length = last * stride + 2 * reach + 1;
  // The stride keeps the pitch at most 1/128 of h even for cells wider than h. At its coordinate magnitude, a step
  // must also exceed 2^28 ulps (2^(52−24)), so midpoint rounding is negligible in bandwidth units. Cap scratch.
  if (!(length <= 65536 &&
    step > Math.max(-lo, hi, 2 ** -900) * 2 ** -24)) return;

  const bins = doubles(length), kernel = doubles(2 * reach + 1);
  images((origin, displacement) => {
    const pos = reach + (gap(origin, lo, h) - displacement) / pitch, j = Math.round(pos);
    if (j > 0 && j < length - 1) deposit(bins, j, pos - j);
  });

  for (let k = 0; k <= last; k++) {
    const lower = k ? width / 2 : 0, upper = k < last ? width / 2 : 0;
    if (k <= 1 || k === last) {
      for (let j = 0; j < kernel.length; j++) {
        const z = (reach - j) * pitch, u = z - lower, v = z + upper;
        kernel[j] = u < REACH && v > -REACH ? between(u, v) : 0;
      }
    }
    const start = k * stride;
    let sum = 0;
    for (let j = 0; j < kernel.length; j++) sum += bins[start + j]! * kernel[j]!;
    sum /= lower + upper;
    // A reach crossing can change a whole cell contribution at ~5e-16 per image. In a sparse tail this
    // absolute error need not be small relative to the density: only such cells are re-evaluated exactly.
    // Values take the direct evaluator's units (mass · half / cell width), so the two kinds of cell mix.
    if ((done[k] = +(sum > n * 1e-9))) rho[k] = sum * last * width / 2;
  }
}

export function reflectedDensity(
  sample: Float64Array, h: number, a: number, b: number, edge: Float64Array, rho: Float64Array,
): boolean {
  // L = b − a when it is finite (exact for a subnormal support, whose halves round onto each other), else from
  // half-differences (bounds of opposite sign near ±Number.MAX_VALUE). c = 2πh / L is 0 for an open side (L infinite),
  // where REACH · h could overflow to Infinity, and Infinity for a bandwidth far above L (the constant term only).
  const q = b - a < Infinity ? 1 : 0.5, span = b * q - a * q, c = 2 * Math.PI * q * (h / span);
  if (!(c * REACH >= Math.PI)) return false;
  const constant = sample.length / 2;
  // Cosine series of the kernel reflected in both bounds. Its terms are below 1e-17 once mπh / L > 8.85, so 48
  // reach that at L = 2 · REACH · h; the series of the cell means is the series of each cosine's cell mean.
  // `angle` is π times a value's fraction of [a, b], at most π: the difference to a is exact (Sterbenz) for values
  // close to a, so a narrow support far from 0 keeps its fractions.
  // At m · c / 2 ≥ 40 the Gaussian coefficient underflows to zero for every sample.
  const terms = doubles(Math.min(49, Math.ceil(80 / c)));
  const angle = (p: number) => Math.PI * ((p * q - a * q) / span);
  // The Chebyshev recurrence needs only one cosine per sample, even at the full series length.
  for (const x of sample) {
    const first = Math.cos(angle(x)), twice = 2 * first;
    let previous = 1, current = first;
    for (let m = 1; m < terms.length; m++) {
      terms[m]! += current;
      const next = twice * current - previous;
      previous = current;
      current = next;
    }
  }
  // Half of each term, and f starts at n / 2 below: a common factor that the normalization removes.
  for (let m = 1; m < terms.length; m++) {
    terms[m]! *= bell(m * c / 2);
  }
  let u = angle(edge[0]!);
  for (let k = 0; k < rho.length; k++) {
    const v = angle(edge[k + 1]!);
    let f = constant;
    // The cell mean of cos(m · s) from its antiderivative: the grid covers at least 3 / 16.6 of [a, b] here, so
    // a cell spans more than 7e-5 and the difference of sines keeps ~1e-12 of the mean.
    // A cell whose half steps round onto its own grid value (steps of one ulp) has no width: its mean is the point value.
    for (let m = 1; m < terms.length; m++) f += terms[m]! * (v > u ? (Math.sin(m * v) - Math.sin(m * u)) / (m * (v - u)) : Math.cos(m * u));
    rho[k] = Math.max(f, 0);
    u = v;
  }
  return true;
}

/**
 * Density of the sorted finite `sample` on `points` evenly spaced grid values from `lo` to `hi` (a <= lo < hi <= b,
 * both finite; a tight finite clamp may give steps of an ulp, and `estimate` rejects a grid that is not strictly
 * increasing or a density that is not finite). Cells and weights use the stored grid values, so the rounding that
 * makes a tight grid's steps uneven moves no mass; a cell of no width takes the point value.
 *
 * Each value is the estimate's mean over the grid value's own cell, the half steps around it cut to [lo, hi],
 * computed from the normal CDF, so a bandwidth narrower than a grid step is not missed. The kernels are reflected
 * in each finite bound of [a, b]. With support width L = b − a (never computed directly: it can overflow):
 * - L > 2 · REACH · h (or one bound or none): one mirror per finite bound reaches the support; every further image
 *   is past REACH.
 * - otherwise, all images at once as the cosine series of the reflected kernel on [a, b] (the Neumann heat kernel),
 *   1 + 2 Σ exp(−(mπh / L)² / 2) cos(mπθ) cos(mπs), θ and s the sample and point as fractions of [a, b], whose
 *   terms past m = 48 are below 1e-17 there; a bandwidth far above L leaves the constant term only.
 * The result is scaled to unit trapezoid area over the grid (`peak` false) or to a largest value of 1 (`peak` true).
 */
export function densityOnGrid(
  sample: Float64Array, h: number, lo: number, hi: number, a: number, b: number, points: number, peak: boolean,
  useBins = sample.length >= 1000,
): [grid: Float64Array, density: Float64Array] {
  return evaluateGrid(sample, h, lo, hi, a, b, points, peak, useBins, reflectedDensity);
}

function evaluateGrid(
  sample: Float64Array, h: number, lo: number, hi: number, a: number, b: number, points: number,
  peak: boolean, useBins: boolean, reflect?: typeof reflectedDensity,
): [grid: Float64Array, density: Float64Array] {
  const grid = doubles(points), edge = doubles(points + 1), rho = doubles(points);
  const last = points - 1, half = hi / 2 - lo / 2;
  // lo + t · (hi − lo) keeps a tight clamp's steps exact (4 points on 3 ulps are consecutive doubles); a span past
  // Number.MAX_VALUE falls back to a weighted mean of the ends. The ends are stored exactly.
  for (let k = 0; k < points; k++) grid[k] = interpolate(lo, hi, k / last);
  grid[last] = hi;
  const halfGrid = (k: number) => grid[clamp(k, 0, last)]! / 2;
  for (let k = 0; k <= points; k++) edge[k] = halfGrid(k - 1) + halfGrid(k);

  // An image across a boundary p is p − (x − p); bandwidth units avoid overflow in the displacement.
  const images: VisitImages = visit => {
    for (const x of sample) {
      visit(x, 0);
      if (a > -Infinity) visit(a, gap(x, a, h));
      if (b < Infinity) visit(b, gap(x, b, h));
    }
  };
  // Cells the binned pass covered; the direct evaluator fills the rest.
  const done = new Uint8Array(points);
  if (!reflect?.(sample, h, a, b, edge, rho) &&
    (useBins && binned(sample.length, h, lo, hi, rho, images, done), done.includes(0))) {
    // Cell values are mean densities in units of half the grid width: a cell's mass times half / its width. The
    // grid here is at least 3 · h wide (L > 2 · REACH · h), so no cell's width underflows in standard units.
    // Adds one kernel to every cell within reach. `z` maps an edge to its standard score, increasing in the edge.
    images((origin, offset) => {
      const z = (k: number) => gap(edge[k]!, origin, h) + offset;
      let c = 0, top = points;
      while (c < top) {
        const mid = (c + top) >>> 1;
        if (z(mid + 1) > -REACH) top = mid; else c = mid + 1;
      }
      for (let zu = z(c); c < points && zu < REACH; c++) {
        const zv = z(c + 1);
        // A cell of no width (its half steps rounded onto its grid value, so zu = zv): `between` gives the point
        // density in standard units, and h stands for the width, so it is the point density in the same units. On a
        // clamp a few ulps wide with h far below its step, half / h would overflow before the normalization removes
        // the common scale: the floor half · 1e-289 (~2^-960) keeps that cell's value at most ~2^960 times the others
        // and their sum finite, while the peak stays there.
        if (!done[c]) rho[c] = rho[c]! + between(zu, zv) * (half / (edge[c + 1]! - edge[c]! || h + half * 1e-289));
        zu = zv;
      }
    });
  }

  // Half-differences keep trapezoid weights finite even when the full grid spans ±MAX_VALUE.
  let divisor = 0;
  for (let k = 0; k < points; k++)
    divisor = peak ? Math.max(divisor, rho[k]!) : divisor + rho[k]! * ((halfGrid(k + 1) - halfGrid(k - 1)) / half);
  for (let k = 0; k < points; k++) rho[k] = rho[k]! / divisor / (peak ? 1 : half);
  return [grid, rho];
}

/** Filter before sorting so a clamp's discarded samples never enter the moments or quantiles. */
export function extractSortedFinite(values: ArrayLike<number | null | undefined>, a = -Infinity, b = Infinity) {
  const all = doubles(values.length);
  let k = 0, missing = 0;
  for (let i = 0; i < all.length; i++) {
    const v = values[i];
    if (!finite(v)) missing++;
    else if (v >= a && v <= b) all[k++] = v;
  }
  return [sortDoubles(all.subarray(0, k)), missing, all.length - missing - k] as const;
}

export const probability = (p: number) => finite(p) && p >= 0 && p <= 1;

export function sortedQuantileR7(sorted: Float64Array, p: number): number {
  return probability(p) ? sampleQuantile(sorted, p) : NaN;
}

/** The probability is fixed by the caller or has already passed public option validation. */
export function sampleQuantile(sorted: Float64Array, p: number): number {
  if (!sorted.length) return NaN;
  const pos = p * (sorted.length - 1), i = Math.floor(pos), t = pos - i;
  const a = sorted[i]!, b = sorted[i + 1] ?? a;
  if (p === 0 || a === b) return a;
  // Opposite signs can overflow the difference even though the interpolation is finite.
  return clamp(interpolate(a, b, t), a, b);
}

export function quartiles(sorted: Float64Array) {
  return {
    min: sorted[0] ?? NaN, q1: sampleQuantile(sorted, 0.25), median: sampleQuantile(sorted, 0.5),
    q3: sampleQuantile(sorted, 0.75), max: sorted[sorted.length - 1] ?? NaN,
  };
}

type GridSettings = readonly [h: number | undefined, normalize: 'area' | 'width', a: number, b: number, points: number];
/** A user-provided clamp can require the finite-interval solver, regardless of the requested normalization. */
export type KdeSettings = readonly [...GridSettings, reflect: typeof reflectedDensity];

export function fail(detail = ''): never {
  throw new RangeError('axylo/stats' + detail);
}
// Number.MAX_VALUE as a literal: a property read at the top level would keep `import 'axylo/stats'` from being empty.
const MAX = 1.7976931348623157e308;

/**
 * [mean, scaled mean, scale p, scaled largest magnitude or 1] of the sorted finite sample. Every sum runs at scale p (a power of two, exact) so that
 * n values near Number.MAX_VALUE cannot overflow it; NaN for an empty sample.
 */
export function meanScale(sorted: Float64Array): [mean: number, m: number, p: number, d: number] {
  const n = sorted.length;
  const top = Math.max(-sorted[0]!, sorted[n - 1]!), p = top > 2 ** 960 ? 2 ** -64 : 1;
  // Values below 2^-900 would lose bits at scale p: they are summed unscaled in a bucket of their own (each bucket
  // compensated), so [-MAX, 1e-307, MAX] keeps its mean 1e-307 / 3.
  // [sum, compensation] of the scaled values, then of the small ones: one Neumaier step serves both buckets.
  const acc = doubles(4);
  for (let i = 0; i < n; i++) {
    const x = sorted[i]!;
    const j = Math.abs(x) < 2 ** -900 ? 2 : 0, v = j ? x : x * p, s = acc[j]!, w = s + v;
    acc[j + 1]! += Math.abs(s) >= Math.abs(v) ? s - w + v : v - w + s;
    acc[j] = w;
  }
  const big = (acc[0]! + acc[1]!) / n, small = (acc[2]! + acc[3]!) / n;
  return [big / p + small, big + small * p, p, top * p || 1];
}

/** [mean, Silverman bandwidth] of the sorted finite sample (n >= 1), with the bw.nrd0 fallbacks. */
function moments(sorted: Float64Array, q1: number, q3: number, given: number | undefined): [mean: number, h: number] {
  const n = sorted.length;
  // Deviations are taken relative to the largest magnitude d, so their squares cannot overflow; the deviations that
  // matter to the sd are not far below it, so they do not underflow either.
  const [mean, m, p, d] = meanScale(sorted);
  let e = 0, f = 0;
  // Deviations from the rounded mean, with the correction term for its rounding (corrected two-pass).
  for (let i = 0; i < n; i++) {
    const r = (sorted[i]! * p - m) / d;
    e += r;
    f += r * r;
  }
  // NaN for one value, which the fallback below reads as no spread.
  const sd = d * Math.sqrt(Math.max(0, f - (e * e) / n) / (n - 1));
  const scale = Math.min(sd, (q3 * p - q1 * p) / 1.34) || sd || d;
  return [mean, given ?? Math.min(MAX, (0.9 * scale * n ** -0.2) / p || 5e-324)];
}

/** Charts have open support and never need the finite-interval cosine series. */
export function chartDensity(values: ArrayLike<number>, bandwidth?: number, points = 128): KdeResult {
  return estimate(values, [bandwidth, 'width', -Infinity, Infinity, points]);
}

export function estimate(values: ArrayLike<number | null | undefined>, settings: KdeSettings | GridSettings): KdeResult {
  const [given, normalize, a, b, points, reflect] = settings;
  const [sample, missing, outside] = extractSortedFinite(values, a, b);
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
    [grid, density] = evaluateGrid(sample, h, lo, hi, a, b, points, normalize === 'width', n >= 1000, reflect);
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
