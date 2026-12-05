import type { BoxSummary } from "../stats";
import { clamp, extractSortedFinite, finite, quartiles } from "./kde";

export const DEFAULT_WHISKER_FACTOR = 1.5;

export function boxSummary(values: ArrayLike<number | null | undefined>, k: number): BoxSummary {
  const [sorted, missing, sum] = extractSortedFinite(values);
  const n = sorted.length;
  const stats = quartiles(sorted);
  const { q1, q3 } = stats;
  const iqr = q3 - q1;
  // k = 0 means the fences are the quartiles, also when the IQR itself overflowed (0 * Infinity is NaN). When
  // k * iqr overflows (either an infinite IQR or finite IQR * k past Number.MAX_VALUE), evaluate at half scale
  // so finite fences such as q1 - 1.5 * iqr in [-MAX, MAX] still cancel back into range; ordinary inputs keep
  // q1 - spread and q3 + spread unchanged.
  const spread = k === 0 ? 0 : k * iqr;
  const divisor = finite(spread) ? 1 : 2;
  const margin = divisor === 1 ? spread : k * (finite(iqr) ? iqr / 2 : q3 / 2 - q1 / 2);
  const lowerFence = (q1 / divisor - margin) * divisor;
  const upperFence = (q3 / divisor + margin) * divisor;

  // Starting at the quartiles also covers a fence containing no observations (e.g. k = 0).
  let whiskerLow = q1,
    whiskerHigh = q3;
  const outliers = sorted.filter((v) => {
    if (v < lowerFence || v > upperFence) return true;
    whiskerLow = Math.min(whiskerLow, v);
    whiskerHigh = Math.max(whiskerHigh, v);
    return false;
  });

  // If the sum overflowed, half-differences keep the running mean inside the finite sample range.
  const mean = finite(sum)
    ? sum / n
    : sorted.reduce((m, value, i) =>
        clamp(m + ((value / 2 - m / 2) / (i + 1)) * 2, stats.min, stats.max),
      );

  return {
    count: n,
    missing,
    ...stats,
    whiskerLow,
    whiskerHigh,
    iqr,
    mean,
    outliers,
  };
}
