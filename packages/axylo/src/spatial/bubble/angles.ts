/** Width in CSS px of the unpainted ring around every bubble and on both sides of a zero marker. */
export const GAP = 1;
// Literals, not Math.PI expressions: a property read at the top level is a side effect to a bundler that
// ignores purity annotations, and importing this module must leave nothing behind.
export const TAU = 6.283185307179586;

/** Boundaries within this distance (CSS px) of a higher shape's edge count as covered (tangency, equal discs). */
export const EPS = 1e-6;

/** Band owner codes: >= 0 a series, NONE an unpainted band, BELOW whatever lower shapes paint there. */
export const NONE = -1;
export const BELOW = -2;

/**
 * Distance off a circle (CSS px) at which the lower owner of a piece is read. Lower edges within EPS beyond an
 * outer circle are not resolved by this offset but by the very predicate step 1 culls them with (ownerAt's
 * collapsed edges): a sampled sliver and a culled sliver must never be the same one (the review's four-row
 * fixture was culled at 5e-7 px yet sampled inside at 1e-7, leaving an open contour and a fill at
 * (54.25, 51.25)). Half of EPS keeps the sample inside every sliver step 1 does draw (width > EPS).
 */
export const OFF = 5e-7;
/** Centre distances within this of a tangency are treated as touching at one point. */
export const TOUCH = 1e-6;

export const norm = (a: number): number => {
  if (a <= -TAU || a >= TAU) a %= TAU;
  return a < 0 ? a + TAU : a;
};

/** Growable interval list (pairs of angles in [0, 2π]) with subtraction. */
export class Arcs {
  list = new Float64Array(64);
  length = 0;
  #spare = new Float64Array(64);
  reset(): void {
    this.list[0] = 0;
    this.list[1] = TAU;
    this.length = 2;
  }
  /** Removes [a, b] (0 ≤ a < b ≤ 2π). */
  cut(a: number, b: number): void {
    const from = this.list,
      n = this.length;
    if (this.#spare.length < n + 4) this.#spare = new Float64Array((n + 4) * 2);
    const to = this.#spare;
    let m = 0;
    for (let i = 0; i < n; i += 2) {
      const lo = from[i]!,
        hi = from[i + 1]!;
      if (hi <= a || lo >= b) {
        to[m++] = lo;
        to[m++] = hi;
        continue;
      }
      if (lo < a) {
        to[m++] = lo;
        to[m++] = a;
      }
      if (hi > b) {
        to[m++] = b;
        to[m++] = hi;
      }
    }
    this.#spare = from;
    this.list = to;
    this.length = m;
  }
  /** Removes the angles within `half` of `mid` (any real `mid`). */
  cutAround(mid: number, half: number): void {
    if (half >= Math.PI) {
      this.length = 0;
      return;
    }
    if (half <= 0) return;
    const a = norm(mid - half),
      b = a + 2 * half;
    if (b <= TAU) this.cut(a, b);
    else {
      this.cut(a, TAU);
      this.cut(0, b - TAU);
    }
  }
}

export function crossing(rho: number, d: number, r: number): number {
  const cosine = (rho * rho + d * d - r * r) / (2 * rho * d);
  return Math.acos(Math.max(-1, Math.min(1, cosine)));
}
