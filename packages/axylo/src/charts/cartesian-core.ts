// Lean cartesian engine for vNext charts: pure column scans, linear ticks, envelope decimation and an
// in-place SVG frame. Node-safe; the DOM is only touched through the svg root passed to the frame renderer.
import type { DiagnosticSink, LookupHit, LookupIndex } from "../shell/contracts.js";

const SVG = "http://www.w3.org/2000/svg";

export interface Extent {
  min: number;
  max: number;
  count: number;
}

/** Finite min/max of a column; non-finite values are gaps and counted in `count` as skipped. */
export function scanExtent(
  values: ArrayLike<number>,
  order: Uint32Array | null,
  out: Extent,
): Extent {
  let min = Infinity,
    max = -Infinity,
    bad = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[order ? order[i]! : i]!;
    if (v === v && v !== Infinity && v !== -Infinity) {
      if (v < min) min = v;
      if (v > max) max = v;
    } else bad++;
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
export function xOrder(x: ArrayLike<number>, sink: DiagnosticSink): Uint32Array | null | false {
  let sorted = true;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    if (!Number.isFinite(v)) {
      sink.report(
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
  const order = new Uint32Array(x.length);
  for (let i = 0; i < order.length; i++) order[i] = i;
  order.sort((a, b) => x[a]! - x[b]!);
  for (let i = 1; i < order.length; i++)
    if (x[order[i]!] === x[order[i - 1]!]) {
      sink.report(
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

let cachedLocale: string | undefined;
let cachedFmt: Intl.NumberFormat | null = null;
/** Short number text: grouping via Intl, at most six significant digits, so no locale tables ship. */
export function formatNumber(v: number, locale?: string): string {
  if (!cachedFmt || locale !== cachedLocale) {
    cachedLocale = locale;
    cachedFmt = new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 });
  }
  return cachedFmt.format(v);
}

/** Finite plot rectangle, or null when the box is too small to draw anything in. */
export interface Plot {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Encodes one series as path data in pixel space. Non-finite y starts a new `M` subpath. When a gap-free run
 * has more points than twice the plot width, each pixel column keeps its first, min, max and last point in
 * source order, so every extremum survives. Segments leaving the plot are kept; the clip path trims them.
 */
export function encodeLinePath(
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  order: Uint32Array | null,
  n: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  plot: Plot,
): string {
  if (!n) return "";
  // Witnesses are held as ranks in draw order (not source indices) so shuffled x still emits them left to right.
  const at = (k: number): number => (order ? order[k]! : k);
  // Binary-search the visible sorted-X ranks [lo, hi) for [x0, x1].
  let lo = 0,
    hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (x[at(mid)]! < x0) lo = mid + 1;
    else hi = mid;
  }
  const visLo = lo;
  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (x[at(mid)]! <= x1) lo = mid + 1;
    else hi = mid;
  }
  const visHi = lo;
  // All points strictly to one side of [x0, x1] cannot cross the viewport.
  if (visHi === 0 || visLo === n) return "";
  // Include immediate edge neighbors to preserve boundary crossings and NaN gaps at the edges.
  const start = Math.max(0, visLo - 1);
  const end = Math.min(n, visHi + 1);
  const plotLeft = plot.left,
    plotBottom = plot.top + plot.height;
  const kx = plot.width / (x1 - x0),
    ky = plot.height / (y1 - y0);
  const decimate = end - start > 2 * plot.width;
  let d = "",
    pen = false;
  let col = NaN,
    fI = -1,
    mnI = -1,
    mxI = -1,
    lI = -1,
    mnV = Infinity,
    mxV = -Infinity;
  const put = (i: number): void => {
    d +=
      (pen ? "L" : "M") +
      Math.round((plotLeft + (x[i]! - x0) * kx) * 10) / 10 +
      "," +
      Math.round((plotBottom - (y[i]! - y0) * ky) * 10) / 10;
    pen = true;
  };
  const flush = (): void => {
    if (fI < 0) return;
    let a = fI,
      b = mnI,
      c = mxI;
    if (b > c) {
      const t = b;
      b = c;
      c = t;
    }
    put(order ? order[a]! : a);
    if (b !== a) put(order ? order[b]! : b);
    if (c !== b && c !== a) put(order ? order[c]! : c);
    if (lI !== c && lI !== b && lI !== a) put(order ? order[lI]! : lI);
    fI = -1;
  };
  for (let k = start; k < end; k++) {
    const i = order ? order[k]! : k;
    const v = y[i]!;
    if (!(v === v && v !== Infinity && v !== -Infinity)) {
      if (decimate) flush();
      pen = false;
      col = NaN;
      continue;
    }
    if (!decimate) {
      put(i);
      continue;
    }
    const c = Math.floor(plotLeft + (x[i]! - x0) * kx);
    if (c !== col) {
      flush();
      col = c;
      fI = mnI = mxI = lI = k;
      mnV = mxV = v;
      continue;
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
  if (decimate) flush();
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

/** Writes x tick labels (and optional title) into the x axis group, reusing text nodes. Exported for the stream fast path. */
export function renderXTicks(group: Element, spec: FrameSpec): void {
  const { plot, x, xDomain } = spec;
  let n = 0;
  for (const t of x.ticks) {
    if (t < xDomain[0] || t > xDomain[1]) continue;
    const el = child(group, "text", n++);
    if (el.hasAttribute("class")) el.removeAttribute("class");
    set(el, "x", String(Math.round(project(t, xDomain, plot.left, plot.width) * 10) / 10));
    set(el, "y", String(plot.top + plot.height + 16));
    set(el, "text-anchor", "middle");
    const s = x.format(t);
    if (el.textContent !== s) el.textContent = s;
  }
  if (x.label) {
    const el = child(group, "text", n++);
    set(el, "class", "axylo-axis-title");
    set(el, "x", String(Math.round((plot.left + plot.width / 2) * 10) / 10));
    set(el, "y", String(plot.top + plot.height + 27));
    set(el, "text-anchor", "middle");
    if (el.textContent !== x.label) el.textContent = x.label;
  }
  trim(group, n);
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
  let gd = "",
    n = 0;
  for (const t of y.ticks) {
    if (t < yDomain[0] || t > yDomain[1]) continue;
    const py =
      Math.round(
        project(
          t,
          yDomain,
          spec.yDescending ? plot.top : plot.top + plot.height,
          spec.yDescending ? plot.height : -plot.height,
        ) * 10,
      ) / 10;
    gd += `M${plot.left},${py}h${plot.width}`;
    const el = child(yg, "text", n++);
    if (el.hasAttribute("class")) el.removeAttribute("class");
    if (el.hasAttribute("transform")) el.removeAttribute("transform");
    set(el, "x", String(plot.left - 6));
    set(el, "y", String(py + 4));
    set(el, "text-anchor", "end");
    const s = y.format(t);
    if (el.textContent !== s) el.textContent = s;
  }
  if (y.label) {
    const el = child(yg, "text", n++);
    const cy = Math.round((plot.top + plot.height / 2) * 10) / 10;
    set(el, "class", "axylo-axis-title");
    set(el, "x", "12");
    set(el, "y", String(cy));
    set(el, "text-anchor", "middle");
    set(el, "transform", `rotate(-90 12 ${cy})`);
    if (el.textContent !== y.label) el.textContent = y.label;
  }
  trim(yg, n);
  const gp = child(grid, "path", 0);
  set(gp, "d", gd);
  set(gp, "stroke", "currentColor");
  set(gp, "stroke-opacity", "0.15");
  set(gp, "fill", "none");
  renderXTicks(xg, spec);
  for (let i = 0; i < spec.paths.length; i++) {
    const p = child(sg, "path", i);
    set(p, "d", spec.paths[i]!);
    set(p, "fill", "none");
    set(p, "stroke", spec.colors[i]!);
    set(p, "stroke-width", "1.5");
  }
  trim(sg, spec.paths.length);
  trim(svg, 5);
}

/**
 * Nearest point by x (binary search over the drawn order), then nearest series at that x by y. Works on
 * pixel coordinates so the shell can pass pointer positions straight through.
 */
export function createAlignedLookup(
  x: ArrayLike<number>,
  ys: readonly ArrayLike<number>[],
  order: Uint32Array | null,
  n: number,
  xDomain: readonly [number, number],
  yDomain: readonly [number, number],
  plot: Plot,
): LookupIndex {
  const kx = plot.width / (xDomain[1] - xDomain[0]),
    ky = plot.height / (yDomain[1] - yDomain[0]);
  const at = (k: number): number => x[order ? order[k]! : k]!;
  return {
    hit(px: number, py: number): LookupHit | null {
      if (!n) return null;
      const target = xDomain[0] + (px - plot.left) / kx;
      let lo = 0,
        hi = n - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (at(mid) < target) lo = mid + 1;
        else hi = mid;
      }
      if (lo > 0 && target - at(lo - 1) < at(lo) - target) lo--;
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
      return { index: best * n + lo, distance: Math.hypot(dx, dist) };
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

export function lowerBound(length: number, value: number, at: (index: number) => number): number {
  let lo = 0,
    hi = length;
  while (lo < hi) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (at(mid) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Each run keeps both boundaries' extrema in each device column. A shared list of witnesses
 * makes the closing boundary trace the same x positions in reverse order.
 */
export function encodeBandPath(
  x: ArrayLike<number>,
  low: ArrayLike<number>,
  high: ArrayLike<number>,
  order: Uint32Array | null,
  xDomain: Domain,
  yDomain: Domain,
  plot: Plot,
  pixelRatio: number,
  sign?: ArrayLike<number>,
): string {
  let d = "";
  const at = (i: number): number => (order ? order[i]! : i);
  const px = (i: number): number => project(x[i]!, xDomain, plot.left, plot.width);
  const py = (v: number): number => project(v, yDomain, plot.top + plot.height, -plot.height);
  const coord = (i: number, v: number): string => `${px(i)},${py(v)}`;
  const start = Math.max(0, lowerBound(x.length, xDomain[0], (i) => x[at(i)]!) - 1);
  let end = lowerBound(x.length, xDomain[1], (i) => x[at(i)]!);
  if (end < x.length && x[at(end)] === xDomain[1]) end++;
  end = Math.min(x.length, end + 1);
  const dense = end - start > 2 * plot.width * pixelRatio;
  const kept = new Uint32Array(end - start);
  const extrema = new Uint32Array(6);
  let column = NaN,
    used = 0,
    group = false;
  const flush = (): void => {
    if (!group) return;
    extrema.sort();
    for (let i = 0; i < extrema.length; i++) {
      const k = extrema[i]!;
      if (!i || k !== extrema[i - 1]) kept[used++] = k;
    }
    group = false;
  };
  const close = (): void => {
    flush();
    if (!used) return;
    for (let j = 0; j < used; j++) {
      const i = at(kept[j]!);
      d += (j ? "L" : "M") + coord(i, high[i]!);
    }
    for (let j = used - 1; j >= 0; j--) {
      const i = at(kept[j]!);
      d += "L" + coord(i, low[i]!);
    }
    d += "Z";
    used = 0;
  };
  let previousSign = 0;
  for (let k = start; k < end; k++) {
    const i = at(k);
    if (!Number.isFinite(high[i])) {
      close();
      previousSign = 0;
      continue;
    }
    const direction = sign?.[i] ?? 0;
    if (previousSign * direction < 0) close();
    if (direction) previousSign = direction;
    if (!dense) {
      kept[used++] = k;
      continue;
    }
    const c = Math.floor(px(i) * pixelRatio);
    if (!group || c !== column) {
      flush();
      extrema.fill(k);
      column = c;
      group = true;
      continue;
    }
    if (low[i]! < low[at(extrema[1]!)]!) extrema[1] = k;
    if (low[i]! > low[at(extrema[2]!)]!) extrema[2] = k;
    if (high[i]! < high[at(extrema[3]!)]!) extrema[3] = k;
    if (high[i]! > high[at(extrema[4]!)]!) extrema[4] = k;
    extrema[5] = k;
  }
  close();
  return d;
}
