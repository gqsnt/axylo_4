import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import { svgChild, report, noHit } from "./basic-core.js";
import { axes, boxPath, inPlot, inRange, numberText, plotFor, pointFocusCoords, type CartesianOptions } from "./basic-cartesian.js";
import {
  align,
  alignedFocusCoords,
  alignedGeometry,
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
import { lowerBound, project, type Domain } from "./cartesian-core.js";

type Positions =
  | { readonly categories: readonly string[]; readonly x?: never }
  | { readonly x: ArrayLike<number>; readonly categories?: never };
type BarData = Positions & { readonly series: readonly AlignedSeries[] };
interface BarSettings extends CartesianOptions {
  readonly orientation?: "vertical" | "horizontal";
  readonly mode?: "grouped" | "stacked";
}
export type BarOptions = BarSettings & (BarData | { readonly data: BarData });
export interface BarPoint extends AlignedPoint {
  readonly category?: string;
}
interface BarState extends AlignedState {
  readonly options: BarOptions;
  readonly categoryDomain: Domain;
  readonly band: number;
  dense: boolean;
  outline?: (index: number) => string | null;
}

export const barDriver: TableDriver<BarOptions, BarState, BarPoint> = {
  cssTheme: true,
  kind: "bar",
  defaultLookupMode: "x",
  prepare(options, sink) {
    const { x, categories, series } = "data" in options ? options.data : options;
    const positions = x ?? Uint32Array.from({ length: categories!.length }, (_, i) => i);
    const state = align(options, sink, positions, categories, series, options.mode === "stacked");
    if (!state) return { ok: false };
    const n = positions.length;
    const at = (i: number): number => positions[sourceIndex(state, i)]!;
    let band = n > 1 ? Infinity : 1;
    for (let i = 1; i < n; i++) band = Math.min(band, at(i) - at(i - 1));
    if (!Number.isFinite(band)) band = Number.MAX_VALUE;
    const pad = band / 2;
    const max = Number.MAX_VALUE;
    const categoryDomain: Domain =
      options.xDomain ??
      (n ? [Math.max(-max, at(0) - pad), Math.min(max, at(n - 1) + pad)] : [0, 1]);
    return {
      ok: true,
      dirty: 31,
      state: {
        ...state,
        options,
        band,
        dense: false,
        categoryDomain: categoryDomain[0] < categoryDomain[1] ? categoryDomain : state.xDomain,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    s.outline = undefined;
    if (!plot) return;
    const horizontal = s.options.orientation === "horizontal";
    const { categoryDomain, yDomain, options, categories } = s;
    const xDomain = horizontal ? yDomain : categoryDomain;
    const screenY = horizontal ? categoryDomain : yDomain;
    const group = axes(
      svg,
      env,
      plot,
      horizontal ? { ...options, xAxis: options.yAxis, yAxis: options.xAxis } : options,
      s.sink,
      xDomain,
      screenY,
      horizontal ? undefined : categories,
      horizontal ? categories : undefined,
      horizontal ? "x" : "y",
      horizontal,
    );
    const along = horizontal ? plot.height : plot.width;
    const across = horizontal ? plot.width : plot.height;
    const catStart = horizontal ? plot.top : plot.left;
    const valStart = horizontal ? plot.left : plot.top + plot.height;
    const valSpan = horizontal ? across : -across;
    const valuePixel = (v: number): number => project(v, yDomain, valStart, valSpan);
    const ratio = env.dpr ?? (svg.ownerDocument.defaultView?.devicePixelRatio || 1);
    const columns = Math.ceil(along * ratio);
    const visible = Math.max(
      0,
      lowerBound(s.x.length, categoryDomain[1], (i) => s.x[sourceIndex(s, i)]!) -
        lowerBound(s.x.length, categoryDomain[0], (i) => s.x[sourceIndex(s, i)]!) +
        1,
    );
    const dense = s.x.length > 0 && visible * (s.positive ? 1 : s.ys.length) > columns;
    if (dense && !s.dense)
      report(
        s.sink,
        { code: "AX132", severity: "hint" },
        __DEV__ ? "Bars share device columns. Each column shows the range of its bars." : "",
      );
    s.dense = dense;
    const baseline = valuePixel(0);
    const axis = horizontal
      ? `M${baseline},${plot.top}v${plot.height}`
      : `M${plot.left},${baseline}h${plot.width}`;
    svgChild(group, "path", {
      class: "axylo-zero",
      d: axis,
      stroke: "var(--axylo-axis, var(--axylo-default-axis, currentColor))",
      fill: "none",
    });
    const seriesCount = s.positive ? 1 : s.ys.length;
    const span = categoryDomain[1] - categoryDomain[0];
    const band =
      0.82 *
      along *
      (Number.isFinite(span)
        ? s.band / span
        : s.band / 2 / (categoryDomain[1] / 2 - categoryDomain[0] / 2));
    const width = band / seriesCount;
    const barLeft = (i: number, series: number): number =>
      project(s.x[i]!, categoryDomain, catStart, along) - band / 2 + (s.positive ? 0 : series * width);
    const rect = (lo: number, hi: number, start: number, end: number): string => {
      const a = valuePixel(Math.min(yDomain[1], Math.max(yDomain[0], start)));
      const b = valuePixel(Math.min(yDomain[1], Math.max(yDomain[0], end)));
      return horizontal
        ? boxPath(Math.min(a, b), lo, Math.abs(b - a), hi - lo)
        : boxPath(lo, Math.min(a, b), hi - lo, Math.abs(b - a));
    };
    s.outline = (index) => {
      const count = s.bands.length;
      if (!count || !inRange(index, s.x.length * count)) return null;
      const series = index % count, i = sourceIndex(s, (index / count) | 0);
      const { start, end } = s.bands[series]!;
      const left = barLeft(i, series), lo = Math.max(left, catStart), hi = Math.min(left + width, catStart + along);
      return hi > lo && Number.isFinite(end[i]) ? rect(lo, hi, start?.[i] ?? 0, end[i]!) : null;
    };
    // Keep signs separate so a column never fills an empty interval across zero. Reuse the
    // envelopes across series because only one series is encoded at a time.
    const low = dense && s.bands.length ? new Float64Array(columns * 2) : null;
    const high = low && new Float64Array(low.length);
    s.bands.forEach(({ start, end }, series) => {
      let d = "";
      low?.fill(Infinity);
      high?.fill(-Infinity);
      for (let rank = 0; rank < s.x.length; rank++) {
        const i = sourceIndex(s, rank);
        const value = end[i]!;
        if (!Number.isFinite(value)) continue;
        const left = barLeft(i, series);
        const right = left + width;
        if (right <= catStart || left >= catStart + along) continue;
        const base = start ? start[i]! : 0;
        if (!low) {
          d += rect(left, right, base, value);
          continue;
        }
        const first = Math.max(0, Math.floor((left - catStart) * ratio));
        const last = Math.min(columns, Math.ceil((right - catStart) * ratio));
        const sign = s.ys[series]![i]! < 0 ? columns : 0;
        for (let column = first; column < last; column++) {
          const k = column + sign;
          low[k] = Math.min(low[k]!, base, value);
          high![k] = Math.max(high![k]!, base, value);
        }
      }
      if (low)
        for (let k = 0; k < low.length; k++) {
          if (!Number.isFinite(low[k])) continue;
          const p = catStart + (k % columns) / ratio;
          d += rect(p, Math.min(catStart + along, p + 1 / ratio), low[k]!, high![k]!);
        }
      if (d) svgChild(group, "path", { d, class: "axylo-bar", "data-series": series, fill: s.colors[series]! });
    });
  },
  summary: (s) =>
    `${s.options.label ?? "Bar chart"}: ${s.ys.length} series, ${s.x.length} categories, value axis from ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}.`,
  readPoint(s, index) {
    const reading = alignedReading(s, index);
    const category = reading && s.categories?.[reading.point.pointIndex];
    return reading && category != null
      ? { ...reading, point: { ...reading.point, category } }
      : reading;
  },
  navigate: alignedNavigate,
  table: alignedTable,
  createLookup(s) {
    const { plot, categoryDomain, yDomain } = s;
    if (!plot || !s.x.length || !s.ys.length) return { hit: noHit };
    const horizontal = s.options.orientation === "horizontal";
    const at = (k: number): number => s.x[sourceIndex(s, k)]!;
    const span = horizontal ? plot.height : plot.width;
    const origin = horizontal ? plot.top : plot.left;
    const center = (k: number): number => project(at(k), categoryDomain, origin, span);
    const domainSpan = categoryDomain[1] - categoryDomain[0];
    const half =
      (span / 2) *
      (Number.isFinite(domainSpan)
        ? s.band / domainSpan
        : s.band / 2 / (categoryDomain[1] / 2 - categoryDomain[0] / 2));
    return {
      hit(x, y, mode) {
        if (!inPlot(plot, x, y)) return null;
        const cat = horizontal ? y : x;
        const value = horizontal ? x : y;
        const n = s.x.length;
        let rank = Math.min(n - 1, lowerBound(n, cat, center));
        if (rank && cat - center(rank - 1) < center(rank) - cat) rank--;
        const catDist = Math.abs(center(rank) - cat);
        if (catDist > half) return null;
        const i = sourceIndex(s, rank);
        let distance = Infinity,
          best = -1;
        for (let series = 0; series < s.bands.length; series++) {
          const { start, end } = s.bands[series]!;
          if (!Number.isFinite(end[i])) continue;
          const from = horizontal ? plot.left : plot.top + plot.height;
          const size = horizontal ? plot.width : -plot.height;
          const a = project(start ? start[i]! : 0, yDomain, from, size),
            b = project(end[i]!, yDomain, from, size);
          const delta = Math.max(0, Math.min(a, b) - value, value - Math.max(a, b));
          const group = s.positive
            ? 0
            : Math.abs(
                cat - (center(rank) + 2 * half * 0.82 * ((series + 0.5) / s.bands.length - 0.5)),
              );
          const d = Math.hypot(delta, group);
          if (d < distance) {
            distance = d;
            best = series;
          }
        }
        return best < 0
          ? null
          : { index: rank * s.ys.length + best, distance: mode === "x" ? catDist : distance };
      },
    };
  },
  geometry: (s) =>
    s.options.orientation === "horizontal"
      ? alignedGeometry(s, s.yDomain, s.categoryDomain)
      : alignedGeometry(s, s.categoryDomain, s.yDomain),
  focusCoords(s, index) {
    if (s.options.orientation !== "horizontal") return alignedFocusCoords(s, index, s.categoryDomain);
    const c = s.ys.length;
    if (!c || !inRange(index, s.x.length * c)) return null;
    const i = sourceIndex(s, (index / c) | 0);
    return pointFocusCoords(s.plot, s.bands[index % c]!.end[i]!, s.x[i]!, s.yDomain, [
      s.categoryDomain[1],
      s.categoryDomain[0],
    ]);
  },
  hoverPath: (s, i) => s.outline?.(i) ?? null,
  keyOf: alignedKeyOf,
  resolveKey: alignedResolveKey,
};

export type BarHost = ShellHost<BarOptions, BarPoint>;
type BarFeature = AnyFeature<BarHost>;

export function bar<const Features extends readonly BarFeature[]>(
  element: HTMLElement,
  options: BarOptions,
  extra: Omit<MountOptions<BarOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<BarOptions, BarPoint, CapabilitiesOf<Features>>;
export function bar<const Features extends readonly BarFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: BarOptions,
  extra?: Omit<
    MountOptions<BarOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<BarOptions, BarPoint>;
export function bar(
  element: HTMLElement,
  options: BarOptions,
  extra?: Omit<MountOptions<BarOptions, readonly BarFeature[] | undefined>, "options">,
): ShellChart<BarOptions, BarPoint> {
  return mount(element, barDriver, { ...extra, options });
}
