import { formatPercentExact } from "../format/fast.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import type { ChartDriver, DiagnosticSink } from "../shell/contracts.js";
import {
  color,
  navigateIndex,
  noHit,
  pageOf,
  report,
  svgChild,
  type BasicOptions,
} from "./basic-core.js";
import { axes, numberText, plotFor, type AxisOptions } from "./basic-cartesian.js";
import { domainOf, project, type Domain, type Plot } from "./cartesian-core.js";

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
  readonly counts: Float64Array;
  readonly total: number;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  plot: Plot | null;
}
const MAX_BINS = 100_000;
const sturges = (n: number): number => Math.ceil(1 + Math.log2(n));
const mix = (a: number, b: number, t: number): number => {
  const span = b - a;
  return Number.isFinite(span) ? a + span * t : a * (1 - t) + b * t;
};
const shareText = (value: number): string => formatPercentExact(value);

function prepare(
  options: HistogramOptions,
  sink: DiagnosticSink,
): ReturnType<ChartDriver<HistogramOptions, HistogramState, HistogramBin>["prepare"]> {
  const { values } = options;
  const rule = options.bins ?? "fd";
  if (typeof rule === "number" && (!Number.isInteger(rule) || rule < 1 || rule > MAX_BINS)) {
    report(
      sink,
      { code: "AX150", severity: "warning", field: "bins" },
      __DEV__ ? "The bin count must be an integer from 1 to 100,000. Use an automatic rule for larger counts." : "",
    );
    return { ok: false };
  }
  let min = Infinity,
    max = -Infinity,
    total = 0,
    first = -1;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) {
      if (first < 0) first = i;
      continue;
    }
    min = Math.min(min, v);
    max = Math.max(max, v);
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
  let edges = new Float64Array(0);
  if (total && min === max) {
    // A padded finite interval displays the single occupied bin even at the limits of the number type.
    const pad = Math.max(0.5, Math.abs(min) * 0.05);
    edges = Float64Array.of(
      Math.max(-Number.MAX_VALUE, min - pad),
      Math.min(Number.MAX_VALUE, max + pad),
    );
  } else if (total) {
    let n = typeof rule === "number" ? rule : sturges(total);
    const scale = Math.max(Math.abs(min), Math.abs(max));
    const span = max / scale - min / scale;
    if (rule === "fd" || rule === "scott") {
      let width = 0;
      if (rule === "fd") {
        const finite = new Float64Array(total);
        let k = 0;
        for (let i = 0; i < values.length; i++)
          if (Number.isFinite(values[i])) finite[k++] = values[i]!;
        finite.sort();
        const quartile = (p: number): number => {
          const i = (total - 1) * p;
          return mix(finite[Math.floor(i)]! / scale, finite[Math.ceil(i)]! / scale, i % 1);
        };
        width = 2 * (quartile(0.75) - quartile(0.25));
      } else {
        let mean = 0,
          sum = 0,
          seen = 0;
        for (let i = 0; i < values.length; i++) {
          if (!Number.isFinite(values[i])) continue;
          const sample = values[i]! / scale,
            delta = sample - mean;
          mean += delta / ++seen;
          sum += delta * (sample - mean);
        }
        width = 3.5 * Math.sqrt(sum / (total - 1));
      }
      if (width > 0) n = Math.max(1, Math.ceil((span * Math.cbrt(total)) / width));
    }
    if (n > MAX_BINS) {
      report(
        sink,
        { code: "AX150", severity: "warning", field: "bins", count: n },
        __DEV__ ? "The automatic bin count was limited to 100,000." : "",
      );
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
      report(
        sink,
        { code: "AX150", severity: "warning", field: "bins", count: n - used },
        __DEV__ ? "Some boundaries cannot be distinguished at the precision of these values." : "",
      );
      if (options.strict) return { ok: false };
    }
    scratch[used++] = max;
    edges = scratch.subarray(0, used);
  }
  const counts = new Float64Array(Math.max(0, edges.length - 1));
  let highest = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    const bin = binAt(edges, v);
    counts[bin]!++;
    highest = Math.max(highest, counts[bin]!);
  }
  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      sink,
      edges,
      counts,
      total,
      plot: null,
      xDomain: total ? [edges[0]!, edges[counts.length]!] : [0, 1],
      yDomain: highest ? domainOf(0, highest) : [0, 1],
    },
  };
}

function binAt(edges: Float64Array, value: number): number {
  let lo = 0,
    hi = edges.length - 2;
  // Bins are left-closed/right-open with the global maximum included in the last bin.
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (edges[mid]! <= value) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

const binOf = (s: HistogramState, i: number): HistogramBin => ({
  start: s.edges[i]!,
  end: s.edges[i + 1]!,
  count: s.counts[i]!,
  share: s.counts[i]! / s.total,
});

export const histogramDriver: TableDriver<HistogramOptions, HistogramState, HistogramBin> = {
  cssTheme: true,
  kind: "histogram",
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env));
    if (!plot) {
      report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
      return;
    }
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
    );
    const base = plot.top + plot.height;
    let d = "";
    for (let i = 0; i < s.counts.length; i++) {
      if (!s.counts[i]) continue;
      const left = project(s.edges[i]!, s.xDomain, plot.left, plot.width);
      const right = project(s.edges[i + 1]!, s.xDomain, plot.left, plot.width);
      const top = project(s.counts[i]!, s.yDomain, base, -plot.height);
      d += `M${left},${base}V${top}H${right}V${base}Z`;
    }
    if (d) svgChild(group, "path", { class: "axylo-bin", d, fill: s.options.color ?? color(0) });
  },
  summary: (s) =>
    `${s.options.label ?? "Histogram"}: ${s.total} finite samples in ${s.counts.length} bins${s.total ? ` from ${numberText(s.xDomain[0])} to ${numberText(s.xDomain[1])}` : ""}.`,
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.counts.length) return null;
    const point = binOf(s, index);
    const closure = index + 1 === s.counts.length ? "inclusive" : "exclusive";
    return {
      index,
      point,
      text: `${numberText(point.start)} to ${numberText(point.end)} (${closure} end): ${point.count}, ${shareText(point.share)}`,
    };
  },
  navigate: (s, current, key) => navigateIndex(s.counts.length, current, key),
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Bin Start", "Bin End", "Count", "Share"], s.counts.length, page, size, (i) => {
      const { start, end, count, share } = binOf(s, i);
      return [(raw ?? numberText)(start), (raw ?? numberText)(end), String(count), raw ? raw(share) : shareText(share)];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot || !s.counts.length) return { hit: noHit };
    return {
      hit(x, y) {
        if (
          x < plot.left ||
          x > plot.left + plot.width ||
          y < plot.top ||
          y > plot.top + plot.height
        )
          return null;
        let lo = 0,
          hi = s.counts.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >>> 1;
          if (project(s.edges[mid]!, s.xDomain, plot.left, plot.width) <= x) lo = mid;
          else hi = mid - 1;
        }
        return { index: lo, distance: 0 };
      },
    };
  },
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
