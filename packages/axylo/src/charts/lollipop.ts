import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { color, nameOf, navigateIndex, pageOf, report } from "./basic-core.js";
import { clampIndex, xReadout, validDomains, type CartesianOptions } from "./basic-cartesian.js";
import {
  domainOf,
  lowerBound,
  project,
  resolveNumericX,
  xOrder,
  type Domain,
} from "./cartesian-core.js";
import {
  beginMarks,
  boxLookup,
  categoryFrame,
  categoryGeometry,
  connectedPoints,
  denseMarkLimit,
  extensionFocusCoords,
  inRange,
  nanArray,
  numberText,
  reportGaps,
  resolveLabel,
  round,
  setBox,
  slotDomain,
  type ExtensionState,
} from "./extension-core.js";

export interface LollipopSeries {
  readonly name?: string;
  readonly values: ArrayLike<number>;
  readonly color?: string;
}
type Positions =
  | { readonly categories: readonly string[]; readonly x?: never }
  | { readonly x: ArrayLike<number>; readonly categories?: never };
type LollipopData = Positions &
  ({ readonly series: readonly LollipopSeries[]; readonly values?: never } | { readonly values: ArrayLike<number>; readonly series?: never });
interface LollipopSettings extends CartesianOptions {
  readonly orientation?: "vertical" | "horizontal";
}
export type LollipopOptions = LollipopSettings & (LollipopData | { readonly data: LollipopData });
export interface LollipopPoint {
  readonly seriesIndex: number;
  readonly pointIndex: number;
  readonly series: string;
  readonly category?: string;
  readonly x: number;
  readonly value: number | null;
}
interface LollipopState extends ExtensionState {
  readonly options: LollipopOptions;
  readonly formatX: NumberText;
  readonly categories: readonly string[] | undefined;
  readonly x: ArrayLike<number> | undefined;
  readonly n: number;
  readonly count: number;
  readonly series: readonly LollipopSeries[];
  readonly valueDomain: Domain;
  readonly positionDomain: Domain;
  readonly band: number;
  readonly order: Uint32Array | null;
  readonly bounds: Float64Array;
  readonly first: number;
  readonly span: number;
}

const xAt = (s: LollipopState, i: number): number => s.x ? s.x[i]! : i;

const pointOf = (s: LollipopState, index: number): LollipopPoint => {
  const n = s.n,
    seriesIndex = (index / n) | 0,
    pointIndex = index - seriesIndex * n,
    v = s.series[seriesIndex]!.values[pointIndex]!;
  return {
    seriesIndex,
    pointIndex,
    series: nameOf(s.series[seriesIndex]!.name, seriesIndex),
    category: s.categories?.[pointIndex],
    x: xAt(s, pointIndex),
    value: Number.isFinite(v) ? v : null,
  };
};

export const lollipopDriver: TableDriver<LollipopOptions, LollipopState, LollipopPoint> = {
  cssTheme: true,
  adoptSvg: true,
  kind: "lollipop",
  defaultLookupMode: "x",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options,
      { categories, x } = data,
      series = data.series ?? [{ values: data.values! }],
      n = x?.length ?? categories!.length,
      ext: [number, number] = [0, 0];
    for (const one of series) {
      if (one.values.length !== n) {
        report(
          sink,
          { code: "AX100", severity: "error", field: "values" },
          __DEV__ ? `A series has ${one.values.length} values; the positions have ${n}.` : "",
        );
        return { ok: false };
      }
      reportGaps(sink, "values", one.values, n, ext);
    }
    const order = x ? xOrder(x, sink) : null;
    if (order === false) return { ok: false };
    const at = (i: number): number => x![order?.[i] ?? i]!;
    let band = Infinity;
    if (x && n) {
      let prev = at(0);
      for (let i = 1; i < n; i++) {
        const next = at(i);
        band = Math.min(band, next - prev);
        prev = next;
      }
    }
    if (!Number.isFinite(band)) band = 1;
    const positionDomain: Domain = categories
      ? slotDomain(n)
      : (options.xDomain ?? (n ? [at(0) - band / 2, at(n - 1) + band / 2] : [0, 1]));
    // The prepared domain fixes the window across resizes. Shuffled input still paints in source order.
    const slice = !order && x,
      first = slice ? lowerBound(n, positionDomain[0], at) : 0,
      span = (slice ? lowerBound(n, positionDomain[1], at, true, first) : n) - first,
      count = series.length * span;
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        formatX: xReadout(options, sink),
        sink,
        categories,
        x,
        n,
        count: n * series.length,
        series,
        band,
        order,
        positionDomain,
        valueDomain: options.yDomain ?? domainOf(ext[0], ext[1]),
        plot: null,
        cx: nanArray(count),
        cy: nanArray(count),
        bounds: nanArray(count * 4),
        first,
        span,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    const horizontal = s.options.orientation === "horizontal",
      frame = categoryFrame(
        s,
        env,
        svg,
        dirty,
        s.options,
        s.categories,
        s.positionDomain,
        s.valueDomain,
        horizontal,
        false,
      );
    if (!frame) return;
    const [group, , along, catStart, vp] = frame,
      [plo, phi] = s.positionDomain,
      base = vp(0),
      k = s.series.length,
      n = s.n,
      slot = (0.7 * along * s.band) / (phi - plo),
      r = Math.max(2, Math.min(6, slot / k / 3));
    const { first, span } = s,
      end = first + span;
    let visible = 0;
    if (k * span > denseMarkLimit) {
      count: for (const { values } of s.series)
        for (let i = first; i < end; i++) {
          if (s.order && (s.x![i]! < plo || s.x![i]! > phi)) continue;
          if (Number.isFinite(values[i]) && ++visible > denseMarkLimit) break count;
        }
    }
    const layers = beginMarks(group),
      baseline = round(base),
      radius = round(r),
      start = horizontal ? "M" + baseline + "," : "M",
      middle = horizontal ? "H" : "," + baseline + "V";
    s.series.forEach((one, si) => {
      const marks = beginMarks(layers.write("g", { class: "axylo-series", "data-series": si })),
        paint = one.color ?? color(si),
        dots = connectedPoints(marks, paint, radius, visible > denseMarkLimit, "axylo-stem"),
        offset = k > 1 ? ((si + 0.5) / k - 0.5) * slot : 0;
      let stems = "";
      for (let i = first; i < end; i++) {
        const xv = xAt(s, i),
          v = one.values[i]!;
        if (!Number.isFinite(v) || xv < plo || xv > phi) continue;
        const c = project(xv, s.positionDomain, catStart, along) + offset,
          p = vp(v),
          at = si * span + i - first;
        s.cx[at] = horizontal ? p : c;
        s.cy[at] = horizontal ? c : p;
        setBox(
          s.bounds,
          at,
          (horizontal ? Math.min(base, p) : c) - r,
          (horizontal ? c : Math.min(base, p)) - r,
          (horizontal ? Math.max(base, p) : c) + r,
          (horizontal ? c : Math.max(base, p)) + r,
        );
        const col = round(c),
          val = round(p);
        stems += start + col + middle + val;
        dots.add(si * n + i, horizontal ? val : col, horizontal ? col : val);
      }
      dots.finish(stems);
      marks.finish();
    });
    layers.finish();
  },
  summary: (s) =>
    `${s.options.label ?? "Lollipop chart"}: ${s.series.length} series, ${s.n} ${s.categories ? "categories" : "positions"}, values from ${numberText(s.valueDomain[0])} to ${numberText(s.valueDomain[1])}.`,
  readPoint(s, index) {
    if (!inRange(index, s.count)) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${s.series.length > 1 ? `${point.series}, ` : ""}${point.category ?? s.formatX(point.x)}: ${numberText(point.value ?? NaN)}`,
    };
  },
  navigate(s, index, key) {
    const { n, count, order } = s;
    // An update may leave the shell's cursor past fewer readings: restart from the clamped walk.
    if (!n || !inRange(index, count)) return navigateIndex(count, index, key);
    const si = (index / n) | 0,
      i = index - si * n,
      h = s.options.orientation === "horizontal";
    if (key === (h ? "ArrowLeft" : "ArrowUp")) return si > 0 ? index - n : index;
    if (key === (h ? "ArrowRight" : "ArrowDown")) return si < s.series.length - 1 ? index + n : index;
    const along = navigateIndex(
      n,
      order ? lowerBound(n, s.x![i]!, (rank) => s.x![order[rank]!]!) : i,
      h ? (key === "ArrowUp" ? "ArrowLeft" : key === "ArrowDown" ? "ArrowRight" : key) : key,
    );
    return si * n + (s.order ? s.order[along]! : along);
  },
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf([s.categories ? "Category" : "X", ...s.series.map((one, i) => nameOf(one.name, i))], s.n, page, size, (i) => [
      // A missing category is empty text, as the category axis draws it.
      s.categories ? (s.categories[i] ?? "") : raw(s.x![i]!),
      ...s.series.map((one) => raw(one.values[i]!)),
    ]),
  createLookup(s) {
    const { first, span, n } = s;
    return boxLookup(s, 8, (i) => i + first + Math.floor(i / span) * (n - span));
  },
  geometry: (s) =>
    categoryGeometry(
      s.plot,
      s.positionDomain,
      s.valueDomain,
      s.options.orientation === "horizontal",
    ),
  focusCoords(s, index) {
    const n = s.n, i = index % n - s.first;
    return inRange(index, s.count) && inRange(i, s.span)
      ? extensionFocusCoords(s, Math.floor(index / n) * s.span + i)
      : null;
  },
  keyOf(s, i) {
    const j = i % s.n;
    return inRange(i, s.count) ? (s.categories ? s.categories[j]! : s.x![j]!) : null;
  },
  resolveKey(s, key, si = 0) {
    const n = s.n,
      k = s.series.length;
    if (!n || !k) return -1;
    const j = s.categories ? resolveLabel(s.categories, key) : resolveNumericX(s.x!, s.order, n, key);
    return j < 0 ? -1 : clampIndex(k, si) * n + (s.categories || !s.order ? j : s.order[j]!);
  },
};

export type LollipopHost = ShellHost<LollipopOptions, LollipopPoint>;
type LollipopFeature = AnyFeature<LollipopHost>;

export function lollipop<const Features extends readonly LollipopFeature[]>(
  element: HTMLElement,
  options: LollipopOptions,
  extra: Omit<MountOptions<LollipopOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<LollipopOptions, LollipopPoint, CapabilitiesOf<Features>>;
export function lollipop<const Features extends readonly LollipopFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: LollipopOptions,
  extra?: Omit<MountOptions<LollipopOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<LollipopOptions, LollipopPoint>;
export function lollipop(
  element: HTMLElement,
  options: LollipopOptions,
  extra?: Omit<MountOptions<LollipopOptions, readonly LollipopFeature[] | undefined>, "options">,
): ShellChart<LollipopOptions, LollipopPoint> {
  return mount(element, lollipopDriver, { ...extra, options });
}
