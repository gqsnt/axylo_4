import { bell, deposit, doubles, finite, sampleQuantile } from "../stats/numeric.js";

export interface Box {
  readonly q1: number;
  readonly median: number;
  readonly q3: number;
  readonly low: number;
  readonly high: number;
  readonly outliers: Float64Array;
}

/** `samples` holds only drawn (finite, above-floor) values and is sorted in place. */
export function boxOf(samples: Float64Array): Box {
  const sorted = samples.sort(),
    count = sorted.length;
  const q1 = sampleQuantile(sorted, 0.25),
    median = sampleQuantile(sorted, 0.5),
    q3 = sampleQuantile(sorted, 0.75);
  // Rescale only when needed so the fence also compares subnormal samples exactly.
  const factor = finite((q3 - q1) * 1.5) ? 1 : 2;
  const iqr = (q3 / factor - q1 / factor) * 1.5;
  const lower = q1 / factor - iqr,
    upper = q3 / factor + iqr;
  let left = 0,
    right = count - 1;
  while (sorted[left]! / factor < lower && sorted[left]! < q1) left++;
  while (sorted[right]! / factor > upper && sorted[right]! > q3) right--;
  const outliers = doubles(left + count - right - 1);
  outliers.set(sorted.subarray(0, left));
  outliers.set(sorted.subarray(right + 1), left);
  return { q1, median, q3, low: sorted[left]!, high: sorted[right]!, outliers };
}

export interface Violin {
  readonly grid: Float64Array;
  /** Gaussian kernel averages share a common scale, which cancels when setting the violin width. */
  readonly density: Float64Array;
  readonly peak: number;
}

/** `samples` holds only drawn values, in input order so the Welford moments match a direct scan. */
export function violinOf(samples: Float64Array, min: number, max: number, floor: number): Violin {
  const scale = Math.max(-min, max) || 1;
  const a = min / scale,
    b = max / scale;
  let seen = 0,
    mean = 0,
    m2 = 0;
  const count = samples.length;
  for (const v of samples) {
    const z = v / scale,
      delta = z - mean;
    mean += delta / ++seen;
    m2 += delta * (z - mean);
  }
  // Normal-reference bandwidth with an explicit spread for constant samples. Standardized arithmetic
  // preserves narrow spreads and keeps opposite-sign finite extremes from overflowing.
  const h = Math.max(
    2 ** -49, // 8 * Number.EPSILON, exactly
    0.9 * (Math.sqrt(m2 / Math.max(1, count - 1)) || 0.05) * count ** -0.2,
  );
  const bound = Number.MAX_VALUE / scale;
  const lo = Math.max(
    -bound,
    floor === 0 ? Math.max(Number.MIN_VALUE / scale, a / 2) : -Infinity,
    a - 3 * h,
  );
  const hi = Math.min(bound, b + 3 * h);
  const intervals = 128,
    step = (hi - lo) / intervals;
  const stride = Math.min(4096, Math.max(1, Math.ceil((32 * step) / h)));
  const pitch = step / stride;
  const bins = doubles(intervals * stride + 3);
  for (const v of samples) {
    const pos = (v / scale - lo) / pitch + 1,
      j = Math.round(pos);
    deposit(bins, j, pos - j);
  }
  const reach = Math.min(bins.length - 1, Math.ceil((8 * h) / pitch));
  const kernel = doubles(reach + 1);
  for (let j = 0; j <= reach; j++) kernel[j] = bell((j * pitch) / h);
  const grid = doubles(intervals + 1),
    density = doubles(intervals + 1);
  let peak = 0;
  // The Gaussian stencil has bounded width in bandwidth units. Its cost is independent of sample count.
  for (let k = 0; k <= intervals; k++) {
    grid[k] = Math.max(
      floor === 0 ? Number.MIN_VALUE : -Number.MAX_VALUE,
      Math.min(Number.MAX_VALUE, (lo + k * step) * scale),
    );
    const center = k * stride + 1;
    let sum = 0;
    for (let j = Math.max(0, center - reach); j <= Math.min(bins.length - 1, center + reach); j++)
      sum += bins[j]! * kernel[Math.abs(j - center)]!;
    density[k] = Math.max(0, sum / count);
    if (density[k]! > peak) peak = density[k]!;
  }
  return { grid, density, peak };
}
