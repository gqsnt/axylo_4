import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  LookupIndex,
  MountOptions,
  NavigationKey,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { mountOf, type MountRecord, type NumberText, type TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { clearSvg, color, inRange, navigateIndex, noHit, pageOf, plotOf, report, resolveKeyMap, round, type BasicOptions } from "./basic-core.js";
import { adoptRootCursor, beginCursor } from "./cursor.js";
import { inPlot } from "./basic-cartesian.js";
import { cachedNumberFormat, formatExact } from "../format/fast.js";
import { lowerBound as searchBound, type Plot } from "./cartesian-core.js";
import { reportGaps } from "./extension-core.js";
import { clamp } from "./polar-core.js";
import { selectRank } from "./select.js";
import { listen } from "../features/pointer-frame.js";

export interface ParallelDimension {
  readonly key?: string;
  readonly label: string;
  /** Borrowed column: never copied or mutated. */
  readonly values: ArrayLike<number>;
  readonly domain?: readonly [number, number];
  readonly invert?: boolean;
  readonly format?: (v: number) => string;
}
export type ParallelBrush = readonly [number, number];
export interface ParallelOptions extends BasicOptions {
  readonly dimensions: readonly ParallelDimension[];
  readonly names?: readonly string[];
  readonly groups?: ArrayLike<number> | readonly string[];
  /** Display order: order[p] is the dimension index drawn at axis position p. */
  readonly order?: readonly number[];
  /** Active brush per dimension index, in data coordinates. */
  readonly brushes?: Readonly<Record<number, ParallelBrush>>;
  readonly maxLines?: number;
  readonly locale?: string;
}
export interface ParallelPoint {
  /** Original row index in the columns, whatever the filter. */
  readonly row: number;
  readonly name: string;
  readonly dimensionIndex: number;
  readonly dimension: string;
  readonly value: number | null;
}
// Retain the row count and iteration order even when no brush needs an index.
class RowSpan {
  constructor(readonly length: number) {}
  *[Symbol.iterator]() {
    for (let i = 0; i < this.length; i++) yield i;
  }
}
type Rows = RowSpan | Uint32Array;
const indicesOf = (rows: Rows): Uint32Array | undefined =>
  rows instanceof RowSpan ? undefined : rows;
const rowAt = (rows: Rows, i: number): number => indicesOf(rows)?.[i] ?? i;

interface ParallelState {
  readonly options: ParallelOptions;
  readonly sink: DiagnosticSink;
  readonly dims: readonly ParallelDimension[];
  readonly rows: number;
  /** [lo, hi] per dimension index. */
  readonly domains: Float64Array;
  readonly group: Uint32Array | undefined;
  readonly order: Uint32Array;
  /** The one exact list of rows that pass every brush, in row order; summary, table, readout, render and lookup all read it. */
  readonly active: Rows;
  readonly maxLines: number;
  plot: Plot | null;
  /** Rows actually drawn as lines (all active rows, or the deterministic sample in dense mode). */
  drawn: Rows;
  xs?: Float64Array;
  scales?: Float64Array;
  bases?: Float64Array;
  /** Dense-mode [min, max, median] of each end of each axis pair, 6 per pair (NaN when no row is finite at both
   * ends). It depends only on the columns, the active rows and the order, all fixed for this state, so resizes reuse it. */
  stats?: Float64Array;
  /** Dense-mode deterministic line sample; fixed per state for the same reason. */
  sample?: Uint32Array;
  /** Set once a custom formatter has thrown, so AX160 is reported once per state. */
  warned?: boolean;
}

const DEFAULT_MAX = 1500;
const midOf = (a: number, b: number): number => (Number.isFinite(a + b) ? (a + b) / 2 : a / 2 + b / 2);
const mapOrder = <T>(s: ParallelState, f: (d: number) => T): T[] => Array.from(s.order, f);
const rowName = (s: ParallelState, r: number): string => s.options.names?.[r] ?? `Row ${r + 1}`;
const valueText = (s: ParallelState, d: ParallelDimension, v: number, tick?: string): string => {
  if (!Number.isFinite(v)) return "No data";
  if (d.format)
    try {
      const text = d.format(v);
      if (typeof text == "string") return text;
    } catch {
      if (!s.warned)
        report(s.sink, { code: "AX160", severity: "warning", field: "format" }, __DEV__ ? "A dimension formatter threw. Default formatting is used." : "");
      s.warned = true;
    }
  return tick ?? formatExact(v, s.options.locale);
};

const tenth = (v: number): number => (Math.abs(v) < 1e15 ? Math.round(v * 10) / 10 : v);

export const axisX = (plot: Plot, m: number, p: number): number => {
  const offset = p * plot.width;
  return round(plot.left + (Number.isFinite(offset) ? offset / (m - 1) : (p / (m - 1)) * plot.width));
};
const axisY = (s: ParallelState, plot: Plot, d: number, v: number): number => {
  const lo = s.domains[2 * d]!, hi = s.domains[2 * d + 1]!, span = hi - lo;
  let t = hi === lo ? 0.5 : v <= lo ? 0 : v >= hi ? 1 : span === Infinity ? (v / 2 - lo / 2) / (hi / 2 - lo / 2) : (v - lo) / span;
  if (s.dims[d]!.invert) t = 1 - t;
  return round(plot.top + plot.height * (1 - t));
};
export const valueAt = (s: ParallelState, plot: Plot, d: number, y: number): number => {
  const lo = s.domains[2 * d]!, hi = s.domains[2 * d + 1]!;
  let t = 1 - (y - plot.top) / plot.height;
  if (s.dims[d]!.invert) t = 1 - t;
  return hi - lo === Infinity ? (1 - t) * lo + t * hi : lo + t * (hi - lo);
};

function filter(
  dims: readonly ParallelDimension[],
  rows: number,
  brushes: ParallelOptions["brushes"],
): Rows {
  const ranges: number[] = [];
  for (const k in brushes) {
    const [a, b] = brushes[+k]!;
    ranges.push(+k, Math.min(a, b), Math.max(a, b));
  }
  if (!ranges.length) return new RowSpan(rows);
  let out = new Uint32Array(Math.min(rows, 256));
  let n = 0;
  row: for (let r = 0; r < rows; r++) {
    for (let j = 0; j < ranges.length; j += 3) {
      const v = dims[ranges[j]!]!.values[r]!;
      if (!(v >= ranges[j + 1]! && v <= ranges[j + 2]!)) continue row;
    }
    // Narrow brushes keep few rows even on large columns. Grow with matches, not the input length.
    if (n === out.length) {
      const larger = new Uint32Array(Math.min(rows, n * 2));
      larger.set(out);
      out = larger;
    }
    out[n++] = r;
  }
  return n === out.length ? out : out.slice(0, n);
}

const statsOf = (out: Float64Array, at: number, values: Float64Array, count: number): void => {
  const middle = Math.floor(count / 2);
  const upper = selectRank(values, middle, 0, count - 1);
  let min = upper,
    max = upper,
    lower = -Infinity;
  for (let i = 0; i < middle; i++) {
    min = Math.min(min, values[i]!);
    lower = Math.max(lower, values[i]!);
  }
  for (let i = middle + 1; i < count; i++) max = Math.max(max, values[i]!);
  out[at] = min;
  out[at + 1] = max;
  out[at + 2] = count & 1 ? upper : midOf(lower, upper);
};

function pairStats(s: ParallelState): Float64Array {
  const { active, order, dims } = s,
    m = dims.length,
    out = new Float64Array(6 * (m - 1)).fill(NaN);
  const left = new Float64Array(active.length),
    right = new Float64Array(active.length),
    indices = indicesOf(active);
  for (let p = 0; p + 1 < m; p++) {
    const a = dims[order[p]!]!.values, b = dims[order[p + 1]!]!.values;
    let n = 0;
    for (let i = 0; i < active.length; i++) {
      const r = indices?.[i] ?? i,
        u = a[r]!,
        v = b[r]!;
      if (Number.isFinite(u) && Number.isFinite(v)) ((left[n] = u), (right[n++] = v));
    }
    if (n) (statsOf(out, 6 * p, left, n), statsOf(out, 6 * p + 3, right, n));
  }
  return out;
}

const lineY = (s: ParallelState, plot: Plot, p: number, v: number, dense: boolean): number => {
  const d = s.order[p]!, sc = s.scales![p]!;
  return dense
    ? tenth(sc && Number.isFinite(sc) ? clamp(s.bases![p]! + (v - s.domains[2 * d]!) * sc, plot.top, plot.top + plot.height) : axisY(s, plot, d, v))
    : axisY(s, plot, d, v);
};

export const parallelDriver: TableDriver<ParallelOptions, ParallelState, ParallelPoint> = {
  cssTheme: true,
  adoptSvg: adoptRootCursor,
  kind: "parallel",
  defaultLookupMode: "nearest",
  prepare(options, sink, previous) {
    const fail = (field: string, msg: string): { ok: false } => (report(sink, { code: "AX100", severity: "error", field }, msg), { ok: false });
    const dims = options.dimensions, m = dims?.length ?? 0;
    if (m < 2) return fail("dimensions", __DEV__ ? "A parallel coordinates chart needs at least two dimensions." : "");
    const rows = dims[0]!.values.length;
    for (let d = 1; d < m; d++)
      if (dims[d]!.values.length !== rows)
        return fail("values", __DEV__ ? `Dimension ${d + 1} has ${dims[d]!.values.length} values; dimension 1 has ${rows}.` : "");
    const maxLines = options.maxLines ?? DEFAULT_MAX;
    if (!(Number.isInteger(maxLines) && maxLines > 0))
      return fail("maxLines", __DEV__ ? "maxLines must be a positive integer." : "");
    const order = new Uint32Array(m), ord = options.order;
    if (ord) {
      const seen = new Uint8Array(m);
      let bad = ord.length !== m;
      for (let p = 0; !bad && p < m; p++) {
        const d = ord[p]!;
        if (!inRange(d, m) || seen[d]) bad = true;
        else seen[(order[p] = d)] = 1;
      }
      if (bad) return fail("order", __DEV__ ? "order must list every dimension index once." : "");
    } else for (let p = 0; p < m; p++) order[p] = p;
    for (const k in options.brushes) {
      const d = +k, b = options.brushes[d];
      if (!inRange(d, m) || !b || !Number.isFinite(b[0]) || !Number.isFinite(b[1]))
        return fail("brushes", __DEV__ ? "A brush needs a dimension index and two finite numbers." : "");
    }
    const groupsIn = options.groups;
    if (groupsIn && groupsIn.length !== rows)
      return fail("groups", __DEV__ ? `groups has ${groupsIn.length} entries; there are ${rows} rows.` : "");
    let domains: Float64Array, group: Uint32Array | undefined;
    if (previous && previous.dims === dims && previous.options.groups === groupsIn) {
      ({ domains, group } = previous);
    } else {
      domains = new Float64Array(2 * m);
      for (let d = 0; d < m; d++) {
        const one = dims[d]!, given = one.domain;
        reportGaps(sink, "values", one.values);
        let lo = Infinity, hi = -Infinity;
        if (given && Number.isFinite(given[0]) && Number.isFinite(given[1]) && given[0] <= given[1]) [lo, hi] = given;
        else {
          if (given)
            report(sink, { code: "AX100", severity: "error", field: "domain" }, __DEV__ ? "A dimension domain must be two finite numbers with min <= max; the data extent is used instead." : "");
          for (let r = 0; r < rows; r++) {
            const v = one.values[r]!;
            if (v < lo && v > -Infinity) lo = v;
            if (v > hi && v < Infinity) hi = v;
          }
        }
        if (!(lo <= hi)) ((lo = 0), (hi = 1));
        else if (lo === hi) ((lo -= 1), (hi += 1));
        domains[2 * d] = lo;
        domains[2 * d + 1] = hi;
      }
      if (groupsIn) {
        group = new Uint32Array(rows);
        const ids = new Map<string | number, number>();
        for (let r = 0; r < rows; r++) {
          const g = groupsIn[r]!;
          let id = ids.get(g);
          if (id === undefined) ids.set(g, (id = ids.size));
          group[r] = id;
        }
      }
    }
    const active = filter(dims, rows, options.brushes);
    return {
      ok: true, dirty: 31,
      state: { options, sink, dims, rows, domains, group, order, active, maxLines, plot: null, drawn: active },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = { left: 32, top: 28, width: env.width - 64, height: env.height - 52 });
    if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(env.width + env.height)) {
      clearSvg(svg);
      s.plot = null;
      s.drawn = new RowSpan(0);
      return report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
    }
    svg.setAttribute("viewBox", `0 0 ${env.width} ${env.height}`);
    // Resizes reuse the layer and its nodes positionally; the cursor rewrites every owned attribute, so nothing stale survives.
    const top = beginCursor(svg), g = top.write("g", { class: "axylo-parallel" });
    top.finish();
    const c = beginCursor(g), put = c.write.bind(c);
    const m = s.dims.length, { active, order } = s;
    const bottom = plot.top + plot.height, dense = active.length > s.maxLines;
    const values = mapOrder(s, (d) => s.dims[d]!.values);
    const screenX = new Float64Array(m), xs = (s.xs = new Float64Array(m)), prefixX: string[] = [];
    const scaleY = (s.scales = new Float64Array(m)), baseY = (s.bases = new Float64Array(m));
    const halfGap = plot.width / (m - 1) / 2;
    for (let p = 0; p < m; p++) {
      const d = order[p]!, one = s.dims[d]!, x = (screenX[p] = axisX(plot, m, p)), px = (xs[p] = dense ? tenth(x) : x);
      prefixX.push(`${px},`);
      put("line", { class: "axylo-axis", x1: x, y1: plot.top, x2: x, y2: bottom, stroke: "currentColor", "data-dimension": d });
      const end = p === m - 1;
      const lo = s.domains[2 * d]!, hi = s.domains[2 * d + 1]!;
      scaleY[p] = (one.invert ? plot.height : -plot.height) / (hi - lo);
      baseY[p] = one.invert ? plot.top : bottom;
      // Neighbours share the midpoint as a boundary. Outer axes can also use the viewBox margin.
      const left = p === 0 ? 2 : x - halfGap + 2;
      const right = end ? env.width - 2 : x + halfGap - 2;
      const available = Math.max(0, right - left);
      // Ticks and the header share their axis's slot: text condenses to fit it, measured at about 7 px a character.
      const fit = (cls: string, label: string, y: number, at: number, k: 0 | 0.5 | 1) => {
        const estimated = label.length * 7, width = Math.min(available, estimated), squeeze = width > 0 && width < estimated;
        put("text", {
          class: cls, x: clamp(at, left + width * k, right - width + width * k), y,
          textLength: squeeze ? available : null, lengthAdjust: squeeze ? "spacingAndGlyphs" : null,
          "text-anchor": k ? k < 1 ? "middle" : "end" : "start", "dominant-baseline": "central",
        }, label);
      };
      // A header centres on its axis and slides inward only as far as the viewBox edge needs; past 20% condensed
      // it is cut with an ellipsis, so "Displacement" never runs over "Horsepower" on a narrow tile.
      const label = one.label;
      fit("axylo-label axylo-header", label.length * 5.6 > available ? label.slice(0, Math.max(1, available / 5.6 - 1)).trimEnd() + "\u2026" : label, plot.top - 18, x, 0.5);
      const magnitude = Math.max(Math.abs(lo), Math.abs(hi));
      const notation = magnitude >= 1e15 || (magnitude > 0 && magnitude < 1e-3) ? "scientific"
        : magnitude >= 1e4 ? "compact" : "standard";
      const locale = s.options.locale;
      const standardEnglish = notation === "standard" && (!locale || /^en(-us)?$/i.test(locale));
      // Consecutive doubles have no representable midpoint for an additional tick.
      const ticks = [...new Set([lo, midOf(lo, hi), hi])];
      let digits = clamp(Math.floor(available / 8) - 2, 1, 6);
      let labels: string[];
      for (;;) {
        const tick =
          digits > 6
            ? (value: number) => formatExact(value, locale)
            : standardEnglish
              ? (value: number) => formatExact(Number(value.toPrecision(digits)), locale)
              : cachedNumberFormat(locale, notation + digits, {
                  notation,
                  maximumSignificantDigits: digits,
                }).format;
        labels = ticks.map(tick);
        if (digits > 6 || new Set(labels).size === ticks.length) break;
        digits++;
      }
      if (one.format) {
        const custom = ticks.map((v, i) => valueText(s, one, v, labels[i]));
        if (new Set(custom).size === ticks.length) labels = custom;
      }
      ticks.forEach((v, i) => fit("axylo-tick axylo-text-halo", labels[i]!, axisY(s, plot, d, v), end ? x - 4 : x + 4, end ? 1 : 0));
      const b = s.options.brushes?.[d];
      if (b) {
        const y0 = axisY(s, plot, d, b[0]), y1 = axisY(s, plot, d, b[1]);
        put("rect", {
          class: "axylo-brush", x: x - 8, y: Math.min(y0, y1), width: 16, height: Math.abs(y1 - y0),
          fill: "currentColor", "fill-opacity": 0.15, stroke: "currentColor",
        });
      }
    }
    let drawn = active;
    if (dense) {
      let band = "", median = "";
      const st = (s.stats ??= pairStats(s));
      for (let p = 0; p + 1 < m; p++) {
        const k = 6 * p;
        if (st[k] !== st[k]) continue;
        const x0 = screenX[p]!, x1 = screenX[p + 1]!, dl = order[p]!, dr = order[p + 1]!;
        const la = axisY(s, plot, dl, st[k]!), lb = axisY(s, plot, dl, st[k + 1]!), ra = axisY(s, plot, dr, st[k + 3]!), rb = axisY(s, plot, dr, st[k + 4]!);
        band += `M${x0},${Math.max(la, lb)}L${x1},${Math.max(ra, rb)}L${x1},${Math.min(ra, rb)}L${x0},${Math.min(la, lb)}Z`;
        median += `M${x0},${axisY(s, plot, dl, st[k + 2]!)}L${x1},${axisY(s, plot, dr, st[k + 5]!)}`;
      }
      put("path", { class: "axylo-band axylo-area", d: band, fill: color(0), "fill-opacity": 0.2, stroke: "none" });
      if (median) put("path", { class: "axylo-median", d: median, fill: "none", stroke: "currentColor", "stroke-width": 2 });
      let sample = s.sample;
      if (!sample) {
        sample = s.sample = new Uint32Array(s.maxLines);
        const indices = indicesOf(active);
        for (let i = 0; i < sample.length; i++) {
          const at = Math.floor((i * active.length) / sample.length);
          sample[i] = indices?.[at] ?? at;
        }
      }
      drawn = sample;
      report(s.sink, { code: "AX132", severity: "hint", count: active.length - drawn.length }, __DEV__ ? "More rows than maxLines: a min-max band and median per axis pair are drawn with a sample of lines; the table lists every row." : "");
    }
    s.drawn = drawn;
    const paths = new Map<number, string>();
    const indices = indicesOf(drawn),
      group = s.group;
    for (let i = 0; i < drawn.length; i++) {
      const r = indices?.[i] ?? i,
        g = group?.[r] ?? 0,
        key = dense ? g & 7 : g;
      let d = paths.get(key) ?? "";
      let pen = false;
      for (let p = 0; p < m; p++) {
        const v = values[p]![r]!;
        if (!Number.isFinite(v)) { pen = false; continue; }
        d += (pen ? "L" : "M") + prefixX[p]! + lineY(s, plot, p, v, dense);
        pen = true;
      }
      paths.set(key, d);
    }
    for (const [k, d] of paths)
      if (d) put("path", { class: "axylo-line", d, fill: "none", stroke: color(k), "stroke-opacity": dense ? 0.3 : 0.7, "stroke-width": 1.5, "data-group": k, "data-series": k });
    c.finish();
  },
  summary(s) {
    const brushed: string[] = [];
    for (const k in s.options.brushes) brushed.push(s.dims[+k]!.label);
    return `${s.options.label ?? "Parallel coordinates"}: ${s.active.length} of ${s.rows} rows across ${s.dims.length} dimensions${brushed.length ? `, filtered by ${brushed.join(", ")}.` : "."}`;
  },
  readPoint(s, index) {
    const m = s.dims.length;
    if (!inRange(index, s.active.length * m)) return null;
    const i = (index / m) | 0,
      row = rowAt(s.active, i),
      d = s.order[index - i * m]!,
      one = s.dims[d]!,
      v = one.values[row]!;
    const point: ParallelPoint = {
      row,
      name: rowName(s, row),
      dimensionIndex: d,
      dimension: one.label,
      value: Number.isFinite(v) ? v : null,
    };
    return { index, point, text: `${point.name}, ${one.label}: ${valueText(s, one, v)}` };
  },
  navigate(s, index, key: NavigationKey) {
    const m = s.dims.length, n = s.active.length;
    if (!n) return -1;
    if (index < 0 || index >= n * m) return navigateIndex(n, -1, key) * m;
    const i = (index / m) | 0, p = index - i * m;
    return key === "ArrowLeft" || key === "ArrowRight"
      ? i * m + clamp(p + (key === "ArrowLeft" ? -1 : 1), 0, m - 1)
      : navigateIndex(n, i, key) * m + p;
  },
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Row", ...mapOrder(s, (d) => s.dims[d]!.label)], s.active.length, page, size, (i) => {
      const r = rowAt(s.active, i);
      return [rowName(s, r), ...mapOrder(s, (d) => (raw ? raw(s.dims[d]!.values[r]!) : valueText(s, s.dims[d]!, s.dims[d]!.values[r]!)))];
    }),
  createLookup(s): LookupIndex {
    const plot = s.plot, m = s.dims.length, drawn = s.drawn, xs = s.xs;
    if (!plot || !drawn.length || !xs) return { hit: noHit };
    const TOL = 6,
      dense = s.active.length > s.maxLines,
      indices = indicesOf(drawn);
    return {
      hit(x, y) {
        if (!inPlot(plot, x, y)) return null;
        let best = -1, bestD = TOL, bestNear = 0;
        for (let p = 0; p + 1 < m; p++) {
          const x0 = xs[p]!, x1 = xs[p + 1]!;
          if (x < x0 - TOL || x > x1 + TOL) continue;
          const a = s.dims[s.order[p]!]!.values, b = s.dims[s.order[p + 1]!]!.values, dx = x1 - x0;
          for (let i = 0; i < drawn.length; i++) {
            const r = indices?.[i] ?? i,
              u = a[r]!,
              v = b[r]!;
            if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
            const y0 = lineY(s, plot, p, u, dense), dy = lineY(s, plot, p + 1, v, dense) - y0, d2 = dx * dx + dy * dy;
            const t = d2 ? clamp(((x - x0) * dx + (y - y0) * dy) / d2, 0, 1) : 0;
            const dist = Math.hypot(x0 + dx * t - x, y0 + dy * t - y);
            if (dist < bestD || (dist === bestD && (best < 0 || i < best)))
              ((bestD = dist), (best = i), (bestNear = t < 0.5 ? p : p + 1));
          }
        }
        return best < 0
          ? null
          : {
              index: lowerBound(s.active, indices?.[best] ?? best) * m + bestNear,
              distance: bestD,
            };
      },
    };
  },
  geometry: plotOf,
  focusCoords(s, index) {
    const plot = s.plot, m = s.dims.length;
    if (!plot || !inRange(index, s.active.length * m)) return null;
    const row = rowAt(s.active, (index / m) | 0),
      start = index % m;
    for (let k = 0; k < m; k++) {
      const p = k ? (k <= start ? k - 1 : k) : start, d = s.order[p]!, v = s.dims[d]!.values[row]!;
      if (Number.isFinite(v)) return { x: axisX(plot, m, p), y: axisY(s, plot, d, v), r: 5 };
    }
    return null;
  },
  keyOf: (s, index) =>
    inRange(index, s.active.length * s.dims.length)
      ? rowName(s, rowAt(s.active, (index / s.dims.length) | 0))
      : null,
  resolveKey(s, key) {
    const m = s.dims.length, a = s.active, n = a.length;
    let row: number;
    if (typeof key === "number") row = key;
    else if (s.options.names?.length) {
      const i = resolveKeyMap(s, n, (j) => rowName(s, rowAt(a, j))).get(key);
      return i === undefined ? -1 : i * m;
    } else {
      // Generated names are reversible without allocating a name map for every selected row.
      row = +key.slice(4) - 1;
      if (rowName(s, row) !== key) return -1;
    }
    const i = row >>> 0 === row ? lowerBound(a, row) : n;
    return i < n && rowAt(a, i) === row ? i * m : -1;
  },
};

const lowerBound = (a: Rows, v: number): number =>
  a instanceof RowSpan ? Math.min(a.length, v) : searchBound(a.length, v, (i) => a[i]!);

export type ParallelHost = ShellHost<ParallelOptions, ParallelPoint>;
type ParallelFeature = AnyFeature<ParallelHost>;

function attachInteraction(
  inner: MountRecord,
  chart: { readout(): { readonly point: ParallelPoint } | null },
  update: (o: ParallelOptions) => void,
): () => void {
  const { svg } = inner;
  let start: ParallelOptions | null = null,
    pending: ParallelOptions | null = null;
  let reordering = false,
    dim = -1,
    from = 0,
    frame = 0,
    id = -1,
    moved = false;
  const st = (): ParallelState => inner.state() as ParallelState;
  const latest = (): ParallelOptions => pending ?? st().options;
  const flush = (): void => {
    const next = pending;
    frame = 0;
    pending = null;
    if (next) update(next);
  };
  const queue = (o: ParallelOptions): void => {
    pending = o;
    frame ||= requestAnimationFrame(flush);
  };
  const locate = (e: PointerEvent) => {
    const s = st(), plot = s?.plot;
    if (!plot) return null;
    const box = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
    const x = ((e.clientX - box.left) * (vb?.width || box.width)) / (box.width || 1);
    const y = ((e.clientY - box.top) * (vb?.height || box.height)) / (box.height || 1);
    const m = s.dims.length;
    return {
      s,
      plot,
      x,
      y,
      p: clamp(Math.round(((x - plot.left) * (m - 1)) / plot.width), 0, m - 1),
    };
  };
  const reorder = (d: number, target: number, relative = false): ParallelOptions | null => {
    const cur = latest(), order = Array.from(cur.order ?? st().order), here = order.indexOf(d);
    const to = relative ? (here + target + order.length) % order.length : target;
    if (here < 0 || to === here) return null;
    order.splice(here, 1);
    order.splice(to, 0, d);
    return { ...cur, order };
  };
  const toggleBrush = (d: number, center: number, clearOnly = false): ParallelOptions | null => {
    const cur = latest(), brushes = { ...cur.brushes };
    if (d in brushes) delete brushes[d];
    else if (clearOnly) return null;
    else {
      const dom = st().domains, half = (dom[2 * d + 1]! - dom[2 * d]!) / 20;
      brushes[d] = [center - half, center + half];
    }
    return { ...cur, brushes };
  };
  const down = (e: PointerEvent): void => {
    if (start || !e.isPrimary || e.button) return;
    const at = locate(e);
    if (!at || Math.abs(at.x - axisX(at.plot, at.s.dims.length, at.p)) > 12) return;
    start = latest();
    dim = at.s.order[at.p]!;
    reordering = at.y < at.plot.top;
    from = valueAt(at.s, at.plot, dim, at.y);
    moved = false;
    id = e.pointerId;
    svg.setPointerCapture?.(id);
    e.preventDefault();
  };
  const apply = (e: PointerEvent): void => {
    const at = start && e.pointerId === id ? locate(e) : null;
    if (!at) return;
    if (!reordering) {
      const { plot } = at,
        v = valueAt(at.s, plot, dim, clamp(at.y, plot.top, plot.top + plot.height));
      if (v === from) return;
      moved = true;
      const cur = latest();
      queue({ ...cur, brushes: { ...cur.brushes, [dim]: [Math.min(from, v), Math.max(from, v)] } });
    } else {
      const next = reorder(dim, at.p);
      if (next) ((moved = true), queue(next));
    }
  };
  const up = (e: PointerEvent): void => {
    if (!start || e.pointerId !== id) return;
    if (e.type !== "pointerup") queue(start);
    else {
      apply(e);
      const next =
        !moved && locate(e) && (reordering ? reorder(dim, 1, true) : toggleBrush(dim, from));
      if (next) queue(next);
    }
    start = null;
    id = -1;
  };
  const key = (e: KeyboardEvent): void => {
    const k = e.key;
    if (!["[", "]", "b", "B", "Backspace", "Delete"].includes(k)) return;
    const reading = chart.readout();
    if (!reading) return;
    const d = reading.point.dimensionIndex,
      dom = st().domains;
    const next =
      k === "[" || k === "]"
        ? reorder(d, k === "]" ? 1 : -1, true)
        : toggleBrush(
            d,
            reading.point.value ?? (dom[2 * d]! + dom[2 * d + 1]!) / 2,
            k === "Backspace" || k === "Delete",
          );
    if (next) (e.preventDefault(), update(next));
  };
  const stop = listen(svg, {
    pointerdown: down,
    pointermove: apply,
    pointerup: up,
    pointercancel: up,
    lostpointercapture: up,
    keydown: key,
  });
  return () => {
    if (frame) cancelAnimationFrame(frame);
    stop();
    frame = 0;
    pending = null;
  };
}

export function parallel<const Features extends readonly ParallelFeature[]>(
  element: HTMLElement,
  options: ParallelOptions,
  extra: Omit<MountOptions<ParallelOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<ParallelOptions, ParallelPoint, CapabilitiesOf<Features>>;
export function parallel<const Features extends readonly ParallelFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: ParallelOptions,
  extra?: Omit<MountOptions<ParallelOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<ParallelOptions, ParallelPoint>;
export function parallel(
  element: HTMLElement,
  options: ParallelOptions,
  extra?: Omit<MountOptions<ParallelOptions, readonly ParallelFeature[] | undefined>, "options">,
): ShellChart<ParallelOptions, ParallelPoint> {
  const chart = mount(element, parallelDriver, { ...extra, options }),
    originalUpdate = chart.update,
    mounted = mountOf(chart);
  const update = (next: ParallelOptions): void => {
    // Looking up the live mount keeps detached SVG out of handles or update callbacks kept after destroy.
    const inner = mountOf(chart);
    if (!inner) return;
    const previous = inner.state(),
      reading = chart.readout();
    originalUpdate(next);
    const current = inner.state() as ParallelState | undefined;
    if (!current || current === previous || !reading) return;
    const rows = current.active;
    const { row, dimensionIndex } = reading.point,
      rank = Math.min(lowerBound(rows, row), rows.length - 1);
    inner.point(
      rank < 0
        ? -1
        : rank * current.dims.length + Math.max(0, current.order.indexOf(dimensionIndex)),
    );
  };
  (chart as { update: typeof update }).update = update;
  mounted?.onDestroy(attachInteraction(mounted, chart, update));
  return chart;
}
