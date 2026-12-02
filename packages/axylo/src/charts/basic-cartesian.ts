import { updateSvg } from "../shell/runtime.js";
import { formatReadout, formatSig6 } from "../format/fast.js";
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
  color,
  diskPath,
  dotFocus,
  inRange,
  nameOf,
  noHit,
  report,
  round,
  svgChild,
  type BasicOptions,
} from "./basic-core.js";
export { boxPath, clampIndex, diskPath, inRange, round };
import {
  type Domain,
  type FrameAxis,
  type FrameSpec,
  type Plot,
  coordinate,
  domainOf,
  fitTick,
  fitYAxis,
  linearTicks,
  project,
  renderCartesianFrame,
  renderXTicks,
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
    if (d && (!Number.isFinite(d[0]) || !Number.isFinite(d[1]) || d[0] >= d[1])) {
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
  const n = x.length;
  let sorted = true;
  for (let i = 1; sorted && i < n; i++) {
    const a = x[i - 1]!,
      b = x[i]!;
    sorted = Number.isFinite(a) ? !Number.isFinite(b) || a <= b : !Number.isFinite(b);
  }
  if (sorted) return null;
  const order = Uint32Array.from({ length: n }, (_, i) => i);
  order.sort((a, b) => {
    const av = x[a]!,
      bv = x[b]!;
    return Number.isFinite(av) ? (Number.isFinite(bv) ? av - bv : -1) : Number.isFinite(bv) ? 1 : 0;
  });
  return order;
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
  renderFrame = renderCartesianFrame,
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
    const ticks: number[] = categories ? [] : linearTicks(domain[0], domain[1], count);
    if (categories)
      for (
        let i = 0, step = Math.max(1, Math.ceil(categories.length / count));
        i < categories.length;
        i += step
      )
        ticks.push(i);
    if ((field === "xAxis" ? zero === "x" : zero === "y") && !ticks.includes(0)) {
      ticks.push(0);
      ticks.sort((a, b) => a - b);
    }
    return {
      label: opt?.label,
      ticks,
      format: categories
        ? (v) => categories[v] ?? ""
        : safeFormat(opt?.format, sink, field, (v) => formatSig6(v, env.locale)),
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

type SvgAttrs = Record<string, string | number | null>;

export { updateSvg } from "../shell/runtime.js";

class RetainedSvg {
  private nodes = new Map<number, SVGElement>();
  private next = new Map<number, SVGElement>();

  constructor(
    private readonly parent: Element,
    private readonly offset: number,
  ) {}

  begin(): void {
    this.next.clear();
  }

  child(key: number, tag: string, attrs: SvgAttrs, text?: string): Element {
    const node =
      this.nodes.get(key) ??
      this.parent.ownerDocument.createElementNS("http://www.w3.org/2000/svg", tag);
    this.next.set(key, node);
    updateSvg(node, attrs, text);
    return node;
  }

  finish(): void {
    // Drop obsolete nodes first so removing a series does not move every surviving sibling.
    for (const [key, node] of this.nodes) if (!this.next.has(key)) node.remove();
    let i = this.offset;
    for (const node of this.next.values()) {
      const before = this.parent.children[i++];
      if (node !== before) this.parent.insertBefore(node, before ?? null);
    }
    const previous = this.nodes;
    this.nodes = this.next;
    this.next = previous;
    this.next.clear();
  }
}

let retained: WeakMap<Element, RetainedSvg> | undefined;

export function retainSvg(parent: Element, offset = 0): RetainedSvg {
  const cache = (retained ??= new WeakMap());
  let paint = cache.get(parent);
  if (!paint) cache.set(parent, (paint = new RetainedSvg(parent, offset)));
  paint.begin();
  return paint;
}

let retainedClips = 0;

export function renderRetainedFrame(svg: SVGSVGElement, spec: FrameSpec): Element {
  const { plot, y, yDomain, yDescending } = spec;
  const { left, top, width, height } = plot;
  const gridPaint = "var(--axylo-grid, var(--axylo-default-grid, #8884))";
  const frame = retainSvg(svg);
  const defs = frame.child(0, "defs", {});
  const grid = frame.child(1, "g", { class: "axylo-grid", stroke: gridPaint, fill: "none" });
  const x = frame.child(2, "g", { class: "axylo-axis axylo-x" });
  const yGroup = frame.child(3, "g", { class: "axylo-axis axylo-y" });
  // The frame and Area's gradients share the defs element, with the clip path in the first slot.
  const clip =
    defs.children[0] ??
    svgChild(defs, "clipPath", { id: `axylo-retained-clip-${++retainedClips}` });
  const rect = clip.children[0] ?? svgChild(clip, "rect", {});
  updateSvg(rect, { x: left, y: top, width, height });
  const series = frame.child(4, "g", {
    class: "axylo-series",
    "clip-path": `url(#${clip.getAttribute("id")})`,
  });
  // The retained frame owns five slots, so a shell overlay already in the SVG stays above them.
  frame.finish();
  renderXTicks(x, spec);

  const rules = retainSvg(grid);
  const ticks = retainSvg(yGroup);
  const start = yDescending ? top : top + height;
  const span = yDescending ? height : -height;
  let row = 0;
  for (let i = 0; i < y.ticks.length; i++) {
    const value = y.ticks[i]!;
    if (value < yDomain[0] || value > yDomain[1]) continue;
    const p = project(value, yDomain, start, span),
      pos = coordinate(p);
    rules.child(row, "line", { x1: left, x2: left + width, y1: pos, y2: pos });
    const text = fitTick(y.labels?.[i] ?? y.format(value), left - (y.label ? 26 : 12));
    ticks.child(row++, "text", { x: left - 6, y: coordinate(p + 4), "text-anchor": "end" }, text);
  }
  if (y.label) {
    const pos = coordinate(top + height / 2);
    ticks.child(
      -1,
      "text",
      {
        class: "axylo-axis-title",
        x: 12,
        y: pos,
        "text-anchor": "middle",
        transform: `rotate(-90 12 ${pos})`,
      },
      y.label,
    );
  }
  rules.finish();
  ticks.finish();
  return series;
}

export function plotFor(svg: SVGSVGElement, { width, height }: RenderEnv, sink?: DiagnosticSink): Plot | null {
  const plot = { left: 48, top: 12, width: width - 60, height: height - 40 };
  if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(width + height)) {
    clearSvg(svg);
    if (sink) report(sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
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

export function cloudProjection(
  domain: Domain,
  start: number,
  size: number,
  quantized: boolean,
): (value: number) => number {
  const [min, max] = domain,
    span = max - min;
  if (!Number.isFinite(span)) return (value) => project(value, domain, start, size);

  const normalized = (value: number) => start + ((value - min) / span) * size;
  // Narrow domains need subtraction before scaling. Dense paths also need the
  // original rounding order at occupancy-cell and device-pixel boundaries.
  if (quantized || Math.abs(min) > span) return normalized;
  const scale = size / span,
    offset = start - min * scale;
  if (!scale || !Number.isFinite(offset + max * scale)) return normalized;
  // An endpoint or an off-domain mark can touch the clip edge exactly.
  return (value) => (value > min && value < max ? value * scale + offset : normalized(value));
}

export function reuseLayer(svg: SVGSVGElement, current: Element | null, cls: string): SVGGElement {
  if (current?.parentNode !== svg) {
    current = null;
    for (let i = svg.children.length; i-- > 0 && !current; )
      if (svg.children[i]!.getAttribute("class") === cls) current = svg.children[i]!;
    current ??= svgChild(svg, "g", { class: cls });
  }
  clearSvg(current);
  return current as SVGGElement;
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

export function packCloud<
  T extends { readonly x: ArrayLike<number>; readonly y: ArrayLike<number> },
>(
  series: readonly T[],
  total: number,
  hasGaps: boolean,
  ok: (item: T, i: number) => boolean,
): readonly [Uint32Array | null, Uint32Array | null] {
  const seriesAt = series.length > 1 ? new Uint32Array(total) : null;
  const rowAt = seriesAt || hasGaps ? new Uint32Array(total) : null;
  if (rowAt) {
    let n = 0;
    for (let s = 0; s < series.length; s++) {
      const item = series[s]!;
      for (let i = 0; i < item.x.length; i++) {
        if (!ok(item, i)) continue;
        if (seriesAt) seriesAt[n] = s;
        rowAt[n++] = i;
      }
    }
  }
  return [seriesAt, rowAt];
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
    return A.x[i]! - B.x[j]! || A.y[i]! - B.y[j]! || a - b;
  });
  s.order = order;
  s.orderDirty = false;
  return order;
}

export function coincidentAt(s: PointCloudState, x: number, y: number, rank: number): boolean {
  const at = s.order?.[rank] ?? rank,
    series = s.series[s.seriesAt?.[at] ?? 0]!,
    row = s.rowAt?.[at] ?? at;
  return series.x[row] === x && series.y[row] === y;
}

export function coincidentSuffix(s: PointCloudState, x: number, y: number, index: number): string {
  const coincident: string[] = [];
  let first = 0,
    last = index;
  while (first < last) {
    const mid = first + Math.floor((last - first) / 2);
    if (coincidentAt(s, x, y, mid)) last = mid;
    else first = mid + 1;
  }
  for (let i = first; i < s.count && coincident.length < 8 && coincidentAt(s, x, y, i); i++)
    if (i !== index) coincident.push(s.series[s.seriesAt?.[s.order?.[i] ?? i] ?? 0]!.name);
  return coincident.length ? `. Also at this position: ${coincident.join(", ")}.` : "";
}

export function pointGridLookup(
  plot: Plot,
  count: number,
  order: Uint32Array | null,
  populate: (add: (rank: number, px: number, py: number) => void) => void,
  radius = 24,
): LookupIndex {
  const { left, top, width, height } = plot;
  const cols = Math.floor(width / radius) + 1,
    rows = Math.floor(height / radius) + 1;
  const heads = new Int32Array(cols * rows).fill(-1),
    next = new Int32Array(count);
  const Arr = count > 4096 ? Float32Array : Float64Array;
  const xs = new Arr(count),
    ys = new Arr(count);
  populate((rank, px, py) => {
    if (!inPlot(plot, px, py)) return;
    const cell = Math.floor((py - top) / radius) * cols + Math.floor((px - left) / radius);
    xs[rank] = px;
    ys[rank] = py;
    next[rank] = heads[cell]!;
    heads[cell] = rank;
  });
  return {
    hit(x, y) {
      if (!inPlot(plot, x, y)) return null;
      const cx = Math.floor((x - left) / radius),
        cy = Math.floor((y - top) / radius);
      let best = -1,
        distance = radius * radius;
      for (let gy = Math.max(0, cy - 1); gy <= Math.min(rows - 1, cy + 1); gy++)
        for (let gx = Math.max(0, cx - 1); gx <= Math.min(cols - 1, cx + 1); gx++)
          for (let i = heads[gy * cols + gx]!; i >= 0; i = next[i]!) {
            const dx = x - xs[i]!,
              dy = y - ys[i]!,
              d = dx * dx + dy * dy;
            if (d < distance || (d === distance && (best < 0 || (order?.[i] ?? i) > (order?.[best] ?? best)))) {
              distance = d;
              best = i;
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

export function cloudLookup<
  S extends PointCloudState & { readonly xDomain: Domain; readonly yDomain: Domain; plot: Plot | null },
>(
  s: S,
  skip: (rank: number, item: S["series"][number], row: number, x: number, y: number) => boolean,
): LookupIndex {
  const plot = s.plot;
  if (!plot) return { hit: noHit };
  const order = ensurePointOrder(s),
    { left, top, width, height } = plot,
    bottom = top + height;
  return pointGridLookup(plot, s.count, order, (add) => {
    for (let rank = 0; rank < s.count; rank++) {
      const at = order?.[rank] ?? rank,
        item = s.series[s.seriesAt?.[at] ?? 0]!,
        row = s.rowAt?.[at] ?? at,
        x = item.x[row]!,
        y = item.y[row]!;
      if (!skip(rank, item, row, x, y))
        add(rank, project(x, s.xDomain, left, width), project(y, s.yDomain, bottom, -height));
    }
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

export function prepareCloud<O extends CartesianOptions & { readonly series: readonly CloudInputSeries[] }, T>(
  options: O,
  sink: DiagnosticSink,
  isBubble: boolean,
) {
  if (!validDomains(options, sink)) return null;
  const fin = Number.isFinite;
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
    const opOk = fin(opacity) && opacity >= 0 && opacity <= 1;
    if (isBubble ? !opOk : !(radius > 0 && fin(radius) && opOk)) {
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
    const paint = entry.color ?? color(s);
    let alpha = fin(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;
    if (isBubble) {
      // Only literal hex has a fixed alpha at the mark. CSS paints stay live.
      const hex = /^#(?:[\da-f]{3,4}|[\da-f]{6}(?:[\da-f]{2})?)$/i.exec(paint.trim())?.[0];
      let rgb = paint;
      if (hex?.length === 5 || hex?.length === 9) {
        const s4 = hex.length === 5;
        rgb = hex.slice(0, s4 ? 4 : 7);
        alpha *= parseInt(hex.slice(rgb.length), 16) / (s4 ? 15 : 255);
      }
      series.push({ ...entry, name: nameOf(entry.name, s), paint: rgb, literal: !!hex, alpha } as T);
    } else
      series.push({
        ...entry,
        name: nameOf(entry.name, s),
        color: paint,
        radius: fin(radius) && radius > 0 ? radius : 3,
        opacity: alpha,
      } as T);
    for (let i = 0; i < x.length; i++) {
      const a = x[i]!,
        b = y[i]!;
      if (isBubble) {
        const z = sz![i]!;
        if (!(fin(z) && z >= 0)) {
          if (!neg++) (firstNeg = `${sf}.size`), (firstNegIdx = i);
          continue;
        }
        if (fin(a) && fin(b) && z > maxSize) maxSize = z;
      }
      if (!(fin(a) && fin(b))) {
        if (!bad++) (first = i), (field = `${sf}.${fin(a) ? "y" : "x"}`);
        continue;
      }
      if (a < lastX || (a === lastX && b < lastY)) sorted = false;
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
  if (neg)
    report(
      sink,
      { code: "AX187", severity: "warning", field: firstNeg, index: firstNegIdx, count: neg },
      __DEV__ ? `${neg} bubbles have a negative or non-finite size and are not drawn.` : "",
    );
  if (isBubble && total && !maxSize)
    report(
      sink,
      { code: "AX188", severity: "warning" },
      __DEV__ ? "Every bubble size is zero; check that the size field is the one intended." : "",
    );
  if (isBubble && total > 10_000)
    report(
      sink,
      { code: "AX189", severity: "hint", count: total },
      __DEV__ ? "More than 10,000 bubbles cover each other; consider aggregating, filtering or a heatmap." : "",
    );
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
  const [seriesAt, rowAt] = packCloud(
    series as unknown as readonly CloudInputSeries[],
    total,
    bad + neg > 0,
    (item, i) =>
      fin(item.x[i]) && fin(item.y[i]) && (!isBubble || (fin(item.size![i]) && item.size![i]! >= 0)),
  );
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
    str = typeof key === "string";
  if (!n || (!str && typeof key !== "number")) return -1;
  const order = ensurePointOrder(s),
    t = si == null ? -1 : clampIndex(s.series.length, si);
  let best = -1,
    bestD = Infinity,
    lo = Infinity,
    hi = -Infinity;
  for (let r = 0; r < n; r++) {
    const at = order?.[r] ?? r,
      k = s.seriesAt?.[at] ?? 0,
      row = s.rowAt?.[at] ?? at,
      item = s.series[k]!;
    if (str) {
      if (item.labels?.[row] === key) {
        if (t < 0 || k === t) return r;
        if (best < 0) best = r;
      }
    } else {
      const xv = item.x[row]!,
        d = Math.abs(xv - key);
      if (xv < lo) lo = xv;
      if (xv > hi) hi = xv;
      if (d < bestD || (d === bestD && k === t)) {
        bestD = d;
        best = r;
      }
    }
  }
  return str || (key >= lo && key <= hi) ? best : -1;
}
