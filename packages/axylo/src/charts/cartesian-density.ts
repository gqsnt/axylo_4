export interface Box {
  readonly q1: number;
  readonly median: number;
  readonly q3: number;
  readonly low: number;
  readonly high: number;
  readonly outliers: Float64Array;
}

export function boxOf(values: ArrayLike<number>, count: number, floor: number): Box {
  const sorted = new Float64Array(count);
  for (let i = 0, j = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isFinite(v) && v > floor) sorted[j++] = v;
  }
  sorted.sort();
  const quantile = (p: number): number => {
    const rank = p * (count - 1),
      i = Math.floor(rank),
      t = rank - i;
    const a = sorted[i]!,
      b = sorted[i + 1] ?? a;
    return Number.isFinite(b - a) ? a + (b - a) * t : a * (1 - t) + b * t;
  };
  const q1 = quantile(0.25),
    median = quantile(0.5),
    q3 = quantile(0.75);
  // Rescale only when needed so the fence also compares subnormal samples exactly.
  const factor = Number.isFinite((q3 - q1) * 1.5) ? 1 : 2;
  const iqr = (q3 / factor - q1 / factor) * 1.5;
  const lower = q1 / factor - iqr,
    upper = q3 / factor + iqr;
  let left = 0,
    right = count - 1;
  while (sorted[left]! / factor < lower && sorted[left]! < q1) left++;
  while (sorted[right]! / factor > upper && sorted[right]! > q3) right--;
  const outliers = new Float64Array(left + count - right - 1);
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

export function violinOf(
  values: ArrayLike<number>,
  count: number,
  min: number,
  max: number,
  floor: number,
): Violin {
  const scale = Math.max(Math.abs(min), Math.abs(max)) || 1;
  const a = min / scale,
    b = max / scale;
  let seen = 0,
    mean = 0,
    m2 = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v) || v <= floor) continue;
    const z = v / scale,
      delta = z - mean;
    mean += delta / ++seen;
    m2 += delta * (z - mean);
  }
  // Normal-reference bandwidth with an explicit spread for constant samples. Standardized arithmetic
  // preserves narrow spreads and keeps opposite-sign finite extremes from overflowing.
  const h = Math.max(
    8 * Number.EPSILON,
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
  const bins = new Float64Array(intervals * stride + 3);
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v) || v <= floor) continue;
    const pos = (v / scale - lo) / pitch + 1,
      j = Math.round(pos),
      t = pos - j;
    // Three neighboring Lagrange weights reproduce constant, linear, and quadratic sample moments.
    bins[j - 1]! += (t * (t - 1)) / 2;
    bins[j]! += 1 - t * t;
    bins[j + 1]! += (t * (t + 1)) / 2;
  }
  const reach = Math.min(bins.length - 1, Math.ceil((8 * h) / pitch));
  const kernel = new Float64Array(reach + 1);
  for (let j = 0; j <= reach; j++) kernel[j] = Math.exp(-0.5 * ((j * pitch) / h) ** 2);
  const grid = new Float64Array(intervals + 1),
    density = new Float64Array(grid.length);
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
