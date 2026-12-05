import { mount } from "../shell/index.js";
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
import { kde, type KdeOptions, type KdeResult, type KdeSummary } from "../stats.js";
import {
  axes,
  numberText,
  plotFor,
  plotGeometry,
  safeFormat,
  type AxisOptions,
} from "./basic-cartesian.js";
import { color, nameOf, navigateIndex, pageOf, report, type BasicOptions } from "./basic-core.js";
import { coordinate, domainOf, project, type Domain, type Plot } from "./cartesian-core.js";
import { beginCursor } from "./cursor.js";
import {
  boxLookup,
  extensionFocusCoords,
  nanArray,
  reportGaps,
  setBox,
  slotDomain,
} from "./extension-core.js";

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

interface ViolinState {
  readonly options: ViolinOptions;
  readonly sink: DiagnosticSink;
  readonly names: readonly string[];
  readonly densities: readonly KdeResult[];
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly bounds: Float64Array;
  readonly cx: Float64Array;
  readonly cy: Float64Array;
  readonly format: NumberText;
  plot: Plot | null;
}

export const violinDriver: TableDriver<ViolinOptions, ViolinState, ViolinPoint> = {
  kind: "violin",
  cssTheme: true,
  preservesOverlay: true,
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
    let min = Infinity,
      max = -Infinity;
    const names: string[] = [];
    const densities: KdeResult[] = [];
    for (const [i, series] of options.series.entries()) {
      if (reportGaps(sink, `series[${i}].values`, series.values) && options.strict)
        return { ok: false };
      const result = kde(series.values, { bandwidth, points, normalize: "width" });
      const { grid } = result;
      if (grid.length) {
        min = Math.min(min, grid[0]!);
        max = Math.max(max, grid[grid.length - 1]!);
      }
      names.push(nameOf(series.name, i));
      densities.push(result);
    }
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        names,
        densities,
        xDomain: slotDomain(densities.length),
        yDomain: domainOf(min, max),
        bounds: nanArray(densities.length * 4),
        cx: nanArray(densities.length),
        cy: nanArray(densities.length),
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
    const band = plot.width / s.densities.length,
      half = band * 0.39;
    const y = (v: number) => project(v, s.yDomain, plot.top + plot.height, -plot.height);
    for (const [i, { grid, density, summary }] of s.densities.entries()) {
      if (!grid.length) continue;
      const x = plot.left + band * (i + 0.5);
      const paint = s.options.series[i]!.color ?? color(i);
      const shared = { "data-series": i, "data-index": i };
      let d = "";
      for (let j = 0; j < grid.length; j++)
        d += `${j ? "L" : "M"}${coordinate(x - half * density[j]!)},${coordinate(y(grid[j]!))}`;
      // The reverse traversal uses the same grid on the opposite side of the centre.
      for (let j = grid.length - 1; j >= 0; j--)
        d += `L${coordinate(x + half * density[j]!)},${coordinate(y(grid[j]!))}`;
      marks.write("path", {
        class: "axylo-violin-density",
        ...shared,
        d: d + "Z",
        fill: paint,
        "fill-opacity": 0.24,
        stroke: paint,
        "stroke-width": 1.5,
        "stroke-linejoin": "round",
      });
      if (s.options.inner !== false) {
        const r = Math.min(3, half / 3),
          median = y(summary.median);
        marks.write("path", {
          class: "axylo-violin-iqr",
          ...shared,
          d: `M${x},${y(summary.q1)}V${y(summary.q3)}`,
          stroke: paint,
          "stroke-width": r,
          "stroke-linecap": "round",
        });
        marks.write("path", {
          class: "axylo-violin-median",
          ...shared,
          d: `M${x - r},${median}h${r * 2}`,
          stroke: paint,
          "stroke-width": 2,
          "stroke-linecap": "round",
        });
      }
      s.cx[i] = x;
      s.cy[i] = y(summary.median);
      setBox(s.bounds, i, x - half, y(grid[0]!), x + half, y(grid[grid.length - 1]!));
    }
    marks.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Violin"}: ${s.densities.length} categories, ${s.densities.reduce((n, d) => n + d.summary.n, 0)} finite samples.`,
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
  navigate: (s, i, key) => navigateIndex(s.densities.length, i, key),
  table: (s, page, size, format = s.format) =>
    pageOf(
      ["Category", "Count", "Missing", "Minimum", "Q1", "Median", "Q3", "Maximum", "Bandwidth"],
      s.densities.length,
      page,
      size,
      (i) => {
        const { summary: d, bandwidth } = s.densities[i]!;
        return [
          s.names[i]!,
          String(d.n),
          String(d.missing),
          ...[d.min, d.q1, d.median, d.q3, d.max, bandwidth].map((v) =>
            d.n ? format(v) : "No data",
          ),
        ];
      },
    ),
  createLookup: (s) => boxLookup(s),
  geometry: (s) => plotGeometry(s.plot, s.xDomain, s.yDomain),
  focusCoords: (s, i) => extensionFocusCoords(s, i),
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
