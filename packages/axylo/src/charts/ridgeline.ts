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
import { chartDensity } from "../stats/kde.js";
import { alignUnstacked, type AlignedSeries } from "./aligned-core.js";
import {
  axes,
  cloudProjection as projection,
  inPlot,
  numberText,
  plotFor,
  plotGeometry,
  xReadout,
  type AxisOptions,
} from "./basic-cartesian.js";
import {
  color,
  diskPath,
  dotFocus,
  inRange,
  nameOf,
  navigateIndex,
  noHit,
  pageOf,
  report,
  type BasicOptions,
} from "./basic-core.js";
import {
  coordinate,
  domainOf,
  lowerBound,
  project,
  xValueText,
  type Domain,
  type Plot,
} from "./cartesian-core.js";
import { visitLane } from "./column-reduce.js";
import { adoptCategoryMarks, categoryMarks } from "./category-marks.js";
import { reportGaps } from "./extension-core.js";

export type RidgelineSeries = AlignedSeries;

export interface RidgelineOptions extends BasicOptions {
  /** Shared x coordinates for sampled series. Without x, estimate a density from each series' samples. */
  readonly x?: ArrayLike<number>;
  readonly series: readonly RidgelineSeries[];
  /** Fraction of a ridge's height shared with the next lane. Defaults to 0.45. */
  readonly overlap?: number;
  readonly xAxis?: AxisOptions;
}

export interface RidgelinePoint {
  readonly seriesIndex: number;
  readonly seriesName: string;
  readonly pointIndex: number;
  readonly x: number;
  /** Original value in series mode, peak-normalized density in sample mode. */
  readonly y: number;
}

interface Lane {
  readonly x: ArrayLike<number>;
  readonly values: ArrayLike<number>;
  readonly order: Uint32Array | null;
  readonly start: number;
  readonly end: number;
  readonly name: string;
  readonly paint: string;
}

interface RidgelineState {
  readonly options: RidgelineOptions;
  readonly sink: DiagnosticSink;
  readonly lanes: readonly Lane[];
  readonly names: readonly string[];
  readonly xDomain: Domain;
  readonly valueDomain: Domain;
  readonly formatX: NumberText;
  readonly count: number;
  readonly positions: number;
  readonly overlap: number;
  plot: Plot | null;
  height: number;
  step: number;
}

const sourceAt = (lane: Lane, rank: number): number => lane.order?.[rank] ?? rank;
const laneAt = (s: RidgelineState, index: number): number =>
  lowerBound(s.lanes.length, index + 1, (i) => s.lanes[i]!.end);

const projectX = (s: RidgelineState, plot: Plot, x: number): number =>
  project(x, s.xDomain, plot.left, plot.width);
const projectY = (s: RidgelineState, plot: Plot, i: number, y: number): number =>
  project(y, s.valueDomain, plot.top + i * s.step + s.height, -s.height);

function nearestRank(lane: Lane, x: number, position: (x: number) => number): number {
  const xAt = (rank: number) => position(lane.x[sourceAt(lane, rank)]!);
  const next = lowerBound(lane.x.length, x, xAt);
  if (!next) return 0;
  if (next === lane.x.length || x - xAt(next - 1) <= xAt(next) - x) return next - 1;
  return next;
}

function ridgePaths(s: RidgelineState, plot: Plot, lane: Lane, i: number) {
  const py = projection(s.valueDomain, plot.top + i * s.step + s.height, -s.height);
  const baseline = coordinate(py(0));
  let fill = "",
    stroke = "",
    dots = "",
    run = "",
    startX = 0,
    lastX = 0,
    lastY = 0,
    length = 0;
  const close = () => {
    if (length === 1) dots += diskPath(lastX - 2, lastY, 2);
    if (length > 1) {
      stroke += run;
      fill += `${run}V${baseline}H${startX}Z`;
    }
    length = 0;
  };
  visitLane(
    lane.x,
    lane.values,
    lane.order,
    plot.width,
    projection(s.xDomain, plot.left, plot.width),
    py,
    (x, y) => {
      if (y !== y) {
        close();
        return;
      }
      const sx = coordinate(x),
        sy = coordinate(y);
      if (!length++) {
        run = `M${sx},${sy}`;
        startX = x;
      } else {
        // Horizontal endpoint tangents keep the interpolant smooth and inside the range of its endpoints.
        const mid = coordinate((lastX + x) / 2);
        run += `C${mid},${coordinate(lastY)} ${mid},${sy} ${sx},${sy}`;
      }
      lastX = x;
      lastY = y;
    },
  );
  close();
  return { fill, stroke, dots };
}

export const ridgelineDriver: TableDriver<RidgelineOptions, RidgelineState, RidgelinePoint> = {
  kind: "ridgeline",
  cssTheme: true,
  adoptSvg: adoptCategoryMarks,
  preservesOverlay: true,
  prepare(options, sink) {
    const overlap = options.overlap ?? 0.45;
    if (!Number.isFinite(overlap) || overlap < 0 || overlap >= 1) {
      report(
        sink,
        { code: "AX150", severity: "warning", field: "overlap" },
        __DEV__ ? "Overlap must be at least zero and less than one." : "",
      );
      return { ok: false };
    }
    const aligned = options.x
      ? alignUnstacked(options, sink, options.x, options.series)
      : null;
    if (options.x && !aligned) return { ok: false };
    let min = Infinity,
      max = -Infinity,
      count = 0,
      positions = 0;
    const lanes: Lane[] = [];
    for (const [i, series] of options.series.entries()) {
      if (!aligned && reportGaps(sink, `series[${i}].values`, series.values) && options.strict)
        return { ok: false };
      const density = aligned ? null : chartDensity(series.values);
      const x = aligned?.x ?? density!.grid;
      const values = aligned ? series.values : density!.density;
      const start = count;
      // Keep an empty lane in the table so every category label has an accessible equivalent.
      count += Math.max(1, x.length);
      positions += x.length;
      if (density?.grid.length) {
        min = Math.min(min, x[0]!);
        max = Math.max(max, x[x.length - 1]!);
      }
      lanes.push({
        x,
        values,
        start,
        end: count,
        order: aligned?.order ?? null,
        name: nameOf(series.name, i),
        paint: series.color ?? color(i),
      });
    }
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        lanes,
        count,
        positions,
        overlap,
        names: lanes.map((l) => l.name),
        formatX: aligned?.formatX ?? xReadout(options, sink, (x) => xValueText(x, numberText)),
        xDomain: aligned?.xDomain ?? domainOf(min, max, false),
        valueDomain: aligned?.yDomain ?? [0, 1],
        plot: null,
        step: 0,
        height: 0,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
    const laneCount = s.lanes.length,
      stride = 1 - s.overlap;
    s.height = plot.height / (1 + Math.max(0, laneCount - 1) * stride);
    s.step = s.height * stride;
    // A mid-band label lands next to the previous lane's baseline once ridges overlap, so each
    // name instead sits on its own ridge's ground line; the frame draws text 4 px below the tick.
    const lift = Math.min(4, s.height / 2) / s.step;
    const group = axes(
      svg,
      env,
      plot,
      s.options,
      s.sink,
      s.xDomain,
      [lift - 1 / stride, Math.max(0, laneCount - 1) + lift],
      undefined,
      s.names,
      undefined,
      true,
      true,
    );
    const marks = categoryMarks(group);
    for (const [i, lane] of s.lanes.entries()) {
      const { fill, stroke, dots } = ridgePaths(s, plot, lane, i);
      const key = 3 * i;
      if (fill)
        marks.child(key, "path", {
          class: "axylo-ridgeline-area",
          "data-series": i,
          d: fill,
          fill: lane.paint,
          "fill-opacity": 0.34,
        });
      if (stroke)
        marks.child(key + 1, "path", {
          class: "axylo-ridgeline-stroke",
          "data-series": i,
          d: stroke,
          fill: "none",
          stroke: lane.paint,
          "stroke-width": 1.5,
        });
      if (dots)
        marks.child(key + 2, "path", {
          class: "axylo-ridgeline-point",
          "data-series": i,
          d: dots,
          fill: lane.paint,
        });
    }
    marks.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Ridgeline"}: ${s.lanes.length} ${s.options.x ? "series" : "densities"}, ${s.positions} positions.`,
  readPoint(s, index) {
    if (!inRange(index, s.count)) return null;
    const seriesIndex = laneAt(s, index),
      lane = s.lanes[seriesIndex]!;
    const pointIndex = sourceAt(lane, index - lane.start);
    const x = lane.x[pointIndex] ?? NaN,
      y = lane.values[pointIndex] ?? NaN;
    return {
      index,
      point: { seriesIndex, seriesName: lane.name, pointIndex, x, y },
      text: lane.x.length
        ? `${lane.name}, ${s.formatX(x)}: ${numberText(y)}`
        : `${lane.name}: No data`,
    };
  },
  navigate(s, index, key) {
    if (inRange(index, s.count) && key.startsWith("Arrow")) {
      const i = laneAt(s, index),
        lane = s.lanes[i]!;
      if (key === "ArrowLeft") return Math.max(lane.start, index - 1);
      if (key === "ArrowRight") return Math.min(lane.end - 1, index + 1);
      const direction = key === "ArrowUp" ? -1 : 1;
      for (let j = i + direction; j >= 0 && j < s.lanes.length; j += direction) {
        const next = s.lanes[j]!;
        if (next.x.length) {
          const x = lane.x[sourceAt(lane, index - lane.start)] ?? next.x[sourceAt(next, 0)]!;
          return next.start + nearestRank(next, x, (v) => v);
        }
      }
      return index;
    }
    return navigateIndex(s.count, index, key);
  },
  table: (s, page, size, format) =>
    pageOf(
      ["Series", "X", s.options.x ? "Value" : "Relative density"],
      s.count,
      page,
      size,
      (index) => {
        const lane = s.lanes[laneAt(s, index)]!,
          row = sourceAt(lane, index - lane.start);
        // Either formatter names a missing number itself: "No data" on screen, an empty cell in CSV, where
        // a placeholder would turn the whole column into text.
        const y = format ?? numberText,
          none = y(NaN);
        if (!lane.x.length) return [lane.name, none, none];
        return [lane.name, (format ?? s.formatX)(lane.x[row]!), y(lane.values[row]!)];
      },
    ),
  createLookup(s) {
    const { plot } = s;
    if (!plot || !s.count) return { hit: noHit };
    return {
      hit(x, y) {
        if (!inPlot(plot, x, y)) return null;
        let best = -1,
          distance = Infinity;
        const toX = (v: number) => projectX(s, plot, v);
        // Where filled lanes intersect, the lower painted lane is visually foremost.
        for (let i = s.lanes.length - 1; i >= 0; i--) {
          const lane = s.lanes[i]!,
            top = plot.top + i * s.step;
          if (!lane.x.length || y < top || y > top + s.height) continue;
          const rank = nearestRank(lane, x, toX),
            row = sourceAt(lane, rank),
            value = lane.values[row]!;
          if (!Number.isFinite(value)) continue;
          const edge = projectY(s, plot, i, value),
            base = projectY(s, plot, i, 0);
          const dy = Math.max(Math.min(edge, base) - y, y - Math.max(edge, base), 0);
          const dx = Math.abs(toX(lane.x[row]!) - x);
          const d = Math.hypot(dx, dy);
          if (d < distance) {
            best = lane.start + rank;
            distance = d;
          }
        }
        return best < 0 ? null : { index: best, distance };
      },
    };
  },
  geometry: (s) => plotGeometry(s.plot, s.xDomain),
  focusCoords(s, index) {
    const { plot } = s;
    if (!plot || !inRange(index, s.count)) return null;
    const i = laneAt(s, index),
      lane = s.lanes[i]!,
      row = sourceAt(lane, index - lane.start);
    return lane.x.length
      ? dotFocus(projectX(s, plot, lane.x[row]!), projectY(s, plot, i, lane.values[row]!))
      : null;
  },
};

export type RidgelineHost = ShellHost<RidgelineOptions, RidgelinePoint>;
type RidgelineFeature = AnyFeature<RidgelineHost>;

export function ridgeline<const Features extends readonly RidgelineFeature[]>(
  element: HTMLElement,
  options: RidgelineOptions,
  extra: Omit<MountOptions<RidgelineOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<RidgelineOptions, RidgelinePoint, CapabilitiesOf<Features>>;
export function ridgeline<
  const Features extends readonly RidgelineFeature[] | undefined = undefined,
>(
  element: HTMLElement,
  options: RidgelineOptions,
  extra?: Omit<
    MountOptions<RidgelineOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<RidgelineOptions, RidgelinePoint>;
export function ridgeline(
  element: HTMLElement,
  options: RidgelineOptions,
  extra?: Omit<MountOptions<RidgelineOptions, readonly RidgelineFeature[] | undefined>, "options">,
): ShellChart<RidgelineOptions, RidgelinePoint> {
  return mount(element, ridgelineDriver, { ...extra, options });
}
