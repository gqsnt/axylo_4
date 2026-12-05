import { formatExact, formatPercent1, formatReadout } from "../format/fast.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { adoptSeriesCursor, beginCursor } from "./cursor.js";
import {
  color,
  navigateIndex,
  noHit,
  pageOf,
  report,
  wrapPrepared,
  type BasicOptions,
} from "./basic-core.js";
import {
  axes,
  inPlot,
  inRange,
  safeFormat,
  plotFor,
  plotGeometry,
  type AxisOptions,
} from "./basic-cartesian.js";
import { domainOf, lowerBound, project, type Domain, type Plot } from "./cartesian-core.js";
import { selectRank } from "./select.js";

export interface HistogramOptions extends BasicOptions {
  readonly values: ArrayLike<number>;
  readonly bins?: number | "sturges" | "scott" | "fd";
  readonly color?: string;
  readonly xAxis?: AxisOptions;
  readonly yAxis?: AxisOptions;
}
export interface HistogramBin {
  readonly start: number;
  readonly end: number;
  readonly count: number;
  readonly share: number;
}
interface HistogramState {
  readonly options: HistogramOptions;
  readonly sink: DiagnosticSink;
  readonly edges: Float64Array;
  readonly edgeText: NumberText;
  // Both representations support the same numeric reduction over bin counts.
  readonly counts: (Uint32Array | Float64Array) & {
    reduce(fn: (sum: number, count: number) => number, initial: number): number;
  };
  readonly total: number;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  plot: Plot | null;
}
const MAX_BINS = 100_000;

// Keep the stored boundaries exact for picking and CSV. Only round their display, and
// retain full precision when two adjacent boundaries would otherwise read the same.
function edgeText(edges: Float64Array, i: number): string {
  const edge = edges[i]!;
  const rounded = formatReadout(edge);
  return (i > 0 && rounded === formatReadout(edges[i - 1]!)) ||
    (i + 1 < edges.length && rounded === formatReadout(edges[i + 1]!))
    ? formatExact(edge)
    : rounded;
}

const binX = (s: HistogramState, plot: Plot, i: number): number =>
  project(s.edges[i]!, s.xDomain, plot.left, plot.width);
const binY = (s: HistogramState, plot: Plot, i: number): number =>
  project(s.counts[i]!, s.yDomain, plot.top + plot.height, -plot.height);

const mix = (a: number, b: number, t: number): number => {
  const span = b - a;
  return Number.isFinite(span) ? a + span * t : a * (1 - t) + b * t;
};

// The final bin includes the maximum. All earlier right edges start the next bin.
const binAt = (edges: Float64Array, value: number): number =>
  lowerBound(edges.length - 2, value, (i) => edges[i + 1]!, true);

const binOf = (s: HistogramState, i: number): HistogramBin => ({
  start: s.edges[i]!,
  end: s.edges[i + 1]!,
  count: s.counts[i]!,
  share: s.counts[i]! / s.total,
});

export const histogramDriver: TableDriver<HistogramOptions, HistogramState, HistogramBin> = {
  cssTheme: true,
  adoptSvg: adoptSeriesCursor,
  kind: "histogram",
  defaultLookupMode: "x",
  prepare(options, sink) {
    const { values } = options,
      rule = options.bins ?? "fd",
      fin = Number.isFinite;
    const warnBins = (msg: string, count?: number): void =>
      report(
        sink,
        {
          code: "AX150",
          severity: "warning",
          field: "bins",
          ...(count === undefined ? {} : { count }),
        },
        msg,
      );
    if (typeof rule === "number" && (!Number.isInteger(rule) || rule < 1 || rule > MAX_BINS)) {
      warnBins(
        __DEV__
          ? "The bin count must be an integer from 1 to 100,000. Use an automatic rule for larger counts."
          : "",
      );
      return { ok: false };
    }
    let min = Infinity,
      max = -Infinity,
      total = 0,
      first = -1;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (!fin(v)) {
        if (first < 0) first = i;
        continue;
      }
      if (v < min) min = v;
      if (v > max) max = v;
      total++;
    }
    if (first >= 0) {
      report(
        sink,
        {
          code: "AX103",
          severity: "warning",
          field: "values",
          index: first,
          count: values.length - total,
        },
        __DEV__ ? "Non-finite samples are omitted from binning." : "",
      );
      if (options.strict) return { ok: false };
    }
    let edges: Float64Array;
    if (!total) edges = new Float64Array(0);
    else if (min === max) {
      const pad = Math.max(0.5, Math.abs(min) * 0.05);
      edges = Float64Array.of(
        Math.max(-Number.MAX_VALUE, min - pad),
        Math.min(Number.MAX_VALUE, max + pad),
      );
    } else {
      let n = typeof rule === "number" ? rule : Math.ceil(1 + Math.log2(total));
      const scale = Math.max(Math.abs(min), Math.abs(max)),
        span = max / scale - min / scale;
      if (rule === "fd" || rule === "scott") {
        let width = 0;
        if (rule === "fd") {
          const buf = new Float64Array(total);
          for (let i = 0, k = 0; i < values.length; i++) if (fin(values[i])) buf[k++] = values[i]!;
          let from = 0;
          const quartile = (p: number): number => {
            const i = (total - 1) * p,
              lo = Math.floor(i),
              hi = Math.ceil(i);
            const left = selectRank(buf, lo, from, total - 1);
            const right = hi === lo ? left : selectRank(buf, hi, hi, total - 1);
            from = hi;
            return mix(left / scale, right / scale, i % 1);
          };
          const q1 = quartile(0.25);
          width = 2 * (quartile(0.75) - q1);
        } else {
          let mean = 0,
            sum = 0,
            seen = 0;
          for (let i = 0; i < values.length; i++) {
            if (!fin(values[i])) continue;
            const s = values[i]! / scale,
              delta = s - mean;
            mean += delta / ++seen;
            sum += delta * (s - mean);
          }
          width = 3.5 * Math.sqrt(sum / (total - 1));
        }
        if (width > 0) n = Math.max(1, Math.ceil((span * Math.cbrt(total)) / width));
      }
      if (n > MAX_BINS) {
        warnBins(__DEV__ ? "The automatic bin count was limited to 100,000." : "", n);
        if (options.strict) return { ok: false };
        n = MAX_BINS;
      }
      const scratch = new Float64Array(n + 1);
      scratch[0] = min;
      let used = 1;
      for (let i = 1; i < n; i++) {
        const v = mix(min, max, i / n);
        if (v > scratch[used - 1]! && v < max) scratch[used++] = v;
      }
      if (used < n) {
        warnBins(
          __DEV__
            ? "Some boundaries cannot be distinguished at the precision of these values."
            : "",
          n - used,
        );
        if (options.strict) return { ok: false };
      }
      scratch[used++] = max;
      edges = scratch.subarray(0, used);
    }
    const format = options.xAxis?.format;
    const n = Math.max(0, edges.length - 1);
    // The total bounds every individual bin, including a bin containing all samples.
    const counts = new (total <= 0xffffffff ? Uint32Array : Float64Array)(n);
    const span = max - min;
    let highest = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (!fin(v)) continue;
      // Interpolation usually finds the bin directly. Only the stored boundaries decide
      // membership, including when rounding collapsed edges or the range overflows.
      const guess = (((v - min) / span) * n) | 0;
      const bin =
        guess < n && edges[guess]! <= v && v < edges[guess + 1]!
          ? guess
          : v === max
            ? n - 1
            : binAt(edges, v);
      highest = Math.max(highest, ++counts[bin]!);
    }
    return wrapPrepared({
      options,
      edgeText: safeFormat(format && ((i) => format(edges[i]!)), sink, "xAxis.format", (i) =>
        edgeText(edges, i),
      ),
      sink,
      edges,
      counts,
      total,
      plot: null,
      xDomain: total ? [edges[0]!, edges[counts.length]!] : [0, 1],
      yDomain: highest ? domainOf(0, highest) : [0, 1],
    });
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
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
        "y",
        undefined,
        true,
      ),
      base = plot.top + plot.height;
    // Bins share their edges, so without a gap equal neighbours read as one wide bar. Each bin gives its first
    // pixel back to the page, except under 3px a bin, where the gap would erase a third or more of every bin.
    // Without a gap, neighbours still serialize the very same edge, so no seam shows.
    const gap = +(plot.width >= 3 * s.counts.length);
    let d = "";
    for (let i = 0; i < s.counts.length; i++)
      if (s.counts[i])
        d += `M${binX(s, plot, i) + gap},${base}V${binY(s, plot, i)}H${binX(s, plot, i + 1)}V${base}Z`;
    // The frame keeps its series group, so the bin path is reused in place instead of cleared and rebuilt.
    const marks = beginCursor(group);
    if (d) marks.write("path", { class: "axylo-bin", d, fill: s.options.color ?? color(0) });
    marks.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Histogram"}: ${s.total} finite samples in ${s.counts.length} bins${s.total ? ` from ${s.edgeText(0)} to ${s.edgeText(s.counts.length)}` : ""}.`,
  readPoint(s, index) {
    if (!inRange(index, s.counts.length)) return null;
    const point = binOf(s, index);
    return {
      index,
      point,
      text: `${s.edgeText(index)} to ${s.edgeText(index + 1)} (${index + 1 === s.counts.length ? "inclusive" : "exclusive"} end): ${point.count}, ${formatPercent1(point.share)}`,
    };
  },
  navigate: (s, current, key) => navigateIndex(s.counts.length, current, key),
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Bin Start", "Bin End", "Count", "Share"], s.counts.length, page, size, (i) => {
      const { start, end, count, share } = binOf(s, i);
      return [
        raw ? raw(start) : s.edgeText(i),
        raw ? raw(end) : s.edgeText(i + 1),
        String(count),
        raw ? raw(share) : formatPercent1(share),
      ];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot || !s.counts.length) return { hit: noHit };
    return {
      hit: (x, y) =>
        inPlot(plot, x, y)
          ? {
              index: binAt(s.edges, mix(s.xDomain[0], s.xDomain[1], (x - plot.left) / plot.width)),
              distance: 0,
            }
          : null,
    };
  },
  geometry: (s) => plotGeometry(s.plot, s.xDomain, s.yDomain),
  focusCoords(s, i) {
    const { plot } = s;
    if (!plot || !inRange(i, s.counts.length)) return null;
    const x = binX(s, plot, i);
    const y = binY(s, plot, i);
    return { x, y, width: binX(s, plot, i + 1) - x, height: plot.top + plot.height - y };
  },
  keyOf: (s, i) => (inRange(i, s.counts.length) ? mix(s.edges[i]!, s.edges[i + 1]!, 0.5) : null),
  resolveKey: (s, k) =>
    typeof k === "number" && s.counts.length && k >= s.xDomain[0] && k <= s.xDomain[1]
      ? binAt(s.edges, k)
      : -1,
};

export type HistogramHost = ShellHost<HistogramOptions, HistogramBin>;
type HistogramFeature = AnyFeature<HistogramHost>;

export function histogram<const Features extends readonly HistogramFeature[]>(
  element: HTMLElement,
  options: HistogramOptions,
  extra: Omit<MountOptions<HistogramOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<HistogramOptions, HistogramBin, CapabilitiesOf<Features>>;
export function histogram<
  const Features extends readonly HistogramFeature[] | undefined = undefined,
>(
  element: HTMLElement,
  options: HistogramOptions,
  extra?: Omit<
    MountOptions<HistogramOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<HistogramOptions, HistogramBin>;
export function histogram(
  element: HTMLElement,
  options: HistogramOptions,
  extra?: Omit<MountOptions<HistogramOptions, readonly HistogramFeature[] | undefined>, "options">,
): ShellChart<HistogramOptions, HistogramBin> {
  return mount(element, histogramDriver, { ...extra, options });
}
