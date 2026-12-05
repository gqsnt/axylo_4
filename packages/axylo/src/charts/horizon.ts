import { mountCssChart as mount } from "./basic-core.js";
import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { TableDriver } from "../shell/runtime.js";
import {
  alignUnstacked,
  alignedKeyOf,
  alignedNavigate,
  alignedReading,
  alignedResolveKey,
  alignedTable,
  sourceIndex,
  type AlignedPoint,
  type AlignedSeries,
  type AlignedState,
} from "./aligned-core.js";
import { axes, inPlot, plotFor, plotGeometry, type AxisOptions } from "./basic-cartesian.js";
import { color, dotFocus, inRange, noHit, report, type BasicOptions } from "./basic-core.js";
import { coordinate, lowerBound, project, type Plot } from "./cartesian-core.js";
import { reduceColumns, reducible } from "./column-reduce.js";
import { adoptSeriesCursor, beginCursor } from "./cursor.js";
import { slotDomain } from "./extension-core.js";

export type HorizonSeries = Omit<AlignedSeries, "color">;

export interface HorizonOptions extends BasicOptions {
  readonly x: ArrayLike<number>;
  /** One compact lane per series, using the same x coordinates and a common magnitude scale. */
  readonly series: readonly HorizonSeries[];
  /** Number of magnitude bands for each sign, from 1 to 32. Defaults to 3. */
  readonly bands?: number;
  readonly positiveColor?: string;
  readonly negativeColor?: string;
  readonly xAxis?: AxisOptions;
}

export type HorizonPoint = AlignedPoint;

interface HorizonState extends AlignedState {
  readonly options: HorizonOptions;
  readonly bandCount: number;
}

const projectX = (s: HorizonState, plot: Plot, x: number): number =>
  project(x, s.xDomain, plot.left, plot.width);
const signs = [1, -1] as const;
const layerHeight = (value: number, band: number): number => Math.max(0, Math.min(1, value - band));

/**
 * Project one series once for all of its band and polarity folds, in band units (signed). A series with more
 * points than the plot has pixel columns is reduced to each column's first, lowest, highest and last point.
 */
function projectLane(
  s: HorizonState,
  plot: Plot,
  values: ArrayLike<number>,
  px: Float64Array,
  v: Float64Array,
): number {
  const count = s.x.length;
  for (let rank = 0; rank < count; rank++) {
    const row = sourceIndex(s, rank),
      value = values[row]!;
    px[rank] = projectX(s, plot, s.x[row]!);
    v[rank] = Number.isFinite(value) ? (value / s.peak) * s.bandCount : NaN;
  }
  return reducible(count, plot.width) ? reduceColumns(px, v, count) : count;
}

/** Clip a signed piecewise-linear series at both band edges before folding it onto the baseline. */
function fold(
  px: Float64Array,
  values: Float64Array,
  count: number,
  band: number,
  sign: 1 | -1,
  baseline: number,
  height: number,
): string {
  let d = "",
    first = 0,
    lastX = 0,
    last = NaN,
    run = 0,
    active = false;
  const base = coordinate(baseline),
    upper = band + 1;
  const y = (v: number) => coordinate(baseline - layerHeight(v, band) * height);
  const close = () => {
    if (active) d += `V${base}H${coordinate(first)}Z`;
    active = false;
  };
  const end = () => {
    if (run === 1 && last > band) d += `M${coordinate(lastX - 1)},${base}V${y(last)}h2V${base}Z`;
    close();
    run = 0;
  };
  for (let rank = 0; rank < count; rank++) {
    const value = values[rank]!;
    if (value !== value) {
      end();
      continue;
    }
    const x = px[rank]!,
      v = value * sign;
    if (run++ && (last > band || v > band)) {
      const dx = x - lastX,
        dv = v - last;
      if (!active) {
        first = last > band ? lastX : lastX + ((band - last) / dv) * dx;
        d += `M${coordinate(first)},${y(last)}`;
        active = true;
      }
      if ((last < upper && v > upper) || (last > upper && v < upper))
        d += `L${coordinate(lastX + ((upper - last) / dv) * dx)},${y(upper)}`;
      if (v > band) d += `L${coordinate(x)},${y(v)}`;
      else {
        d += `L${coordinate(lastX + ((band - last) / dv) * dx)},${base}`;
        close();
      }
    }
    lastX = x;
    last = v;
  }
  end();
  return d;
}

export const horizonDriver: TableDriver<HorizonOptions, HorizonState, HorizonPoint> = {
  kind: "horizon",
  cssTheme: true,
  adoptSvg: adoptSeriesCursor,
  preservesOverlay: true,
  defaultLookupMode: "x",
  prepare(options, sink) {
    const bandCount = options.bands ?? 3;
    if (!Number.isInteger(bandCount) || bandCount < 1 || bandCount > 32) {
      report(
        sink,
        { code: "AX150", severity: "warning", field: "bands" },
        __DEV__ ? "Use a whole number of bands between 1 and 32." : "",
      );
      return { ok: false };
    }
    const state = alignUnstacked(options, sink, options.x, options.series);
    if (!state) return { ok: false };
    return { ok: true, dirty: 31, state: { ...state, options, bandCount } };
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
      slotDomain(s.ys.length),
      undefined,
      s.names,
      undefined,
      true,
      true,
    );
    const marks = beginCursor(group);
    if (!s.x.length) {
      marks.finish();
      return;
    }
    const height = plot.height / s.ys.length;
    const positive = s.options.positiveColor ?? color(0),
      negative = s.options.negativeColor ?? color(1);
    const px = new Float64Array(s.x.length),
      folded = new Float64Array(s.x.length);
    for (const [i, values] of s.ys.entries()) {
      const baseline = plot.top + (i + 1) * height,
        count = projectLane(s, plot, values, px, folded);
      for (let band = 0; band < s.bandCount; band++) {
        for (const sign of signs) {
          const d = fold(px, folded, count, band, sign, baseline, height);
          if (d)
            marks.write("path", {
              class: "axylo-horizon-band",
              d,
              "data-series": i,
              "data-band": band + 1,
              "data-polarity": sign > 0 ? "positive" : "negative",
              fill: sign > 0 ? positive : negative,
              "fill-opacity": 0.24 + 0.48 * (band / s.bandCount),
            });
        }
      }
      marks.write("path", {
        class: "axylo-horizon-baseline",
        "data-series": i,
        d: `M${plot.left},${coordinate(baseline)}h${plot.width}`,
        fill: "none",
        stroke: "var(--axylo-axis, var(--axylo-default-axis, #5f6470))",
        "stroke-opacity": 0.55,
        "stroke-width": 1,
        "shape-rendering": "crispEdges",
      });
    }
    marks.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Horizon"}: ${s.ys.length} series, ${s.x.length} positions, ${s.bandCount} bands per sign.`,
  readPoint: (s, i) => alignedReading(s, i, true),
  navigate: alignedNavigate,
  table: alignedTable,
  createLookup(s) {
    const { plot, x, ys } = s;
    if (!plot || !x.length || !ys.length) return { hit: noHit };
    const position = (r: number) => projectX(s, plot, x[sourceIndex(s, r)]!);
    return {
      hit(px, py) {
        if (!inPlot(plot, px, py)) return null;
        const series = Math.min(
          ys.length - 1,
          Math.floor(((py - plot.top) / plot.height) * ys.length),
        );
        let rank = lowerBound(x.length, px, position);
        if (rank && (rank === x.length || px - position(rank - 1) <= position(rank) - px)) rank--;
        if (!Number.isFinite(ys[series]![sourceIndex(s, rank)])) return null;
        return { index: rank * ys.length + series, distance: Math.abs(px - position(rank)) };
      },
    };
  },
  // X is shared, but folded screen y has no invertible value scale.
  geometry: (s) => plotGeometry(s.plot, s.xDomain),
  focusCoords(s, i) {
    const { plot, ys } = s;
    if (!plot || !inRange(i, s.x.length * ys.length)) return null;
    const series = i % ys.length,
      row = sourceIndex(s, Math.floor(i / ys.length));
    const value = ys[series]![row]!;
    if (!Number.isFinite(value)) return null;
    const magnitude = (Math.abs(value) / s.peak) * s.bandCount;
    const fill = layerHeight(magnitude, Math.max(Math.ceil(magnitude) - 1, 0));
    const height = plot.height / ys.length;
    return dotFocus(projectX(s, plot, s.x[row]!), plot.top + (series + 1 - fill) * height);
  },
  keyOf: alignedKeyOf,
  resolveKey: alignedResolveKey,
};

export type HorizonHost = ShellHost<HorizonOptions, HorizonPoint>;
type HorizonFeature = AnyFeature<HorizonHost>;

export function horizon<const Features extends readonly HorizonFeature[]>(
  element: HTMLElement,
  options: HorizonOptions,
  extra: Omit<MountOptions<HorizonOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<HorizonOptions, HorizonPoint, CapabilitiesOf<Features>>;
export function horizon<const Features extends readonly HorizonFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: HorizonOptions,
  extra?: Omit<
    MountOptions<HorizonOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<HorizonOptions, HorizonPoint>;
export function horizon(
  element: HTMLElement,
  options: HorizonOptions,
  extra?: Omit<MountOptions<HorizonOptions, readonly HorizonFeature[] | undefined>, "options">,
): ShellChart<HorizonOptions, HorizonPoint> {
  return mount(element, horizonDriver, { ...extra, options });
}
