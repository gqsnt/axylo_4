// Lean cartesian engine for vNext charts: pure column scans, linear ticks, envelope decimation and an
// in-place SVG frame. Node-safe; the DOM is only touched through the svg root passed to the frame renderer.
import { formatSig6 } from "../format/fast.js";
import { isRegularX, type RegularX } from "../features/regular-x.js";
import type { DiagnosticSink, LookupHit, LookupIndex, LookupMode, SyncKey } from "../shell/contracts.js";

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
  if (!order && x && !isRegularX(x)) {
    let sorted = true,
      last = -Infinity;
    for (let i = 0; i < n; i++) {
      const xv = x[i]!;
      if (sorted) {
        if (xv > last && xv < Infinity) last = xv;
        else sorted = false;
      }
      const v = values[i]!;
      if (v === v && v !== Infinity && v !== -Infinity) {
        if (v < min) min = v;
        if (v > max) max = v;
      } else bad++;
    }
    out.sorted = sorted;
  } else {
    for (let i = 0; i < n; i++) {
      const v = values[order ? order[i]! : i]!;
      if (v === v && v !== Infinity && v !== -Infinity) {
        if (v < min) min = v;
        if (v > max) max = v;
      } else bad++;
    }
    if (!order && x) out.sorted = true;
  }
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
  for (let i = 0; i < order.length; i++) order[i] = i;
  order.sort((a, b) => x[a]! - x[b]!);
  for (let i = 1; i < order.length; i++)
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

const STEPS = [1, 2, 2.5, 5, 10];
/** Step of roughly `count` intervals over [min, max], from the 1-2-2.5-5 family. */
export function tickStep(min: number, max: number, count: number): number {
  const raw = (max - min) / Math.max(1, count);
  if (!(raw > 0) || !Number.isFinite(raw)) return 0;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const s of STEPS) if (s * mag >= raw) return s * mag;
  return 10 * mag;
}

/** Widens [min, max] outward to whole steps; a zero-width domain grows by one unit around its value. */
export function niceDomain(min: number, max: number, count: number): [number, number] {
  if (!(max > min)) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.1;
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
  const start = Math.ceil(min / step - 1e-9),
    end = Math.floor(max / step + 1e-9);
  for (let i = start; i <= end && out.length < 1000; i++)
    out.push(Number((i * step).toPrecision(12)));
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

const blockSize = 32;

export function indexLine(y: ArrayLike<number>, n: number) {
  const size = Math.ceil(n / blockSize);
  const minY = new Float64Array(size),
    maxY = new Float64Array(size),
    min = new Uint8Array(size),
    max = new Uint8Array(size),
    last = new Uint8Array(size),
    gap = new Uint8Array(size);
  for (let i = 0; i < n; i++) {
    const b = i >>> 5,
      off = i & 31,
      v = y[i]!;
    if (!off) {
      minY[b] = Infinity;
      maxY[b] = -Infinity;
    }
    last[b] = off;
    if (v !== v || v === Infinity || v === -Infinity) gap[b] = 1;
    else {
      if (v < minY[b]!) {
        minY[b] = v;
        min[b] = off;
      }
      if (v > maxY[b]!) {
        maxY[b] = v;
        max[b] = off;
      }
    }
  }
  return [minY, maxY, min, max, last, gap] as const;
}

interface LineCache {
  indices?: ReturnType<typeof indexLine>[] | null;
}

export function coordinate(v: number): string {
  const t = Math.round(v * 10),
    digit = t % 10;
  // Exact for signed 32-bit tenths, including sub-unit negatives and negative zero.
  return t === (t | 0) && digit
    ? (t < 0 && t > -10 ? "-" : "") + ((t / 10) | 0) + "." + Math.abs(digit)
    : String(t / 10);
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
): string {
  // Witnesses are held as ranks in draw order (not source indices) so shuffled x still emits them left to right.
  const reg = !order && isRegularX(x);
  const rx0 = reg ? x.start : 0,
    rStep = reg ? x.step : 0;
  const xOf = (i: number): number => (reg ? rx0 + i * rStep : x[i]!);
  const atRank = (k: number): number => x[order?.[k] ?? k]!;
  const visLo = reg ? Math.max(0, Math.min(n, Math.ceil((x0 - rx0) / rStep))) : lowerBound(n, x0, atRank),
    visHi = reg ? Math.max(visLo, Math.min(n, Math.floor((x1 - rx0) / rStep) + 1)) : lowerBound(n, x1, atRank, true, visLo);
  // All points strictly to one side of [x0, x1] cannot cross the viewport.
  if (visHi === 0 || visLo === n) return "";
  // Include immediate edge neighbors to preserve boundary crossings and NaN gaps at the edges.
  const start = Math.max(0, visLo - 1);
  const end = Math.min(n, visHi + 1);
  const plotLeft = plot.left,
    plotBottom = plot.top + plot.height;
  const kx = plot.width / (x1 - x0),
    ky = plot.height / (y1 - y0);
  const scale = dpr > 1 && Number.isFinite(dpr) ? dpr : 1;
  const decimate = end - start > 2 * plot.width * scale;
  const step = !order && kx > 0;
  const indexed = cache && step && n >= 4096;
  let d = "",
    pen = "M";
  let col = NaN,
    nextBucketX = -Infinity,
    fI = -1,
    mnI = -1,
    mxI = -1,
    lI = -1,
    mnV = Infinity,
    mxV = -Infinity;
  const put = (rank: number): void => {
    const i = order?.[rank] ?? rank;
    d +=
      pen +
      coordinate(plotLeft + (xOf(i) - x0) * kx) +
      "," +
      coordinate(plotBottom - (y[i]! - y0) * ky);
    pen = "L";
  };
  const flush = (): void => {
    if (fI < 0) return;
    const b = Math.min(mnI, mxI),
      c = Math.max(mnI, mxI);
    put(fI);
    if (b > fI) put(b);
    if (c > b) put(c);
    if (lI > c) put(lI);
    fI = -1;
  };
  if (step && decimate) {
    const kxPix = kx * scale;
    const leftPix = plotLeft * scale;
    let minY: Float64Array | undefined,
      maxY: Float64Array | undefined,
      minOff: Uint8Array | undefined,
      maxOff: Uint8Array | undefined,
      lastOff: Uint8Array | undefined,
      gapFlag: Uint8Array | undefined;
    const existing = indexed ? cache.indices?.[series] : undefined;
    if (existing) [minY, maxY, minOff, maxOff, lastOff, gapFlag] = existing;
    let nextK = -1;
    for (let k = start; k < end; k++) {
      let v = y[k]!;
      if (v !== v || v === Infinity || v === -Infinity) {
        flush();
        pen = "M";
        col = NaN;
        nextBucketX = -Infinity;
        nextK = -1;
        continue;
      }
      if (reg ? !(k < nextK) : !(x[k]! < nextBucketX)) {
        const c = Math.floor(leftPix + (xOf(k) - x0) * kxPix);
        if (c !== col) {
          flush();
          col = c;
          const bound = x0 + (c + 0.999999 - leftPix) / kxPix;
          if (reg) nextK = Math.max(k + 1, Math.min(end, Math.ceil((bound - rx0) / rStep) || 0));
          else nextBucketX = leftPix + (bound - x0) * kxPix < c + 1 ? bound : -Infinity;
          fI = mnI = mxI = k;
          mnV = mxV = v;
        } else if (reg) nextK = k + 1;
      }
      if (
        indexed &&
        !(k & 31) &&
        k + blockSize <= end &&
        (reg ? k + blockSize <= nextK : x[k + blockSize - 1]! < nextBucketX)
      ) {
        if (!minY) {
          const built = ((cache.indices ??= [])[series] = indexLine(y, n));
          [minY, maxY, minOff, maxOff, lastOff, gapFlag] = built;
        }
        const b = k >>> 5;
        if (!gapFlag![b]) {
          const lo = minY[b]!,
            hi = maxY![b]!;
          if (lo < mnV) {
            mnV = lo;
            mnI = k + minOff![b]!;
          }
          if (hi > mxV) {
            mxV = hi;
            mxI = k + maxOff![b]!;
          }
          k += lastOff![b]!;
          lI = k;
          continue;
        }
      }
      if (v < mnV) {
        mnV = v;
        mnI = k;
      }
      if (v > mxV) {
        mxV = v;
        mxI = k;
      }
      lI = k;
    }
    flush();
    return d;
  }
  for (let k = start; k < end; k++) {
    const i = order ? order[k]! : k;
    const v = y[i]!;
    if (v !== v || v === Infinity || v === -Infinity) {
      flush();
      pen = "M";
      col = NaN;
      continue;
    }
    if (!decimate) {
      put(k);
      continue;
    }
    const c = Math.floor((plotLeft + (x[i]! - x0) * kx) * scale);
    if (c !== col) {
      flush();
      col = c;
      fI = mnI = mxI = k;
      mnV = mxV = v;
    } else {
      if (v < mnV) {
        mnV = v;
        mnI = k;
      }
      if (v > mxV) {
        mxV = v;
        mxI = k;
      }
    }
    lI = k;
  }
  flush();
  return d;
}

export interface FrameAxis {
  readonly ticks: readonly number[];
  readonly format: (v: number) => string;
  readonly label?: string;
}
export interface FrameSpec {
  readonly plot: Plot;
  readonly x: FrameAxis;
  readonly y: FrameAxis;
  readonly xDomain: readonly [number, number];
  readonly yDomain: readonly [number, number];
  readonly paths: readonly string[];
  readonly colors: readonly string[];
  readonly yDescending?: boolean;
  readonly line?: true;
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
const set = (el: Element, name: string, value: string): void => {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};

function writeAxis(
  group: Element,
  axis: FrameAxis,
  domain: Domain,
  plot: Plot,
  horizontal: boolean,
  yDescending?: boolean,
  format?: FrameAxis["format"],
): string {
  const { left, top, width, height } = plot;
  const bottom = top + height;
  let grid = "",
    n = 0;
  function write(position: number, title: boolean, value?: number): void {
    const el = child(group, "text", n++);
    if (title) set(el, "class", "axylo-axis-title");
    else if (el.hasAttribute("class")) el.removeAttribute("class");
    if (!horizontal) {
      if (title) set(el, "transform", `rotate(-90 12 ${position})`);
      else {
        if (el.hasAttribute("transform")) el.removeAttribute("transform");
        grid += `M${left},${position}h${width}`;
      }
    }
    set(el, "x", String(horizontal ? position : title ? 12 : left - 6));
    set(el, "y", String(horizontal ? bottom + (title ? 27 : 16) : title ? position : position + 4));
    set(el, "text-anchor", horizontal || title ? "middle" : "end");
    const label = title ? axis.label! : format ? format(value!) : axis.format(value!);
    if (el.textContent !== label) el.textContent = label;
  }
  const start = horizontal ? left : yDescending ? top : bottom;
  const size = horizontal ? width : yDescending ? height : -height;
  for (const t of axis.ticks)
    if (!(t < domain[0] || t > domain[1]))
      write(Math.round(project(t, domain, start, size) * 10) / 10, false, t);
  if (axis.label)
    write(Math.round((horizontal ? left + width / 2 : top + height / 2) * 10) / 10, true);
  trim(group, n);
  return grid;
}

interface TickLabels {
  readonly format: FrameAxis["format"];
  previous: Map<number | "-0", string>;
  scratch: Map<number | "-0", string>;
}
let xLabels: WeakMap<Element, TickLabels> | undefined;

/** Writes x tick labels (and optional title) into the x axis group, reusing text nodes. */
export function renderXTicks(
  group: Element,
  spec: Pick<FrameSpec, "plot" | "x" | "xDomain">,
): void {
  const format = spec.x.format;
  const groups = (xLabels ??= new WeakMap());
  let cache = groups.get(group);
  if (cache?.format !== format) {
    cache = { format, previous: new Map(), scratch: new Map() };
    groups.set(group, cache);
  }
  const { previous, scratch } = cache;
  scratch.clear();
  writeAxis(group, spec.x, spec.xDomain, spec.plot, true, undefined, (value) => {
    const key = Object.is(value, -0) ? "-0" : value;
    const label = scratch.get(key) ?? previous.get(key) ?? spec.x.format(value);
    scratch.set(key, label);
    return label;
  });
  cache.previous = scratch;
  cache.scratch = previous;
}

export function renderSeriesPaths(
  group: Element,
  paths: readonly string[],
  colors: readonly string[],
  line?: true,
): void {
  // child inserts canonical paths ahead of any chunk groups; trim then removes those groups.
  for (let i = 0; i < paths.length; i++) {
    const p = child(group, "path", i, line ? "axylo-line" : undefined);
    if (line) set(p, "data-series", String(i));
    set(p, "d", paths[i]!);
    set(p, "fill", "none");
    set(p, "stroke", colors[i]!);
    set(p, "stroke-width", line ? "2" : "1.5");
  }
  trim(group, paths.length);
}

/**
 * The frame: [defs>clipPath>rect, g.grid>path, g.x-axis>text*, g.y-axis>text*, g.series>path*]. Elements are
 * reused by position, so a redraw changes attributes only. Grid lines are one path, not one element per tick.
 */
export function renderCartesianFrame(svg: SVGSVGElement, spec: FrameSpec): void {
  const { plot, y, yDomain } = spec;
  const defs = child(svg, "defs", 0);
  const clip = child(defs, "clipPath", 0);
  if (!clip.id) clip.id = `axylo-clip-${++clipCounter}`;
  const rect = child(clip, "rect", 0);
  set(rect, "x", String(plot.left));
  set(rect, "y", String(plot.top));
  set(rect, "width", String(plot.width));
  set(rect, "height", String(plot.height));
  const grid = child(svg, "g", 1, "axylo-grid");
  const xg = child(svg, "g", 2, "axylo-axis axylo-x");
  const yg = child(svg, "g", 3, "axylo-axis axylo-y");
  const sg = child(svg, "g", 4, "axylo-series");
  set(sg, "clip-path", `url(#${clip.id})`);
  const gd = writeAxis(yg, y, yDomain, plot, false, spec.yDescending);
  const gp = child(grid, "path", 0);
  set(gp, "d", gd);
  set(gp, "stroke", "currentColor");
  set(gp, "stroke-opacity", "0.15");
  set(gp, "fill", "none");
  renderXTicks(xg, spec);
  renderSeriesPaths(sg, spec.paths, spec.colors, spec.line);
  trim(svg, 5);
}

function nearestX(
  x: ArrayLike<number> | RegularX,
  order: Uint32Array | null,
  n: number,
  target: number,
  at: (k: number) => number,
): number {
  if (!order && isRegularX(x)) return Math.max(0, Math.min(n - 1, Math.round((target - x.start) / x.step)));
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
  const at = (k: number): number => xAt(x, order ? order[k]! : k);
  return {
    hit(px: number, py: number, mode?: LookupMode): LookupHit | null {
      if (!n) return null;
      const target = xDomain[0] + (px - plot.left) / kx;
      const lo = nearestX(x, order, n, target, at);
      const i = order ? order[lo]! : lo;
      let best = -1,
        dist = Infinity;
      for (let s = 0; s < ys.length; s++) {
        const v = ys[s]![i]!;
        if (!Number.isFinite(v)) continue;
        const dy = Math.abs(plot.top + plot.height - (v - yDomain[0]) * ky - py);
        if (dy < dist) {
          dist = dy;
          best = s;
        }
      }
      if (best < 0) return null;
      const dx = (at(lo) - target) * kx;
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
  const at = (k: number): number => xAt(x, order ? order[k]! : k);
  return key < at(0) || key > at(n - 1) ? -1 : nearestX(x, order, n, key, at);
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
    const mid = lo + Math.floor((hi - lo) / 2);
    const sample = at(mid);
    if (upper ? sample <= value : sample < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
