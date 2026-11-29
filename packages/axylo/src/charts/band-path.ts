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
  let kept = dense ? new Uint32Array(Math.min(bound, span)) : null;
  // Fast path: sorted dense unstacked/zero-baseline band with finite positive linear x projection.
  const xSpan = xDomain[1] - xDomain[0];
  if (kept && !order && !low && !sign && xSpan > 0 && Number.isFinite(xSpan) && plot.width > 0) {
    const x0 = xDomain[0],
      kx = plot.width / xSpan,
      dprKx = kx * pixelRatio;
    let used = 0,
      col = NaN,
      colMinX = Infinity,
      nextX = -Infinity,
      fI = -1,
      mnI = -1,
      mxI = -1,
      lI = -1,
      mnV = Infinity,
      mxV = -Infinity;
    const grow = (need: number): void => {
      if (used + need <= kept!.length) return;
      const grown = new Uint32Array(Math.min(span, Math.max(used + need, kept!.length * 2)));
      grown.set(kept!.subarray(0, used));
      kept = grown;
    };
    const flushFast = (): void => {
      if (fI < 0) return;
      const b = mnI < mxI ? mnI : mxI,
        c = mnI < mxI ? mxI : mnI;
      grow(4);
      kept![used++] = fI;
      if (b > fI) kept![used++] = b;
      if (c > b) kept![used++] = c;
      if (lI > c) kept![used++] = lI;
      fI = -1;
    };
    const closeFast = (): void => {
      flushFast();
      if (!used) return;
      for (let j = 0; j < used; j++) {
        const i = kept![j]!;
        d += (j ? "L" : "M") + coord(i, high[i]!);
      }
      const zeroY = py(0);
      for (let j = used - 1; j >= 0; j--) d += `L${px(kept![j]!)},${zeroY}`;
      d += "Z";
      used = 0;
    };
    for (let k = start; k < end; k++) {
      const value = high[k]!;
      if (value !== value || value === Infinity || value === -Infinity) {
        closeFast();
        col = NaN;
        colMinX = Infinity;
        nextX = -Infinity;
        continue;
      }
      const xv = x[k]!;
      if (!(xv >= colMinX && xv < nextX)) {
        const c = Math.floor(px(k) * pixelRatio);
        if (c !== col) {
          flushFast();
          col = c;
          colMinX = xv;
          const limit = x0 + (c + 0.999999 - plot.left * pixelRatio) / dprKx;
          nextX = project(limit, xDomain, plot.left, plot.width) * pixelRatio < c + 1 ? limit : -Infinity;
          fI = mnI = mxI = lI = k;
          mnV = mxV = value;
          continue;
        }
      }
      if (value < mnV) {
        mnV = value;
        mnI = k;
      }
      if (value > mxV) {
        mxV = value;
        mxI = k;
      }
      lI = k;
    }
    closeFast();
    return d;
  }
  const extrema = dense ? new Uint32Array(6) : null;
  let column = NaN,
    used = 0,
    group = false;
  const flush = (): void => {
    if (!group || !kept || !extrema) return;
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
  const close = (stop: number): void => {
    flush();
    if (!used) return;
    if (kept)
      for (let j = 0; j < used; j++) {
        const i = at(kept[j]!);
        d += (j ? "L" : "M") + coord(i, high[i]!);
      }
    for (let j = used - 1; j >= 0; j--) {
      const i = at(kept ? kept[j]! : stop - used + j);
      d += "L" + coord(i, base(i));
    }
    d += "Z";
    used = 0;
  };
  let previousSign = 0;
  for (let k = start; k < end; k++) {
    const i = at(k);
    const value = high[i]!;
    if (!Number.isFinite(value)) {
      close(k);
      previousSign = 0;
      continue;
    }
    const direction = sign?.[i] ?? 0;
    if (previousSign * direction < 0) close(k);
    if (direction) previousSign = direction;
    if (!extrema) {
      // A sparse run can retrace its contiguous ranks without a witness buffer.
      d += (used++ ? "L" : "M") + coord(i, value);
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
    if (low) {
      const baseline = low[i]!;
      if (baseline < low[at(extrema[1]!)]!) extrema[1] = k;
      if (baseline > low[at(extrema[2]!)]!) extrema[2] = k;
    }
    if (value < high[at(extrema[3]!)]!) extrema[3] = k;
    if (value > high[at(extrema[4]!)]!) extrema[4] = k;
    extrema[5] = k;
  }
  close(end);
  return d;
}
