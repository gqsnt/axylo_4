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
import { internalsOf, type MountInternals, type NumberText, type TableDriver } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import { clearSvg, color, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { formatExact } from "../format/fast.js";
import type { Plot } from "./cartesian-core.js";
import { reportGaps } from "./extension-core.js";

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
interface ParallelState {
  readonly options: ParallelOptions;
  readonly sink: DiagnosticSink;
  readonly dims: readonly ParallelDimension[];
  readonly rows: number;
  /** [lo, hi] per dimension index. */
  readonly domains: Float64Array;
  readonly group: Uint32Array;
  readonly order: Uint32Array;
  /** The one exact list of rows that pass every brush, in row order; summary, table, readout, render and lookup all read it. */
  readonly active: Uint32Array;
  readonly maxLines: number;
  plot: Plot | null;
  /** Rows actually drawn as lines (all active rows, or the deterministic sample in dense mode). */
  drawn: Uint32Array;
  /** Set once a custom formatter has thrown, so AX160 is reported once per state. */
  warned?: boolean;
}

const DEFAULT_MAX = 1500;
const fail = (sink: DiagnosticSink, field: string, message: string): { ok: false } => {
  report(sink, { code: "AX100", severity: "error", field }, message);
  return { ok: false };
};
const rowName = (s: ParallelState, r: number): string => s.options.names?.[r] ?? `Row ${r + 1}`;
const valueText = (s: ParallelState, d: ParallelDimension, v: number): string => {
  if (!Number.isFinite(v)) return "No data";
  if (d.format)
    try {
      const text = d.format(v);
      if (typeof text == "string") return text;
    } catch {
      // A throwing formatter must not break rendering or the readout; warn once per state and fall back.
      if (!s.warned)
        report(
          s.sink,
          { code: "AX160", severity: "warning", field: "format" },
          __DEV__ ? "A dimension formatter threw. Default formatting is used." : "",
        );
      s.warned = true;
    }
  return formatExact(v, s.options.locale);
};

const round = (v: number): number => (Math.abs(v) < 1e14 ? Math.round(v * 100) / 100 : v);
const tenth = (v: number): number => (Math.abs(v) < 1e15 ? Math.round(v * 10) / 10 : v);

/** Screen x of display position p. */
export const axisX = (plot: Plot, m: number, p: number): number => {
  const offset = p * plot.width;
  return round(
    plot.left + (Number.isFinite(offset) ? offset / (m - 1) : (p / (m - 1)) * plot.width),
  );
};
/** Screen y of v on dimension d, clamped to the plot so out-of-domain values sit on the axis end. */
const axisY = (s: ParallelState, plot: Plot, d: number, v: number): number => {
  const lo = s.domains[2 * d]!,
    hi = s.domains[2 * d + 1]!;
  const span = hi - lo;
  let t =
    hi === lo
      ? 0.5
      : v <= lo
        ? 0
        : v >= hi
          ? 1
          : span === Infinity
            ? (v / 2 - lo / 2) / (hi / 2 - lo / 2)
            : (v - lo) / span;
  if (s.dims[d]!.invert) t = 1 - t;
  return round(plot.top + plot.height * (1 - t));
};
/** Data value under screen y on dimension d (inverse of axisY, unclamped). */
export const valueAt = (s: ParallelState, plot: Plot, d: number, y: number): number => {
  const lo = s.domains[2 * d]!,
    hi = s.domains[2 * d + 1]!;
  let t = 1 - (y - plot.top) / plot.height;
  if (s.dims[d]!.invert) t = 1 - t;
  return hi - lo === Infinity ? (1 - t) * lo + t * hi : lo + t * (hi - lo);
};

function filter(
  dims: readonly ParallelDimension[],
  rows: number,
  brushes: ParallelOptions["brushes"],
): Uint32Array {
  const keys: number[] = [],
    lows: number[] = [],
    highs: number[] = [];
  for (const k in brushes) {
    const b = brushes[+k]!;
    keys.push(+k);
    lows.push(Math.min(b[0], b[1]));
    highs.push(Math.max(b[0], b[1]));
  }
  const out = new Uint32Array(rows);
  let n = 0;
  for (let r = 0; r < rows; r++) {
    let ok = true;
    for (let j = 0; j < keys.length && ok; j++) {
      const v = dims[keys[j]!]!.values[r]!;
      // A missing value cannot satisfy a range, so a brushed axis drops rows with a gap there.
      ok = v >= lows[j]! && v <= highs[j]!;
    }
    if (ok) out[n++] = r;
  }
  return out.subarray(0, n);
}

// Partition only the finite prefix. Moving both cursors on ties keeps duplicate-heavy columns progressing.
function medianOf(values: Float64Array, count: number): number {
  const mid = Math.floor(count / 2);
  let lo = 0,
    hi = count - 1;
  while (lo < hi) {
    let i = lo,
      j = hi;
    const a = values[lo]!,
      b = values[Math.floor((lo + hi) / 2)]!,
      c = values[hi]!;
    const pivot = a < b ? (b < c ? b : Math.max(a, c)) : a < c ? a : Math.max(b, c);
    while (i <= j) {
      while (values[i]! < pivot) i++;
      while (values[j]! > pivot) j--;
      if (i <= j) {
        const v = values[i]!;
        values[i++] = values[j]!;
        values[j--] = v;
      }
    }
    if (mid <= j) hi = j;
    else if (mid >= i) lo = i;
    else break;
  }
  const upper = values[mid]!;
  if (count % 2) return upper;
  let lower = values[0]!;
  for (let i = 1; i < mid; i++) lower = Math.max(lower, values[i]!);
  const sum = lower + upper;
  return Number.isFinite(sum) ? sum / 2 : lower / 2 + upper / 2;
}

function projectionSlope(s: ParallelState, plot: Plot, d: number): number {
  return (
    (s.dims[d]!.invert ? plot.height : -plot.height) / (s.domains[2 * d + 1]! - s.domains[2 * d]!)
  );
}

function sampledY(
  s: ParallelState,
  plot: Plot,
  d: number,
  v: number,
  scale: number,
  base: number,
  bottom: number,
): number {
  // A domain wider than Number.MAX_VALUE or a slope that overflows needs normalized interpolation.
  return tenth(
    scale !== 0 && Number.isFinite(scale)
      ? Math.min(bottom, Math.max(plot.top, base + (v - s.domains[d * 2]!) * scale))
      : axisY(s, plot, d, v),
  );
}

export const parallelDriver: TableDriver<ParallelOptions, ParallelState, ParallelPoint> = {
  cssTheme: true,
  kind: "parallel",
  prepare(options, sink, previous) {
    const dims = options.dimensions;
    const m = dims?.length ?? 0;
    if (m < 2)
      return fail(
        sink,
        "dimensions",
        __DEV__ ? "A parallel coordinates chart needs at least two dimensions." : "",
      );
    const rows = dims[0]!.values.length;
    for (let d = 1; d < m; d++)
      if (dims[d]!.values.length !== rows)
        return fail(
          sink,
          "values",
          __DEV__
            ? `Dimension ${d + 1} has ${dims[d]!.values.length} values; dimension 1 has ${rows}.`
            : "",
        );
    const maxLines = options.maxLines ?? DEFAULT_MAX;
    if (!(Number.isInteger(maxLines) && maxLines > 0))
      return fail(sink, "maxLines", __DEV__ ? "maxLines must be a positive integer." : "");
    const order = new Uint32Array(m);
    if (options.order) {
      const seen = new Uint8Array(m);
      if (options.order.length !== m)
        return fail(sink, "order", __DEV__ ? "order must list every dimension index once." : "");
      for (let p = 0; p < m; p++) {
        const d = options.order[p]!;
        if (!(Number.isInteger(d) && d >= 0 && d < m) || seen[d])
          return fail(sink, "order", __DEV__ ? "order must list every dimension index once." : "");
        seen[d] = 1;
        order[p] = d;
      }
    } else for (let p = 0; p < m; p++) order[p] = p;
    for (const k in options.brushes) {
      const d = +k,
        b = options.brushes[d];
      if (
        !(Number.isInteger(d) && d >= 0 && d < m) ||
        !b ||
        !Number.isFinite(b[0]) ||
        !Number.isFinite(b[1])
      )
        return fail(
          sink,
          "brushes",
          __DEV__ ? "A brush needs a dimension index and two finite numbers." : "",
        );
    }
    const groupsIn = options.groups;
    if (groupsIn && groupsIn.length !== rows)
      return fail(
        sink,
        "groups",
        __DEV__ ? `groups has ${groupsIn.length} entries; there are ${rows} rows.` : "",
      );
    // Interaction-only updates (brush, order, maxLines) keep the same columns: reuse domains and groups, scan nothing.
    const same = previous && previous.dims === dims && previous.options.groups === groupsIn;
    let domains: Float64Array, group: Uint32Array;
    if (same) {
      domains = previous.domains;
      group = previous.group;
    } else {
      domains = new Float64Array(2 * m);
      for (let d = 0; d < m; d++) {
        const one = dims[d]!;
        reportGaps(sink, "values", one.values);
        let lo = Infinity,
          hi = -Infinity;
        const given = one.domain;
        if (given && Number.isFinite(given[0]) && Number.isFinite(given[1]) && given[0] <= given[1])
          [lo, hi] = given;
        else {
          if (given)
            report(
              sink,
              { code: "AX100", severity: "error", field: "domain" },
              __DEV__
                ? "A dimension domain must be two finite numbers with min <= max; the data extent is used instead."
                : "",
            );
          // Infinite values are gaps on screen, so they must not stretch the axis to an unusable scale.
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
      group = new Uint32Array(rows);
      if (groupsIn) {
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
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        dims,
        rows,
        domains,
        group,
        order,
        active,
        maxLines,
        plot: null,
        drawn: active,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    // A focus-only pass changes nothing the leaf draws; skipping it keeps keyboard walks off the 10,000-row path.
    if (!(dirty & 3) && s.plot) return;
    clearSvg(svg);
    const plot = (s.plot = { left: 32, top: 28, width: env.width - 64, height: env.height - 52 });
    if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(env.width + env.height)) {
      s.plot = null;
      s.drawn = new Uint32Array(0);
      report(
        s.sink,
        { code: "AX142", severity: "hint" },
        __DEV__ ? "The plot is too small to draw." : "",
      );
      return;
    }
    svg.setAttribute("viewBox", `0 0 ${env.width} ${env.height}`);
    const m = s.dims.length,
      { active, order } = s;
    const g = svgChild(svg, "g", { class: "axylo-parallel" });
    const bottom = plot.top + plot.height;
    const dense = active.length > s.maxLines;
    const values = Array.from(order, (d) => s.dims[d]!.values);
    const screenX = new Float64Array(m);
    const prefixX: string[] = [];
    const scaleY = new Float64Array(m),
      baseY = new Float64Array(m);
    for (let p = 0; p < m; p++) {
      const d = order[p]!,
        one = s.dims[d]!,
        x = axisX(plot, m, p);
      screenX[p] = x;
      prefixX.push(`${dense ? tenth(x) : x},`);
      svgChild(g, "line", {
        class: "axylo-axis",
        x1: x,
        y1: plot.top,
        x2: x,
        y2: bottom,
        stroke: "currentColor",
        "data-dimension": d,
      });
      svgChild(g, "text", {
        class: "axylo-label axylo-header",
        x,
        y: plot.top - 14,
        "text-anchor": "middle",
      }).textContent = one.label;
      const lo = s.domains[2 * d]!,
        hi = s.domains[2 * d + 1]!;
      const sum = lo + hi;
      scaleY[p] = projectionSlope(s, plot, d);
      baseY[p] = one.invert ? plot.top : bottom;
      for (const v of [lo, Number.isFinite(sum) ? sum / 2 : lo / 2 + hi / 2, hi])
        svgChild(g, "text", {
          class: "axylo-tick",
          x: x + 4,
          y: axisY(s, plot, d, v),
          "dominant-baseline": "central",
        }).textContent = valueText(s, one, v);
      const b = s.options.brushes?.[d];
      if (b) {
        const y0 = axisY(s, plot, d, b[0]),
          y1 = axisY(s, plot, d, b[1]);
        svgChild(g, "rect", {
          class: "axylo-brush",
          x: x - 8,
          y: Math.min(y0, y1),
          width: 16,
          height: Math.abs(y1 - y0),
          fill: "currentColor",
          "fill-opacity": 0.15,
          stroke: "currentColor",
        });
      }
    }
    let drawn = active;
    if (dense) {
      // Honest LOD: per adjacent pair, a band from the min to the max of every active row with both ends finite
      // (the trapezoid contains every such segment, so no extreme is hidden), the pair's medians, and a
      // deterministic even-stride sample of at most maxLines rows.
      let band = "",
        median = "";
      const left = new Float64Array(active.length);
      let right: Float64Array | null = null;
      const axisMin = new Float64Array(m),
        axisMax = new Float64Array(m),
        axisMed = new Float64Array(m),
        allFinite = new Uint8Array(m);
      for (let p = 0; p < m; p++) {
        const col = values[p]!;
        let lo = Infinity,
          hi = -Infinity,
          ok = 1;
        for (let i = 0; i < active.length; i++) {
          const v = col[active[i]!]!;
          if (v !== v || v === Infinity || v === -Infinity) {
            ok = 0;
            break;
          }
          left[i] = v;
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        if (ok && active.length) {
          allFinite[p] = 1;
          axisMin[p] = lo;
          axisMax[p] = hi;
          axisMed[p] = medianOf(left, active.length);
        }
      }
      for (let p = 0; p + 1 < m; p++) {
        let minL = Infinity,
          maxL = -Infinity,
          minR = Infinity,
          maxR = -Infinity,
          medL = 0,
          medR = 0;
        if (allFinite[p] && allFinite[p + 1]) {
          minL = axisMin[p]!;
          maxL = axisMax[p]!;
          medL = axisMed[p]!;
          minR = axisMin[p + 1]!;
          maxR = axisMax[p + 1]!;
          medR = axisMed[p + 1]!;
        } else {
          const a = values[p]!,
            b = values[p + 1]!;
          right ??= new Float64Array(active.length);
          let n = 0;
          for (let i = 0; i < active.length; i++) {
            const r = active[i]!,
              u = a[r]!,
              v = b[r]!;
            if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
            left[n] = u;
            right[n++] = v;
            if (u < minL) minL = u;
            if (u > maxL) maxL = u;
            if (v < minR) minR = v;
            if (v > maxR) maxR = v;
          }
          if (!n) continue;
          medL = medianOf(left, n);
          medR = medianOf(right, n);
        }
        const x0 = screenX[p]!,
          x1 = screenX[p + 1]!,
          dl = order[p]!,
          dr = order[p + 1]!;
        // Inverted axes flip which data end is on top; ordering by screen y keeps the band a convex trapezoid.
        const la = axisY(s, plot, dl, minL),
          lb = axisY(s, plot, dl, maxL);
        const ra = axisY(s, plot, dr, minR),
          rb = axisY(s, plot, dr, maxR);
        band += `M${x0},${Math.max(la, lb)}L${x1},${Math.max(ra, rb)}L${x1},${Math.min(ra, rb)}L${x0},${Math.min(la, lb)}Z`;
        median += `M${x0},${axisY(s, plot, dl, medL)}L${x1},${axisY(s, plot, dr, medR)}`;
      }
      svgChild(g, "path", {
        class: "axylo-band axylo-area",
        d: band,
        fill: color(0),
        "fill-opacity": 0.2,
        stroke: "none",
      });
      if (median)
        svgChild(g, "path", {
          class: "axylo-median",
          d: median,
          fill: "none",
          stroke: "currentColor",
          "stroke-width": 2,
        });
      drawn = new Uint32Array(s.maxLines);
      for (let i = 0; i < s.maxLines; i++)
        drawn[i] = active[Math.floor((i * active.length) / s.maxLines)]!;
      report(
        s.sink,
        { code: "AX132", severity: "hint", count: active.length - drawn.length },
        __DEV__
          ? "More rows than maxLines: a min-max band and median per axis pair are drawn with a sample of lines; the table lists every row."
          : "",
      );
    }
    s.drawn = drawn;
    // One path per group (or palette bucket when dense) keeps DOM nodes bounded even with unique row groups.
    const buckets: (string | undefined)[] = dense ? new Array(8) : [];
    const paintOrder: number[] = [];
    const paths = new Map<number, string>();
    for (let i = 0; i < drawn.length; i++) {
      const r = drawn[i]!,
        key = s.group[r]!;
      const bucket = key % 8;
      let d = dense ? buckets[bucket] : paths.get(key);
      if (d === undefined) {
        d = "";
        if (dense) paintOrder.push(bucket);
      }
      let pen = false;
      for (let p = 0; p < m; p++) {
        const v = values[p]![r]!;
        if (!Number.isFinite(v)) {
          pen = false;
          continue;
        }
        const dim = order[p]!;
        const y = dense
          ? sampledY(s, plot, dim, v, scaleY[p]!, baseY[p]!, bottom)
          : axisY(s, plot, dim, v);
        d += (pen ? "L" : "M") + prefixX[p]! + y;
        pen = true;
      }
      if (dense) buckets[bucket] = d;
      else paths.set(key, d);
    }
    const stroke = (k: number, d: string): void => {
      if (d)
        svgChild(g, "path", {
          class: "axylo-line",
          d,
          fill: "none",
          stroke: color(k),
          "stroke-opacity": dense ? 0.3 : 0.7,
          "stroke-width": 1.5,
          "data-group": k,
        });
    };
    if (dense) for (const k of paintOrder) stroke(k, buckets[k]!);
    else for (const [k, d] of paths) stroke(k, d);
  },
  summary(s) {
    const m = s.dims.length,
      brushed: string[] = [];
    for (const k in s.options.brushes) brushed.push(s.dims[+k]!.label);
    return (
      `${s.options.label ?? "Parallel coordinates"}: ${s.active.length} of ${s.rows} rows across ${m} dimensions` +
      (brushed.length ? `, filtered by ${brushed.join(", ")}.` : ".")
    );
  },
  readPoint(s, index) {
    const m = s.dims.length;
    if (!Number.isInteger(index) || index < 0 || index >= s.active.length * m) return null;
    const i = Math.floor(index / m),
      p = index - i * m,
      row = s.active[i]!,
      d = s.order[p]!,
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
  // Index = active position × dimensions + display position, so Left/Right change the index (and announce) on the same row.
  navigate(s, index, key: NavigationKey) {
    const m = s.dims.length,
      n = s.active.length;
    if (!n) return -1;
    if (index < 0 || index >= n * m) return navigateIndex(n, -1, key) * m;
    const i = Math.floor(index / m),
      p = index - i * m;
    if (key === "ArrowLeft" || key === "ArrowRight")
      return i * m + Math.max(0, Math.min(m - 1, p + (key === "ArrowLeft" ? -1 : 1)));
    return navigateIndex(n, i, key) * m + p;
  },
  table: (s, page, size, raw?: NumberText) =>
    pageOf(
      ["Row", ...Array.from(s.order, (d) => s.dims[d]!.label)],
      s.active.length,
      page,
      size,
      (i) => {
        const r = s.active[i]!;
        return [
          rowName(s, r),
          ...Array.from(s.order, (d) =>
            raw ? raw(s.dims[d]!.values[r]!) : valueText(s, s.dims[d]!, s.dims[d]!.values[r]!),
          ),
        ];
      },
    ),
  createLookup(s): LookupIndex {
    const plot = s.plot,
      m = s.dims.length,
      drawn = s.drawn;
    if (!plot || !drawn.length) return { hit: noHit };
    const TOL = 6,
      dense = s.active.length > s.maxLines,
      bottom = plot.top + plot.height;
    return {
      // Euclidean distance to each drawn segment whose x-span (plus tolerance) holds the pointer, so a pointer at an
      // axis tests the segments on both sides. Gaps (a non-finite end) draw nothing and cannot be hit; only drawn
      // (sampled in dense mode) lines are candidates. Ties keep the lower row, then the left segment.
      hit(x, y) {
        if (
          x < plot.left ||
          x > plot.left + plot.width ||
          y < plot.top ||
          y > plot.top + plot.height
        )
          return null;
        let best = -1,
          bestD = TOL,
          bestNear = 0;
        for (let p = 0; p + 1 < m; p++) {
          const xa = axisX(plot, m, p),
            xb = axisX(plot, m, p + 1);
          const x0 = dense ? tenth(xa) : xa,
            x1 = dense ? tenth(xb) : xb;
          if (x < x0 - TOL || x > x1 + TOL) continue;
          const dl = s.order[p]!,
            dr = s.order[p + 1]!,
            a = s.dims[dl]!.values,
            b = s.dims[dr]!.values,
            dx = x1 - x0;
          const leftSlope = projectionSlope(s, plot, dl),
            rightSlope = projectionSlope(s, plot, dr);
          const leftBase = s.dims[dl]!.invert ? plot.top : bottom,
            rightBase = s.dims[dr]!.invert ? plot.top : bottom;
          for (let i = 0; i < drawn.length; i++) {
            const r = drawn[i]!,
              u = a[r]!,
              v = b[r]!;
            if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
            const y0 = dense
              ? sampledY(s, plot, dl, u, leftSlope, leftBase, bottom)
              : axisY(s, plot, dl, u);
            const y1 = dense
              ? sampledY(s, plot, dr, v, rightSlope, rightBase, bottom)
              : axisY(s, plot, dr, v);
            const dy = y1 - y0,
              d2 = dx * dx + dy * dy;
            const t = d2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / d2));
            const dist = Math.hypot(x0 + dx * t - x, y0 + dy * t - y);
            if (dist < bestD || (dist === bestD && (best < 0 || r < drawn[best]!)))
              ((bestD = dist), (best = i), (bestNear = t < 0.5 ? p : p + 1));
          }
        }
        if (best < 0) return null;
        const pos = lowerBound(s.active, drawn[best]!);
        return { index: pos * m + bestNear, distance: bestD };
      },
    };
  },
};

const lowerBound = (a: Uint32Array, v: number): number => {
  let lo = 0,
    hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

export type ParallelHost = ShellHost<ParallelOptions, ParallelPoint>;
type ParallelFeature = AnyFeature<ParallelHost>;

/** Pointer brush (drag along an axis), reorder (drag a header), and keyboard brush/reorder on the chart's own svg. */
function attachInteraction(
  inner: MountInternals,
  readout: () => { readonly point: ParallelPoint } | null,
  update: (o: ParallelOptions) => void,
): () => void {
  const { svg } = inner;
  let start: ParallelOptions | null = null,
    mode = 0,
    dim = -1,
    from = 0,
    frame = 0,
    pending: ParallelOptions | null = null,
    id = -1;
  const flush = (): void => {
    frame = 0;
    const next = pending;
    pending = null;
    if (next) update(next);
  };
  const queue = (o: ParallelOptions): void => {
    pending = o;
    frame ||= requestAnimationFrame(flush);
  };
  const locate = (e: PointerEvent): { s: ParallelState; plot: Plot; x: number; y: number; p: number } | null => {
    const s = inner.state() as ParallelState;
    if (!s || !s.plot) return null;
    const box = svg.getBoundingClientRect(),
      vb = svg.viewBox.baseVal;
    const x = ((e.clientX - box.left) * (vb?.width || box.width)) / (box.width || 1),
      y = ((e.clientY - box.top) * (vb?.height || box.height)) / (box.height || 1);
    const m = s.dims.length,
      p = Math.round(((x - s.plot.left) * (m - 1)) / s.plot.width);
    return { s, plot: s.plot, x, y, p: Math.max(0, Math.min(m - 1, p)) };
  };
  let moved = false;
  // Latest pending or accepted options, so consecutive moves inside one frame build on each other.
  const latest = (): ParallelOptions => pending ?? (inner.state() as ParallelState).options;
  const down = (e: PointerEvent): void => {
    // Only the primary button of the primary pointer starts a gesture, and never while one is active.
    if (start || !e.isPrimary || e.button !== 0) return;
    const at = locate(e);
    if (!at || Math.abs(at.x - axisX(at.plot, at.s.dims.length, at.p)) > 12) return;
    start = latest();
    dim = at.s.order[at.p]!;
    mode = at.y < at.plot.top ? 2 : 1;
    from = valueAt(at.s, at.plot, dim, at.y);
    moved = false;
    id = e.pointerId;
    svg.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  // Applies the pointer position; the dimension is tracked by identity so repaints mid-drag cannot retarget it.
  const apply = (e: PointerEvent): void => {
    const at = start && e.pointerId === id ? locate(e) : null;
    if (!at || !start) return;
    const current = latest();
    if (mode === 1) {
      const v = valueAt(at.s, at.plot, dim, Math.max(at.plot.top, Math.min(at.plot.top + at.plot.height, at.y)));
      if (v === from) return;
      moved = true;
      queue({ ...current, brushes: { ...current.brushes, [dim]: [Math.min(from, v), Math.max(from, v)] } });
    } else {
      const order = current.order ? Array.from(current.order) : Array.from(at.s.order),
        here = order.indexOf(dim);
      if (here < 0 || at.p === here) return;
      moved = true;
      order.splice(at.p, 0, order.splice(here, 1)[0]!);
      queue({ ...current, order });
    }
  };
  const end = (): void => {
    start = null;
    id = -1;
  };
  const up = (e: PointerEvent): void => {
    if (!start || e.pointerId !== id) return;
    if (e.type !== "pointerup") {
      // Cancel or lost capture: restore the options that were current when the gesture began.
      queue(start);
      return end();
    }
    apply(e);
    const at = locate(e);
    if (!moved && at) {
      // Single-pointer path without dragging: a header click moves that axis one place right (the last wraps to
      // first); an axis click clears its brush or, when it has none, brushes a tenth of the domain around the click.
      const current = latest(),
        m = at.s.dims.length;
      if (mode === 2) {
        const order = current.order ? Array.from(current.order) : Array.from(at.s.order),
          here = order.indexOf(dim);
        order.splice((here + 1) % m, 0, order.splice(here, 1)[0]!);
        queue({ ...current, order });
      } else {
        const brushes = { ...current.brushes };
        if (dim in brushes) delete brushes[dim];
        else {
          const half = (at.s.domains[2 * dim + 1]! - at.s.domains[2 * dim]!) / 20;
          brushes[dim] = [from - half, from + half];
        }
        queue({ ...current, brushes });
      }
    }
    end();
  };
  const key = (e: KeyboardEvent): void => {
    const k = e.key;
    if (k !== "[" && k !== "]" && k !== "b" && k !== "B" && k !== "Backspace" && k !== "Delete") return;
    const reading = readout();
    if (!reading) return;
    const s = inner.state() as ParallelState,
      current = latest(),
      d = reading.point.dimensionIndex,
      m = s.dims.length;
    if (k === "[" || k === "]") {
      const order = current.order ? Array.from(current.order) : Array.from(s.order),
        here = order.indexOf(d),
        to = (here + (k === "]" ? 1 : m - 1)) % m;
      if (here < 0 || to === here) return;
      order.splice(to, 0, order.splice(here, 1)[0]!);
      e.preventDefault();
      update({ ...current, order });
      return;
    }
    const brushes = { ...current.brushes };
    if (k === "Backspace" || k === "Delete") {
      if (!(d in brushes)) return;
      delete brushes[d];
    } else if (d in brushes) {
      delete brushes[d];
    } else {
      const lo = s.domains[2 * d]!,
        hi = s.domains[2 * d + 1]!,
        center = reading.point.value ?? (lo + hi) / 2,
        half = (hi - lo) / 20;
      brushes[d] = [center - half, center + half];
    }
    e.preventDefault();
    update({ ...current, brushes });
  };
  const move = apply;
  svg.addEventListener("pointerdown", down);
  svg.addEventListener("pointermove", move);
  svg.addEventListener("pointerup", up);
  svg.addEventListener("pointercancel", up);
  svg.addEventListener("lostpointercapture", up);
  svg.addEventListener("keydown", key);
  return () => {
    if (frame) cancelAnimationFrame(frame);
    svg.removeEventListener("pointerdown", down);
    svg.removeEventListener("pointermove", move);
    svg.removeEventListener("pointerup", up);
    svg.removeEventListener("pointercancel", up);
    svg.removeEventListener("lostpointercapture", up);
    svg.removeEventListener("keydown", key);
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
  const chart = mount(element, parallelDriver, { ...extra, options });
  const inner = internalsOf(chart);
  if (inner) {
    const origUpdate = chart.update.bind(chart);
    const wrappedUpdate = (next: ParallelOptions): void => {
      const prevState = inner.state() as ParallelState;
      const prevReadout = chart.readout();
      origUpdate(next);
      const nextState = inner.state() as ParallelState;
      if (nextState === prevState || !prevReadout) return;
      if (!nextState.active.length) {
        inner.point(-1);
        return;
      }
      const { row, dimensionIndex } = prevReadout.point;
      const pos = lowerBound(nextState.active, row);
      const activePos = pos < nextState.active.length && nextState.active[pos] === row ? pos : Math.min(pos, nextState.active.length - 1);
      const dimPos = nextState.order.indexOf(dimensionIndex);
      inner.point(activePos * nextState.dims.length + (dimPos < 0 ? 0 : dimPos));
    };
    Object.assign(chart, { update: wrappedUpdate });
    inner.onDestroy(attachInteraction(inner, () => chart.readout(), wrappedUpdate));
  }
  return chart;
}
