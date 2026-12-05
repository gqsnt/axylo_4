import { mountCssChart as mount } from "./basic-core.js";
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
import type { BoxSummary } from "../stats.js";
import { boxSummary, DEFAULT_WHISKER_FACTOR } from "../stats/box.js";
import {
  axes,
  numberText,
  plotFor,
  plotGeometry,
  safeFormat,
  type AxisOptions,
} from "./basic-cartesian.js";
import {
  color,
  diskPath,
  nameOf,
  navigateIndex,
  pageOf,
  report,
  type BasicOptions,
} from "./basic-core.js";
import { domainOf, project, type Domain, type Plot } from "./cartesian-core.js";
import { adoptSeriesCursor, beginCursor } from "./cursor.js";
import {
  boxLookup,
  extensionFocusCoords,
  nanArray,
  reportGaps,
  setBox,
  slotDomain,
} from "./extension-core.js";

export interface BoxplotSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}

export interface BoxplotOptions extends BasicOptions {
  /** One distribution per category, in display order. */
  readonly series: readonly BoxplotSeries[];
  /** Multiplier of the IQR for the Tukey fences. Defaults to 1.5. */
  readonly whiskerFactor?: number;
  readonly yAxis?: AxisOptions;
}

export interface BoxplotPoint extends Omit<BoxSummary, "outliers"> {
  readonly outliers: ArrayLike<number>;
  readonly seriesIndex: number;
  readonly seriesName: string;
}

interface BoxplotState {
  readonly options: BoxplotOptions;
  readonly sink: DiagnosticSink;
  readonly names: readonly string[];
  readonly boxes: readonly BoxSummary[];
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly bounds: Float64Array;
  readonly cx: Float64Array;
  readonly cy: Float64Array;
  readonly format: NumberText;
  readonly count: number;
  plot: Plot | null;
}

function outlierText(box: BoxSummary, format: NumberText): string {
  let text = "";
  for (const value of box.outliers) text += (text ? ", " : "") + format(value);
  return text;
}

export const boxplotDriver: TableDriver<BoxplotOptions, BoxplotState, BoxplotPoint> = {
  kind: "boxplot",
  cssTheme: true,
  adoptSvg: adoptSeriesCursor,
  preservesOverlay: true,
  prepare(options, sink) {
    const factor = options.whiskerFactor ?? DEFAULT_WHISKER_FACTOR;
    if (!Number.isFinite(factor) || factor < 0) {
      report(
        sink,
        { code: "AX150", severity: "warning", field: "whiskerFactor" },
        __DEV__ ? "The whisker factor must be finite and nonnegative." : "",
      );
      return { ok: false };
    }
    const names: string[] = [];
    const boxes: BoxSummary[] = [];
    let min = Infinity,
      max = -Infinity,
      count = 0;
    for (const [i, series] of options.series.entries()) {
      if (reportGaps(sink, `series[${i}].values`, series.values) && options.strict)
        return { ok: false };
      const box = boxSummary(series.values, factor);
      if (box.count) {
        min = Math.min(min, box.min);
        max = Math.max(max, box.max);
        count += box.count;
      }
      names.push(nameOf(series.name, i));
      boxes.push(box);
    }
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        names,
        boxes,
        count,
        xDomain: slotDomain(boxes.length),
        yDomain: domainOf(min, max),
        bounds: nanArray(boxes.length * 4),
        cx: nanArray(boxes.length),
        cy: nanArray(boxes.length),
        format: safeFormat(options.yAxis?.format, sink, "yAxis.format", numberText),
        plot: null,
      },
    };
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
      s.names,
      undefined,
      undefined,
      undefined,
      true,
    );
    const marks = beginCursor(group);
    const band = plot.width / s.boxes.length,
      half = Math.min(24, band * 0.3);
    const y = (v: number) => project(v, s.yDomain, plot.top + plot.height, -plot.height);
    for (const [i, box] of s.boxes.entries()) {
      if (!box.count) continue;
      const x = plot.left + band * (i + 0.5),
        low = y(box.whiskerLow),
        high = y(box.whiskerHigh),
        top = y(box.q3),
        bottom = y(box.q1),
        median = y(box.median);
      const paint = s.options.series[i]!.color ?? color(i);
      const shared = { "data-series": i, "data-index": i };
      const d = `M${x},${low}V${bottom}M${x},${top}V${high}M${x - half / 2},${low}h${half}M${x - half / 2},${high}h${half}`;
      marks.write("path", {
        class: "axylo-boxplot-whiskers",
        ...shared,
        d,
        fill: "none",
        stroke: paint,
      });
      marks.write("rect", {
        class: "axylo-boxplot-iqr",
        ...shared,
        x: x - half,
        y: top,
        width: half * 2,
        height: bottom - top,
        fill: paint,
        "fill-opacity": 0.2,
        stroke: paint,
      });
      // Discrete data often puts the median on Q1 or Q3; the overhang keeps it a distinct tick, not a thicker edge.
      marks.write("path", {
        class: "axylo-boxplot-median",
        ...shared,
        d: `M${x - half * 1.25},${median}h${half * 2.5}`,
        fill: "none",
        stroke: paint,
        "stroke-width": 2,
      });
      if (box.outliers.length) {
        // Batch observations into one mark per category so a resize never churns outlier nodes.
        const r = Math.min(2.5, half);
        let dots = "";
        for (const value of box.outliers) dots += diskPath(x - r, y(value), r);
        marks.write("path", { class: "axylo-boxplot-outliers", ...shared, d: dots, fill: paint });
      }
      s.cx[i] = x;
      s.cy[i] = median;
      setBox(s.bounds, i, x - half, y(box.max), x + half, y(box.min));
    }
    marks.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Boxplot"}: ${s.boxes.length} categories, ${s.count} finite samples.`,
  readPoint(s, i) {
    const box = s.boxes[i];
    if (!box) return null;
    const f = s.format,
      name = s.names[i]!;
    return {
      index: i,
      point: { ...box, seriesIndex: i, seriesName: name },
      text: box.count
        ? `${name}: median ${f(box.median)}, Q1 ${f(box.q1)}, Q3 ${f(box.q3)}, whiskers ${f(box.whiskerLow)} to ${f(box.whiskerHigh)}, ${box.outliers.length} outlier${box.outliers.length === 1 ? "" : "s"}.`
        : `${name}: No data`,
    };
  },
  navigate: (s, i, key) => navigateIndex(s.boxes.length, i, key),
  table: (s, page, size, format = s.format) =>
    pageOf(
      [
        "Category",
        "Count",
        "Missing",
        "Lower whisker",
        "Q1",
        "Median",
        "Q3",
        "Upper whisker",
        "Outliers",
      ],
      s.boxes.length,
      page,
      size,
      (i) => {
        const box = s.boxes[i]!;
        const values = [box.whiskerLow, box.q1, box.median, box.q3, box.whiskerHigh];
        return [
          s.names[i]!,
          String(box.count),
          String(box.missing),
          ...values.map((v) => (box.count ? format(v) : "No data")),
          outlierText(box, format),
        ];
      },
    ),
  createLookup: (s) => boxLookup(s),
  geometry: (s) => plotGeometry(s.plot, s.xDomain, s.yDomain),
  focusCoords: (s, i) => extensionFocusCoords(s, i),
};

export type BoxplotHost = ShellHost<BoxplotOptions, BoxplotPoint>;
type BoxplotFeature = AnyFeature<BoxplotHost>;

export function boxplot<const Features extends readonly BoxplotFeature[]>(
  element: HTMLElement,
  options: BoxplotOptions,
  extra: Omit<MountOptions<BoxplotOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<BoxplotOptions, BoxplotPoint, CapabilitiesOf<Features>>;
export function boxplot<const Features extends readonly BoxplotFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: BoxplotOptions,
  extra?: Omit<
    MountOptions<BoxplotOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<BoxplotOptions, BoxplotPoint>;
export function boxplot(
  element: HTMLElement,
  options: BoxplotOptions,
  extra?: Omit<MountOptions<BoxplotOptions, readonly BoxplotFeature[] | undefined>, "options">,
): ShellChart<BoxplotOptions, BoxplotPoint> {
  return mount(element, boxplotDriver, { ...extra, options });
}
