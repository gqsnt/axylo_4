// Lean cartesian engine for vNext charts: pure column scans, linear ticks, envelope decimation and an
// in-place SVG frame. Node-safe; the DOM is only touched through the svg root passed to the frame renderer.
import { report, type Domain } from "./basic-core.js";
import type { AlignedState } from "./aligned-core.js";
import type { LineState } from "./line.js";
import { foregrounds, setAttr, svgNode, updateSvg } from "../shell/runtime.js";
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
    return scanColumn(values, values.length, false, out);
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

export function scanColumn(
  values: ArrayLike<number>,
  n: number,
  blocks = false,
  out: Extent = { min: 0, max: 0, count: 0 },
  x?: ArrayLike<number>,
): Extent {
  // At high density, larger blocks trade inexpensive edge reads for fewer index writes.
  const shift = blockShift(n);
  const small = n >>> shift;
  const index = blocks ? new Int32Array(small + (shift === 8 ? 0 : n >>> 10)) : undefined;
  // `>` also orders Dates, bigints and strings (by spelling), which must not be certified as sorted numbers:
  // they get the same AX103 from xOrder whether or not they happen to arrive in increasing order. A typed
  // column has one element type, so its last value answers for all; any other column is checked as it is read.
  const paired = ArrayBuffer.isView(x) && ArrayBuffer.isView(values) && Number.isFinite(values[0]);
  let min = Infinity,
    max = -Infinity,
    gaps = 0;
  let superMin = Infinity,
    superMax = -Infinity,
    superLow = 0,
    superHigh = 0,
    superGaps = 0;
  let lastX = -Infinity,
    sorted = true;
  const size = index ? 1 << shift : n;
  for (let start = 0; start < n; start += size) {
    const end = Math.min(start + size, n),
      before = gaps;
    let low = start,
      high = start,
      lo = Infinity,
      hi = -Infinity;
    let i = start;
    if (paired) {
      let sum = 0;
      // Overflow is harmless: the sum only decides whether to recheck this block for gaps.
      for (; i + 3 < end; i += 4) {
        const x0 = x[i]!,
          x1 = x[i + 1]!,
          x2 = x[i + 2]!,
          x3 = x[i + 3]!;
        sorted &&= x0 > lastX && x1 > x0 && x2 > x1 && x3 > x2;
        lastX = x3;
        const a = values[i]!,
          b = values[i + 1]!,
          c = values[i + 2]!,
          d = values[i + 3]!;
        sum += a + b + c + d;
        if (a < lo) {
          lo = a;
          low = i;
        }
        if (a > hi) {
          hi = a;
          high = i;
        }
        if (b < lo) {
          lo = b;
          low = i + 1;
        } else if (b > hi) {
          hi = b;
          high = i + 1;
        }
        if (c < lo) {
          lo = c;
          low = i + 2;
        } else if (c > hi) {
          hi = c;
          high = i + 2;
        }
        if (d < lo) {
          lo = d;
          low = i + 3;
        } else if (d > hi) {
          hi = d;
          high = i + 3;
        }
      }
      if (!Number.isFinite(sum)) {
        lo = Infinity;
        hi = -Infinity;
      }
    }
    const checkedX = i;
    if (lo === Infinity) i = start;
    for (; i < end; i++) {
      if (x && i >= checkedX) {
        const xv = x[i]!;
        sorted &&= xv > lastX && Number.isFinite(xv);
        lastX = xv;
      }
      const v = values[i]!;
      if (Number.isFinite(v)) {
        if (v < lo) {
          lo = v;
          low = i;
        }
        if (v > hi) {
          hi = v;
          high = i;
        }
      } else gaps++;
    }
    if (lo < min) min = lo;
    if (hi > max) max = hi;
    if (!index || start + size > n) break;
    index[start >>> shift] = gaps !== before ? -1 : ((low - start) << 10) | (high - start);
    if (shift === 8) continue;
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
        gaps !== superGaps ? -1 : ((superLow & 1023) << 10) | (superHigh & 1023);
      superMin = Infinity;
      superMax = -Infinity;
      superGaps = gaps;
    }
  }
  out.min = min;
  out.max = max;
  out.count = gaps;
  out.blocks = index;
  if (x) out.sorted = sorted && (!n || Number.isFinite(lastX));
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
  let last = -Infinity,
    sorted = true;
  for (let i = 0; i < n; i++) {
    const v = x[i]!;
    if (!Number.isFinite(v)) {
      if (sink)
        report(
          sink,
          { code: "AX103", severity: "error", field: "x", index: i },
          __DEV__ ? `x[${i}] is not a finite number; x positions cannot have gaps.` : "",
        );
      return false;
    }
    if (v <= last) {
      if (!sink) return false;
      sorted = false;
    }
    last = v;
  }
  if (sorted) return null;
  const order = new Uint32Array(n).map((_, i) => i).sort((a, b) => x[a]! - x[b]!);
  for (let i = 1; i < n; i++)
    if (x[order[i]!] === x[order[i - 1]!]) {
      report(
        sink!,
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
  if (!(raw > 0 && raw < Infinity)) return 0;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return raw <= mag
    ? mag
    : raw <= 2 * mag
      ? 2 * mag
      : raw <= 2.5 * mag
        ? 2.5 * mag
        : raw <= 5 * mag
          ? 5 * mag
          : 10 * mag;
}

/** Widens [min, max] outward to whole steps; a zero-width domain grows by one unit around its value. */
export function niceDomain(min: number, max: number, count: number): [number, number] {
  // tickStep is 0 for a zero-width (or unordered) range, so lo and hi come out NaN and fall through to the pad.
  const step = tickStep(min, max, count);
  let lo = Math.floor(min / step) * step,
    hi = Math.ceil(max / step) * step;
  // Dividing a subnormal by the step can underflow to zero; step outward so the data always stays inside.
  if (lo > min) lo -= step;
  if (hi < max) hi += step;
  // Values a few rounding steps apart (0.7 + 0.2 + 0.1 against 1) have a step below the spacing of doubles
  // there, so the lattice cannot move and would leave a datum outside a zero-width domain, which projects
  // every mark to NaN. Such a range is one value for drawing purposes and is padded like one.
  if (lo <= min && hi >= max) return [lo, hi];
  const pad = Math.abs(min) * 0.1 || 1;
  return [min - pad, max + pad];
}

export function linearTicks(min: number, max: number, count: number): number[] {
  const step = tickStep(min, max, count);
  if (!step) return [];
  // Include endpoints rounded just outside the lattice.
  const first = Math.ceil(min / step - 1e-9),
    last = max / step + 1e-9;
  const values: number[] = [];
  // Multiplying an integer index avoids the drift of repeated addition (0.1 + 0.2 ...).
  for (let i = first; i <= last && values.length < 1000; i++)
    values.push(+(i * step).toPrecision(12));
  return values;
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
  // A year or an id often arrives as a number from JSON; the DOM would print it, so the fit must not throw.
  label = String(label);
  if (label.length <= chars) return label;
  const head = chars >> 1;
  return chars > 1
    ? label.slice(0, head) + "…" + label.slice(label.length - chars + head + 1)
    : "…";
}

// A 256-sample block rarely fits a device column when a medium-size line is zoomed.
const blockShift = (n: number) => (n >= 262_144 ? 8 : n >= 65536 ? 4 : 5);

/** Offsets into the borrowed column, four bytes per complete block (256 samples at high density).
 * A negative entry forces the encoder to visit the gaps inside that block. */
export function indexLine(y: ArrayLike<number>, n: number): Int32Array {
  return scanColumn(y, n, true).blocks!;
}

interface LineCache {
  indices?: ReturnType<typeof indexLine>[] | null;
}

const tenths: (string[] | undefined)[] = [];
const lineXs: string[] = [];
const lineX = (t: number) =>
  t >= 0 && t < 16384 ? (lineXs[t] ??= "L" + t / 10 + ",") : "L" + t / 10 + ",";

// These strings are derived entirely from geometry. A removed plot can release them
// even when a sibling remains mounted: the next draw repopulates only what it uses.
export function releaseCoordinates(): void {
  tenths.length = lineXs.length = 0;
}

export function coordinate(v: number): string {
  const t = Math.round(v * 10),
    a = Math.abs(t);
  if (!(a < 16384)) return "" + t / 10;
  const page = (tenths[a >>> 10] ??= new Array<string>(1024));
  const s = (page[a & 1023] ??= "" + a / 10);
  return t < 0 ? "-" + s : s;
}

function lineWindow(
  x: ArrayLike<number> | RegularX,
  order: Uint32Array | null,
  n: number,
  x0: number,
  x1: number,
  { width, left }: Plot,
  dpr = 1,
) {
  const readX = columnAt(x, order);
  const lo = lowerBound(n, x0, readX);
  const hi = lowerBound(n, x1, readX, true, lo);
  const start = lo - Number(lo > 0 && lo < n);
  const end = hi + Number(hi > 0 && hi < n);
  const scale = dpr > 1 && dpr < Infinity ? dpr : 1;
  const kx = width / (x1 - x0);
  const projectedX = (k: number) => left + (readX(k) - x0) * kx;
  // Zero selects the sparse encoder; a bucketed view carries its device columns per CSS pixel.
  return {
    lo,
    hi,
    projectedX,
    start,
    end,
    bucketScale: end - start > 2 * width * scale ? scale : 0,
  };
}

function columnAt(x: ArrayLike<number> | RegularX, order: Uint32Array | null) {
  if (order) return (k: number) => x[order[k]!]!;
  if (!isRegularX(x)) return (k: number) => x[k]!;
  const { start, step } = x;
  return (k: number) => start + k * step;
}

/**
 * When the window exceeds two samples per device pixel, each column keeps the first,
 * min, max and last of each finite run in source order. The clip path trims exterior segments.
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
  snap = false,
): string {
  return encodePath(
    y,
    order,
    n,
    y0,
    y1,
    plot,
    cache,
    series,
    noGaps,
    snap,
    lineWindow(x, order, n, x0, x1, plot, dpr),
  );
}

function encodePath(
  y: ArrayLike<number>,
  order: Uint32Array | null,
  n: number,
  y0: number,
  y1: number,
  plot: Plot,
  cache: LineCache | undefined,
  series: number,
  noGaps: boolean,
  snap: boolean,
  { lo, hi, projectedX, start, end, bucketScale }: ReturnType<typeof lineWindow>,
  paintDots?: boolean,
): string {
  const bottom = plot.top + plot.height;
  const ky = plot.height / (y1 - y0);
  // The factor is Infinity for a span below about 1e-306 and 0 for one across both ends of the double range
  // (-1e308 to 1e308): either writes NaN or Infinity into every y, so those domains take the exact division.
  // 1 / ky is 0 for the infinite factor, and a zero or NaN factor is falsy itself.
  // Decided once: the hot loop then pays no per-vertex check.
  const fast = ky && 1 / ky;
  const pointAt = (rank: number, v: number, prefix?: string) =>
    (prefix ?? lineX(Math.round(projectedX(rank) * 10))) +
    coordinate(fast ? bottom - (v - y0) * ky : project(v, [y0, y1], bottom, -plot.height));
  let d = "";
  const readY = (k: number) => y[order?.[k] ?? k]!;
  noGaps = noGaps && !order;
  const shift = blockShift(n);
  // A vertical command preserves the stroke when consecutive snapped vertices share x.
  const verticals = bucketScale === 1 && n >= 65536;
  let move = true;
  function put(rank: number, v: number, prefix?: string) {
    // A lone sample's round cap belongs at its exact x, even inside a snapped column.
    const dot = move && paintDots && (rank + 1 === end || !Number.isFinite(readY(rank + 1)));
    const point = pointAt(rank, v, dot ? undefined : prefix);
    d += move ? "M" + point.slice(1) + (dot ? point : "") : point;
    move = false;
  }
  if (!bucketScale) {
    for (let k = start; k < end; k++) {
      const v = readY(k);
      if (noGaps || Number.isFinite(v)) put(k, v);
      else move = true;
    }
    return d;
  }
  const column = (rank: number) => Math.floor(projectedX(rank) * bucketScale);
  const size = 1 << shift;
  const mask = size - 1;
  let span = 1024;
  let centerPrefix: string;
  if (order || n < 4096) cache = undefined;
  let blocks = cache?.indices?.[series];
  let first: number, low: number, high: number;
  function flush(last: number) {
    const a = Math.min(low, high),
      b = Math.max(low, high);
    let previous = first - 1;
    let vertical = false;
    for (let rank = first; rank <= last;) {
      const next = rank < a ? a : rank < b ? b : Math.max(last, rank + 1);
      // When a clip neighbor shares a bucket, keep the other end of its segment exact too.
      const center = snap && previous >= lo && next < hi;
      const prefix = center ? (vertical ? "V" : centerPrefix) : undefined;
      vertical = center && verticals && !move;
      put(rank, readY(rank), prefix);
      previous = rank;
      rank = next;
    }
  }
  for (let k = start; k < end;) {
    const col = column(k);
    if (snap) {
      // Fractional DPR needs hundredths to keep the center inside its device pixel.
      centerPrefix =
        bucketScale === 1
          ? lineX(col * 10 + 5)
          : "L" + Math.round((col * 100 + 50) / bucketScale) / 100 + ",";
    }
    // Adjacent device columns often differ by just one sample. Verify both edges with the exact projection.
    let stop = Math.min(end, k + span);
    if (stop < end && column(stop) === col) {
      stop++;
      if (stop < end && column(stop) === col) stop = lowerBound(end, col, column, true, stop + 1);
    } else if (stop > k + 1 && column(stop - 1) !== col) {
      stop--;
      if (column(stop - 1) !== col) stop = lowerBound(stop, col, column, true, k + 1);
    }
    span = stop - k;
    first = low = high = k;
    let min = Infinity,
      max = -Infinity;
    while (k < stop) {
      if (cache && !(k & mask) && k + size <= stop) {
        blocks ??= (cache.indices ??= [])[series] = indexLine(y, n);
        const superBlock =
          shift !== 8 && !(k & 1023) && k + 1024 <= stop ? blocks[(n >>> shift) + (k >>> 10)]! : -1;
        const offsets = superBlock >= 0 ? superBlock : blocks[k >>> shift]!;
        if (offsets >= 0) {
          const a = k + (offsets >>> 10),
            b = k + (offsets & 1023);
          const lo = y[a]!,
            hi = a === b ? lo : y[b]!;
          if (lo < min) {
            min = lo;
            low = a;
          }
          if (hi > max) {
            max = hi;
            high = b;
          }
          k += superBlock >= 0 ? 1024 : size;
          continue;
        }
      }
      const limit = cache ? Math.min(stop, k - (k & mask) + size) : stop;
      for (; k < limit; k++) {
        const v = readY(k);
        if (noGaps || Number.isFinite(v)) {
          if (v < min) {
            min = v;
            low = k;
          }
          if (v > max) {
            max = v;
            high = k;
          }
        } else {
          flush(k - 1);
          first = k + 1;
          min = Infinity;
          max = -Infinity;
          move = true;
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
  readonly dpr?: number;
}

let clipCounter = 0;
function frameChild(
  parent: Element | DocumentFragment,
  tag: keyof SVGElementTagNameMap,
  index: number,
  cls?: string,
): Element {
  const el = parent.children[index];
  if (
    el &&
    (el.localName ?? el.tagName) === tag &&
    (tag !== "g" || el.getAttribute("class") !== "axylo-overlay") &&
    (tag !== "text" || cls || el.getAttribute("class") !== "axylo-axis-title")
  )
    return el;
  const node = svgNode(parent.ownerDocument, tag, cls ? { class: cls } : {});
  parent.insertBefore(node, el ?? null);
  return node;
}

function trimFrame(
  parent: Element,
  keep: number,
  preserveClass?: string,
  preserveAlso?: string,
  top?: Element,
): void {
  let el: Element | undefined;
  while ((el = parent.children[keep])) {
    const cls = el !== top && preserveClass && el.getAttribute("class");
    if (el === top || (cls && (cls === preserveClass || cls === preserveAlso))) keep++;
    else el.remove();
  }
}
const gridInk = { stroke: "var(--axylo-grid, var(--axylo-default-grid, #8884))", fill: "none" };

function gridPath(group: Element, plot: Plot, positions: string[]) {
  let d = "";
  for (const pos of positions) d += `M${plot.left},${pos}h${plot.width}`;
  updateSvg(frameChild(group, "path", 0), { d, ...gridInk });
}

/**
 * Values on both sides of zero read against that rule, so it takes the 3:1 axis ink instead of a
 * grid hairline. Opt-in per entry: the rule is written only where the bundle budget pays for it.
 */
export function zeroGridPath(
  group: Element,
  plot: Plot,
  positions: string[],
  { y, yDomain: [lo] }: FrameSpec,
): void {
  gridPath(group, plot, positions);
  // Rows follow the in-domain ticks, so the zero row's index is the count of negative ones before it.
  const at =
    lo < 0 && y.ticks.includes(0) && positions[y.ticks.filter((t) => t >= lo && t < 0).length];
  if (at)
    updateSvg(frameChild(group, "path", 1), {
      d: `M${plot.left},${at}h${plot.width}`,
      stroke: "var(--axylo-axis, var(--axylo-default-axis, currentColor))",
    });
  trimFrame(group, at ? 2 : 1);
}

function drawGridLines(grid: Element, plot: Plot, positions: string[]) {
  const x1 = plot.left,
    x2 = x1 + plot.width;
  positions.forEach((y, index) =>
    updateSvg(frameChild(grid, "line", index), { x1, x2, y1: y, y2: y }),
  );
  updateSvg(grid, gridInk);
  trimFrame(grid, positions.length);
}

type TickMap = Map<number | "-0", string>;
interface TickBase {
  labels: TickMap;
  format: FrameAxis["format"];
  layout: string;
  origin: number;
  clamped: boolean;
}
export const xLabels = new WeakMap<Element, TickBase>();

// A binary subpixel grid lets a shared translation reproduce a fresh SVG coordinate exactly.
function subpixel(px: number): number {
  return Math.round(px * 65536) / 65536;
}

export const renderXTicks = (
  group: Element,
  { x, xDomain, plot, dpr }: Pick<FrameSpec, "plot" | "x" | "xDomain" | "dpr">,
): void => writeAxis(group, x, xDomain, plot, dpr);

const yFrames = new WeakMap<Element, { key: string; rows: string[] }>();

function yRows(group: Element, spec: FrameSpec): string[] {
  const { y, yDomain, yDescending, plot } = spec;
  // Width can change the fitted gutter. Compare the rendered strings since formatters may close over live state.
  const key = JSON.stringify([plot.left, plot.top, plot.height, yDomain, yDescending, y.label, y.ticks, y.labels]);
  const last = yFrames.get(group);
  if (y.labels && last?.key === key) return last.rows;
  const rows: string[] = [];
  writeAxis(group, y, yDomain, plot, undefined, rows, yDescending);
  yFrames.set(group, { key, rows });
  return rows;
}

function writeAxis(
  group: Element,
  axis: FrameAxis,
  domain: Domain,
  plot: Plot,
  dpr?: number,
  grid?: string[],
  descending?: boolean,
) {
  const base = xLabels.get(group);
  const previous = base?.format === axis.format ? base.labels : undefined;
  const labels: TickMap = new Map(),
    positions: number[] = [],
    texts: string[] = [];
  const [lo, hi] = domain,
    span = hi - lo;
  const { left, top, width, height } = plot;
  const layout = [left, top, width, height, span, dpr, axis.label].join();
  const first = axis.ticks[0]!;
  // An empty tick list compares false, as does a non-finite span.
  const relative =
    !grid &&
    !axis.label &&
    dpr !== undefined &&
    span > 0 &&
    span < Infinity &&
    first >= lo &&
    first <= hi;
  const origin = relative ? subpixel(project(first, domain, left, width)) : 0;
  let complete = relative;
  let clamped = false;
  let same = base?.layout === layout && previous?.size === axis.ticks.length;
  let lastRight = -Infinity;
  for (let i = 0; i < axis.ticks.length; i++) {
    const t = axis.ticks[i]!;
    if (t < lo || t > hi) {
      complete = false;
      continue;
    }
    const key = Object.is(t, -0) ? "-0" : t;
    const cached = previous?.get(key);
    let label = axis.labels?.[i] ?? cached ?? labels.get(key) ?? axis.format(t);
    let p: number;
    if (grid) {
      p = project(t, domain, descending ? top : top + height, descending ? height : -height);
      grid.push(coordinate(p));
      label = fitTick(label, left - (axis.label ? 26 : 12));
    } else {
      if (!axis.labels) labels.set(key, label);
      if (cached !== label) same = false;
      const right = left + width + 10;
      label = fitTick(label, right);
      const half = label.length * 3.5;
      const projected = relative
        ? origin + subpixel(((t - first) / span) * width)
        : project(t, domain, left, width);
      p = Math.min(projected, right - half);
      if (p - half < lastRight) {
        complete = false;
        continue;
      }
      clamped ||= p < projected;
      if (p < half) {
        // A first label pinned to the left gutter cannot slide with the group.
        p = half;
        complete = false;
      }
      lastRight = p + half + 6;
    }
    positions.push(p);
    texts.push(label);
  }

  // With no culls the map identifies the same strictly ordered set. Keep pixel-aligned
  // labels in absolute SVG coordinates for consumers that read the individual ticks.
  const dx = same && complete && !clamped ? origin - base!.origin : 0;
  const slide = dx !== 0 && !positions.every(Number.isInteger);
  if (!grid) setAttr(group, "transform", slide ? `translate(${dx},0)` : null);
  if (slide) {
    if (base!.clamped) {
      // The clamp ends at the right gutter, so no later tick could have survived culling.
      const last = positions.length - 1;
      setAttr(group.children[last]!, "x", positions[last]! - dx);
      base!.clamped = false;
    }
    return;
  }
  const text = (i: number, x: number | string, y: number | string, label: string, cls?: string) =>
    updateSvg(
      frameChild(group, "text", i, cls),
      { x, y, "text-anchor": cls || !grid ? "middle" : "end" },
      label,
    );
  positions.forEach((p, i) =>
    text(
      i,
      grid ? left - 6 : relative ? p : coordinate(p),
      grid ? coordinate(p + 4) : top + height + 16,
      texts[i]!,
    ),
  );
  if (!grid)
    xLabels.set(group, {
      labels,
      format: axis.format,
      layout: complete && (!clamped || base?.layout === layout) ? layout : "",
      origin,
      clamped,
    });
  const n = positions.length,
    cls = "axylo-axis-title";
  trimFrame(group, n, axis.label && cls);
  if (axis.label) {
    const pos = coordinate(grid ? top + height / 2 : left + width / 2);
    const title = text(n, grid ? 12 : pos, grid ? pos : top + height + 25, axis.label, cls);
    if (grid) setAttr(title, "transform", `rotate(-90 12 ${pos})`);
  }
}

export function renderLinePaths(
  state: LineState,
  group: Element,
  plot: Plot,
  sizeOnly?: boolean,
): void {
  if (groupedGrids.get(group.parentNode as Element)?.(group, plot, state, sizeOnly)) return;
  const { x, ys, order, n, xDomain, yDomain, gaps, options, colors, dpr } = state;
  const view = lineWindow(x, order, n, ...xDomain, plot, dpr);
  const visible = view.hi - view.lo;
  const dense = visible > plot.width;
  const noGaps = !gaps;
  const scale = view.bucketScale;
  const denseLine = scale > 0 && visible >= 2000;
  const cache = state.indices !== null && (state.spec || state.indices) ? state : undefined;
  setAttr(group, "stroke-linecap", dense && noGaps ? "butt" : "round");
  // child inserts canonical paths ahead of any chunk groups; trim then removes those groups.
  for (let i = 0; i < ys.length; i++) {
    const y = ys[i]!;
    let count = visible;
    // The total gap count supplies a lower bound for each series.
    if (dense && visible - gaps <= plot.width) {
      count = 0;
      for (let k = view.lo; k < view.hi && count <= plot.width; k++)
        if (Number.isFinite(y[order?.[k] ?? k])) count++;
    }
    const dash = options.data.series[i]!.dash;
    const hairline = denseLine && !dash;
    // Every DPR snaps hairlines to column centers; fractional DPRs also round the stroke down.
    const d = encodePath(y, order, n, ...yDomain, plot, cache, i, noGaps, hairline, view, true);
    updateSvg(frameChild(group, "path", i, "axylo-line"), {
      "data-series": i,
      "data-axylo-dense": denseLine ? "" : null,
      d,
      fill: "none",
      stroke: colors[i]!,
      "stroke-dasharray": dash || null,
      "stroke-width": hairline ? (scale < 2 ? Math.floor(100 / scale) / 100 : 1) : 2,
      "stroke-linejoin": count > plot.width ? "bevel" : "round",
    });
  }
  trimFrame(group, ys.length);
}

function nextClipId() {
  return `axylo-clip-${++clipCounter}`;
}

type ResizeMarks = (
  group: Element,
  plot: Plot | null,
  revision: object,
  sizeOnly?: boolean,
) => boolean;

export const groupedGrids = new WeakMap<Element, ResizeMarks | undefined>();

// The stock feature stack owns its whole SVG. Custom features can still address individual rules.
export function groupGridRules(svg: Element, resizeMarks?: ResizeMarks): void {
  groupedGrids.set(svg, resizeMarks);
}

/** Bar and area expose individual grid lines until their rules are grouped. */
export function renderGridFrame(svg: SVGSVGElement, spec: FrameSpec): Element {
  if (groupedGrids.has(svg)) return renderLineFrame(svg, spec);
  return renderLineFrame(svg, spec, drawGridLines, (clip) => {
    let id = clip.getAttribute("id");
    if (!id) clip.setAttribute("id", (id = nextClipId()));
    return id;
  });
}

/** The clip, grid, axes and marks keep fixed slots across redraws; the overlay stays above them. */
export function renderLineFrame(
  svg: SVGSVGElement,
  spec: FrameSpec,
  drawGrid: (group: Element, plot: Plot, positions: string[], spec: FrameSpec) => void = gridPath,
  clipId = (clip: Element) => (clip.id ||= nextClipId()),
  ownsTail = false,
): Element {
  const { plot } = spec;
  // Build chrome off the live tree; its completed slots can enter in one operation.
  const frame =
    (svg.isConnected && !svg.children.length && svg.ownerDocument.createDocumentFragment?.()) ||
    svg;
  const clip = frameChild(frameChild(frame, "defs", 0), "clipPath", 0);
  const id = clipId(clip);
  updateSvg(frameChild(clip, "rect", 0), {
    x: plot.left,
    y: plot.top,
    width: plot.width,
    height: plot.height,
  });
  const grid = frameChild(frame, "g", 1, "axylo-grid");
  const xg = frameChild(frame, "g", 2, "axylo-axis axylo-x");
  const yg = frameChild(frame, "g", 3, "axylo-axis axylo-y");
  const sg = frameChild(frame, "g", 4, "axylo-series");
  setAttr(sg, "clip-path", `url(#${id})`);
  drawGrid(grid, plot, yRows(yg, spec), spec);
  renderXTicks(xg, spec);
  if (frame !== svg) svg.append(frame);
  else if (!ownsTail) trimFrame(svg, 5, "axylo-overlay", "axylo-volume", foregrounds.get(svg));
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
  const at = columnAt(x, order);
  const lo = lowerBound(n - 1, target, at);
  return lo - Number(lo > 0 && target - at(lo - 1) < at(lo) - target);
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
      const target = xDomain[0] + (px - plot.left) / kx;
      const lo = nearestX(x, order, n, target);
      const i = order ? order[lo]! : lo;
      let best = -1,
        dist = Infinity;
      // A gap projects to NaN or Infinity, which is never nearer than the best so far; so does the missing
      // value of an empty chart, which therefore ends at the same null as a row of gaps.
      ys.forEach((y, s) => {
        const dy = Math.abs(plot.top + plot.height - (y[i]! - yDomain[0]) * ky - py);
        if (dy < dist) {
          dist = dy;
          best = s;
        }
      });
      if (best < 0) return null;
      const dx = (xAt(x, i) - target) * kx;
      // Index encodes series-major position, matching the driver's readPoint numbering.
      return { index: best * n + lo, distance: Math.hypot(dx, mode === "x" ? 0 : dist) };
    },
  };
}

export { validDomain, type Domain } from "./basic-core.js";

/** Normalizing before subtraction keeps spans crossing both ends of the double range usable. */
export function unit(value: number, domain: Domain): number {
  // Adding negative zero preserves the sign of a zero-valued normalized result.
  return project(value, domain, -0, 1);
}

export function project(value: number, domain: Domain, start: number, size: number): number {
  const [lo, hi] = domain;
  const span = hi - lo;
  return (
    start +
    (Number.isFinite(span) ? (value - lo) / span : (value / 2 - lo / 2) / (hi / 2 - lo / 2)) * size
  );
}

/** Resolves a numeric x key to the nearest drawn rank within [first, last], or -1 if out of domain. */
export function resolveNumericX(
  x: ArrayLike<number> | RegularX,
  order: Uint32Array | null,
  n: number,
  key: SyncKey,
): number {
  if (typeof key !== "number" || !Number.isFinite(key) || !n) return -1;
  const at = columnAt(x, order);
  return key < at(0) || key > at(n - 1) ? -1 : nearestX(x, order, n, key);
}

export function domainOf(min: number, max: number, nice = true): Domain {
  if (min > max) return [0, 1];
  const limit = Number.MAX_VALUE;
  if (min === max) {
    // Nonzero, so at least Number.MIN_VALUE: a product that underflows to 0 is the one that takes the 1.
    const pad = Math.abs(min) * 0.05 || 1;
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
    header: s.categories?.[i] ?? s.formatX(xAt(s.x, i)),
    rows: s.ys.map((col, k) => ({
      index: rank * c + k,
      seriesIndex: k,
      color: s.colors[k]!,
      name: s.names[k]!,
      value: numberText(col[i]!),
    })),
  };
}
