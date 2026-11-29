import type { DiagnosticSink, LookupIndex, RenderEnv } from "../shell/contracts.js";
import { noHit, report } from "./basic-core.js";
import { axes, plotFor, type CartesianOptions } from "./basic-cartesian.js";
import type { Domain, Plot } from "./cartesian-core.js";

/** State every extension chart keeps so the shared frame and lookup can find their geometry. */
export interface ExtensionState {
  readonly sink: DiagnosticSink;
  plot: Plot | null;
  /** Screen centres of each navigable point, filled at render so the lookup never re-projects. */
  cx: Float64Array;
  cy: Float64Array;
  /** Optional rendered mark bounding boxes [x0, y0, x1, y1] per navigable index; NaN marks are skipped. */
  bounds?: Float64Array;
}

/** Draws the plot frame for a category × value chart; null when there is no room to draw. */
export function categoryFrame(
  s: ExtensionState,
  svg: SVGSVGElement,
  env: RenderEnv,
  options: CartesianOptions,
  categories: readonly string[] | undefined,
  categoryDomain: Domain,
  valueDomain: Domain,
  horizontal: boolean,
): Element | null {
  const plot = (s.plot = plotFor(svg, env));
  if (!plot) {
    report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
    return null;
  }
  return axes(
    svg,
    env,
    plot,
    horizontal ? { ...options, xAxis: options.yAxis, yAxis: options.xAxis } : options,
    s.sink,
    horizontal ? valueDomain : categoryDomain,
    horizontal ? categoryDomain : valueDomain,
    horizontal ? undefined : categories,
    horizontal ? categories : undefined,
    horizontal ? "x" : "y",
    horizontal,
  );
}

/** Nearest drawn centre within `radius` px; skips non-finite (missing) entries. */
export function nearestLookup(s: ExtensionState, radius = 24): LookupIndex {
  const { cx, cy } = s;
  if (!s.plot || !cx.length) return { hit: noHit };
  const plot = s.plot;
  return {
    hit(x, y) {
      if (x < plot.left - radius || x > plot.left + plot.width + radius || y < plot.top - radius || y > plot.top + plot.height + radius)
        return null;
      let best = -1,
        bestD = radius * radius;
      for (let i = 0; i < cx.length; i++) {
        const mx = cx[i]!,
          my = cy[i]!;
        if (!Number.isFinite(mx) || !Number.isFinite(my)) continue;
        const d = (mx - x) ** 2 + (my - y) ** 2;
        if (d <= bestD) {
          bestD = d;
          best = i;
        }
      }
      return best < 0 ? null : { index: best, distance: Math.sqrt(bestD) };
    },
  };
}

/** Geometry-aware hit-test against rendered mark boxes [x0, y0, x1, y1] within `radius` px; skips NaN gaps. */
export function boxLookup(s: ExtensionState, radius = 8): LookupIndex {
  const { bounds, plot } = s;
  if (!plot || !bounds || !bounds.length) return { hit: noHit };
  const n = bounds.length >>> 2;
  const maxD2 = radius * radius;
  return {
    hit(x, y) {
      if (x < plot.left - radius || x > plot.left + plot.width + radius || y < plot.top - radius || y > plot.top + plot.height + radius)
        return null;
      let best = -1,
        bestD2 = maxD2;
      for (let i = 0; i < n; i++) {
        const o = i << 2;
        const x0 = bounds[o]!;
        if (!Number.isFinite(x0)) continue;
        const y0 = bounds[o + 1]!,
          x1 = bounds[o + 2]!,
          y1 = bounds[o + 3]!;
        const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0;
        const dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
        const d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) {
          bestD2 = d2;
          best = i;
        }
      }
      return best < 0 ? null : { index: best, distance: Math.sqrt(bestD2) };
    },
  };
}

/** Stores a rendered mark bounding box at `index` (normalized so x0 <= x1, y0 <= y1). */
export function setBox(bounds: Float64Array, index: number, x0: number, y0: number, x1: number, y1: number): void {
  const o = index << 2;
  bounds[o] = x0 < x1 ? x0 : x1;
  bounds[o + 1] = y0 < y1 ? y0 : y1;
  bounds[o + 2] = x0 < x1 ? x1 : x0;
  bounds[o + 3] = y0 < y1 ? y1 : y0;
}

/** Reports a value that is NaN or infinite once per field; it is left as a gap, never drawn as zero. */
export function reportGaps(sink: DiagnosticSink, field: string, values: ArrayLike<number>, length = values.length): number {
  let count = 0,
    first = -1;
  for (let i = 0; i < length; i++)
    if (!Number.isFinite(values[i])) {
      if (first < 0) first = i;
      count++;
    }
  if (count)
    report(sink, { code: "AX103", severity: "warning", field, index: first, count }, __DEV__ ? `${field}: values that are missing or not finite are gaps.` : "");
  return count;
}

/** Category slots run from -0.5 to n - 0.5 so every slot has the same band. */
export const slotDomain = (n: number): Domain => [-0.5, Math.max(0.5, n - 0.5)];

export const round = (v: number): number => Math.round(v * 100) / 100;
