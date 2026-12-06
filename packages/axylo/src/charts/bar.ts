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
import { report, noHit, round, wrapPrepared } from "./basic-core.js";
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
import { alignedColumn, lowerBound, project, renderGridFrame, xAt, type Domain } from "./cartesian-core.js";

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
  readonly position: (rank: number) => number;
  dense: boolean;
  outline?: (index: number) => string | null;
  hit?: LookupIndex["hit"];
}

// A rounded cap reuses each coordinate several times. Only the 99 possible fractional suffixes are retained.
const fractions: string[] = [];
function coordinate(value: number): string {
  if (!(value >= 0 && value < 1e12)) return String(round(value));
  const cents = Math.round(value * 100);
  const fraction = cents % 100;
  const whole = (cents - fraction) / 100;
  return fraction ? whole + (fractions[fraction] ??= String(fraction / 100).slice(1)) : String(whole);
}

export const barDriver: TableDriver<BarOptions, BarState, BarPoint> = {
  cssTheme: true,
  adoptSvg: adoptSeriesMarks,
  preservesOverlay: true,
  kind: "bar",
  defaultLookupMode: "x",
  prepare(options, sink) {
    const { x, categories, series } = "data" in options ? options.data : options;
    const positions = x ?? { start: 0, step: 1, length: categories!.length };
    const state = align(options, sink, positions, categories, series, options.mode === "stacked");
    if (!state) return { ok: false };
    const n = positions.length;
    // The aligned readings use the regular descriptor. Rendering can use category ordinals directly.
    const position = x ? (rank: number) => x[sourceIndex(state, rank)]! : (rank: number) => rank;
    const max = Number.MAX_VALUE;
    let band = 1;
    if (x && n > 1) {
      band = max;
      let previous = position(0);
      for (let i = 1; i < n; i++) {
        const next = position(i);
        band = Math.min(band, next - previous);
        previous = next;
      }
    }
    const pad = band / 2;
    const categoryDomain: Domain =
      options.xDomain ??
      (n ? [Math.max(-max, position(0) - pad), Math.min(max, position(n - 1) + pad)] : [0, 1]);
    return wrapPrepared(
      Object.assign(state, {
        options,
        band,
        position,
        dense: false,
        categoryDomain: categoryDomain[0] < categoryDomain[1] ? categoryDomain : state.xDomain,
      }),
    );
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    s.outline = s.hit = undefined;
    if (!plot) return;
    const horizontal = s.options.orientation === "horizontal";
    const { categoryDomain, yDomain, options, categories, position } = s;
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
      renderGridFrame,
    );
    const along = horizontal ? plot.height : plot.width;
    const catStart = horizontal ? plot.top : plot.left;
    const catEnd = catStart + along;
    const valStart = horizontal ? plot.left : plot.top + plot.height;
    const valSpan = horizontal ? plot.width : -plot.height;
    const valuePixel = (v: number): number =>
      project(Math.min(yDomain[1], Math.max(yDomain[0], v)), yDomain, valStart, valSpan);
    const ratio = env.dpr ?? (svg.ownerDocument.defaultView?.devicePixelRatio || 1);
    const columns = Math.ceil(along * ratio);
    const n = s.x.length;
    const first = lowerBound(n, categoryDomain[0], position);
    const last = lowerBound(n, categoryDomain[1], position, false, first);
    const visible = last - first + 1;
    // At most one neighbouring band can cross either edge, since width is below the minimum spacing.
    const from = Math.max(0, first - 1);
    const to = Math.min(n, last + 1);
    const seriesCount = s.positive ? 1 : s.bands.length;
    const dense = n > 0 && visible * seriesCount > columns;
    if (dense && !s.dense)
      report(
        s.sink,
        { code: "AX132", severity: "hint" },
        __DEV__ ? "Bars share device columns. Each column shows the range of its bars." : "",
      );
    s.dense = dense;
    const baseline = valuePixel(0);
    // Both sides of every grouped bar close against the same value-axis coordinate.
    const roundedBaseline = coordinate(baseline);
    const axis = horizontal
      ? `M${baseline},${catStart}v${along}`
      : `M${catStart},${baseline}h${along}`;
    const marks = retainSvg(group);
    marks.child(-1, "path", {
      class: "axylo-zero",
      d: axis,
      stroke: "var(--axylo-axis, var(--axylo-default-axis, currentColor))",
      fill: "none",
    });
    // Halving both operands is necessary only when the full domain span overflows.
    const [min, max] = categoryDomain;
    const scale = Number.isFinite(max - min) ? 1 : 0.5;
    const origin = min * scale;
    const span = max * scale - origin;
    const band = 0.82 * along * ((s.band * scale) / span);
    const width = band / seriesCount;
    const center = (rank: number): number =>
      catStart + ((position(rank) * scale - origin) / span) * along;
    const barLeft = (rank: number, series: number): number =>
      center(rank) - band / 2 + (s.positive ? 0 : series * width);
    // `cap` rounds the two corners at the value end (a sparse bar's outer end); the baseline stays square.
    const rect = (lo: number, hi: number, start: number, end: number, cap = false): string => {
      const a = start ? valuePixel(start) : baseline,
        b = valuePixel(end);
      const r = cap ? Math.min(3.5, (hi - lo) / 2, Math.abs(b - a) / 2) : 0;
      if (!(r > 0))
        return horizontal
          ? boxPath(Math.min(a, b), lo, Math.abs(b - a), hi - lo)
          : boxPath(lo, Math.min(a, b), hi - lo, Math.abs(b - a));
      const A = start ? coordinate(a) : roundedBaseline,
        B = coordinate(b),
        L = coordinate(lo),
        H = coordinate(hi),
        I = coordinate(b + (b < a ? r : -r)),
        R = round(r),
        innerLo = coordinate(lo + R),
        innerHi = coordinate(hi - R);
      return horizontal
        ? `M${A},${L}H${I}Q${B},${L} ${B},${innerLo}V${innerHi}Q${B},${H} ${I},${H}H${A}Z`
        : `M${L},${A}V${I}Q${L},${B} ${innerLo},${B}H${innerHi}Q${H},${B} ${H},${I}V${A}Z`;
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
      if (!count || !inRange(index, n * count)) return null;
      const series = index % count,
        rank = (index / count) | 0,
        i = sourceIndex(s, rank);
      const { start, end } = s.bands[series]!;
      const left = barLeft(rank, series),
        lo = Math.max(left, catStart),
        hi = Math.min(left + width, catEnd);
      return hi > lo && Number.isFinite(end[i])
        ? rect(lo, hi, start?.[i] ?? 0, end[i]!, outward(series, i))
        : null;
    };
    s.hit = (x, y) => {
      if (!n || !inPlot(plot, x, y)) return null;
      const cat = horizontal ? y : x;
      const value = horizontal ? x : y;
      let rank = lowerBound(n - 1, cat, center);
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
        const left = barLeft(rank, series);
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
    const low = dense && s.bands.length ? new Float64Array(columns * 2) : null;
    const high = low && new Float64Array(low.length);
    s.bands.forEach(({ start, end }, series) => {
      let d = "";
      const raw = s.ys[series]!;
      low?.fill(Infinity);
      high?.fill(-Infinity);
      for (let rank = from; rank < to; rank++) {
        const i = sourceIndex(s, rank);
        const value = end[i]!;
        if (!Number.isFinite(value)) continue;
        const left = barLeft(rank, series);
        const right = left + width;
        if (right <= catStart || left >= catEnd) continue;
        const base = start ? start[i]! : 0;
        if (!low) {
          d += rect(left, right, base, value, outward(series, i));
          continue;
        }
        const first = Math.max(0, Math.floor((left - catStart) * ratio));
        const last = Math.min(columns, Math.ceil((right - catStart) * ratio));
        const sign = raw[i]! < 0 ? columns : 0;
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
          d += rect(p, Math.min(catEnd, p + 1 / ratio), low[k]!, high![k]!);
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
    return pointFocusCoords(s.plot, s.bands[index % c]!.end[i]!, xAt(s.x, i), s.yDomain, [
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
