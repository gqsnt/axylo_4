// Lean cartesian engine for vNext charts: pure column scans, linear ticks, envelope decimation and an
// in-place SVG frame. Node-safe; the DOM is only touched through the svg root passed to the frame renderer.
import type { AlignedState } from "./aligned-core.js";
import type { ColumnReading } from "../shell/runtime.js";
import { formatSig6 } from "../format/fast.js";
import { isRegularX, type RegularX } from "../features/regular-x.js";
import type {
  DiagnosticSink,
  LookupHit,
  LookupIndex,
  LookupMode,
  SyncKey,
} from "../shell/contracts.js";

const SVG = "http://www.w3.org/2000/svg";

export interface Extent {
  min: number;
  max: number;
  count: number;
  sorted?: boolean;
}

/** Returns x[i] in O(1) arithmetic for RegularX or direct indexing for ArrayLike. */
export function xAt(x: ArrayLike<number> | RegularX, i: number): number {
  return isRegularX(x) ? x.start + i * x.step : x[i]!;
}

/** Finite min/max of a column; non-finite values are gaps and counted in `count` as skipped. */
export function scanExtent(
  values: ArrayLike<number>,
  order: Uint32Array | null,
  out: Extent,
  x?: ArrayLike<number> | RegularX,
): Extent {
  const n = values.length;
  let min = Infinity,
    max = -Infinity,
    bad = 0;
  const checkX = !order && x && !isRegularX(x) ? x : null;
  let last = -Infinity;
  for (let i = 0; i < n; i++) {
    if (checkX) {
      const xv = checkX[i]!;
      last = xv > last ? xv : Infinity;
    }
    const v = values[order ? order[i]! : i]!;
    if (v - v === 0) {
      if (v < min) min = v;
      if (v > max) max = v;
    } else bad++;
  }
  if (!order && x) out.sorted = last < Infinity;
  out.min = min;
  out.max = max;
  out.count = bad;
  return out;
}

/**
 * Checks that x is finite and strictly increasing. Returns null when it already is (zero copy), a sort order
 * when it is shuffled, or false when it holds a duplicate or non-finite value, which cannot be placed.
 */
export function xOrder(
  x: ArrayLike<number> | RegularX,
  sink?: DiagnosticSink,
  n = x.length,
): Uint32Array | null | false {
  if (isRegularX(x)) return null;
  let sorted = true;
  for (let i = 0; i < n; i++) {
    const v = x[i]!;
    if (!Number.isFinite(v)) {
      sink?.report(
        __DEV__
          ? {
              code: "AX103",
              severity: "error",
              field: "x",
              index: i,
              message: `x[${i}] is not a finite number; x positions cannot have gaps.`,
            }
          : { code: "AX103", severity: "error", field: "x", index: i },
      );
      return false;
    }
    if (i > 0 && v <= x[i - 1]!) sorted = false;
  }
  if (sorted) return null;
  if (!sink) return false;
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => x[a]! - x[b]!);
  for (let i = 1; i < n; i++)
    if (x[order[i]!] === x[order[i - 1]!]) {
      sink?.report(
        __DEV__
          ? {
              code: "AX108",
              severity: "error",
              field: "x",
              index: order[i]!,
              message: `x holds the value ${x[order[i]!]} twice; a line cannot pass through both.`,
            }
          : { code: "AX108", severity: "error", field: "x", index: order[i]! },
      );
      return false;
    }
  return order;
}

/** Step of roughly `count` intervals over [min, max], from the 1-2-2.5-5 family. */
export function tickStep(min: number, max: number, count: number): number {
  const raw = (max - min) / Math.max(1, count);
  if (!(raw > 0) || !Number.isFinite(raw)) return 0;
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const s of [1, 2, 2.5, 5]) if (s * mag >= raw) return s * mag;
  return 10 * mag;
}

/** Widens [min, max] outward to whole steps; a zero-width domain grows by one unit around its value. */
export function niceDomain(min: number, max: number, count: number): [number, number] {
  if (!(max > min)) {
    const pad = Math.abs(min) * 0.1 || 1;
    return [min - pad, max + pad];
  }
  const step = tickStep(min, max, count);
  let lo = Math.floor(min / step) * step,
    hi = Math.ceil(max / step) * step;
  // Dividing a subnormal by the step can underflow to zero; step outward so the data always stays inside.
  if (lo > min) lo -= step;
  if (hi < max) hi += step;
  return [lo, hi];
}

export function linearTicks(min: number, max: number, count: number): number[] {
  const step = tickStep(min, max, count);
  const out: number[] = [];
  if (!step) return out;
  // Multiplying an integer index avoids the drift of repeated addition (0.1 + 0.2 ...).
  for (
    let i = Math.ceil(min / step - 1e-9), end = Math.floor(max / step + 1e-9);
    i <= end && out.length < 1000;
    i++
  )
    out.push(+(i * step).toPrecision(12));
  return out;
}

/** Short number text for ticks and point summaries. */
export const formatNumber: (value: number, locale?: string) => string = formatSig6;

/** Finite plot rectangle, or null when the box is too small to draw anything in. */
export interface Plot {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Preserve room for marks even when a formatter returns very long text. */
export function fitLeft(plot: Plot, width: number, chars: number, title?: string): void {
  const left = Math.max(plot.left, Math.min(width * 0.35, chars * 7 + (title ? 26 : 12)));
  plot.width -= left - plot.left;
  plot.left = left;
}

/**
 * An x value for a reading or tooltip header: a 13-digit integer is an epoch-ms timestamp (2001 to 2286), so it
 * reads as a date rather than "1,764,828,000,000"; anything else keeps the chart's number text.
 */
export function xValueText(v: number, numberText: (v: number) => string): string {
  return Number.isInteger(v) && v >= 1e12 && v < 1e13 ? new Date(v).toLocaleString() : numberText(v);
}

export function fitTick(label: string, pixels: number): string {
  const chars = Math.floor(pixels / 7);
  if (label.length <= chars) return label;
  const head = chars >> 1;
  return chars > 1
    ? label.slice(0, head) + "…" + label.slice(label.length - chars + head + 1)
    : "…";
}

/** 2-level min/max pyramid (B1=32, B2=1024) packed into 3 contiguous typed arrays; NaN minY marks a gap. */
export function indexLine(y: ArrayLike<number>, n: number) {
  const s1 = n >>> 5,
    tot = s1 + (s1 >>> 5);
  const minY = new Float64Array(tot),
    maxY = new Float64Array(tot),
    off = new Int32Array(tot);
  for (let b = 0; b < tot; b++) {
    let lo = Infinity,
      hi = -Infinity,
      mn = 0,
      mx = 0;
    const l2 = b >= s1,
      base = (l2 ? b - s1 : b) << 5;
    for (let o = 0; o < 32; o++) {
      const i = base + o,
        vlo = l2 ? minY[i]! : y[i]!,
        vhi = l2 ? maxY[i]! : vlo;
      if (vlo - vlo === 0) {
        const oi = l2 ? off[i]! : o;
        if (vlo < lo) ((lo = vlo), (mn = l2 ? (o << 5) | (oi >>> 10) : o));
        if (vhi > hi) ((hi = vhi), (mx = l2 ? (o << 5) | (oi & 1023) : o));
      } else lo = NaN;
    }
    minY[b] = lo;
    maxY[b] = hi;
    off[b] = (mn << 10) | mx;
  }
  return [minY, maxY, off, s1] as const;
}

interface LineCache {
  indices?: ReturnType<typeof indexLine>[] | null;
}

let tenths: string[] | undefined;

export function coordinate(v: number): string {
  const t = Math.round(v * 10),
    a = t < 0 ? -t : t;
  if (!(a < 16384)) return "" + t / 10;
  const s = ((tenths ??= Array<string>(16384))[a] ??= "" + a / 10);
  return t < 0 ? "-" + s : s;
}

/**
 * Encodes one series as path data in pixel space. Non-finite y starts a new `M` subpath. When a gap-free run
 * has more points than twice the plot width, each pixel column keeps its first, min, max and last point in
 * source order, so every extremum survives. Segments leaving the plot are kept; the clip path trims them.
 */
export function encodeLinePath(
  x: ArrayLike<number> | RegularX,
  y: ArrayLike<number>,
  order: Uint32Array | null,
  n: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  plot: Plot,
  cache?: LineCache,
  series = 0,
  dpr = 1,
  noGaps = false,
): string {
  // Witnesses are held as ranks in draw order (not source indices) so shuffled x still emits them left to right.
  const reg = !order && isRegularX(x),
    rx0 = reg ? x.start : 0,
    rStep = reg ? x.step : 0,
    atRank = (k: number): number => x[order ? order[k]! : k]!,
    visLo = reg
      ? Math.max(0, Math.min(n, Math.ceil((x0 - rx0) / rStep)))
      : lowerBound(n, x0, atRank),
    visHi = reg
      ? Math.max(visLo, Math.min(n, Math.floor((x1 - rx0) / rStep) + 1))
      : lowerBound(n, x1, atRank, true, visLo);
  // All points strictly to one side of [x0, x1] cannot cross the viewport.
  if (visHi === 0 || visLo === n) return "";
  // Include immediate edge neighbors to preserve boundary crossings and NaN gaps at the edges.
  const start = Math.max(0, visLo - 1),
    end = Math.min(n, visHi + 1),
    plotLeft = plot.left,
    plotBottom = plot.top + plot.height,
    kx = plot.width / (x1 - x0),
    ky = plot.height / (y1 - y0),
    scale = dpr > 1 && dpr - dpr === 0 ? dpr : 1,
    decimate = end - start > 2 * plot.width * scale,
    step = !order && kx > 0,
    indexed = cache && step && n >= 4096;
  let d = "",
    pen = "M",
    col = NaN,
    nextBucketX = -Infinity,
    fI = -1,
    mnI = -1,
    mxI = -1,
    mnV = Infinity,
    mxV = -Infinity;
  const put = (rank: number): void => {
    const i = order ? order[rank]! : rank;
    d +=
      pen +
      coordinate(plotLeft + (xAt(x, i) - x0) * kx) +
      "," +
      coordinate(plotBottom - (y[i]! - y0) * ky);
    pen = "L";
  };
  const flush = (lastRank: number): void => {
    if (fI < 0) return;
    const b = Math.min(mnI, mxI),
      c = Math.max(mnI, mxI);
    put(fI);
    if (b > fI) put(b);
    if (c > b) put(c);
    if (lastRank > c) put(lastRank);
    fI = -1;
  };
  const fast = step && decimate;
  const kxPix = kx * scale,
    leftPix = plotLeft * scale;
  let minY: Float64Array | undefined,
    maxY: Float64Array | undefined,
    off: Int32Array | undefined,
    s1 = 0,
    nextK = -1;
  if (fast && indexed && cache.indices?.[series]) [minY, maxY, off, s1] = cache.indices[series]!;
  const inside = (i: number): boolean => (reg ? i < nextK : x[i]! < nextBucketX);
  for (let k = start; k < end; k++) {
    const i = order ? order[k]! : k,
      v = y[i]!;
    if ((!fast || !noGaps) && v - v !== 0) {
      flush(k - 1);
      pen = "M";
      col = NaN;
      nextBucketX = -Infinity;
      nextK = -1;
      continue;
    }
    if (!decimate) {
      put(k);
      continue;
    }
    if (!fast || !inside(k)) {
      // Keep both expressions' rounding so a sample on a pixel boundary stays in the same bucket.
      const c = Math.floor(
        fast ? leftPix + (xAt(x, k) - x0) * kxPix : (plotLeft + (x[i]! - x0) * kx) * scale,
      );
      if (c !== col) {
        flush(k - 1);
        col = c;
        fI = mnI = mxI = k;
        mnV = mxV = v;
        if (fast) {
          const bound = x0 + (c + 0.999999 - leftPix) / kxPix;
          if (reg) nextK = Math.max(k + 1, Math.min(end, Math.ceil((bound - rx0) / rStep) || 0));
          else nextBucketX = leftPix + (bound - x0) * kxPix < c + 1 ? bound : -Infinity;
        }
      } else if (fast && reg) nextK = k + 1;
    }
    if (fast && indexed && !(k & 31) && k + 32 <= end && inside(k + 31)) {
      if (!minY) [minY, maxY, off, s1] = (cache.indices ??= [])[series] = indexLine(y, n);
      const b2 = s1 + (k >>> 10),
        l2 = !(k & 1023) && k + 1024 <= end && inside(k + 1023) && minY[b2]! === minY[b2]!,
        b = l2 ? b2 : k >>> 5,
        lo = minY[b]!;
      if (lo === lo) {
        const ob = off![b]!;
        if (lo < mnV) ((mnV = lo), (mnI = k + (ob >>> 10)));
        if (maxY![b]! > mxV) ((mxV = maxY![b]!), (mxI = k + (ob & 1023)));
        k += l2 ? 1023 : 31;
        continue;
      }
    }
    if (v < mnV) ((mnV = v), (mnI = k));
    if (v > mxV) ((mxV = v), (mxI = k));
    if (fast && noGaps && !reg) {
      const lim = indexed ? Math.min(end, (k + 32) & ~31) - 1 : end - 1;
      let e = indexed && x[lim]! < nextBucketX ? lim : k;
      if (!indexed) while (e + 64 <= lim && x[e + 64]! < nextBucketX) e += 64;
      while (k < e || (k < lim && x[k + 1]! < nextBucketX)) {
        const u = y[++k]!;
        if (u < mnV) ((mnV = u), (mnI = k));
        if (u > mxV) ((mxV = u), (mxI = k));
      }
    }
  }
  flush(end - 1);
  return d;
}

export interface FrameAxis {
  readonly ticks: readonly number[];
  readonly format: (v: number) => string;
  readonly label?: string;
  readonly labels?: readonly string[];
}

/** Use the same formatted strings for the gutter and the drawing. */
export function fitYAxis(plot: Plot, width: number, axis: FrameAxis): FrameAxis {
  const labels = axis.ticks.map((t) => axis.format(t));
  fitLeft(
    plot,
    width,
    labels.reduce((max, label) => Math.max(max, label.length), 0),
    axis.label,
  );
  return { ...axis, labels };
}
export interface FrameSpec {
  readonly plot: Plot;
  readonly x: FrameAxis;
  readonly y: FrameAxis;
  readonly xDomain: readonly [number, number];
  readonly yDomain: readonly [number, number];
  readonly yDescending?: boolean;
}

let clipCounter = 0;
function child(parent: Element, tag: string, index: number, cls?: string): Element {
  let el = parent.children[index];
  if (!el || el.localName !== tag) {
    el = parent.ownerDocument.createElementNS(SVG, tag);
    if (cls) el.setAttribute("class", cls);
    parent.insertBefore(el, parent.children[index] ?? null);
  }
  return el;
}
function trim(parent: Element, keep: number): void {
  while (parent.children.length > keep) parent.lastElementChild!.remove();
}
const set = (el: Element, name: string, value: string | null): void => {
  if (el.getAttribute(name) === value) return;
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
};

function writeAxis(
  group: Element,
  axis: FrameAxis,
  domain: Domain,
  plot: Plot,
  horizontal: boolean,
  yDescending?: boolean,
  format = axis.format,
): string {
  const { left, top, width, height } = plot;
  const bottom = top + height;
  let grid = "",
    n = 0,
    edge = 0;
  function write(p: number, label: string, title = false): void {
    const el = child(group, "text", n++),
      pos = coordinate(p);
    set(el, "class", title ? "axylo-axis-title" : null);
    if (!horizontal) {
      set(el, "transform", title ? `rotate(-90 12 ${pos})` : null);
      if (!title) grid += `M${left},${pos}h${width}`;
    }
    set(el, "x", horizontal ? pos : "" + (title ? 12 : left - 6));
    set(el, "y", horizontal ? "" + (bottom + (title ? 25 : 16)) : title ? pos : coordinate(p + 4));
    set(el, "text-anchor", horizontal || title ? "middle" : "end");
    if (el.textContent !== label) el.textContent = label;
  }
  const start = horizontal ? left : yDescending ? top : bottom;
  const size = horizontal ? width : yDescending ? height : -height;
  for (let i = 0; i < axis.ticks.length; i++) {
    const t = axis.ticks[i]!;
    if (t < domain[0] || t > domain[1]) continue;
    let p = project(t, domain, start, size);
    let label = axis.labels?.[i] ?? format(t);
    if (horizontal) {
      const half = label.length * 3.5;
      p = Math.min(p, left + width + 10 - half);
      if (p - half < edge) continue;
      edge = p + half + 4;
    } else label = fitTick(label, left - (axis.label ? 26 : 12));
    write(p, label);
  }
  if (axis.label) write(horizontal ? left + width / 2 : top + height / 2, axis.label, true);
  trim(group, n);
  return grid;
}

type TickMap = Map<number | "-0", string>;
type TickLabels = [FrameAxis["format"], TickMap, TickMap];
let xLabels: WeakMap<Element, TickLabels> | undefined;

/** Writes x tick labels (and optional title) into the x axis group, reusing text nodes. */
export function renderXTicks(
  group: Element,
  spec: Pick<FrameSpec, "plot" | "x" | "xDomain">,
): void {
  const format = spec.x.format;
  const groups = (xLabels ??= new WeakMap());
  let cache = groups.get(group);
  if (cache?.[0] !== format) groups.set(group, (cache = [format, new Map(), new Map()]));
  const [, previous, scratch] = cache;
  scratch.clear();
  writeAxis(group, spec.x, spec.xDomain, spec.plot, true, undefined, (value) => {
    const key = Object.is(value, -0) ? "-0" : value;
    const label = scratch.get(key) ?? previous.get(key) ?? format(value);
    scratch.set(key, label);
    return label;
  });
  cache[1] = scratch;
  cache[2] = previous;
}

export function renderSeriesPaths(
  group: Element,
  count: number,
  colors: readonly string[],
  series: readonly { readonly dash?: string }[],
  encode: (index: number) => string,
): void {
  // child inserts canonical paths ahead of any chunk groups; trim then removes those groups.
  for (let i = 0; i < count; i++) {
    const d = encode(i);
    const p = child(group, "path", i, "axylo-line");
    set(p, "data-series", "" + i);
    p.setAttribute("d", d);
    set(p, "fill", "none");
    set(p, "stroke", colors[i]!);
    set(p, "stroke-dasharray", series[i]!.dash || null);
    set(p, "stroke-width", "2");
    // Round joins keep sharp turns from mitering into spikes.
    set(p, "stroke-linejoin", "round");
  }
  trim(group, count);
}

/**
 * The frame: [defs>clipPath>rect, g.grid>path, g.x-axis>text*, g.y-axis>text*, g.series>path*]. Elements are
 * reused by position, so a redraw changes attributes only. Grid lines are one path, not one element per tick.
 */
export function renderCartesianFrame(svg: SVGSVGElement, spec: FrameSpec): Element {
  const { plot, y, yDomain } = spec;
  const defs = child(svg, "defs", 0);
  const clip = child(defs, "clipPath", 0);
  if (!clip.id) clip.id = `axylo-clip-${++clipCounter}`;
  const rect = child(clip, "rect", 0);
  set(rect, "x", "" + plot.left);
  set(rect, "y", "" + plot.top);
  set(rect, "width", "" + plot.width);
  set(rect, "height", "" + plot.height);
  const grid = child(svg, "g", 1, "axylo-grid");
  const xg = child(svg, "g", 2, "axylo-axis axylo-x");
  const yg = child(svg, "g", 3, "axylo-axis axylo-y");
  const sg = child(svg, "g", 4, "axylo-series");
  set(sg, "clip-path", `url(#${clip.id})`);
  const gd = writeAxis(yg, y, yDomain, plot, false, spec.yDescending);
  const gp = child(grid, "path", 0);
  set(gp, "d", gd);
  // The public grid token, then the stylesheet default; without a stylesheet, the old faint currentColor.
  set(gp, "stroke", "var(--axylo-grid, var(--axylo-default-grid, #8884))");
  set(gp, "fill", "none");
  renderXTicks(xg, spec);
  trim(svg, 5);
  return sg;
}

function nearestX(
  x: ArrayLike<number> | RegularX,
  order: Uint32Array | null,
  n: number,
  target: number,
): number {
  if (!order && isRegularX(x))
    return Math.max(0, Math.min(n - 1, Math.round((target - x.start) / x.step)));
  const at = (k: number): number => x[order ? order[k]! : k]!;
  let lo = lowerBound(n - 1, target, at);
  if (lo > 0 && target - at(lo - 1) < at(lo) - target) lo--;
  return lo;
}

/**
 * Nearest point by x (O(1) for RegularX, binary search otherwise), then nearest series at that x by y.
 */
export function createAlignedLookup(
  x: ArrayLike<number> | RegularX,
  ys: readonly ArrayLike<number>[],
  order: Uint32Array | null,
  n: number,
  xDomain: readonly [number, number],
  yDomain: readonly [number, number],
  plot: Plot,
): LookupIndex {
  const kx = plot.width / (xDomain[1] - xDomain[0]),
    ky = plot.height / (yDomain[1] - yDomain[0]);
  return {
    hit(px: number, py: number, mode?: LookupMode): LookupHit | null {
      if (!n) return null;
      const target = xDomain[0] + (px - plot.left) / kx;
      const lo = nearestX(x, order, n, target);
      const i = order ? order[lo]! : lo;
      let best = -1,
        dist = Infinity;
      for (let s = 0; s < ys.length; s++) {
        const v = ys[s]![i]!;
        if (v - v !== 0) continue;
        const dy = Math.abs(plot.top + plot.height - (v - yDomain[0]) * ky - py);
        if (dy < dist) {
          dist = dy;
          best = s;
        }
      }
      if (best < 0) return null;
      const dx = (xAt(x, i) - target) * kx;
      // Index encodes series-major position, matching the driver's readPoint numbering.
      return { index: best * n + lo, distance: mode === "x" ? Math.abs(dx) : Math.hypot(dx, dist) };
    },
  };
}

export type Domain = readonly [number, number];

/** Normalizing before subtraction keeps spans crossing both ends of the double range usable. */
export function unit(value: number, domain: Domain): number {
  const [lo, hi] = domain;
  const span = hi - lo;
  return Number.isFinite(span) ? (value - lo) / span : (value / 2 - lo / 2) / (hi / 2 - lo / 2);
}

export function project(value: number, domain: Domain, start: number, size: number): number {
  return start + unit(value, domain) * size;
}

/** Resolves a numeric x key to the nearest drawn rank within [first, last], or -1 if out of domain. */
export function resolveNumericX(
  x: ArrayLike<number> | RegularX,
  order: Uint32Array | null,
  n: number,
  key: SyncKey,
): number {
  if (typeof key !== "number" || !Number.isFinite(key) || !n) return -1;
  return key < xAt(x, order ? order[0]! : 0) || key > xAt(x, order ? order[n - 1]! : n - 1)
    ? -1
    : nearestX(x, order, n, key);
}

export function domainOf(min: number, max: number, nice = true): Domain {
  if (min > max) return [0, 1];
  const limit = Number.MAX_VALUE;
  if (min === max) {
    const pad = Math.max(Number.MIN_VALUE, Math.abs(min) * 0.05 || 1);
    return [Math.max(-limit, min - pad), Math.min(limit, max + pad)];
  }
  if (nice) {
    const [lo, hi] = niceDomain(min, max, 5);
    return [Number.isFinite(lo) ? lo : min, Number.isFinite(hi) ? hi : max];
  }
  return [min, max];
}

export function lowerBound(
  length: number,
  value: number,
  at: (index: number) => number,
  upper = false,
  lo = 0,
): number {
  let hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const sample = at(mid);
    if (upper ? sample <= value : sample < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Every series at the hit's rank; area and bar readings are rank-major (rank * series + series). */
export function alignedColumn(
  s: AlignedState,
  index: number,
  numberText: (v: number) => string,
): ColumnReading | null {
  const c = s.ys.length;
  if (!c || !(index >= 0) || index >= s.x.length * c) return null;
  const rank = Math.floor(index / c),
    i = s.order ? s.order[rank]! : rank;
  return {
    header: s.categories?.[i] ?? s.formatX(s.x[i]!),
    rows: s.ys.map((col, k) => ({
      index: rank * c + k,
      seriesIndex: k,
      color: s.colors[k]!,
      name: s.names[k]!,
      value: numberText(col[i]!),
    })),
  };
}
