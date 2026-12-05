/**
 * Two columns per CSS pixel keep peaks and gaps distinct at 2x device scale.
 */
export const COLUMNS_PER_PIXEL = 2;
/** At most first, lowest, highest and last survive per column, so fewer points than this cannot shrink. */
export const reducible = (count: number, width: number): boolean =>
  count > 4 * COLUMNS_PER_PIXEL * Math.max(1, width);

/**
 * For nondecreasing `px`, keep the first, lowest, highest and last point of each run in a pixel column,
 * in source order. This preserves the vertical extent and each connection between columns.
 * A non-finite `v` ends the run. Consecutive gaps become one marker.
 * Returns the new length.
 */
export function reduceColumns(px: Float64Array, v: Float64Array, count: number): number {
  let out = 0,
    i = 0,
    previous = -1;
  const keep = (k: number) => {
    if (k === previous) return;
    previous = k;
    px[out] = px[k]!;
    v[out++] = v[k]!;
  };
  while (i < count) {
    if (!Number.isFinite(v[i]!)) {
      if (!out || Number.isFinite(v[out - 1]!)) {
        keep(i);
        v[out - 1] = NaN;
      }
      i++;
      continue;
    }
    const column = Math.floor(px[i]! * COLUMNS_PER_PIXEL);
    let low = i,
      high = i,
      j = i + 1;
    for (; j < count; j++) {
      const value = v[j]!;
      if (!Number.isFinite(value) || Math.floor(px[j]! * COLUMNS_PER_PIXEL) !== column) break;
      if (value < v[low]!) low = j;
      else if (value > v[high]!) high = j;
    }
    // Writes trail reads: `out` never passes the index being copied, so the arrays reduce in place.
    keep(i);
    keep(Math.min(low, high));
    keep(Math.max(low, high));
    keep(j - 1);
    i = j;
  }
  return out;
}
