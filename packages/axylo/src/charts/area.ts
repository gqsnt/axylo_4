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
import { axes, plotFor, numberText, type CartesianOptions } from "./basic-cartesian.js";
import {
  align,
  alignedFocusCoords,
  alignedGeometry,
  alignedKeyOf,
  alignedNavigate,
  alignedReading,
  alignedResolveKey,
  alignedTable,
  type AlignedPoint,
  type AlignedSeries,
  type AlignedState,
} from "./aligned-core.js";
import { encodeBandPath } from "./band-path.js";
import { createAlignedLookup, project } from "./cartesian-core.js";

export interface AreaOptions extends CartesianOptions {
  readonly data: { readonly x: ArrayLike<number>; readonly series: readonly AlignedSeries[] };
  readonly stacked?: boolean;
  readonly baseline?: "zero" | "wiggle";
}
export type AreaPoint = AlignedPoint;
interface AreaState extends AlignedState {
  readonly options: AreaOptions;
}

export const areaDriver: TableDriver<AreaOptions, AreaState, AreaPoint> = {
  cssTheme: true,
  kind: "area",
  defaultLookupMode: "x",
  prepare(options, sink) {
    const { data, baseline } = options;
    const state = align(
      options,
      sink,
      data.x,
      undefined,
      data.series,
      !!options.stacked,
      baseline === "wiggle",
    );
    return state ? { ok: true, dirty: 31, state: { ...state, options } } : { ok: false };
  },
  measureAndRender(state, env, svg, dirty) {
    if (!(dirty & 3) && state.plot) return;
    const plot = (state.plot = plotFor(svg, env));
    if (!plot) {
      report(
        state.sink,
        { code: "AX142", severity: "hint" },
        __DEV__ ? "The plot is too small to draw." : "",
      );
      return;
    }
    const { x, order, xDomain, yDomain, bands, options, colors } = state;
    const plotGroup = axes(
      svg,
      env,
      plot,
      options,
      state.sink,
      xDomain,
      yDomain,
      undefined,
      undefined,
      "y",
    );
    const ratio = env.dpr ?? (svg.ownerDocument.defaultView?.devicePixelRatio || 1);
    bands.forEach(({ start, end }, i) => {
      const d = encodeBandPath(
        x,
        start,
        end,
        order,
        xDomain,
        yDomain,
        plot,
        ratio,
        state.positive ? state.ys[i] : undefined,
      );
      const color = colors[i]!;
      if (d)
        svgChild(plotGroup, "path", {
          d,
          class: "axylo-area",
          "data-series": i,
          fill: color,
          "fill-opacity": 0.65,
          stroke: color,
          "stroke-width": 1,
        });
    });
  },
  summary: (s) =>
    `${s.options.label ?? "Area chart"}: ${s.ys.length} series, ${s.x.length} x positions, value axis from ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}.`,
  readPoint: alignedReading,
  navigate: alignedNavigate,
  table: alignedTable,
  createLookup(state) {
    const { plot, x, bands, order, xDomain, yDomain, ys } = state;
    if (!plot) return { hit: noHit };
    const lookup = createAlignedLookup(
      x,
      bands.map(({ end }) => end),
      order,
      x.length,
      xDomain,
      yDomain,
      plot,
    );
    return {
      hit(px, py, mode) {
        if (
          px < plot.left ||
          px > plot.left + plot.width ||
          py < plot.top ||
          py > plot.top + plot.height
        )
          return null;
        const hit = lookup.hit(px, py, mode);
        if (!hit) return null;
        const rank = hit.index % x.length;
        const source = order?.[rank] ?? rank;
        if (
          project(x[source]!, xDomain, plot.left, plot.width) < plot.left ||
          project(x[source]!, xDomain, plot.left, plot.width) > plot.left + plot.width
        )
          return null;
        return {
          index: rank * ys.length + Math.floor(hit.index / x.length),
          distance: hit.distance,
        };
      },
    };
  },
  geometry: (s) => alignedGeometry(s),
  focusCoords: (s, index) => alignedFocusCoords(s, index),
  hoverColor: (s, i) => s.colors[i % s.colors.length],
  keyOf: alignedKeyOf,
  resolveKey: alignedResolveKey,
};

export type AreaHost = ShellHost<AreaOptions, AreaPoint>;
type AreaFeature = AnyFeature<AreaHost>;

export function area<const Features extends readonly AreaFeature[]>(
  element: HTMLElement,
  options: AreaOptions,
  extra: Omit<MountOptions<AreaOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<AreaOptions, AreaPoint, CapabilitiesOf<Features>>;
export function area<const Features extends readonly AreaFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: AreaOptions,
  extra?: Omit<
    MountOptions<AreaOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<AreaOptions, AreaPoint>;
export function area(
  element: HTMLElement,
  options: AreaOptions,
  extra?: Omit<MountOptions<AreaOptions, readonly AreaFeature[] | undefined>, "options">,
): ShellChart<AreaOptions, AreaPoint> {
  return mount(element, areaDriver, { ...extra, options });
}

/** ThemeRiver: a named preset of `area`, stacked around a wiggle baseline; feature capabilities are inferred as for `area`. */
export function themeRiver<const Features extends readonly AreaFeature[]>(
  element: HTMLElement,
  options: AreaOptions,
  extra: Omit<MountOptions<AreaOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<AreaOptions, AreaPoint, CapabilitiesOf<Features>>;
export function themeRiver<const Features extends readonly AreaFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: AreaOptions,
  extra?: Omit<
    MountOptions<AreaOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<AreaOptions, AreaPoint>;
export function themeRiver(
  element: HTMLElement,
  options: AreaOptions,
  extra?: Omit<MountOptions<AreaOptions, readonly AreaFeature[] | undefined>, "options">,
): ShellChart<AreaOptions, AreaPoint> {
  return area(element, { ...options, stacked: true, baseline: "wiggle" }, extra);
}
