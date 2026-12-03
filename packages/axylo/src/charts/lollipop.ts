import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import { color, nameOf, navigateIndex, pageOf, report, svgChild } from "./basic-core.js";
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
  boxLookup,
  categoryFrame,
  categoryGeometry,
  denseMarkLimit,
  extensionFocusCoords,
  inRange,
  nanArray,
  numberText,
  pointMarks,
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
  readonly x: ArrayLike<number>;
  readonly series: readonly LollipopSeries[];
  readonly valueDomain: Domain;
  readonly positionDomain: Domain;
  readonly band: number;
  readonly order: Uint32Array | null;
  readonly rank: Uint32Array | null;
  readonly bounds: Float64Array;
  first: number;
  end: number;
}

const pointOf = (s: LollipopState, index: number): LollipopPoint => {
  const n = s.x.length,
    seriesIndex = (index / n) | 0,
    pointIndex = index - seriesIndex * n,
    v = s.series[seriesIndex]!.values[pointIndex]!;
  return {
    seriesIndex,
    pointIndex,
    series: nameOf(s.series[seriesIndex]!.name, seriesIndex),
    category: s.categories?.[pointIndex],
    x: s.x[pointIndex]!,
    value: Number.isFinite(v) ? v : null,
  };
};

export const lollipopDriver: TableDriver<LollipopOptions, LollipopState, LollipopPoint> = {
  cssTheme: true,
  kind: "lollipop",
  defaultLookupMode: "x",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options,
      categories = data.categories,
      x: ArrayLike<number> = data.x ?? Uint32Array.from({ length: categories!.length }, (_, i) => i),
      series: readonly LollipopSeries[] = data.series ?? [{ values: data.values! }],
      n = x.length,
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
    const order = categories ? null : xOrder(x, sink);
    if (order === false) return { ok: false };
    let rank: Uint32Array | null = null,
      xlo = Infinity,
      xhi = -Infinity,
      band = Infinity;
    if (order) {
      rank = new Uint32Array(n);
      for (let r = 0; r < n; r++) rank[order[r]!] = r;
    }
    for (let r = 0; r < n; r++) {
      const i = order?.[r] ?? r;
      if (x[i]! < xlo) xlo = x[i]!;
      if (x[i]! > xhi) xhi = x[i]!;
      if (r) band = Math.min(band, x[i]! - x[order?.[r - 1] ?? r - 1]!);
    }
    if (!Number.isFinite(band)) band = 1;
    const count = series.length * n;
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        formatX: xReadout(options, sink),
        sink,
        categories,
        x,
        series,
        band,
        order,
        rank,
        positionDomain: categories
          ? slotDomain(n)
          : (options.xDomain ?? (n ? [xlo - band / 2, xhi + band / 2] : [0, 1])),
        valueDomain: options.yDomain ?? domainOf(ext[0], ext[1]),
        plot: null,
        cx: nanArray(count),
        cy: nanArray(count),
        bounds: nanArray(count * 4),
        first: 0,
        end: 0,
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
      n = s.x.length,
      slot = (0.7 * along * s.band) / (phi - plo),
      r = Math.max(2, Math.min(6, slot / k / 3));
    // Unsorted input draws in source order. The rank permutation is only for navigation on that route.
    const at = (i: number): number => s.x[i]!;
    const slice = !s.order && !s.categories;
    const first = slice ? lowerBound(n, plo, at) : 0;
    const end = slice ? lowerBound(n, phi, at, true, first) : n;
    if (s.end > s.first) {
      for (let base = 0; base < s.cx.length; base += n) {
        const from = base + s.first,
          to = base + s.end;
        s.cx.fill(NaN, from, to);
        s.cy.fill(NaN, from, to);
        s.bounds.fill(NaN, from * 4, to * 4);
      }
    }
    s.first = first;
    s.end = end;
    let visible = 0;
    if (k * (end - first) > denseMarkLimit) {
      count: for (const { values } of s.series)
        for (let i = first; i < end; i++) {
          if (s.order && (at(i) < plo || at(i) > phi)) continue;
          if (Number.isFinite(values[i]) && ++visible > denseMarkLimit) break count;
        }
    }
    s.series.forEach((one, si) => {
      const g = svgChild(group, "g", { class: "axylo-series", "data-series": si }),
        paint = one.color ?? color(si),
        dots = pointMarks(g, paint, round(r), visible > denseMarkLimit);
      let stems = "";
      for (let i = first; i < end; i++) {
        const xv = s.x[i]!,
          v = one.values[i]!;
        if (!Number.isFinite(v) || xv < plo || xv > phi) continue;
        const c =
            project(xv, s.positionDomain, catStart, along) +
            (k > 1 ? ((si + 0.5) / k - 0.5) * slot : 0),
          p = vp(v),
          at = si * n + i,
          cx = (s.cx[at] = horizontal ? p : c),
          cy = (s.cy[at] = horizontal ? c : p);
        setBox(
          s.bounds,
          at,
          (horizontal ? Math.min(base, p) : c) - r,
          (horizontal ? c : Math.min(base, p)) - r,
          (horizontal ? Math.max(base, p) : c) + r,
          (horizontal ? c : Math.max(base, p)) + r,
        );
        stems += horizontal
          ? `M${round(base)},${round(c)}H${round(p)}`
          : `M${round(c)},${round(base)}V${round(p)}`;
        dots.add(at, round(cx), round(cy));
      }
      if (stems)
        g.insertBefore(
          svgChild(g, "path", {
            class: "axylo-stem",
            d: stems,
            fill: "none",
            stroke: paint,
            "stroke-width": 2,
          }),
          g.firstChild,
        );
      dots.finish();
    });
  },
  summary: (s) =>
    `${s.options.label ?? "Lollipop chart"}: ${s.series.length} series, ${s.x.length} ${s.categories ? "categories" : "positions"}, values from ${numberText(s.valueDomain[0])} to ${numberText(s.valueDomain[1])}.`,
  readPoint(s, index) {
    if (!inRange(index, s.cx.length)) return null;
    const point = pointOf(s, index);
    return {
      index,
      point,
      text: `${s.series.length > 1 ? `${point.series}, ` : ""}${point.category ?? s.formatX(point.x)}: ${numberText(point.value ?? NaN)}`,
    };
  },
  navigate(s, index, key) {
    const n = s.x.length,
      count = s.cx.length;
    if (index < 0 || !n) return navigateIndex(count, index, key);
    const si = (index / n) | 0,
      i = index - si * n,
      h = s.options.orientation === "horizontal";
    if (key === (h ? "ArrowLeft" : "ArrowUp")) return si > 0 ? index - n : index;
    if (key === (h ? "ArrowRight" : "ArrowDown")) return si < s.series.length - 1 ? index + n : index;
    const along = navigateIndex(
      n,
      s.rank ? s.rank[i]! : i,
      h ? (key === "ArrowUp" ? "ArrowLeft" : key === "ArrowDown" ? "ArrowRight" : key) : key,
    );
    return si * n + (s.order ? s.order[along]! : along);
  },
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf([s.categories ? "Category" : "X", ...s.series.map((one, i) => nameOf(one.name, i))], s.x.length, page, size, (i) => [
      s.categories ? s.categories[i]! : raw(s.x[i]!),
      ...s.series.map((one) => raw(one.values[i]!)),
    ]),
  createLookup: (s) => boxLookup(s, 8),
  geometry: (s) =>
    categoryGeometry(
      s.plot,
      s.positionDomain,
      s.valueDomain,
      s.options.orientation === "horizontal",
    ),
  focusCoords: extensionFocusCoords,
  keyOf(s, i) {
    const n = s.x.length;
    return n && inRange(i, s.cx.length) ? (s.categories ? s.categories[i % n]! : s.x[i % n]!) : null;
  },
  resolveKey(s, key, si = 0) {
    const n = s.x.length,
      k = s.series.length;
    if (!n || !k) return -1;
    const j = s.categories ? resolveLabel(s.categories, key) : resolveNumericX(s.x, s.order, n, key);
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
