// Keep band geometry out of entries that do not draw areas.
import { lowerBound, project, type Domain, type Plot } from "./cartesian-core.js";

/** All bands share one window over the x-sorted ranks, including the clip neighbours. */
export function bandWindow(
  x: ArrayLike<number>,
  order: Uint32Array | null,
  xDomain: Domain,
  yDomain: Domain,
  plot: Plot,
  pixelRatio: number,
) {
  const at = order ? (rank: number) => order[rank]! : (rank: number) => rank;
  const readX = (rank: number): number => x[at(rank)]!;
  const px = (i: number): number => project(x[i]!, xDomain, plot.left, plot.width);
  const py = (v: number): number => project(v, yDomain, plot.top + plot.height, -plot.height);
  const start = Math.max(0, lowerBound(x.length, xDomain[0], readX) - 1);
  const end = Math.min(x.length, lowerBound(x.length, xDomain[1], readX, true) + 1);
  const width = plot.width * pixelRatio;
  let stops: Uint32Array | null = null;
  if (end - start > 2 * width && width > 0) {
    // Allow the inclusive right edge, rounding at fractional origins, and both clip neighbours.
    stops = new Uint32Array(Math.min(end - start, Math.ceil(width) + 4));
    const column = (rank: number) => Math.floor(px(at(rank)) * pixelRatio);
    let span = 1;
    for (let rank = start, count = 0; rank < end;) {
      const c = column(rank);
      let bound = rank + span;
      if (!(bound < end && column(bound) > c)) bound = end;
      const stop = lowerBound(bound, c, column, true, rank + 1);
      stops[count++] = stop;
      span = stop - rank;
      rank = stop;
    }
  }
  return { at, px, py, start, end, stops };
}

// The two offsets in a word each need seven bits. Literal constants keep bare imports empty.
const BLOCK_SHIFT = 7;
const BLOCK_SIZE = 128;
const BLOCK_MASK = 127;

/** Complete nonnegative stacks have no breaks. One word keeps the earliest extrema of a block. */
export function indexBand(values: ArrayLike<number>): Uint16Array {
  const blocks = new Uint16Array(values.length >>> BLOCK_SHIFT);
  for (let k = 0; k < blocks.length; k++) {
    const begin = k * BLOCK_SIZE;
    let low = 0,
      high = 0;
    for (let i = 1; i < BLOCK_SIZE; i++) {
      const v = values[begin + i]!;
      if (v < values[begin + low]!) low = i;
      else if (v > values[begin + high]!) high = i;
    }
    blocks[k] = (low << BLOCK_SHIFT) | high;
  }
  return blocks;
}

/** Keep both boundaries' extrema in each column and each finite, same-sign run. */
export function encodeBand(
  { at, px, py, start, end, stops }: ReturnType<typeof bandWindow>,
  low: ArrayLike<number> | null,
  high: ArrayLike<number>,
  sign?: ArrayLike<number>,
  upperBlocks?: Uint16Array,
  lowerBlocks?: Uint16Array,
): string {
  let path = "",
    top = "",
    bottom = "",
    previousSign = 0;
  const zero = String(py(0));
  const append = (rank: number): void => {
    const i = at(rank),
      x = px(i) + ",";
    top += (top ? "L" : "M") + x + py(high[i]!);
    bottom = "L" + x + (low ? py(low[i]!) : zero) + bottom;
  };
  const close = (): void => {
    if (top) path += top + bottom + "Z";
    top = bottom = "";
  };
  const w = new Uint32Array(6);
  let first = start,
    lowMin = 0,
    lowMax = 0,
    highMin = 0,
    highMax = 0;
  const flush = (next: number): void => {
    const last = next - 1;
    if (stops && last >= first) {
      w[5] = last;
      w.sort();
      for (let j = 0; j < w.length; j++) if (!j || w[j] !== w[j - 1]) append(w[j]!);
    }
    first = next;
  };
  let rank = start;
  for (let column = 0; rank < end; column++) {
    const stop = stops?.[column] ?? end;
    for (; rank < stop; rank++) {
      // A partial block may straddle a pixel, so read its individual samples.
      if (upperBlocks && !(rank & BLOCK_MASK) && rank > first && rank + BLOCK_SIZE <= stop) {
        const highPair = upperBlocks[rank >>> BLOCK_SHIFT]!,
          a = rank + (highPair >>> BLOCK_SHIFT),
          b = rank + (highPair & BLOCK_MASK),
          min = high[a]!,
          max = high[b]!;
        if (min < highMin) ((highMin = min), (w[3] = a));
        if (max > highMax) ((highMax = max), (w[4] = b));
        if (lowerBlocks) {
          const lowPair = lowerBlocks[rank >>> BLOCK_SHIFT]!,
            a = rank + (lowPair >>> BLOCK_SHIFT),
            b = rank + (lowPair & BLOCK_MASK),
            min = low![a]!,
            max = low![b]!;
          if (min < lowMin) ((lowMin = min), (w[1] = a));
          if (max > lowMax) ((lowMax = max), (w[2] = b));
        }
        rank += BLOCK_MASK;
        continue;
      }
      const i = at(rank),
        value = high[i]!;
      if (!Number.isFinite(value)) {
        flush(rank);
        first++;
        close();
        previousSign = 0;
        continue;
      }
      if (sign) {
        const direction = sign[i]!;
        if (previousSign * direction < 0) {
          flush(rank);
          close();
        }
        if (direction) previousSign = direction;
      }
      if (!stops) {
        append(rank);
        continue;
      }
      if (rank === first) {
        w.fill(rank);
        lowMin = lowMax = low ? low[i]! : 0;
        highMin = highMax = value;
        continue;
      }
      if (low) {
        const base = low[i]!;
        if (base < lowMin) ((lowMin = base), (w[1] = rank));
        if (base > lowMax) ((lowMax = base), (w[2] = rank));
      }
      if (value < highMin) ((highMin = value), (w[3] = rank));
      if (value > highMax) ((highMax = value), (w[4] = rank));
    }
    flush(stop);
  }
  close();
  return path;
}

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
  return encodeBand(
    bandWindow(x, order, xDomain, yDomain, plot, pixelRatio),
    low ?? null,
    high,
    sign,
  );
}
