export const doubles = (length = 0) => new Float64Array(length);

/** Interpolate sorted finite endpoints, including opposite signs more than MAX_VALUE apart. */
export function interpolate(a: number, b: number, t: number): number {
  const width = b - a;
  return width < Infinity ? a + t * width : (1 - t) * a + t * b;
}

/** exp(−z² / 2): the standard normal density without its 1 / √(2π), which the cell integration supplies. */
export const bell = (z: number) => Math.exp(-0.5 * z * z);

/** Three adjacent Lagrange weights reproduce constant, linear and quadratic sample moments. */
export function deposit(bins: Float64Array, j: number, t: number): void {
  bins[j - 1]! += (t * (t - 1)) / 2;
  bins[j]! += 1 - t * t;
  bins[j + 1]! += (t * (t + 1)) / 2;
}

export function finite(value: unknown): value is number {
  return Number.isFinite(value);
}

export function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/** The probability is fixed by the caller or has already passed public option validation. */
export function sampleQuantile(sorted: Float64Array, p: number): number {
  if (!sorted.length) return NaN;
  const pos = p * (sorted.length - 1),
    i = Math.floor(pos),
    t = pos - i;
  const a = sorted[i]!,
    b = sorted[i + 1] ?? a;
  if (p === 0 || a === b) return a;
  // Opposite signs can overflow the difference even though the interpolation is finite.
  return clamp(interpolate(a, b, t), a, b);
}
