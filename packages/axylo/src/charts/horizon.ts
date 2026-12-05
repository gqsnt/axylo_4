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
import { visitLane } from "./column-reduce.js";
import { adoptCategoryMarks, categoryMarks } from "./category-marks.js";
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
const MAX_BANDS = 32;
const layerHeight = (value: number, band: number): number => Math.max(0, Math.min(1, value - band));

/** Clip a signed piecewise-linear series at both band edges before folding it onto the baseline. */
function fold(band: number, sign: 1 | -1, baseline: number, height: number) {
  let d = "",
    first = "",
    lastX = 0,
    last = NaN,
    run = 0;
  const base = coordinate(baseline),
    upper = band + 1;
  const y = (v: number) => coordinate(baseline - layerHeight(v, band) * height);
  const close = () => {
    if (first) d += `V${base}H${first}Z`;
    first = "";
  };
  return (x: number, value: number): string => {
    if (value !== value) {
      if (run === 1 && last > band) d += `M${coordinate(lastX - 1)},${base}V${y(last)}h2V${base}Z`;
      close();
      run = 0;
      return d;
    }
    const v = value * sign;
    if (run++ && (last > band || v > band)) {
      const dx = x - lastX,
        dv = v - last;
      if (!first) {
        first = coordinate(last > band ? lastX : lastX + ((band - last) / dv) * dx);
        d += `M${first},${y(last)}`;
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
    return d;
  };
}

export const horizonDriver: TableDriver<HorizonOptions, HorizonState, HorizonPoint> = {
  kind: "horizon",
  cssTheme: true,
  adoptSvg: adoptCategoryMarks,
  preservesOverlay: true,
  defaultLookupMode: "x",
  prepare(options, sink) {
    const bandCount = options.bands ?? 3;
    if (!Number.isInteger(bandCount) || bandCount < 1 || bandCount > MAX_BANDS) {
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
    const marks = categoryMarks(group);
    if (!s.x.length) {
      marks.finish();
      return;
    }
    const height = plot.height / s.ys.length;
    const positive = s.options.positiveColor ?? color(0),
      negative = s.options.negativeColor ?? color(1);
    for (const [i, values] of s.ys.entries()) {
      const baseline = plot.top + (i + 1) * height;
      // Feed the folds together so the reduced lane never needs a replay buffer.
      const folds: ReturnType<typeof fold>[] = [];
      for (let band = 0; band < s.bandCount; band++) {
        folds.push(fold(band, 1, baseline, height), fold(band, -1, baseline, height));
      }
      visitLane(
        s.x,
        values,
        s.order,
        plot.width,
        (x) => projectX(s, plot, x),
        (value) => (value / s.peak) * s.bandCount,
        (x, value) => {
          for (const add of folds) add(x, value);
        },
      );
      // Each lane reserves both signs of every allowed band. Baseline keys are negative.
      for (let slot = 0; slot < folds.length; slot++) {
        // A final gap closes the last run exactly as an interior gap does.
        const d = folds[slot]!(0, NaN),
          band = Math.floor(slot / 2);
        if (d)
          marks.child(i * 2 * MAX_BANDS + slot, "path", {
            class: "axylo-horizon-band",
            d,
            "data-series": i,
            "data-band": band + 1,
            "data-polarity": slot % 2 ? "negative" : "positive",
            fill: slot % 2 ? negative : positive,
            // Band k only paints where k-1 is full, so opacities compound; this makes the stacked ink 0.8(k+1)/B,
            // one even step per band, instead of a 0.24 peak at one band and indistinguishable tops at many.
            "fill-opacity": 0.8 / (s.bandCount - 0.8 * band),
          });
      }
      marks.child(-i - 1, "path", {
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
