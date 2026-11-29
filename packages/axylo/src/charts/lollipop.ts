import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import { color, nameOf, navigateIndex, pageOf, report, svgChild } from "./basic-core.js";
import { numberText, validDomains, type CartesianOptions } from "./basic-cartesian.js";
import { domainOf, project, xOrder, type Domain } from "./cartesian-core.js";
import { boxLookup, categoryFrame, reportGaps, round, setBox, slotDomain, type ExtensionState } from "./extension-core.js";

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
  readonly categories: readonly string[] | undefined;
  readonly x: ArrayLike<number>;
  readonly series: readonly LollipopSeries[];
  readonly valueDomain: Domain;
  readonly positionDomain: Domain;
  readonly band: number;
  /** Sorted position order for shuffled numeric x (the cartesian-core convention), null when already in order. */
  readonly order: Uint32Array | null;
  readonly rank: Uint32Array | null;
  readonly bounds: Float64Array;
}

const pointOf = (s: LollipopState, index: number): LollipopPoint => {
  const n = s.x.length,
    seriesIndex = Math.floor(index / n),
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
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const data = "data" in options ? options.data : options;
    const categories = data.categories;
    const x: ArrayLike<number> = data.x ?? Uint32Array.from({ length: categories!.length }, (_, i) => i);
    const series: readonly LollipopSeries[] = data.series ?? [{ values: data.values! }];
    const n = x.length;
    let low = 0,
      high = 0,
      xlo = Infinity,
      xhi = -Infinity,
      band = Infinity;
    for (const one of series) {
      if (one.values.length !== n) {
        report(
          sink,
          { code: "AX100", severity: "error", field: "values" },
          __DEV__ ? `A series has ${one.values.length} values; the positions have ${n}.` : "",
        );
        return { ok: false };
      }
      reportGaps(sink, "values", one.values);
      for (let i = 0; i < n; i++) {
        const v = one.values[i]!;
        if (Number.isFinite(v)) {
          low = Math.min(low, v);
          high = Math.max(high, v);
        }
      }
    }
    const order = categories ? null : xOrder(x, sink);
    if (order === false) return { ok: false };
    let rank: Uint32Array | null = null;
    if (order) {
      rank = new Uint32Array(n);
      for (let r = 0; r < n; r++) rank[order[r]!] = r;
    }
    // Spacing comes from neighbours in sorted order, so shuffled x does not fake a wide band.
    for (let r = 0; r < n; r++) {
      const i = order ? order[r]! : r;
      xlo = Math.min(xlo, x[i]!);
      xhi = Math.max(xhi, x[i]!);
      if (r) band = Math.min(band, x[i]! - x[order ? order[r - 1]! : r - 1]!);
    }
    if (!Number.isFinite(band)) band = 1;
    const positionDomain: Domain = categories
      ? slotDomain(n)
      : (options.xDomain ?? (n ? [xlo - band / 2, xhi + band / 2] : [0, 1]));
    const count = series.length * n;
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        categories,
        x,
        series,
        band,
        order,
        rank,
        positionDomain,
        valueDomain: options.yDomain ?? domainOf(low, high),
        plot: null,
        cx: new Float64Array(count).fill(NaN),
        cy: new Float64Array(count).fill(NaN),
        bounds: new Float64Array(count * 4).fill(NaN),
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    s.cx.fill(NaN);
    s.cy.fill(NaN);
    s.bounds.fill(NaN);
    const horizontal = s.options.orientation === "horizontal";
    const group = categoryFrame(s, svg, env, s.options, s.categories, s.positionDomain, s.valueDomain, horizontal);
    const plot = s.plot;
    if (!group || !plot) return;
    const along = horizontal ? plot.height : plot.width;
    const catStart = horizontal ? plot.top : plot.left;
    const valStart = horizontal ? plot.left : plot.top + plot.height;
    const valSpan = horizontal ? plot.width : -plot.height;
    const [lo, hi] = s.valueDomain;
    const [plo, phi] = s.positionDomain;
    const vp = (v: number): number => project(Math.min(hi, Math.max(lo, v)), s.valueDomain, valStart, valSpan);
    // The stem starts at zero, or at the nearer domain edge when an explicit domain leaves zero out.
    const base = vp(0);
    const k = s.series.length,
      n = s.x.length;
    const slot = (0.7 * along * s.band) / (phi - plo);
    const r = Math.max(2, Math.min(6, slot / k / 3));
    s.series.forEach((one, si) => {
      const g = svgChild(group, "g", { class: "axylo-series" });
      const paint = one.color ?? color(si);
      let stems = "";
      for (let i = 0; i < n; i++) {
        const xv = s.x[i]!,
          v = one.values[i]!;
        if (!Number.isFinite(v) || xv < plo || xv > phi) continue;
        const c = project(xv, s.positionDomain, catStart, along) + (k > 1 ? ((si + 0.5) / k - 0.5) * slot : 0);
        const p = vp(v);
        const at = si * n + i;
        s.cx[at] = horizontal ? p : c;
        s.cy[at] = horizontal ? c : p;
        if (horizontal) setBox(s.bounds, at, Math.min(base, p) - r, c - r, Math.max(base, p) + r, c + r);
        else setBox(s.bounds, at, c - r, Math.min(base, p) - r, c + r, Math.max(base, p) + r);
        stems += horizontal ? `M${round(base)},${round(c)}H${round(p)}` : `M${round(c)},${round(base)}V${round(p)}`;
        svgChild(g, "circle", { class: "axylo-point", cx: round(s.cx[at]!), cy: round(s.cy[at]!), r: round(r), fill: paint });
      }
      if (stems) g.insertBefore(svgChild(g, "path", { class: "axylo-stem", d: stems, fill: "none", stroke: paint, "stroke-width": 2 }), g.firstChild);
    });
  },
  summary: (s) =>
    `${s.options.label ?? "Lollipop chart"}: ${s.series.length} series, ${s.x.length} ${s.categories ? "categories" : "positions"}, values from ${numberText(s.valueDomain[0])} to ${numberText(s.valueDomain[1])}.`,
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.cx.length) return null;
    const point = pointOf(s, index);
    const where = point.category ?? numberText(point.x);
    return {
      index,
      point,
      text: `${s.series.length > 1 ? `${point.series}, ` : ""}${where}: ${point.value === null ? "No data" : numberText(point.value)}`,
    };
  },
  navigate(s, index, key) {
    const n = s.x.length,
      count = s.cx.length;
    if (index < 0 || !n) return navigateIndex(count, index, key);
    const si = Math.floor(index / n),
      i = index - si * n;
    const horizontal = s.options.orientation === "horizontal";
    // Across-series keys move between dodged heads of one category; along keys walk the categories.
    const across = horizontal ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    if (key === across[0]) return si > 0 ? index - n : index;
    if (key === across[1]) return si < s.series.length - 1 ? index + n : index;
    const along = navigateIndex(n, s.rank ? s.rank[i]! : i, horizontal ? (key === "ArrowUp" ? "ArrowLeft" : key === "ArrowDown" ? "ArrowRight" : key) : key);
    return si * n + (s.order ? s.order[along]! : along);
  },
  table: (s, page, size, raw?: NumberText) =>
    pageOf([s.categories ? "Category" : "X", ...s.series.map((one, i) => nameOf(one.name, i))], s.x.length, page, size, (i) => [
      s.categories ? s.categories[i]! : (raw ?? numberText)(s.x[i]!),
      ...s.series.map((one) => {
        const v = one.values[i]!;
        return raw ? raw(v) : Number.isFinite(v) ? numberText(v) : "No data";
      }),
    ]),
  createLookup: (s) => boxLookup(s, 8),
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
