/**
 * Two columns per CSS pixel keep peaks and gaps distinct at 2x device scale.
 */
export const COLUMNS_PER_PIXEL = 2;
/** At most first, lowest, highest and last survive per column, so fewer points than this cannot shrink. */
export const reducible = (count: number, width: number): boolean =>
  count > 4 * COLUMNS_PER_PIXEL * Math.max(1, width);

type Read = (rank: number) => number;
type Visit = (x: number, value: number) => void;

/** Visit each column's first, lowest, highest and last in source order. Gaps split runs even inside a column. */
function visitReduced(count: number, xAt: Read, valueAt: Read, visit: Visit): void {
  const column = (rank: number) => Math.floor(xAt(rank) * COLUMNS_PER_PIXEL);
  let stop = 0,
    previous = -1;
  const keep = (rank: number) => {
    if (rank !== previous) visit(xAt(rank), valueAt(rank));
    previous = rank;
  };
  for (let i = 0; i < count;) {
    const first = i++;
    let min = valueAt(first),
      max = min;
    if (!Number.isFinite(min)) {
      visit(xAt(first), NaN);
      while (i < count && !Number.isFinite(valueAt(i))) i++;
      continue;
    }
    if (first >= stop) {
      const current = column(first);
      stop = i;
      // Sorted x lets one probe certify a whole block without projecting its interior.
      while (stop + 31 < count && column(stop + 31) === current) stop += 32;
      while (stop < count && column(stop) === current) stop++;
    }
    let low = first,
      high = first;
    for (; i < stop; i++) {
      const value = valueAt(i);
      if (!Number.isFinite(value)) break;
      if (value < min) {
        min = value;
        low = i;
      } else if (value > max) {
        max = value;
        high = i;
      }
    }
    keep(first);
    keep(Math.min(low, high));
    keep(Math.max(low, high));
    keep(i - 1);
  }
}

/** Project borrowed columns as the path consumes them, including the original sample at each retained rank. */
export function visitLane(
  x: ArrayLike<number>,
  values: ArrayLike<number>,
  order: Uint32Array | null,
  width: number,
  projectX: (value: number) => number,
  projectY: (value: number) => number,
  visit: Visit,
): void {
  const xAt = (rank: number) => projectX(x[order?.[rank] ?? rank]!);
  const valueAt = (rank: number) => {
    const value = values[order?.[rank] ?? rank]!;
    return Number.isFinite(value) ? projectY(value) : NaN;
  };
  if (reducible(x.length, width)) visitReduced(x.length, xAt, valueAt, visit);
  else for (let i = 0; i < x.length; i++) visit(xAt(i), valueAt(i));
}

/** In-place reduction for already projected, nondecreasing x. Writes trail every source rank they consume. */
export function reduceColumns(px: Float64Array, v: Float64Array, count: number): number {
  let out = 0;
  visitReduced(
    count,
    (i) => px[i]!,
    (i) => v[i]!,
    (x, y) => {
      px[out] = x;
      v[out++] = y;
    },
  );
  return out;
}
