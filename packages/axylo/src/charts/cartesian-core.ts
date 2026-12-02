// Lean cartesian engine for vNext charts: pure column scans, linear ticks, envelope decimation and an
// in-place SVG frame. Node-safe; the DOM is only touched through the svg root passed to the frame renderer.
import { report } from "./basic-core.js";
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
  blocks?: Int32Array;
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
  if (!order) {
    if (x) out.sorted = xOrder(x) === null;
    return Object.assign(out, scanColumn(values, values.length));
  }
  let min = Infinity,
    max = -Infinity,
    gaps = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[order[i]!]!;
    if (Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
    } else gaps++;
  }
  out.min = min;
  out.max = max;
  out.count = gaps;
  return out;
}

export function scanColumn(values: ArrayLike<number>, n: number, blocks = false): Extent {
  const small = n >>> 5;
  const index = blocks ? new Int32Array(small + (n >>> 10)) : undefined;
  let min = Infinity,
    max = -Infinity,
    gaps = 0;
  let superMin = Infinity,
    superMax = -Infinity,
    superLow = 0,
    superHigh = 0,
    superGaps = 0;
  const size = index ? 32 : n;
  for (let start = 0; start < n; start += size) {
    const end = Math.min(start + size, n),
      before = gaps;
    let low = 0,
      high = 0,
      lo = Infinity,
      hi = -Infinity;
    for (let i = start; i < end; i++) {
      const v = values[i]!;
      if (!Number.isFinite(v)) gaps++;
      else {
        if (v < lo) {
          lo = v;
          low = i;
        }
        if (v > hi) {
          hi = v;
          high = i;
        }
      }
    }
    if (lo < min) min = lo;
    if (hi > max) max = hi;
    if (!index || end - start < 32) break;
    index[start >>> 5] = gaps === before ? ((low - start) << 10) | (high - start) : -1;
    if (lo < superMin) {
      superMin = lo;
      superLow = low;
    }
    if (hi > superMax) {
      superMax = hi;
      superHigh = high;
    }
    if (!(end & 1023)) {
      index[small + (start >>> 10)] =
        gaps === superGaps ? ((superLow & 1023) << 10) | (superHigh & 1023) : -1;
      superMin = Infinity;
      superMax = -Infinity;
      superGaps = gaps;
    }
  }
  return { min, max, count: gaps, blocks: index };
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
  let last = -Infinity,
    first = 0;
  for (; first < n; first++) {
    const v = x[first]!;
    if (!Number.isFinite(v) || v <= last) break;
    last = v;
  }
  if (first === n) return null;
  if (!sink) return false;
  for (let i = first; i < n; i++) {
    const v = x[i]!;
    if (!Number.isFinite(v)) {
      report(
        sink,
        { code: "AX103", severity: "error", field: "x", index: i },
        __DEV__ ? `x[${i}] is not a finite number; x positions cannot have gaps.` : "",
      );
      return false;
    }
  }
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => x[a]! - x[b]!);
  for (let i = 1; i < n; i++)
    if (x[order[i]!] === x[order[i - 1]!]) {
      report(
        sink,
        { code: "AX108", severity: "error", field: "x", index: order[i]! },
        __DEV__ ? `x holds the value ${x[order[i]!]} twice; a line cannot pass through both.` : "",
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
  return Number.isInteger(v) && v >= 1e12 && v < 1e13
    ? new Date(v).toLocaleString()
    : numberText(v);
}

export function fitTick(label: string, pixels: number): string {
  const chars = Math.floor(pixels / 7);
  if (label.length <= chars) return label;
  const head = chars >> 1;
  return chars > 1
    ? label.slice(0, head) + "…" + label.slice(label.length - chars + head + 1)
    : "…";
}

/** Offsets into the borrowed column, four bytes per complete 32- or 1024-sample block.
 * A negative entry forces the encoder to visit the gaps inside that block. */
export function indexLine(y: ArrayLike<number>, n: number): Int32Array {
  return scanColumn(y, n, true).blocks!;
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
  const reg = !order && isRegularX(x);
  const origin = reg ? x.start : 0,
    step = reg ? x.step : 0;
  const readX = reg
    ? (k: number) => origin + k * step
    : order
      ? (k: number) => x[order[k]!]!
      : (k: number) => x[k]!;
  const lo = lowerBound(n, x0, readX),
    hi = lowerBound(n, x1, readX, true, lo);
  if (!hi || lo === n) return "";
  const start = Math.max(0, lo - 1),
    end = Math.min(n, hi + 1);
  const left = plot.left,
    bottom = plot.top + plot.height;
  const kx = plot.width / (x1 - x0),
    ky = plot.height / (y1 - y0);
  const scale = dpr > 1 && Number.isFinite(dpr) ? dpr : 1;
  let d = "";
  const sparse = end - start <= 2 * plot.width * scale;
  if (sparse && noGaps && !order) {
    // Subtract the domain origin first. Folding it into the offset loses precision for epoch values.
    const first = reg ? origin + start * step : x[start]!;
    d = "M" + coordinate(left + (first - x0) * kx) + "," + coordinate(bottom - (y[start]! - y0) * ky);
    if (reg) {
      for (let k = start + 1; k < end; k++)
        d += "L" + coordinate(left + (origin + k * step - x0) * kx) + "," + coordinate(bottom - (y[k]! - y0) * ky);
    } else {
      for (let k = start + 1; k < end; k++)
        d += "L" + coordinate(left + (x[k]! - x0) * kx) + "," + coordinate(bottom - (y[k]! - y0) * ky);
    }
    return d;
  }
  const readY = (k: number) => y[order ? order[k]! : k]!;
  let pen = "M";
  function put(xv: number, v: number) {
    d += pen + coordinate(left + (xv - x0) * kx) + "," + coordinate(bottom - (v - y0) * ky);
    pen = "L";
  }
  if (sparse) {
    for (let k = start; k < end; k++) {
      const v = readY(k);
      if (Number.isFinite(v)) put(readX(k), v);
      else pen = "M";
    }
    return d;
  }

  const column = (rank: number) => Math.floor((left + (readX(rank) - x0) * kx) * scale);
  const emit = (rank: number) => put(readX(rank), readY(rank));
  let blocks = cache?.indices?.[series];
  let first = start,
    low = start,
    high = start;
  function flush(last: number) {
    if (last < first) return;
    emit(first);
    const a = Math.min(low, high),
      b = Math.max(low, high);
    if (a > first) emit(a);
    if (b > a) emit(b);
    if (last > b) emit(last);
  }
  for (let k = start; k < end;) {
    const col = column(k);
    // Forward projection also resolves exact ties at floating-point pixel boundaries.
    const stop = lowerBound(end, col, column, true, k + 1);
    first = low = high = k;
    let min = Infinity,
      max = -Infinity;
    while (k < stop) {
      if (!order && cache && n >= 4096 && !(k & 31) && k + 32 <= stop) {
        blocks ??= (cache.indices ??= [])[series] = indexLine(y, n);
        const superBlock = blocks[(n >>> 5) + (k >>> 10)]!;
        const large = !(k & 1023) && k + 1024 <= stop && superBlock >= 0;
        const offsets = large ? superBlock : blocks[k >>> 5]!;
        if (offsets >= 0) {
          const a = k + (offsets >>> 10),
            b = k + (offsets & 1023);
          const lo = y[a]!,
            hi = y[b]!;
          if (lo < min) {
            min = lo;
            low = a;
          }
          if (hi > max) {
            max = hi;
            high = b;
          }
          k += large ? 1024 : 32;
          continue;
        }
      }
      const limit = cache && !order ? Math.min(stop, k - (k & 31) + 32) : stop;
      if (noGaps && !order) {
        for (; k < limit; k++) {
          const v = y[k]!;
          if (v < min) {
            min = v;
            low = k;
          }
          if (v > max) {
            max = v;
            high = k;
          }
        }
      } else
        for (; k < limit; k++) {
          const v = readY(k);
          if (!Number.isFinite(v)) {
            flush(k - 1);
            first = k + 1;
            min = Infinity;
            max = -Infinity;
            pen = "M";
          } else {
            if (v < min) {
              min = v;
              low = k;
            }
            if (v > max) {
              max = v;
              high = k;
            }
          }
        }
    }
    flush(stop - 1);
  }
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
  const el = parent.children[index];
  if (!el || el.localName !== tag || (tag === "g" && el.getAttribute("class") === "axylo-overlay")) {
    const node = parent.ownerDocument.createElementNS(SVG, tag);
    if (cls) node.setAttribute("class", cls);
    parent.insertBefore(node, el ?? null);
    return node;
  }
  return el;
}
function trim(parent: Element, keep: number, preserveOverlay = false): void {
  while (parent.children.length > keep) {
    const el = parent.children[keep]!;
    if (preserveOverlay && el.getAttribute("class") === "axylo-overlay") keep++;
    else el.remove();
  }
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

type TickMap = Map<number | "-0", { text: string; used: boolean }>;
type TickLabels = [FrameAxis["format"], TickMap];
let xLabels: WeakMap<Element, TickLabels> | undefined;

/** Writes x tick labels (and optional title) into the x axis group, reusing text nodes. */
export function renderXTicks(
  group: Element,
  spec: Pick<FrameSpec, "plot" | "x" | "xDomain">,
): void {
  const { format } = spec.x;
  const groups = (xLabels ??= new WeakMap());
  const last = groups.get(group);
  const labels: TickMap = last?.[0] === format ? last[1] : new Map();
  writeAxis(group, spec.x, spec.xDomain, spec.plot, true, undefined, (v) => {
    const key = Object.is(v, -0) ? "-0" : v;
    let label = labels.get(key);
    if (!label) labels.set(key, (label = { text: format(v), used: false }));
    label.used = true;
    return label.text;
  });
  // Keep the cache limited to values formatted during this paint, including labels culled for overlap.
  for (const [key, label] of labels) {
    if (label.used) label.used = false;
    else labels.delete(key);
  }
  if (last?.[1] !== labels) groups.set(group, [format, labels]);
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
    set(p, "d", d);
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
  trim(svg, 5, true);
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
        if (!Number.isFinite(v)) continue;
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
