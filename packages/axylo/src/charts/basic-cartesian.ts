import { retainSvg, updateSvg } from "../shell/runtime.js";
import { formatReadout, formatSig6, tickText } from "../format/fast.js";
import type {
  ChartGeometry,
  DiagnosticSink,
  FocusCoords,
  LookupIndex,
  RenderEnv,
  SyncKey,
} from "../shell/contracts.js";
import {
  boxPath,
  clampIndex,
  clearSvg,
  diskPath,
  dotFocus,
  inRange,
  noHit,
  report,
  round,
  type BasicOptions,
} from "./basic-core.js";
export { boxPath, clampIndex, diskPath, inRange, round };
import {
  type Domain,
  type FrameAxis,
  type Plot,
  domainOf,
  validDomain,
  fitYAxis,
  linearTicks,
  lowerBound,
  project,
  renderLineFrame,
  resolveNumericX,
} from "./cartesian-core.js";

export interface AxisOptions {
  readonly label?: string;
  readonly format?: (value: number) => string;
}

export interface CartesianOptions extends BasicOptions {
  readonly xDomain?: Domain;
  readonly yDomain?: Domain;
  readonly xAxis?: AxisOptions;
  readonly yAxis?: AxisOptions;
}

export function validDomains(options: CartesianOptions, sink: DiagnosticSink): boolean {
  for (const field of ["xDomain", "yDomain"] as const) {
    const d = options[field];
    if (d && !validDomain(d)) {
      report(
        sink,
        { code: "AX199", severity: "error", field },
        __DEV__ ? `${field} must contain two increasing finite numbers.` : "",
      );
      return false;
    }
  }
  return true;
}

export function zeroDomain(domain: Domain | undefined, sink: DiagnosticSink): Domain | undefined {
  if (!domain || (domain[0] <= 0 && domain[1] >= 0)) return domain;
  report(
    sink,
    { code: "AX110", severity: "warning", field: "yDomain" },
    __DEV__ ? "The value domain was widened to include zero." : "",
  );
  return [Math.min(0, domain[0]), Math.max(0, domain[1])];
}

export function safeFormat(
  format: ((value: number) => string) | undefined,
  sink: DiagnosticSink,
  field: string,
  fallback: (value: number) => string,
): (value: number) => string {
  if (!format) return fallback;
  let warned = false;
  return (v) => {
    try {
      return format(v);
    } catch {
      if (!warned) {
        warned = true;
        report(
          sink,
          { code: "AX160", severity: "warning", field },
          __DEV__ ? "The axis formatter threw. Default formatting is used." : "",
        );
      }
      return fallback(v);
    }
  };
}

export function xReadout(options: CartesianOptions, sink: DiagnosticSink, fallback = numberText) {
  return safeFormat(options.xAxis?.format, sink, "xAxis.format", fallback);
}

export function sortFiniteX(x: ArrayLike<number>): Uint32Array | null {
  // Every non-finite value sorts after the finite column, with ties in source order.
  const key = (i: number) => {
    const value = x[i]!;
    return Number.isFinite(value) ? value : Infinity;
  };
  let previous = -Infinity;
  for (let i = 0; i < x.length; i++) {
    const value = key(i);
    if (value < previous) {
      return Uint32Array.from({ length: x.length }, (_, j) => j).sort((a, b) => key(a) - key(b));
    }
    previous = value;
  }
  return null;
}

export function categoryTicks(length: number, count: number): number[] {
  const ticks: number[] = [];
  for (let i = 0, step = Math.max(1, Math.ceil(length / count)); i < length; i += step)
    ticks.push(i);
  return ticks;
}

export function axes(
  svg: SVGSVGElement,
  env: RenderEnv,
  plot: Plot,
  options: CartesianOptions,
  sink: DiagnosticSink,
  xDomain: Domain,
  yDomain: Domain,
  xCategories?: readonly string[],
  yCategories?: readonly string[],
  zero?: "x" | "y",
  yDescending?: boolean,
  retainMarks = false,
  renderFrame = renderLineFrame,
): Element {
  const axis = (
    domain: Domain,
    span: number,
    space: number,
    opt: AxisOptions | undefined,
    field: "xAxis" | "yAxis",
    categories?: readonly string[],
  ): FrameAxis => {
    const count = Math.max(2, Math.floor(span / space));
    const ticks = categories
      ? categoryTicks(categories.length, count)
      : linearTicks(domain[0], domain[1], count);
    if ((field === "xAxis" ? zero === "x" : zero === "y") && !ticks.includes(0)) {
      ticks.push(0);
      ticks.sort((a, b) => a - b);
    }
    return {
      label: opt?.label,
      ticks,
      format: categories
        ? // A year or an id given as a number is measured and drawn as its text, as the DOM would print it.
          (v) => "" + (categories[v] ?? "")
        : safeFormat(opt?.format, sink, field, (v) => tickText(v, env.locale, formatSig6)),
    };
  };
  const y = fitYAxis(
    plot,
    env.width,
    axis(yDomain, plot.height, 36, options.yAxis, "yAxis", yCategories),
  );
  const group = renderFrame(svg, {
    plot,
    xDomain,
    yDomain,
    x: axis(xDomain, plot.width, 75, options.xAxis, "xAxis", xCategories),
    y,
    yDescending,
  });
  if (!retainMarks) clearSvg(group);
  return group;
}

export function categoryAxes(
  svg: SVGSVGElement,
  env: RenderEnv,
  plot: Plot,
  options: CartesianOptions,
  sink: DiagnosticSink,
  categoryDomain: Domain,
  valueDomain: Domain,
  categories: readonly string[] | undefined,
  horizontal: boolean,
  retainMarks = false,
  renderFrame = renderLineFrame,
): Element {
  return axes(
    svg,
    env,
    plot,
    horizontal ? { ...options, xAxis: options.yAxis, yAxis: options.xAxis } : options,
    sink,
    horizontal ? valueDomain : categoryDomain,
    horizontal ? categoryDomain : valueDomain,
    horizontal ? undefined : categories,
    horizontal ? categories : undefined,
    horizontal ? "x" : "y",
    horizontal,
    retainMarks,
    renderFrame,
  );
}

export { retainSvg, updateSvg } from "../shell/runtime.js";

export function adoptSeriesMarks(
  svg: SVGSVGElement,
  _state: unknown,
  seeds: import("../shell/adopt.js").SsrSeeds,
): void {
  seeds.series(svg, retainSvg);
}

export function plotFor(
  svg: SVGSVGElement,
  { width, height }: RenderEnv,
  sink?: DiagnosticSink,
): Plot | null {
  const plot = { left: 48, top: 12, width: width - 60, height: height - 40 };
  if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(width + height)) {
    clearSvg(svg);
    if (sink)
      report(
        sink,
        { code: "AX142", severity: "hint" },
        __DEV__ ? "The plot is too small to draw." : "",
      );
    return null;
  }
  updateSvg(svg, { viewBox: `0 0 ${width} ${height}` });
  return plot;
}

export const inPlot = (p: Plot, x: number, y: number, r = 0): boolean =>
  Number.isFinite(x + y + r) &&
  x + r >= p.left &&
  x - r <= p.left + p.width &&
  y + r >= p.top &&
  y - r <= p.top + p.height;

export function cloudProjection(domain: Domain, start: number, size: number) {
  const [min, max] = domain,
    span = max - min;
  // Divide by the span before scaling so dense cells and exact picking agree at boundaries.
  return Number.isFinite(span)
    ? (value: number) => start + ((value - min) / span) * size
    : (value: number) => project(value, domain, start, size);
}

export const numberText = (value: number): string =>
  Number.isFinite(value) ? formatReadout(value) : "No data";

export const opaquePaint = (paint: string): boolean =>
  /^#(?:[\da-f]{3}f?|[\da-f]{6}(?:ff)?)$/i.test(paint.trim());

export interface PointCloudState {
  readonly count: number;
  readonly series: readonly {
    readonly name: string;
    readonly x: ArrayLike<number>;
    readonly y: ArrayLike<number>;
    readonly labels?: readonly string[];
  }[];
  readonly seriesAt: Uint32Array | null;
  readonly rowAt: Uint32Array | null;
  order: Uint32Array | null;
  orderDirty: boolean;
}

export function ensurePointOrder(s: PointCloudState): Uint32Array | null {
  if (!s.orderDirty) return s.order;
  const { count, series, seriesAt, rowAt } = s;
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => {
    const A = series[seriesAt?.[a] ?? 0]!,
      B = series[seriesAt?.[b] ?? 0]!;
    const i = rowAt?.[a] ?? a,
      j = rowAt?.[b] ?? b;
    // Stable sorting retains source order for coincident rows.
    return A.x[i]! - B.x[j]! || A.y[i]! - B.y[j]!;
  });
  s.order = order;
  s.orderDirty = false;
  return order;
}

export function coincidentSuffix(s: PointCloudState, x: number, y: number, index: number): string {
  const match = (rank: number) => {
    const [, item, row] = cloudPoint(s, rank);
    return item.x[row] === x && item.y[row] === y ? item : undefined;
  };
  const first = index && match(index - 1) ? lowerBound(index, 1, (rank) => +!!match(rank)) : index;
  let suffix = "",
    count = 0;
  for (let rank = first; rank < s.count; rank++) {
    const item = match(rank);
    if (!item) break;
    if (rank === index) continue;
    suffix += (count++ ? ", " : ". Also at this position: ") + item.name;
    if (count === 8) break;
  }
  return suffix && suffix + ".";
}

export function pointGridLookup(
  plot: Plot,
  count: number,
  order: Uint32Array | null,
  position: (rank: number, xy: Float64Array, building: boolean) => boolean,
  radius = 24,
): LookupIndex {
  const { left, top, width, height } = plot;
  // Keep the head grid bounded in both dimensions, and avoid dense grids for sparse data.
  const size = Math.max(2, Math.max(width, height) / Math.min(512, Math.sqrt(count)));
  const cellAt = (offset: number) => (offset / size) | 0;
  const Ranks = count <= 65535 ? Uint16Array : Uint32Array;
  const cols = cellAt(left + width - left) + 1,
    rows = cellAt(top + height - top) + 1,
    heads = new Ranks(cols * rows),
    links = new Ranks(count),
    // Two projected coordinates and two source coordinates for duplicate detection during build.
    xy = new Float64Array(4).fill(NaN);
  for (let rank = count; rank--;) {
    if (!position(rank, xy, true) || !inPlot(plot, xy[0]!, xy[1]!)) continue;
    const cell = cellAt(xy[1]! - top) * cols + cellAt(xy[0]! - left);
    links[rank] = heads[cell]!;
    heads[cell] = rank + 1;
  }
  return {
    hit(x, y) {
      if (!inPlot(plot, x, y)) return null;
      const cx = cellAt(x - left),
        cy = cellAt(y - top);
      // The pointer can sit at a cell edge. Include the next cell and allow roundoff on exact ties.
      let best = -1,
        distance = radius * radius,
        reach = radius / size + 1.000000000001;
      // Visit offsets 0, +1, -1, +2, -2, … so a nearby hit can shorten the search.
      for (let row = 0; row <= reach; row = row > 0 ? -row : 1 - row) {
        const gy = cy + row;
        if (gy < 0 || gy >= rows) continue;
        for (let col = 0; col <= reach; col = col > 0 ? -col : 1 - col) {
          const gx = cx + col;
          if (gx < 0 || gx >= cols) continue;
          for (let i = heads[gy * cols + gx]! - 1; i >= 0; i = links[i]! - 1) {
            position(i, xy, false);
            const dx = x - xy[0]!,
              dy = y - xy[1]!,
              d = dx * dx + dy * dy;
            if (d < distance || (d === distance && (order?.[i] ?? i) > (order?.[best] ?? best))) {
              distance = d;
              best = i;
              reach = Math.sqrt(d) / size + 1.000000000001;
            }
          }
        }
      }
      return best < 0 ? null : { index: best, distance: Math.sqrt(distance) };
    },
  };
}

export const plotGeometry = (
  plot: Plot | null,
  xDomain?: Domain,
  yDomain?: Domain,
): ChartGeometry | null => (plot ? (xDomain ? { plot, xDomain, yDomain } : { plot }) : null);

export function pointFocusCoords(
  plot: Plot | null,
  x: number,
  y: number,
  xDomain: Domain,
  yDomain: Domain,
  r = 5,
): FocusCoords | null {
  if (!plot || !Number.isFinite(x + y)) return null;
  return dotFocus(
    project(x, xDomain, plot.left, plot.width),
    project(y, yDomain, plot.top + plot.height, -plot.height),
    r,
  );
}

export function resolveOrderedX(
  x: ArrayLike<number>,
  order: Uint32Array | null,
  len: number,
  key: SyncKey,
): number {
  while (len > 0 && !Number.isFinite(x[order ? order[len - 1]! : len - 1]!)) len--;
  return resolveNumericX(x, order, len, key);
}

export function pointKeyOf(s: PointCloudState, index: number): SyncKey | null {
  if (!inRange(index, s.count)) return null;
  const [, item, row] = cloudPoint(s, index);
  return item.labels?.[row] ?? item.x[row]!;
}

export function cloudPoint<T extends PointCloudState["series"][number]>(
  s: PointCloudState & { readonly series: readonly T[] },
  rank: number,
): readonly [number, T, number] {
  const at = ensurePointOrder(s)?.[rank] ?? rank,
    si = s.seriesAt?.[at] ?? 0;
  return [si, s.series[si]!, s.rowAt?.[at] ?? at];
}

interface CloudState extends PointCloudState {
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  plot: Plot | null;
}

export function cloudAxes(
  s: CloudState & { options: CartesianOptions; sink: DiagnosticSink },
  env: RenderEnv,
  svg: SVGSVGElement,
  plot: Plot,
): Element {
  const group = axes(
    svg,
    env,
    plot,
    s.options,
    s.sink,
    s.xDomain,
    s.yDomain,
    undefined,
    undefined,
    undefined,
    undefined,
    true,
  );
  group.removeAttribute("data-axylo-dense");
  return group;
}

export function cloudLookup<S extends CloudState>(
  s: S,
  skip?: (item: S["series"][number], row: number) => boolean,
): LookupIndex {
  const plot = s.plot;
  if (!plot) return { hit: noHit };
  const { left, top, width, height } = plot;
  const order = ensurePointOrder(s),
    projectX = cloudProjection(s.xDomain, left, width),
    projectY = cloudProjection(s.yDomain, top + height, -height),
    { series, seriesAt, rowAt } = s;
  return pointGridLookup(plot, s.count, order, (rank, xy, building) => {
    const at = order?.[rank] ?? rank,
      item = series[seriesAt?.[at] ?? 0]!,
      row = rowAt?.[at] ?? at,
      x = item.x[row]!,
      y = item.y[row]!;
    if (building) {
      // Visiting later ranks first keeps the last eligible source row at an exact coincidence.
      if ((x === xy[2] && y === xy[3]) || skip?.(item, row)) return false;
      xy[2] = x;
      xy[3] = y;
    }
    // The grid owns membership only. Exact distances come from the borrowed columns.
    const px = projectX(x),
      py = projectY(y);
    xy[0] = px;
    xy[1] = py;
    return true;
  });
}

export interface CloudInputSeries {
  readonly name?: string;
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly size?: ArrayLike<number>;
  readonly labels?: readonly string[];
  readonly color?: string;
  readonly radius?: number;
  readonly opacity?: number;
}

/** Literal SVG fills are the only paints whose effective alpha can be determined before rendering. */
export function hexPaint(paint: string) {
  return /^#(?:[\da-f]{3,4}|[\da-f]{6}(?:[\da-f]{2})?)$/i.exec(paint.trim())?.[0];
}
export function hexAlpha(hex: string) {
  const short = hex.length === 5;
  return short
    ? parseInt(hex.slice(-1), 16) / 15
    : hex.length === 9
      ? parseInt(hex.slice(-2), 16) / 255
      : 1;
}

/**
 * A palette variable is only known opaque once read where the marks inherit it, since any host ancestor may
 * override it. An unread or empty value (SSR, fake DOM, no stylesheet) stays unknown and keeps alpha stacking.
 * Scatter also trusts an alpha-free rgb(); bubble keeps that form unknown.
 */
export function paintAlpha(fill: string, group: Element, slot: number | false, rgb?: boolean) {
  if (!slot) return alphaOf(fill);
  const style = group.ownerDocument.defaultView?.getComputedStyle?.(group),
    paint =
      style?.getPropertyValue(`--axylo-series-${slot}`).trim() ||
      style?.getPropertyValue(`--axylo-default-series-${slot}`).trim() ||
      "";
  // The stock sheet pairs a light and a dark hex; both must be opaque.
  const pair = /^light-dark\(([^,()]+),([^,()]+)\)$/i.exec(paint);
  return pair
    ? Math.min(alphaOf(pair[1]!), alphaOf(pair[2]!))
    : rgb && /^rgb\(\s*[\d.]+%?(\s*,?\s*[\d.]+%?){2}\s*\)$/i.test(paint)
      ? 1
      : alphaOf(paint);
}
/** Open-addressed (key, count) pairs; -1 once 64 probes miss, which callers treat as "not deduplicated". */
export function cellIndex(cells: Float64Array, key: number): number {
  if (Number.isNaN(key)) return -1;
  const mask = cells.length - 2,
    x = Math.round(key / 67108864),
    hash = Math.imul(x, 2654435761) ^ Math.imul(key, 2246822519);
  let i = (hash << 1) & mask;
  for (let n = 0; n < 64; n++, i = (i + 2) & mask) {
    if (cells[i] === key) return i + 1;
    if (!cells[i + 1]) {
      cells[i] = key;
      return i + 1;
    }
  }
  return -1;
}

function alphaOf(paint: string) {
  const hex = hexPaint(paint);
  return hex ? hexAlpha(hex) : 0;
}
export function prepareCloud<
  O extends CartesianOptions & { readonly series: readonly CloudInputSeries[] },
  T extends CloudInputSeries,
>(
  options: O,
  sink: DiagnosticSink,
  bubbleDiagnostics:
    | ((
        sink: DiagnosticSink,
        invalid: number,
        field: string,
        index: number,
        count: number,
        max: number,
      ) => void)
    | undefined,
  style: (entry: O["series"][number], index: number, opacity: number, radius: number) => T,
) {
  if (!validDomains(options, sink)) return null;
  const fin = Number.isFinite;
  const isBubble = !!bubbleDiagnostics;
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity,
    sorted = true,
    lastX = -Infinity,
    lastY = -Infinity,
    total = 0,
    bad = 0,
    first = -1,
    field = "",
    invalidStyle = false,
    neg = 0,
    firstNeg = "",
    firstNegIdx = 0,
    maxSize = 0;
  const series: T[] = [];
  for (let s = 0; s < options.series.length; s++) {
    const entry = options.series[s]!,
      { x, y, size: sz, radius = 3, opacity = 1 } = entry,
      sf = `series[${s}]`;
    if (x.length !== y.length || (isBubble && x.length !== sz!.length)) {
      report(
        sink,
        { code: "AX100", severity: "error", field: sf },
        __DEV__
          ? isBubble
            ? "The x, y and size columns must have the same length."
            : "The x and y columns must have the same length."
          : "",
      );
      return null;
    }
    const radiusOk = fin(radius) && radius > 0,
      boundedOpacity = fin(opacity) ? Math.min(1, Math.max(0, opacity)) : 1;
    if (opacity !== boundedOpacity || (!isBubble && !radiusOk)) {
      invalidStyle = true;
      report(
        sink,
        { code: "AX150", severity: "warning", field: sf },
        __DEV__
          ? isBubble
            ? "Use an opacity between zero and one."
            : "Use a finite positive radius and an opacity between zero and one."
          : "",
      );
    }
    series.push(
      style(
        entry,
        s,
        boundedOpacity,
        radiusOk ? radius : 3,
      ),
    );
    for (let i = 0; i < x.length; i++) {
      const a = x[i]!,
        b = y[i]!,
        z = isBubble ? sz![i]! : 0;
      if (!(fin(z) && z >= 0)) {
        if (!neg++) ((firstNeg = `${sf}.size`), (firstNegIdx = i));
        continue;
      }
      if (!(fin(a) && fin(b))) {
        if (!bad++) ((first = i), (field = `${sf}.${fin(a) ? "y" : "x"}`));
        continue;
      }
      if (z > maxSize) maxSize = z;
      sorted &&= a > lastX || (a === lastX && b >= lastY);
      lastX = a;
      lastY = b;
      if (a < xmin) xmin = a;
      if (a > xmax) xmax = a;
      if (b < ymin) ymin = b;
      if (b > ymax) ymax = b;
      total++;
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field, index: first, count: bad },
      __DEV__ ? "Points with a non-finite coordinate are omitted." : "",
    );
  bubbleDiagnostics?.(sink, neg, firstNeg, firstNegIdx, total, maxSize);
  if (series.length > 8)
    report(
      sink,
      { code: "AX130", severity: "warning", count: series.length },
      __DEV__ ? "The chart has more than eight series." : "",
    );
  if (total > 50_000)
    report(
      sink,
      { code: "AX133", severity: "hint", count: total },
      __DEV__ ? "Drawing more than 50,000 points may be slow." : "",
    );
  if (options.strict && (bad || neg || invalidStyle || series.length > 8)) return null;
  const seriesAt = series.length > 1 ? new Uint32Array(total) : null,
    rowAt = seriesAt || bad || neg ? new Uint32Array(total) : null;
  if (rowAt) {
    let rank = 0;
    for (let s = 0; s < series.length; s++) {
      const { x, y, size } = series[s]!;
      for (let i = 0; i < x.length; i++) {
        if (!fin(x[i]) || !fin(y[i]) || (isBubble && !(fin(size![i]) && size![i]! >= 0))) continue;
        if (seriesAt) seriesAt[rank] = s;
        rowAt[rank++] = i;
      }
    }
  }
  return {
    options,
    sink,
    formatX: xReadout(options, sink),
    series,
    count: total,
    seriesAt,
    rowAt,
    order: null as Uint32Array | null,
    orderDirty: !sorted,
    plot: null as Plot | null,
    xDomain: options.xDomain ?? domainOf(xmin, xmax),
    yDomain: options.yDomain ?? domainOf(ymin, ymax),
    maxSize,
    omitted: bad + neg,
  };
}

export function resolvePointKey(s: PointCloudState, key: SyncKey, si?: number): number {
  const n = s.count,
    numeric = typeof key === "number";
  if (!n || (!numeric && typeof key !== "string")) return -1;
  const t = si == null ? -1 : clampIndex(s.series.length, si);
  let lo = 0,
    hi = n;
  if (numeric) {
    const delta = (r: number): number => {
      const [, item, row] = cloudPoint(s, r);
      return item.x[row]! - key;
    };
    // Signed differences are monotone in reading order. Comparing them directly also
    // keeps ties where subtracting the key rounds distinct x values to the same distance.
    const split = lowerBound(n, 0, delta);
    if (split === n || !(delta(0) <= 0)) return -1;
    const distance = split ? Math.min(-delta(split - 1), delta(split)) : 0;
    lo = lowerBound(split, -distance, delta);
    if (t < 0) return lo;
    hi = lowerBound(n, distance, delta, true, split);
  }
  let best = -1;
  for (; lo < hi; lo++) {
    const [k, item, row] = cloudPoint(s, lo);
    if (!numeric && item.labels?.[row] !== key) continue;
    if (best < 0 || k === t) {
      // Numeric ties keep the last preferred rank. Labels keep the first preferred match.
      best = lo;
      if (!numeric && (t < 0 || k === t)) break;
    }
  }
  return best;
}
