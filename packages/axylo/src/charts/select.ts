// Typed-array sort puts -0 before +0. Selection must use the same order.
const less = (a: number, b: number): boolean => a < b || (a === 0 && b === 0 && 1 / a < 1 / b);

/** @internal Select a rank in finite numeric scratch, partitioning the requested interval in place. */
export function selectRank(
  values: Float64Array | Int32Array,
  rank: number,
  lo: number,
  hi: number,
  precedes = less,
): number {
  while (lo < hi) {
    const first = values[lo]!,
      middle = values[lo + Math.floor((hi - lo) / 2)]!,
      last = values[hi]!,
      outOfOrder = precedes(middle, first),
      lower = outOfOrder ? middle : first,
      upper = outOfOrder ? first : middle;
    const pivot = precedes(last, lower) ? lower : precedes(last, upper) ? last : upper;
    let i = lo,
      j = hi;
    while (i <= j) {
      while (precedes(values[i]!, pivot)) i++;
      while (precedes(pivot, values[j]!)) j--;
      if (i <= j) {
        const value = values[i]!;
        values[i++] = values[j]!;
        values[j--] = value;
      }
    }
    if (rank < i) hi = j;
    if (rank > j) lo = i;
  }
  return values[rank]!;
}
