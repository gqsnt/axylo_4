// Band (area) path encoding lives in its own module so entries that never draw bands (line, bar,
// scatter, histogram, candlestick) do not carry it through a shared cartesian chunk.
import { lowerBound, project, type Domain, type Plot } from "./cartesian-core.js";

/**
 * Each run keeps both boundaries' extrema in each device column. A shared list of witnesses
 * makes the closing boundary trace the same x positions in reverse order.
 * A missing `low` (null/undefined) is a constant zero baseline, read without allocating a column.
 */
export function encodeBandPath(
  x: ArrayLike<number>,
  low: ArrayLike<number> | null | undefined,
  high: ArrayLike<number>,
  order: Uint32Array | null,
  xDomain: Domain,
  yDomain: Domain,
  plot: Plot,
  pixelRatio: number,
  sign?: ArrayLike<number>,
): string {
  let d = "";
  const at = (i: number): number => (order ? order[i]! : i);
  const base = (i: number): number => (low ? low[i]! : 0);
  const px = (i: number): number => project(x[i]!, xDomain, plot.left, plot.width);
  const py = (v: number): number => project(v, yDomain, plot.top + plot.height, -plot.height);
  const coord = (i: number, v: number): string => `${px(i)},${py(v)}`;
  const start = Math.max(0, lowerBound(x.length, xDomain[0], (i) => x[at(i)]!) - 1);
  let end = lowerBound(x.length, xDomain[1], (i) => x[at(i)]!);
  if (end < x.length && x[at(end)] === xDomain[1]) end++;
  end = Math.min(x.length, end + 1);
  const span = end - start;
  const dense = span > 2 * plot.width * pixelRatio;
  // In-domain points fall in at most ceil(width*dpr)+1 device columns (a fractional origin adds
  // one), each keeping <= 6 witnesses; each viewport neighbour adds one witness. That fits in
  // 6*ceil(width*dpr+2). Non-finite or unsorted x can defeat the bound, hence growth on demand.
  const bound = 6 * Math.ceil(plot.width * pixelRatio + 2);
  let kept = new Uint32Array(dense && bound < span ? bound : span);
  const extrema = new Uint32Array(6);
  let column = NaN,
    used = 0,
    group = false;
  const flush = (): void => {
    if (!group) return;
    extrema.sort();
    let unique = 1;
    for (let i = 1; i < extrema.length; i++) if (extrema[i] !== extrema[i - 1]) unique++;
    if (used + unique > kept.length) {
      const grown = new Uint32Array(Math.min(span, Math.max(used + unique, kept.length * 2)));
      grown.set(kept.subarray(0, used));
      kept = grown;
    }
    for (let i = 0; i < extrema.length; i++) {
      const k = extrema[i]!;
      if (!i || k !== extrema[i - 1]) kept[used++] = k;
    }
    group = false;
  };
  const close = (): void => {
    flush();
    if (!used) return;
    for (let j = 0; j < used; j++) {
      const i = at(kept[j]!);
      d += (j ? "L" : "M") + coord(i, high[i]!);
    }
    for (let j = used - 1; j >= 0; j--) {
      const i = at(kept[j]!);
      d += "L" + coord(i, base(i));
    }
    d += "Z";
    used = 0;
  };
  let previousSign = 0;
  for (let k = start; k < end; k++) {
    const i = at(k);
    if (!Number.isFinite(high[i])) {
      close();
      previousSign = 0;
      continue;
    }
    const direction = sign?.[i] ?? 0;
    if (previousSign * direction < 0) close();
    if (direction) previousSign = direction;
    if (!dense) {
      kept[used++] = k;
      continue;
    }
    const c = Math.floor(px(i) * pixelRatio);
    if (!group || c !== column) {
      flush();
      extrema.fill(k);
      column = c;
      group = true;
      continue;
    }
    if (base(i) < base(at(extrema[1]!))) extrema[1] = k;
    if (base(i) > base(at(extrema[2]!))) extrema[2] = k;
    if (high[i]! < high[at(extrema[3]!)]!) extrema[3] = k;
    if (high[i]! > high[at(extrema[4]!)]!) extrema[4] = k;
    extrema[5] = k;
  }
  close();
  return d;
}
