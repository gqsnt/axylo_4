// The per-mount series visibility mask. One mask per chart handle feeds the legend, pointer lookup, keyboard
// order and readout, so a hidden series is hidden everywhere at once. Nothing runs at import time.

// Only hidden indices are stored: a mount nobody toggled costs no entry, and unknown series read as visible.
const hiddenSeries = new WeakMap<object, Set<number>>();

/** Marks series `index` of the mount keyed by `target` (the chart handle) visible or hidden. */
export function setSeriesVisible(target: object, index: number, visible: boolean): void {
  let hidden = hiddenSeries.get(target);
  if (visible) {
    if (hidden?.delete(index) && hidden.size === 0) hiddenSeries.delete(target);
    return;
  }
  if (!hidden) hiddenSeries.set(target, (hidden = new Set()));
  hidden.add(index);
}

/** True unless series `index` was hidden on this mount. */
export const isSeriesVisible = (target: object, index: number): boolean =>
  !hiddenSeries.get(target)?.has(index);

/** True when the mount has at least one hidden series (the fast path for lookups that then need no check). */
export const hasHiddenSeries = (target: object): boolean => hiddenSeries.has(target);

/** True when every one of the mount's `count` series is hidden. */
export function allSeriesHidden(target: object, count: number): boolean {
  if (count <= 0) return false;
  const hidden = hiddenSeries.get(target);
  if (!hidden) return false;
  for (let i = 0; i < count; i++) if (!hidden.has(i)) return false;
  return true;
}

/** Drops the mask, so a destroyed or remounted chart starts with every series visible. */
export const clearSeriesVisibility = (target: object): void => {
  hiddenSeries.delete(target);
};

/** A legend's paint index can differ from a flat keyboard reading index. */
export function readingVisible(
  inner: {
    readonly host: { readonly chart: object };
    readonly driver: { seriesIndex?(state: unknown, index: number): number };
    readonly state: () => unknown;
    readonly readPoint: (index: number) => { readonly point?: unknown } | null;
  },
  index: number,
): boolean {
  const { chart } = inner.host;
  return (
    index < 0 ||
    !hasHiddenSeries(chart) ||
    isSeriesVisible(
      chart,
      inner.driver.seriesIndex?.(inner.state(), index) ??
        (inner.readPoint(index)?.point as { readonly seriesIndex?: number } | null)?.seriesIndex ??
        -1,
    )
  );
}
