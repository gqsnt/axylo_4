import { mountCssChart as mount } from "./basic-core.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import type { BoxSummary } from "../stats.js";
import { boxSummary, DEFAULT_WHISKER_FACTOR } from "../stats/box.js";
import type { AxisOptions } from "./basic-cartesian.js";
import {
  adoptDistributions,
  navigateDistribution,
  distributionGeometry,
  prepareDistributions,
  renderDistributions,
  type DistributionState,
} from "./distribution-frame.js";
import { diskPath, pageOf, report, type BasicOptions } from "./basic-core.js";
import { boxLookup, extensionFocusCoords, setBox } from "./extension-core.js";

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

interface BoxplotState extends DistributionState<BoxplotOptions> {
  readonly boxes: readonly BoxSummary[];
}

function outlierText(box: BoxSummary, format: NumberText): string {
  let text = "";
  for (const value of box.outliers) text += (text ? ", " : "") + format(value);
  return text;
}

export const boxplotDriver: TableDriver<BoxplotOptions, BoxplotState, BoxplotPoint> = {
  kind: "boxplot",
  cssTheme: true,
  adoptSvg: adoptDistributions,
  preservesOverlay: true,
  navigate: navigateDistribution,
  createLookup: boxLookup,
  geometry: distributionGeometry,
  focusCoords: extensionFocusCoords,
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
    const boxes: BoxSummary[] = [];
    return prepareDistributions(options, sink, { boxes }, (values, include) => {
      const box = boxSummary(values, factor);
      if (box.count) include(box.min, box.max, box.count);
      boxes.push(box);
    });
  },
  measureAndRender(s, env, svg, dirty) {
    renderDistributions(s, env, svg, dirty, (i, x, band, paint, y, mark) => {
      const box = s.boxes[i]!;
      if (!box.count) return;
      const half = Math.min(24, band * 0.3),
        low = y(box.whiskerLow),
        high = y(box.whiskerHigh),
        top = y(box.q3),
        bottom = y(box.q1),
        median = y(box.median);
      const d = `M${x},${low}V${bottom}M${x},${top}V${high}M${x - half / 2},${low}h${half}M${x - half / 2},${high}h${half}`;
      mark("axylo-boxplot-whiskers", {
        d,
        fill: "none",
        stroke: paint,
      });
      mark(
        "axylo-boxplot-iqr",
        {
          x: x - half,
          y: top,
          width: half * 2,
          height: bottom - top,
          fill: paint,
          "fill-opacity": 0.2,
          stroke: paint,
        },
        "rect",
      );
      // Discrete data often puts the median on Q1 or Q3; the overhang keeps it a distinct tick, not a thicker edge.
      mark("axylo-boxplot-median", {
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
        mark("axylo-boxplot-outliers", { d: dots, fill: paint });
      }
      s.cx[i] = x;
      s.cy[i] = median;
      setBox(s.bounds, i, x - half, y(box.max), x + half, y(box.min));
    });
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
