import type { DiagnosticSink, NavigationKey, Prepared, RenderEnv } from "../shell/contracts.js";
import { retainSvg, type NumberText } from "../shell/runtime.js";
import {
  axes,
  numberText,
  plotFor,
  plotGeometry,
  safeFormat,
  type CartesianOptions,
} from "./basic-cartesian.js";
import type { KeyedMarks, SsrSeeds } from "../shell/adopt.js";
import { domainOf, project, type Domain, type Plot } from "./cartesian-core.js";
import { nanArray, reportGaps, slotDomain } from "./extension-core.js";
import { color, nameOf, navigateIndex, wrapPrepared } from "./basic-core.js";

interface DistributionOptions extends CartesianOptions {
  readonly series: readonly {
    readonly color?: string;
    readonly name?: string;
    readonly values: ArrayLike<number>;
  }[];
}

export interface DistributionState<O extends DistributionOptions = DistributionOptions> {
  readonly options: O;
  readonly sink: DiagnosticSink;
  readonly names: readonly string[];
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly count: number;
  readonly bounds: Float64Array;
  readonly cx: Float64Array;
  readonly cy: Float64Array;
  readonly format: NumberText;
  plot: Plot | null;
}

export function prepareDistributions<O extends DistributionOptions, T extends object>(
  options: O,
  sink: DiagnosticSink,
  results: T,
  collect: (
    values: ArrayLike<number>,
    include: (low: number, high: number, n: number) => void,
  ) => void,
): Prepared<DistributionState<O> & T> {
  let min = Infinity,
    max = -Infinity,
    count = 0;
  const include = (low: number, high: number, n: number) => {
    min = Math.min(min, low);
    max = Math.max(max, high);
    count += n;
  };
  const names: string[] = [];
  for (const [i, series] of options.series.entries()) {
    if (reportGaps(sink, `series[${i}].values`, series.values) && options.strict)
      return { ok: false };
    collect(series.values, include);
    names.push(nameOf(series.name, i));
  }
  const n = names.length;
  return wrapPrepared({
    ...results,
    options,
    sink,
    names,
    count,
    xDomain: slotDomain(n),
    yDomain: domainOf(min, max),
    bounds: nanArray(n * 4),
    cx: nanArray(n),
    cy: nanArray(n),
    format: safeFormat(options.yAxis?.format, sink, "yAxis.format", numberText),
    plot: null,
  });
}

const firstPass = new WeakMap<Element, KeyedMarks>();

export function adoptDistributions(svg: SVGSVGElement, _state: DistributionState, seeds: SsrSeeds) {
  seeds.keyed(svg, firstPass, retainSvg);
}
export const navigateDistribution = (s: DistributionState, i: number, key: NavigationKey) =>
  navigateIndex(s.names.length, i, key);
export const distributionGeometry = (s: DistributionState) =>
  plotGeometry(s.plot, s.xDomain, s.yDomain);

type Mark = (name: string, attrs: Record<string, string | number>, tag?: "rect" | "path") => void;
export function renderDistributions(
  s: DistributionState,
  env: RenderEnv,
  svg: SVGSVGElement,
  dirty: number,
  draw: (
    i: number,
    x: number,
    band: number,
    paint: string,
    y: (v: number) => number,
    mark: Mark,
  ) => void,
) {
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
  const marks = firstPass.get(group) ?? retainSvg(group),
    band = plot.width / s.names.length;
  let i = 0,
    key = 0;
  const y = (v: number) => project(v, s.yDomain, plot.top + plot.height, -plot.height);
  const mark: Mark = (cls, attrs, tag = "path") => {
    const props = { class: cls, "data-series": i, "data-index": i, ...attrs };
    marks.child(key++, tag, props);
  };
  for (; i < s.names.length; i++) {
    // All optional marks trail the primary glyph. Reserve their slots even when a category is empty.
    key = 4 * i;
    draw(i, plot.left + band * (i + 0.5), band, s.options.series[i]!.color ?? color(i), y, mark);
  }
  marks.finish();
}
