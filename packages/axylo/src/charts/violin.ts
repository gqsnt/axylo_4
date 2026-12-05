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
import type { KdeOptions, KdeResult, KdeSummary } from "../stats.js";
import { chartDensity } from "../stats/kde.js";
import type { AxisOptions } from "./basic-cartesian.js";
import {
  adoptDistributions,
  navigateDistribution,
  distributionGeometry,
  prepareDistributions,
  renderDistributions,
  type DistributionState,
} from "./distribution-frame.js";
import { pageOf, report, type BasicOptions } from "./basic-core.js";
import { coordinate } from "./cartesian-core.js";
import { BG_INK } from "./polar-core.js";
import { boxLookup, extensionFocusCoords, setBox } from "./extension-core.js";

export interface ViolinSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}

export interface ViolinOptions extends BasicOptions, Pick<KdeOptions, "bandwidth" | "points"> {
  /** One peak-normalized density per category, in display order. */
  readonly series: readonly ViolinSeries[];
  /** Draw the median and interquartile range. Defaults to true. */
  readonly inner?: boolean;
  readonly yAxis?: AxisOptions;
}

export interface ViolinPoint extends KdeSummary {
  readonly seriesIndex: number;
  readonly seriesName: string;
  readonly bandwidth: number;
}

interface ViolinState extends DistributionState<ViolinOptions> {
  readonly densities: readonly KdeResult[];
}

export const violinDriver: TableDriver<ViolinOptions, ViolinState, ViolinPoint> = {
  kind: "violin",
  cssTheme: true,
  adoptSvg: adoptDistributions,
  preservesOverlay: true,
  navigate: navigateDistribution,
  createLookup: boxLookup,
  geometry: distributionGeometry,
  focusCoords: extensionFocusCoords,
  prepare(options, sink) {
    const { bandwidth, points } = options;
    let field: string | undefined;
    if (bandwidth !== undefined && (!Number.isFinite(bandwidth) || bandwidth <= 0))
      field = "bandwidth";
    if (points !== undefined && (!Number.isInteger(points) || points < 2 || points > 4096))
      field = "points";
    if (field) {
      report(
        sink,
        { code: "AX150", severity: "warning", field },
        __DEV__ ? "Provide a positive finite bandwidth and a grid size between 2 and 4096." : "",
      );
      return { ok: false };
    }
    const densities: KdeResult[] = [];
    return prepareDistributions(options, sink, { densities }, (values, include) => {
      const result = chartDensity(values, bandwidth, points);
      const { grid } = result;
      if (grid.length) include(grid[0]!, grid[grid.length - 1]!, result.summary.n);
      densities.push(result);
    });
  },
  measureAndRender(s, env, svg, dirty) {
    renderDistributions(s, env, svg, dirty, (i, x, band, paint, y, mark) => {
      const { grid, density, summary } = s.densities[i]!;
      if (!grid.length) return;
      const half = band * 0.39;
      // A grid point is dropped while its half-width stays within 0.2 px of the last kept one; keeping the point
      // before each jump makes every dropped point lie within 0.4 px of the drawn chord, so a narrow violin costs
      // a few vertices instead of the full grid while wide ones keep every visible step.
      const last = grid.length - 1;
      let left = "",
        right = "",
        anchor = 0;
      const keep = (j: number) => {
        const w = half * density[j]!, cy = coordinate(y(grid[j]!));
        left += `${j ? "L" : "M"}${coordinate(x - w)},${cy}`;
        right = `L${coordinate(x + w)},${cy}${right}`;
      };
      keep(0);
      for (let j = 1; j <= last; j++) {
        if (j < last && Math.abs(half * (density[j]! - density[anchor]!)) < 0.2) continue;
        if (j - 1 > anchor) keep(j - 1);
        keep((anchor = j));
      }
      mark("axylo-violin-density", {
        d: left + right + "Z",
        fill: paint,
        "fill-opacity": 0.24,
        stroke: paint,
        "stroke-width": 1.5,
        "stroke-linejoin": "round",
      });
      if (s.options.inner !== false) {
        const r = Math.min(3, half / 3),
          median = y(summary.median);
        mark("axylo-violin-iqr", {
          d: `M${x},${y(summary.q1)}V${y(summary.q3)}`,
          stroke: paint,
          "stroke-width": r,
          "stroke-linecap": "round",
        });
        mark("axylo-violin-median", {
          d: `M${x - r},${median}h${r * 2}`,
          // The tick sits on the IQR bar, so the series paint would vanish into it (1:1). A surface-ink notch
          // reads as the median on any palette, in dark mode and without colour.
          stroke: BG_INK,
          "stroke-width": 2,
          "stroke-linecap": "round",
        });
      }
      s.cx[i] = x;
      s.cy[i] = y(summary.median);
      setBox(s.bounds, i, x - half, y(grid[0]!), x + half, y(grid[grid.length - 1]!));
    });
  },
  summary: (s) =>
    `${s.options.label ?? "Violin"}: ${s.densities.length} categories, ${s.count} finite samples.`,
  readPoint(s, i) {
    const result = s.densities[i];
    if (!result) return null;
    const { summary, bandwidth } = result,
      name = s.names[i]!,
      f = s.format;
    return {
      index: i,
      point: { ...summary, bandwidth, seriesIndex: i, seriesName: name },
      text: summary.n
        ? `${name}: median ${f(summary.median)}, Q1 ${f(summary.q1)}, Q3 ${f(summary.q3)}, ${summary.n} samples.`
        : `${name}: No data`,
    };
  },
  table: (s, page, size, raw?: NumberText, format = raw ?? s.format) =>
    pageOf(
      ["Category", "Count", "Missing", "Minimum", "Q1", "Median", "Q3", "Maximum", "Bandwidth"],
      s.densities.length,
      page,
      size,
      (i) => {
        const { summary: d, bandwidth } = s.densities[i]!;
        return [
          s.names[i]!,
          "" + d.n,
          "" + d.missing,
          ...[d.min, d.q1, d.median, d.q3, d.max, bandwidth].map((v) =>
            d.n ? format(v) : raw ? "" : "No data",
          ),
        ];
      },
    ),
};

export type ViolinHost = ShellHost<ViolinOptions, ViolinPoint>;
type ViolinFeature = AnyFeature<ViolinHost>;

export function violin<const Features extends readonly ViolinFeature[]>(
  element: HTMLElement,
  options: ViolinOptions,
  extra: Omit<MountOptions<ViolinOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<ViolinOptions, ViolinPoint, CapabilitiesOf<Features>>;
export function violin<const Features extends readonly ViolinFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: ViolinOptions,
  extra?: Omit<
    MountOptions<ViolinOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<ViolinOptions, ViolinPoint>;
export function violin(
  element: HTMLElement,
  options: ViolinOptions,
  extra?: Omit<MountOptions<ViolinOptions, readonly ViolinFeature[] | undefined>, "options">,
): ShellChart<ViolinOptions, ViolinPoint> {
  return mount(element, violinDriver, { ...extra, options });
}
