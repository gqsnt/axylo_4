import type {
  ChartGeometry,
  DiagnosticSink,
  FocusCoords,
  LookupIndex,
  RenderEnv,
} from "../shell/contracts.js";
import { SVG_NS, setAttr, trimChildren, updateSvg } from "../shell/dom.js";
import {
  diskArcs,
  dotFocus,
  labelKeyOf,
  noHit,
  report,
  resolveLabel,
} from "./basic-core.js";
import {
  categoryAxes,
  inPlot,
  inRange,
  numberText,
  plotFor,
  plotGeometry,
  round,
  type CartesianOptions,
} from "./basic-cartesian.js";
import type { Domain, Plot } from "./cartesian-core.js";
import { project } from "./cartesian-core.js";
export { inRange, labelKeyOf, numberText, resolveLabel, round };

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

export const nanArray = (n: number): Float64Array => new Float64Array(n).fill(NaN);

export const denseMarkLimit = 500;

/** Keep matching mark slots. Writers for a slot use null to clear optional attributes. */
export function beginMarks(parent: Element) {
  let at = 0;
  return {
    write(tag: string, attrs: Record<string, string | number | null>, text?: string): Element {
      let node = parent.children[at++];
      const series = attrs["data-series"];
      if (node?.tagName !== tag) {
        const fresh = parent.ownerDocument.createElementNS(SVG_NS, tag);
        parent.insertBefore(fresh, node ?? null);
        node?.remove();
        node = fresh;
      } else if (series != null && node.getAttribute("data-series") !== String(series)) {
        // A retained slot may now belong to a series with no matching legend item.
        node.removeAttribute("display");
      }
      return updateSvg(node, attrs, text);
    },
    finish() {
      trimChildren(parent, at);
    },
  };
}

export function pointMarks(
  marks: ReturnType<typeof beginMarks>,
  fill: string,
  r: number,
  dense: boolean,
  stroke?: string,
) {
  const paint: Record<string, string | number> = stroke ? { fill, stroke, "stroke-width": 1 } : { fill };
  // Every dot in the batch has the same radius, so only its move coordinates vary.
  const arcs = dense ? diskArcs(r) : "";
  let d = "";
  return {
    add(index: number, cx: number, cy: number) {
      if (dense) d += `M${round(cx - r)},${cy}${arcs}`;
      else
        marks.write("circle", {
          class: "axylo-point",
          "data-index": index,
          cx,
          cy,
          r,
          ...paint,
        });
    },
    finish() {
      if (d) marks.write("path", { class: "axylo-point", d, ...paint });
    },
  };
}

export function connectedPoints(
  marks: ReturnType<typeof beginMarks>,
  paint: string,
  radius: number,
  dense: boolean,
  lineClass: string,
  dash?: string,
) {
  const dots = pointMarks(marks, paint, radius, dense);
  let line: Element | undefined;
  return {
    add(index: number, x: number, y: number) {
      line ??= marks.write("path", {
        class: lineClass,
        fill: "none",
        stroke: paint,
        "stroke-width": 2,
        "stroke-dasharray": dash || null,
      });
      dots.add(index, x, y);
    },
    finish(d: string) {
      if (line) setAttr(line, "d", d);
      dots.finish();
    },
  };
}

export const signedText = (v: number): string =>
  Number.isFinite(v) ? (v > 0 ? "+" : "") + numberText(v) : "No data";

/** Draws the plot frame and returns [group, plot, along, catStart, valueProject]; null when skipped or too small. */
export function categoryFrame(
  s: ExtensionState,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
  options: CartesianOptions,
  categories: readonly string[] | undefined,
  categoryDomain: Domain,
  valueDomain: Domain,
  horizontal: boolean,
  reset = true,
): readonly [Element, Plot, number, number, (v: number) => number] | null {
  if (!(dirty & 3) && s.plot) return null;
  if (reset) {
    s.cx.fill(NaN);
    s.cy.fill(NaN);
    s.bounds?.fill(NaN);
  }
  const plot = (s.plot = plotFor(svg, env, s.sink));
  if (!plot) return null;
  const group = categoryAxes(
    svg,
    env,
    plot,
    options,
    s.sink,
    categoryDomain,
    valueDomain,
    categories,
    horizontal,
    true,
  );
  // These charts clamp every value into the domain and skip positions outside it, so the plot clip can only cut
  // what overhangs an edge: a head on the top or zero line drew as a half-moon, a top slope name lost its upper half.
  setAttr(group, "clip-path", null);
  const [lo, hi] = valueDomain,
    valStart = horizontal ? plot.left : plot.top + plot.height,
    valSpan = horizontal ? plot.width : -plot.height;
  return [
    group,
    plot,
    horizontal ? plot.height : plot.width,
    horizontal ? plot.top : plot.left,
    (v: number): number => project(Math.min(hi, Math.max(lo, v)), valueDomain, valStart, valSpan),
  ];
}

/** Nearest drawn centre within `radius` px; skips non-finite (missing) entries. */
export function nearestLookup(s: ExtensionState, radius = 24): LookupIndex {
  const { cx, cy, plot } = s;
  if (!plot || !cx.length) return { hit: noHit };
  const maxD2 = radius * radius;
  return {
    hit(x, y) {
      if (!inPlot(plot, x, y, radius)) return null;
      let best = -1,
        bestD = maxD2;
      for (let i = 0; i < cx.length; i++) {
        const mx = cx[i]!,
          my = cy[i]!;
        if (!Number.isFinite(mx) || !Number.isFinite(my)) continue;
        const d = (mx - x) ** 2 + (my - y) ** 2;
        if (d <= bestD) (bestD = d), (best = i);
      }
      return best < 0 ? null : { index: best, distance: Math.sqrt(bestD) };
    },
  };
}

/** Hit-tests rendered boxes within `radius` px; a clipped cache maps its hits back to source indices. */
export function boxLookup(
  s: ExtensionState,
  radius = 8,
  sourceIndex?: (index: number) => number,
): LookupIndex {
  const { bounds, plot } = s;
  if (!plot || !bounds?.length) return { hit: noHit };
  const maxD2 = radius * radius;
  return {
    hit(x, y) {
      if (!inPlot(plot, x, y, radius)) return null;
      let best = -1,
        bestD2 = maxD2;
      for (let o = 0; o < bounds.length; o += 4) {
        const x0 = bounds[o]!;
        if (!Number.isFinite(x0)) continue;
        const y0 = bounds[o + 1]!,
          x1 = bounds[o + 2]!,
          y1 = bounds[o + 3]!,
          dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0,
          dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0,
          d2 = dx * dx + dy * dy;
        if (d2 <= bestD2) ((bestD2 = d2), (best = o >>> 2));
      }
      return best < 0 ? null : { index: sourceIndex?.(best) ?? best, distance: Math.sqrt(bestD2) };
    },
  };
}

/** Stores a rendered mark bounding box at `index` (normalized so x0 <= x1, y0 <= y1). */
export function setBox(bounds: Float64Array, index: number, x0: number, y0: number, x1: number, y1: number): void {
  const o = index << 2;
  bounds[o] = Math.min(x0, x1);
  bounds[o + 1] = Math.min(y0, y1);
  bounds[o + 2] = Math.max(x0, x1);
  bounds[o + 3] = Math.max(y0, y1);
}

/** Reports non-finite values once per field and optionally updates `[min, max]` extent in the same pass. */
export function reportGaps(
  sink: DiagnosticSink,
  field: string,
  values: ArrayLike<number>,
  length = values.length,
  extent?: [number, number],
): number {
  let count = 0,
    first = -1;
  for (let i = 0; i < length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      if (!count++) first = i;
    } else if (extent) {
      if (v < extent[0]) extent[0] = v;
      if (v > extent[1]) extent[1] = v;
    }
  }
  if (count)
    report(
      sink,
      { code: "AX103", severity: "warning", field, index: first, count },
      __DEV__ ? `${field}: values that are missing or not finite are gaps.` : "",
    );
  return count;
}

/** Category slots run from -0.5 to n - 0.5 so every slot has the same band. */
export const slotDomain = (n: number): Domain => [-0.5, Math.max(0.5, n - 0.5)];

export const categoryGeometry = (
  plot: Plot | null,
  categoryDomain: Domain,
  valueDomain: Domain,
  horizontal: boolean,
): ChartGeometry | null =>
  plotGeometry(plot, horizontal ? valueDomain : categoryDomain, horizontal ? categoryDomain : valueDomain);

export const extensionFocusCoords = (s: ExtensionState, index: number, r = 5): FocusCoords | null =>
  s.plot && inRange(index, s.cx.length) ? dotFocus(s.cx[index]!, s.cy[index]!, r) : null;
