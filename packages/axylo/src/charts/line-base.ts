// Experimental feature-free line mount. It deliberately has no plugin or shell registry dependency.
import type { LineOptions, LinePoint } from "./line.js";
import type {
  Diagnostic,
  DiagnosticSink,
  KeyboardReading,
  MountOptions,
  ShellChartBase,
  ShellEvent,
} from "../shell/contracts.js";
import {
  SVG_NS,
  attachDetachSentinel,
  hiddenClass,
  htmlEl,
  pageLocale,
  rejectionDetail,
  setAttr,
  trimChildren,
  updateSvg,
} from "../shell/dom.js";

import { clampPage, openTable, TABLE_PAGE_SIZE, type OpenTable } from "../shell/table.js";
import { report } from "./basic-core.js";
import { linearTicks, lowerBound, fitTick, niceDomain, type Domain } from "./cartesian-core.js";
import type { RegularX } from "../features/regular-x.js";

const finite = (value: number) => Number.isFinite(value);
type BaseOptions = Pick<MountOptions<LineOptions>, "size" | "focusable" | "sink">;
type BaseChart = ShellChartBase<LineOptions, LinePoint>;

const formats = new Map<string, (value: number) => string>();

function numberFormat(locale: string) {
  let format = formats.get(locale);
  if (!format) {
    const english = /^en(-us)?$/i.test(locale);
    let intl: ((value: number) => string) | undefined;
    format = (value) => {
      if (!english || String(value).includes("e")) {
        return (intl ??= new Intl.NumberFormat(locale, { maximumSignificantDigits: 6 }).format)(
          value,
        );
      }
      if (Object.is(value, -0)) return "-0";
      // Match the decimal tie rule of Intl without paying for ICU on English charts.
      const rounded = +value.toExponential().replace(/(\.\d{5})5e/, "$16e");
      return String(+rounded.toPrecision(6))
        .replace("1e+21", "1000000000000000000000")
        .replace(/(?<=^-?\d+)(?=(\d{3})+\b)/g, ",");
    };
    if (formats.size === 64) formats.delete(formats.keys().next().value!);
    formats.set(locale, format);
  }
  return format;
}
function padded(x: number): Domain {
  const pad = x - 1 < x + 1 ? 1 : Math.abs(x) / 10;
  return [Math.max(-Number.MAX_VALUE, x - pad), Math.min(Number.MAX_VALUE, x + pad)];
}

function placeByRank(x: ArrayLike<number>, order: Uint32Array, low: number, high: number): boolean {
  const n = order.length;
  const scale = (n - 1) / (high - low);
  if (!(scale > 0 && scale < Infinity)) return false;
  // Rounded ranks are monotone. If n samples occupy n distinct bins, the bins give
  // the exact sorted order even when inputs lie between bin centres.
  const rank = (v: number) => Math.round((v - low) * scale);
  if (rank(high) !== n - 1) return false;
  // Zero marks an empty bin, so reserve the first row's bin without writing it.
  const first = rank(x[0]!);
  for (let i = 1; i < n; i++) {
    const r = rank(x[i]!);
    if (r === first || order[r]) return false;
    order[r] = i;
  }
  return true;
}

function radixRanks(x: Float64Array, order: Uint32Array): Uint32Array | undefined {
  // The least significant halfword comes first only on little-endian hosts.
  if (!new Uint8Array(Uint16Array.of(1).buffer)[0]) return;
  const n = order.length,
    words = new Uint16Array(x.buffer, x.byteOffset, 4 * n),
    bins = new Uint32Array(1 << 16);
  let ranks: Uint32Array | undefined, scratch: Uint32Array | undefined;
  for (let digit = 0; digit < 4; digit++) {
    const signBit = digit === 3 ? 0x8000 : 0;
    const key = (i: number) => {
      const at = i * 4,
        head = words[at + 3]!;
      // Both zeros need the same key so the duplicate diagnostic uses source order.
      if (head === 0x8000 && x[i] === 0) return signBit;
      // Flip the sign bit for positives and complement every bit for negatives.
      return words[at + digit]! ^ ((-(head >>> 15) | signBit) & 0xffff);
    };
    bins.fill(0);
    for (let i = 0; i < n; i++) bins[key(i)]!++;
    if (bins[key(0)] === n) continue;
    let end = 0;
    for (let b = 0; b < bins.length; b++) {
      const count = bins[b]!;
      bins[b] = end;
      end += count;
    }
    // A single active digit can scatter straight into the result.
    const next = ranks === order ? (scratch ??= new Uint32Array(n)) : order;
    for (let i = 0; i < n; i++) {
      const row = ranks?.[i] ?? i;
      next[bins[key(row)]!++] = row;
    }
    ranks = next;
  }
  return ranks;
}

function invalidX(sink: DiagnosticSink, index: number): false {
  report(
    sink,
    { code: "AX103", severity: "error", field: "x", index },
    __DEV__ ? `x[${index}] is not a finite number; x positions cannot have gaps.` : "",
  );
  return false;
}

const REVERSED = -1;

function sortedRanks(
  x: ArrayLike<number>,
  sink: DiagnosticSink,
): Uint32Array | typeof REVERSED | null | false {
  let previous = -Infinity;
  const n = x.length;
  for (let i = 0; i < n; i++) {
    const value = x[i]!;
    if (!finite(value)) return invalidX(sink, i);
    if (value <= previous)
      return shuffledRanks(x, n, i + 1, Math.min(x[0]!, value), previous, sink);
    previous = value;
  }
  return null;
}

function shuffledRanks(
  x: ArrayLike<number>,
  n: number,
  start: number,
  low: number,
  high: number,
  sink: DiagnosticSink,
): Uint32Array | typeof REVERSED | false {
  // The increasing prefix already supplied both extrema. Finish validating
  // before making any order so a non-finite row retains diagnostic precedence.
  let descending = start === 2 && low < high;
  for (let i = start; i < n; i++) {
    const value = x[i]!;
    if (!finite(value)) return invalidX(sink, i);
    if (value < low) low = value;
    else {
      descending = false;
      if (value > high) high = value;
    }
  }
  // Reverse-chronological columns need only an arithmetic rank mapping.
  if (descending) return REVERSED;
  let order: Uint32Array = new Uint32Array(n);
  if (n >= 4096 && placeByRank(x, order, low, high)) return order;
  // The histogram has a fixed cost, so small columns still use the native sort.
  const radix = n >= 32768 && x instanceof Float64Array && radixRanks(x, order);
  if (radix) order = radix;
  else {
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((a, b) => x[a]! - x[b]!);
  }
  let previous = x[order[0]!]!;
  for (let i = 1; i < n; i++) {
    const rank = order[i]!,
      value = x[rank]!;
    if (value === previous) {
      report(
        sink,
        { code: "AX108", severity: "error", field: "x", index: rank },
        __DEV__ ? `x holds the value ${value} twice; a line cannot pass through both.` : "",
      );
      return false;
    }
    previous = value;
  }
  return order;
}

function prepare(options: LineOptions, sink: DiagnosticSink, locale: string) {
  const { x, series } = options.data;
  const n = x.length;
  let invalid = false;
  for (const field of ["xDomain", "yDomain"] as const) {
    const domain = options[field];
    if (domain && !(finite(domain[0]) && finite(domain[1]) && domain[1] > domain[0])) {
      report(
        sink,
        { code: "AX199", severity: "error", field },
        __DEV__ ? "Expected an increasing finite domain." : "",
      );
      invalid = true;
    }
  }
  for (const [i, s] of series.entries()) {
    if (s.values.length !== n) {
      report(
        sink,
        { code: "AX100", severity: "error", field: `series[${i}].values`, count: s.values.length },
        __DEV__ ? "Series and x lengths differ." : "",
      );
      invalid = true;
    }
  }
  if (invalid) return null;
  const { start, step } = x as RegularX;
  const regular =
    typeof x === "object" &&
    finite(start) &&
    finite(step) &&
    step > 0 &&
    Number.isInteger(n) &&
    n >= 0 &&
    (!n || finite(start + (n - 1) * step));
  const order = regular ? null : sortedRanks(x, sink);
  if (order === false) return null;
  const index =
    order === REVERSED
      ? (rank: number) => n - 1 - rank
      : order
        ? (rank: number) => order[rank]!
        : (rank: number) => rank;
  const xValue = regular
    ? (rank: number) => start + rank * step
    : (rank: number) => x[index(rank)]!;

  let min = Infinity,
    max = -Infinity,
    gaps = 0;
  for (const { values } of series) {
    for (let i = 0; i < n; i++) {
      const v = values[i]!;
      if (!finite(v)) gaps++;
      else {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
  }
  if (gaps) {
    report(
      sink,
      { code: "AX103", severity: "warning", field: "series", count: gaps },
      __DEV__ ? "Non-finite values are drawn as gaps." : "",
    );
    if (options.strict) return null;
  }
  const xDomain: Domain =
    options.xDomain ?? (n > 1 ? [xValue(0), xValue(n - 1)] : n ? padded(xValue(0)) : [-1, 1]);
  const [lo, hi] = min <= max ? niceDomain(min, max, 5) : [0, 1];
  const yDomain: Domain = options.yDomain ?? [finite(lo) ? lo : min, finite(hi) ? hi : max];
  const names = series.map((s, i) => s.name ?? `Series ${i + 1}`);
  const formatNumber = numberFormat(locale);
  const formatter = (axis: "x" | "y") => {
    const name = `${axis}Format` as const;
    const custom = options[name];
    const fn = custom ?? options[`${axis}Axis`]?.format;
    let warned = false;
    return (v: number) => {
      if (!finite(v)) return "No data";
      if (fn) {
        try {
          return String(fn(v));
        } catch {
          if (!warned) {
            warned = true;
            report(
              sink,
              { code: "AX160", severity: "warning", field: custom ? name : `${axis}Axis.format` },
              __DEV__ ? "Formatter failed. Using the default number format." : "",
            );
          }
        }
      }
      return formatNumber(v);
    };
  };
  const formatX = formatter("x"),
    formatY = formatter("y");
  const point = (at: number): LinePoint | null => {
    if (!Number.isInteger(at) || at < 0 || at >= n * names.length) return null;
    const seriesIndex = Math.floor(at / n),
      rank = at % n,
      pointIndex = index(rank);
    return {
      seriesIndex,
      seriesName: names[seriesIndex]!,
      pointIndex,
      x: xValue(rank),
      y: series[seriesIndex]!.values[pointIndex]!,
    };
  };
  const read = (at: number): KeyboardReading<LinePoint> | null => {
    const p = point(at);
    return p && { index: at, point: p, text: `${p.seriesName}, ${formatX(p.x)}: ${formatY(p.y)}` };
  };
  const page = (requested: number) => {
    const page = clampPage(requested, n, TABLE_PAGE_SIZE);
    const first = page * TABLE_PAGE_SIZE;
    const rows = Array.from({ length: Math.min(TABLE_PAGE_SIZE, n - first) }, (_, i) => {
      const rank = first + i,
        row = index(rank);
      return [formatX(xValue(rank)), ...series.map((s) => formatY(s.values[row]!))];
    });
    return { page, pageSize: TABLE_PAGE_SIZE, columns: ["X", ...names], rows, total: n };
  };
  const name = () => options.label?.trim() || "line";
  const summary = () => {
    const format = numberFormat("en");
    const range = ([a, b]: Domain) => `${format(a)} to ${format(b)}`;
    return `${options.label ?? "Line chart"}: ${names.length} series, ${n} points each, x from ${range(xDomain)}, y from ${range(yDomain)}.`;
  };
  const draw = renderer(options, n, xDomain, yDomain, index, xValue, formatX, formatY, sink);
  return { n, seriesCount: names.length, point, read, page, name, summary, draw };
}

function projector([lo, hi]: Domain, start: number, size: number) {
  // Halving before subtraction handles a span across both ends of the double range.
  const scale = finite(hi - lo) ? 1 : 0.5;
  lo *= scale;
  const span = hi * scale - lo;
  return (value: number) => start + ((value * scale - lo) / span) * size;
}
type Projector = ReturnType<typeof projector>;

// A bin holds four source ranks. A gap flushes the bin even if the next run is in the same pixel.
function pathFor(
  coordX: Projector,
  coordY: Projector,
  y: (rank: number) => number,
  bucketScale: number,
  start: number,
  end: number,
) {
  let min = 0,
    max = 0;
  let path = "",
    command = "M";
  let column = 0,
    first = -1,
    low = 0,
    high = 0,
    last = 0;
  const emit = (rank: number) => {
    const value = coordX(rank);
    let px = Math.round(value * 10) / 10;
    // Rounding near a device-column boundary must not move its extrema into the next bin.
    if (bucketScale && Math.floor(px * bucketScale) !== column) px = value;
    path += command + px + "," + Math.round(coordY(y(rank)) * 10) / 10;
    command = "L";
  };
  // The final synthetic gap flushes the last run without reading past the visible window.
  for (let k = start; k <= end; k++) {
    const v = k < end ? y(k) : NaN;
    const valid = finite(v);
    const col = valid && bucketScale ? Math.floor(coordX(k) * bucketScale) : k;
    // Keep boundary segments exact even when the off-screen neighbor shares a device pixel.
    if (!valid || col !== column || (bucketScale && (k === start + 1 || k === end - 1))) {
      if (first >= 0) {
        const isolated = !valid && command === "M" && first === last;
        emit(first);
        const a = Math.min(low, high),
          b = Math.max(low, high);
        if (a > first && a < last) emit(a);
        if (b > a && b < last) emit(b);
        if (last > first) emit(last);
        if (isolated) path += "h0";
        first = -1;
      }
      if (!valid) {
        command = "M";
        continue;
      }
    }
    if (first < 0) {
      first = low = high = k;
      min = max = v;
      column = col;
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
    last = k;
  }
  return path;
}

let nextId = 0;
let hinted = false;
const noop = () => {};

function child(
  parent: Element,
  tag: string,
  i: number,
  attrs?: Record<string, string | number | null>,
  text?: string,
) {
  const node =
    parent.children[i] ?? parent.appendChild(parent.ownerDocument.createElementNS(SVG_NS, tag));
  updateSvg(node, attrs, text);
  return node;
}

const ink = (token: string, hex: string) =>
  `var(--axylo-${token}, var(--axylo-default-${token}, #${hex}))`;
const palette = ["1f77b4", "d62728", "2ca02c", "9467bd", "b65308", "087e8b", "a15186", "56602d"];
const paintOf = (index: number) => {
  const slot = index % palette.length;
  return ink(`series-${slot + 1}`, palette[slot]!);
};

function renderer(
  options: LineOptions,
  n: number,
  xDomain: Domain,
  yDomain: Domain,
  index: (rank: number) => number,
  xValue: (rank: number) => number,
  formatX: (value: number) => string,
  formatY: (value: number) => string,
  sink: DiagnosticSink,
) {
  return (svg: SVGSVGElement, width: number, height: number, dpr: number) => {
    const top = 12,
      plotHeight = height - 40,
      initialWidth = width - 60;
    if (!(initialWidth > 1 && plotHeight > 1 && finite(width + height))) {
      svg.replaceChildren();
      return null;
    }
    const { xAxis, yAxis } = options;
    const yTicks = linearTicks(...yDomain, Math.max(2, Math.floor(plotHeight / 40)));
    let chars = 0;
    const yLabels = yTicks.map((tick) => {
      const label = formatY(tick);
      chars = Math.max(chars, label.length);
      return label;
    });
    const left = Math.max(48, Math.min(width * 0.35, chars * 7 + (yAxis?.label ? 26 : 12)));
    const plotWidth = initialWidth - (left - 48);
    const count = Math.max(2, Math.floor(plotWidth / 80));
    let ticks;
    try {
      ticks = xAxis?.ticks?.(...xDomain, count);
    } catch {
      report(
        sink,
        { code: "AX199", severity: "warning", field: "xAxis.ticks" },
        __DEV__ ? "Tick callback failed. Using linear ticks." : "",
      );
    }
    setAttr(svg, "viewBox", `0 0 ${width} ${height}`);
    const xTicks = ticks ?? linearTicks(...xDomain, count);
    const bottom = top + plotHeight;
    const toX = projector(xDomain, left, plotWidth),
      toY = projector(yDomain, bottom, -plotHeight);
    const defs = child(svg, "defs", 0),
      clip = child(defs, "clipPath", 0);
    const id = (clip.id ||= `axylo-base-clip-${++nextId}`);
    child(clip, "rect", 0, { x: left, y: top, width: plotWidth, height: plotHeight });
    const grid = child(svg, "g", 1, { class: "axylo-grid" });
    let gridPath = "",
      zero = 0;
    for (const vertical of [false, true]) {
      const group = child(svg, "g", vertical ? 3 : 2, {
        class: vertical ? "axylo-axis axylo-y" : "axylo-axis axylo-x",
      });
      const ticks = vertical ? yTicks : xTicks;
      const domain = vertical ? yDomain : xDomain;
      const project = vertical ? toY : toX;
      const title = (vertical ? yAxis : xAxis)?.label;
      const available = vertical ? left - (title ? 26 : 12) : left + plotWidth + 10;
      let count = 0,
        right = -Infinity;
      for (let i = 0; i <= ticks.length; i++) {
        const isTitle = i === ticks.length;
        let x: number, y: number, label: string;
        if (isTitle) {
          if (!title) break;
          label = title;
          x = vertical ? 12 : left + plotWidth / 2;
          y = vertical ? top + plotHeight / 2 : bottom + 25;
        } else {
          const t = ticks[i]!;
          // Callback ticks may be BigInt or NaN; only finite numbers can be projected.
          if (!(finite(t) && t >= domain[0] && t <= domain[1])) continue;
          label = fitTick(vertical ? yLabels[i]! : formatX(t), available);
          let pos = project(t);
          if (vertical) {
            gridPath += `M${left},${pos}h${plotWidth}`;
            // Values on both sides of zero read against that rule, so it takes the axis ink.
            if (!t && domain[0] < 0) zero = pos;
          } else {
            const half = label.length * 3.5;
            pos = Math.max(half, Math.min(pos, available - half));
            if (pos - half < right) continue;
            right = pos + half + 6;
          }
          x = vertical ? left - 6 : pos;
          y = vertical ? pos + 4 : bottom + 16;
        }
        child(
          group,
          "text",
          count++,
          {
            x,
            y,
            "text-anchor": vertical && !isTitle ? "end" : "middle",
            class: isTitle ? "axylo-axis-title" : null,
            transform: vertical && isTitle ? `rotate(-90 12 ${y})` : null,
          },
          label,
        );
      }
      trimChildren(group, count);
    }
    child(grid, "path", 0, {
      d: gridPath,
      stroke: ink("grid", "8884"),
      fill: "none",
    });
    if (zero)
      child(grid, "line", 1, {
        x1: left,
        x2: left + plotWidth,
        y1: zero,
        y2: zero,
        stroke: ink("axis", "5f6470"),
      });
    trimChildren(grid, zero ? 2 : 1);
    const marks = child(svg, "g", 4, {
      class: "axylo-series",
      "clip-path": `url(#${id})`,
      "stroke-linecap": "round",
    });
    const lo = lowerBound(n, xDomain[0], xValue),
      hi = lowerBound(n, xDomain[1], xValue, true, lo);
    const start = lo > 0 && lo < n ? lo - 1 : lo,
      end = hi > 0 && hi < n ? hi + 1 : hi;
    const bucketScale = end - start > 2 * plotWidth * dpr ? dpr : 0;
    const dense = bucketScale > 0 && hi - lo >= 2000;
    const coordX = (rank: number) => toX(xValue(rank));
    options.data.series.forEach((s, i) => {
      child(marks, "path", i, {
        class: "axylo-line",
        "data-series": i,
        fill: "none",
        d: pathFor(coordX, toY, (rank) => s.values[index(rank)]!, bucketScale, start, end),
        stroke: s.color ?? paintOf(i),
        "stroke-width": dense && !s.dash ? (dpr < 2 ? Math.floor(100 / dpr) / 100 : 1) : 2,
        "stroke-dasharray": s.dash || null,
        "stroke-linejoin": dense ? "bevel" : "round",
        "data-axylo-dense": dense ? "" : null,
      });
    });
    trimChildren(marks, options.data.series.length);
    return { x: toX, y: toY };
  };
}

export function line(element: HTMLElement, options: LineOptions, extra?: BaseOptions): BaseChart {
  let doc = element.ownerDocument;
  let upstream = extra?.sink;
  const listeners: Partial<Record<ShellEvent, Set<(value: unknown) => void>>> = Object.create(null);
  const emit = (event: ShellEvent, value: unknown) => {
    for (const fn of [...(listeners[event] ?? [])]) fn(value);
  };
  const diagnostics: Diagnostic[] = [];
  const sink: DiagnosticSink = {
    report(d) {
      if (diagnostics.length === 128) diagnostics.shift();
      diagnostics.push(d);
      upstream?.report(d);
      emit("diagnostic", d);
    },
  };
  // Reject unsupported adapters before taking ownership of the host.
  for (const field of ["features", "theme"] as const) {
    if ((extra as MountOptions<LineOptions, readonly unknown[]> | undefined)?.[field]) {
      sink.report({ code: "AX199", severity: "error", field });
      throw new Error(`axylo/line-base: unsupported ${field}`);
    }
  }
  const create = (o: LineOptions) => prepare(o, sink, pageLocale(doc));
  let model = create(options);
  if (!model)
    throw new Error(
      "axylo/shell: options rejected" + (__DEV__ ? rejectionDetail(diagnostics) : ""),
    );
  const focusable = extra?.focusable !== false;
  let figure = htmlEl(doc, "figure", "axylo axylo-figure"),
    stage = htmlEl(doc, "div", "axylo-stage");
  let summary = htmlEl(doc, "p", hiddenClass),
    live = htmlEl(doc, "div", hiddenClass);
  let svg = doc.createElementNS(SVG_NS, "svg");
  summary.id = `axylo-base-summary-${++nextId}`;
  updateSvg(figure, { role: "figure", "aria-describedby": summary.id });
  updateSvg(live, { "aria-live": "polite", "aria-atomic": "true" });
  updateSvg(svg, { class: "axylo-svg", role: focusable ? "application" : "img" });
  if (focusable) updateSvg(svg, { tabindex: 0, "aria-roledescription": "chart" });
  stage.append(svg);
  figure.append(summary, stage, live);
  let cancelPaint: (() => void) | undefined;
  let observer: ResizeObserver | undefined;
  let stopDetach: (() => void) | undefined;
  let fixedWidth = extra?.size?.width,
    fixedHeight = extra?.size?.height;
  const connected = element.isConnected;
  let width: number | undefined,
    height: number,
    plot: ReturnType<ReturnType<typeof renderer>> = null;
  let ring: SVGElement | null = null,
    table: OpenTable | null = null;
  let focusIndex = -1,
    painted = false,
    pendingData = true;
  let lastReading: KeyboardReading<LinePoint> | null = null;
  let resolve!: () => void, reject!: (e: unknown) => void;
  const ready = new Promise<void>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  ready.catch(noop);

  const focusRing = () => {
    const p = plot && model?.point(focusIndex);
    if (!p || !finite(p.y)) {
      ring?.remove();
      return;
    }
    if (!ring) {
      ring = doc.createElementNS(SVG_NS, "circle");
      updateSvg(ring, {
        r: 5,
        "pointer-events": "none",
        "data-axylo-transient": 1,
        fill: "none",
        "stroke-width": 2,
        stroke: ink("focus", "1f5fcc"),
      });
    }
    if (!ring.parentNode) svg.append(ring);
    updateSvg(ring, {
      cx: plot!.x(p.x),
      cy: plot!.y(p.y),
    });
  };
  function showTable(page = 0) {
    if (!model) return;
    const m = model;
    const data = m.page(page);
    if (model === m)
      table = openTable(stage, "line data", data, showTable, chart.closeTable, table);
  }
  function paint() {
    cancelPaint = undefined;
    if (!model) return;
    if (width === undefined) {
      const w = fixed() ? 0 : stage.clientWidth;
      const h = w && stage.clientHeight;
      width = fixedWidth ?? (h ? w : element.clientWidth);
      height = fixedHeight ?? (h || element.clientHeight);
    }
    if (connected && !element.isConnected) {
      chart.destroy();
      return;
    }
    if (
      __DEV__ &&
      !painted &&
      !hinted &&
      !doc.defaultView
        ?.getComputedStyle?.(doc.documentElement)
        .getPropertyValue("--axylo-stylesheet")
        .trim()
    ) {
      hinted = true;
      sink.report({ code: "AX199", severity: "hint", message: "Import 'axylo/base.css'." });
      if (!model) return;
    }
    const m = model,
      refresh = pendingData;
    pendingData = false;
    plot = m.draw(svg, width, height, Math.max(1, doc.defaultView?.devicePixelRatio || 1));
    if (!model) return;
    focusRing();
    if (refresh) {
      const name = model.name();
      for (const node of [figure, svg]) setAttr(node, "aria-label", name);
      summary.textContent = m.summary();
      if (table) showTable(table.page);
    }
    if (!painted) {
      for (const child of [...element.children])
        if (child.hasAttribute("data-axylo-ssr")) child.remove();
      element.append(figure);
    }
    emit("render", null);
    if (model && !painted) {
      painted = true;
      resolve();
    }
  }
  const schedule = () => {
    if (cancelPaint) return;
    if (painted) {
      const view = doc.defaultView;
      if (view?.requestAnimationFrame) {
        const id = view.requestAnimationFrame(paint);
        cancelPaint = () => view.cancelAnimationFrame?.(id);
      } else {
        const timer = setTimeout(paint, 16);
        cancelPaint = () => clearTimeout(timer);
      }
    } else {
      cancelPaint = noop;
      queueMicrotask(() => {
        try {
          paint();
        } catch (error) {
          reject(error);
          chart.destroy();
        }
      });
    }
  };
  const fixed = () => fixedWidth !== undefined && fixedHeight !== undefined;
  const resized = () => {
    if (!model) return;
    width = undefined;
    schedule();
    emit("resize", null);
  };
  const observe = () => {
    if (fixed()) {
      observer?.disconnect();
      observer = undefined;
    } else {
      const Observer = doc.defaultView?.ResizeObserver;
      if (Observer && !observer) {
        observer = new Observer(resized);
        observer.observe(element);
        observer.observe(stage);
      }
    }
  };
  const move = (at: number) => {
    const reading = model!.read((focusIndex = at));
    if (!model) return null;
    live.textContent = reading?.text ?? "";
    focusRing();
    emit("focus", reading);
    return reading;
  };
  const key = (event: Event) => {
    if (!model) return;
    const { n, seriesCount } = model,
      { key: k, shiftKey } = event as KeyboardEvent,
      cur = Math.max(0, focusIndex);
    if (shiftKey && (k === "ArrowLeft" || k === "ArrowRight")) return;
    const paging = Math.max(1, Math.floor(n / 10));
    let rank = cur % n,
      series = Math.floor(cur / n);
    if (k === "ArrowRight") rank += +(focusIndex >= 0);
    else if (k === "ArrowLeft") rank--;
    else if (k === "ArrowDown") series++;
    else if (k === "ArrowUp") series--;
    else if (k === "Home") rank = 0;
    else if (k === "End") rank = n - 1;
    else if (k === "PageDown") rank += paging;
    else if (k === "PageUp") rank -= paging;
    else if (k !== "Enter" && k !== " " && k !== "Escape") return;
    event.preventDefault();
    const at =
      n && seriesCount
        ? Math.min(seriesCount - 1, Math.max(0, series)) * n + Math.min(n - 1, Math.max(0, rank))
        : -1;
    const reading = at !== focusIndex ? move(at) : model.read(at);
    if (reading && (k === "Enter" || k === " ")) emit("select", reading);
  };

  const chart: BaseChart = {
    ready,
    openTable: showTable,
    closeTable() {
      table?.close(svg);
      table = null;
    },
    focus(i) {
      if (!model) return;
      svg.focus();
      if (model && i !== undefined) move(i);
    },
    readout: () => (model ? (lastReading = model.read(focusIndex)) : lastReading),
    diagnostics: () => diagnostics.slice(),
    on(event, listener) {
      if (!model) return noop;
      const set = (listeners[event] ??= new Set());
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    update(next) {
      const prepared = model && create(next);
      if (!prepared || !model) return;
      // The flat index is series * n + rank; when n changes it would silently land on another series.
      const { n, seriesCount } = prepared;
      if (focusIndex >= 0)
        focusIndex =
          n && seriesCount
            ? Math.min(seriesCount - 1, Math.floor(focusIndex / model.n)) * n +
              Math.min(n - 1, focusIndex % model.n)
            : -1;
      model = prepared;
      pendingData = true;
      schedule();
    },
    resize(w, h) {
      if (!model) return;
      fixedWidth = w;
      fixedHeight = h;
      observe();
      resized();
    },
    destroy() {
      if (!model) return;
      model = null;
      cancelPaint?.();
      observer?.disconnect();
      stopDetach?.();
      listen(false);
      table?.close();
      figure.remove();
      for (const set of Object.values(listeners)) set.clear();
      if (!painted) reject(new Error("axylo/shell: destroyed before ready"));
      table = plot = ring = null;
      upstream = stopDetach = observer = cancelPaint = undefined;
      // A caller may retain the destroyed handle and its methods.
      svg = figure = live = stage = summary = doc = element = undefined as never;
    },
  };
  const pointer = () => svg.focus();
  function listen(attach: boolean) {
    if (!focusable) return;
    const method = attach ? "addEventListener" : "removeEventListener";
    svg[method]("keydown", key);
    svg[method]("pointerdown", pointer);
  }
  try {
    listen(true);
    observe();
    stopDetach = attachDetachSentinel(doc, figure, chart.destroy);
    const Observer = doc.defaultView?.MutationObserver;
    if (!stopDetach && Observer) {
      let seen = connected;
      const watch = new Observer((records) => {
        if (!model) return;
        if (element.isConnected && (!painted || figure.isConnected)) seen = true;
        else if (seen || records.some((r) => Array.from(r.removedNodes).includes(figure)))
          chart.destroy();
      });
      stopDetach = () => watch.disconnect();
      const options = { subtree: true, childList: true };
      watch.observe(doc, options);
      for (
        let root = element.getRootNode();
        "host" in root;
        root = (root as ShadowRoot).host.getRootNode()
      )
        watch.observe(root, options);
    }
    schedule();
  } catch (error) {
    chart.destroy();
    throw error;
  }
  return chart;
}
