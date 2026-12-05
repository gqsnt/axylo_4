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
