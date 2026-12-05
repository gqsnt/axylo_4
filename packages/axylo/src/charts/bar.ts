import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  LookupIndex,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { mountCssChart as mount } from "./basic-core.js";
import type { TableDriver } from "../shell/runtime.js";
import { report, noHit, round } from "./basic-core.js";
import {
  categoryAxes,
  boxPath,
  inPlot,
  inRange,
  numberText,
  plotFor,
  pointFocusCoords,
  adoptSeriesMarks,
  retainSvg,
  type CartesianOptions,
} from "./basic-cartesian.js";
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
import { alignedColumn, lowerBound, project, type Domain } from "./cartesian-core.js";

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
  hit?: LookupIndex["hit"];
}

// Most bar endpoints are nonnegative screen coordinates; cache their fractional text across widths.
const hundredths: string[] = [];
function barCoordinate(pixel: number): string {
  const scaled = Math.round(pixel * 100);
  if (!(scaled >= 0 && scaled < 1e6)) return String(round(pixel));
  const fraction = scaled % 100;
  return ((scaled / 100) | 0) + (hundredths[fraction] ??= String(fraction / 100).slice(1));
}

export const barDriver: TableDriver<BarOptions, BarState, BarPoint> = {
  cssTheme: true,
  adoptSvg: adoptSeriesMarks,
  preservesOverlay: true,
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
    s.outline = s.hit = undefined;
    if (!plot) return;
    const horizontal = s.options.orientation === "horizontal";
    const { categoryDomain, yDomain, options, categories } = s;
    const group = categoryAxes(
      svg,
      env,
      plot,
      options,
      s.sink,
      categoryDomain,
      yDomain,
      categories,
      horizontal,
      true,
      true,
    );
    const along = horizontal ? plot.height : plot.width;
    const across = horizontal ? plot.width : plot.height;
    const catStart = horizontal ? plot.top : plot.left;
    const valStart = horizontal ? plot.left : plot.top + plot.height;
    const valSpan = horizontal ? across : -across;
    const valuePixel = (v: number): number =>
      project(Math.min(yDomain[1], Math.max(yDomain[0], v)), yDomain, valStart, valSpan);
    const ratio = env.dpr ?? (svg.ownerDocument.defaultView?.devicePixelRatio || 1);
    const columns = Math.ceil(along * ratio);
    const position = (rank: number): number => s.x[sourceIndex(s, rank)]!;
    const first = lowerBound(s.x.length, categoryDomain[0], position);
    const last = lowerBound(s.x.length, categoryDomain[1], position, false, first);
    const visible = last - first + 1;
    // At most one neighbouring band can cross either edge, since width is below the minimum spacing.
    const from = Math.max(0, first - 1);
    const to = Math.min(s.x.length, last + 1);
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
    const marks = retainSvg(group);
    marks.child(-1, "path", {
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
      project(s.x[i]!, categoryDomain, catStart, along) -
      band / 2 +
      (s.positive ? 0 : series * width);
    // `cap` rounds the two corners at the value end (a sparse bar's outer end); the baseline stays square.
    const rect = (lo: number, hi: number, start: number, end: number, cap = false): string => {
      const a = start ? valuePixel(start) : baseline,
        b = valuePixel(end);
      const r = cap ? Math.min(3.5, (hi - lo) / 2, Math.abs(b - a) / 2) : 0;
      if (!(r > 0))
        return horizontal
          ? boxPath(Math.min(a, b), lo, Math.abs(b - a), hi - lo)
          : boxPath(lo, Math.min(a, b), hi - lo, Math.abs(b - a));
      const A = barCoordinate(a),
        B = barCoordinate(b),
        L = barCoordinate(lo),
        H = barCoordinate(hi),
        I = barCoordinate(b + (b < a ? r : -r)),
        R = round(r);
      return horizontal
        ? `M${A},${L}H${I}Q${B},${L} ${B},${barCoordinate(lo + R)}V${barCoordinate(hi - R)}Q${B},${H} ${I},${H}H${A}Z`
        : `M${L},${A}V${I}Q${L},${B} ${barCoordinate(lo + R)},${B}H${barCoordinate(hi - R)}Q${H},${B} ${H},${I}V${A}Z`;
    };
    // A stacked segment is outward only when it ends its sign's stack; interior stack edges stay square.
    const outward = (series: number, i: number): boolean => {
      if (s.dense) return false;
      if (!s.positive) return true;
      const v = s.ys[series]![i]!,
        end = s.bands[series]!.end[i]!;
      return v !== 0 && end === (v > 0 ? s.positive[i]! : s.negative![i]!);
    };
    s.outline = (index) => {
      const count = s.bands.length;
      if (!count || !inRange(index, s.x.length * count)) return null;
      const series = index % count,
        i = sourceIndex(s, (index / count) | 0);
      const { start, end } = s.bands[series]!;
      const left = barLeft(i, series),
        lo = Math.max(left, catStart),
        hi = Math.min(left + width, catStart + along);
      return hi > lo && Number.isFinite(end[i])
        ? rect(lo, hi, start?.[i] ?? 0, end[i]!, outward(series, i))
        : null;
    };
    const center = (rank: number): number =>
      project(position(rank), categoryDomain, catStart, along);
    s.hit = (x, y) => {
      if (!s.x.length || !inPlot(plot, x, y)) return null;
      const cat = horizontal ? y : x;
      const value = horizontal ? x : y;
      const n = s.x.length;
      let rank = Math.min(n - 1, lowerBound(n, cat, center));
      // The bars use less than the minimum category spacing, so only this band can contain the pointer.
      if (rank && cat - center(rank - 1) < center(rank) - cat) rank--;
      const i = sourceIndex(s, rank);
      let zeroIndex = -1;
      let zeroDistance = Infinity;
      for (let series = s.bands.length - 1; series >= 0; series--) {
        const { start, end } = s.bands[series]!;
        const from = start?.[i] ?? 0;
        const to = end[i]!;
        if (!Number.isFinite(to)) continue;
        const left = barLeft(i, series);
        if (cat < left || cat > left + width) continue;
        const a = valuePixel(from),
          b = valuePixel(to);
        if (a !== b && value >= Math.min(a, b) && value <= Math.max(a, b))
          return { index: rank * s.bands.length + series, distance: 0 };
        // A zero-size mark gets a one-pixel target along the value axis. A filled bar still wins at a shared edge.
        if (from === to && to >= yDomain[0] && to <= yDomain[1]) {
          const distance = Math.abs(value - a);
          if (distance <= 1 && distance < zeroDistance) {
            zeroIndex = rank * s.bands.length + series;
            zeroDistance = distance;
          }
        }
      }
      return zeroIndex < 0 ? null : { index: zeroIndex, distance: zeroDistance };
    };
    // Keep signs separate so a column never fills an empty interval across zero. Reuse the
    // envelopes across series because only one series is encoded at a time.
    const low = dense && s.bands.length ? new Float64Array(columns * 2) : null;
    const high = low && new Float64Array(low.length);
    s.bands.forEach(({ start, end }, series) => {
      let d = "";
      low?.fill(Infinity);
      high?.fill(-Infinity);
      for (let rank = from; rank < to; rank++) {
        const i = sourceIndex(s, rank);
        const value = end[i]!;
        if (!Number.isFinite(value)) continue;
        const left = barLeft(i, series);
        const right = left + width;
        if (right <= catStart || left >= catStart + along) continue;
        const base = start ? start[i]! : 0;
        if (!low) {
          d += rect(left, right, base, value, outward(series, i));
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
      if (d)
        marks.child(series, "path", {
          d,
          class: "axylo-bar",
          "data-series": series,
          fill: s.colors[series]!,
        });
    });
    marks.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Bar chart"}: ${s.ys.length} series, ${s.x.length} categories, value axis from ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}.`,
  readPoint(s, index) {
    const reading = alignedReading(s, index, s.options.mode !== "stacked");
    const category = reading && s.categories?.[reading.point.pointIndex];
    return reading && category != null
      ? { ...reading, point: { ...reading.point, category } }
      : reading;
  },
  navigate: alignedNavigate,
  table: alignedTable,
  // Private structural extension: the tooltip reads every series in the hovered category.
  createLookup: (s) => ({
    hit: s.hit ?? noHit,
    describe: (index: number) => alignedColumn(s, index, numberText),
  }),
  geometry: (s) =>
    s.options.orientation === "horizontal"
      ? alignedGeometry(s, s.yDomain, s.categoryDomain)
      : alignedGeometry(s, s.categoryDomain, s.yDomain),
  focusCoords(s, index) {
    if (s.options.orientation !== "horizontal")
      return alignedFocusCoords(s, index, s.categoryDomain);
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
