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
import { explainPreset, svgChild, noHit } from "./basic-core.js";
import {
  axes,
  plotFor,
  numberText,
  adoptSeriesMarks,
  retainSvg,
  updateSvg,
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
  type AlignedPoint,
  type AlignedSeries,
  sourceIndex,
  type AlignedState,
} from "./aligned-core.js";
import { bandWindow, encodeBand, indexBand } from "./band-path.js";
import { alignedColumn, createAlignedLookup, groupedGrids, project, renderGridFrame } from "./cartesian-core.js";

export interface AreaOptions extends CartesianOptions {
  readonly data: { readonly x: ArrayLike<number>; readonly series: readonly AlignedSeries[] };
  readonly stacked?: boolean;
  readonly baseline?: "zero" | "wiggle";
}
export type AreaPoint = AlignedPoint;
interface AreaState extends AlignedState {
  readonly options: AreaOptions;
  blocks?: Uint16Array[];
}

let gradients = 0;
// Opacity from the value extreme (offset 0) to the baseline (offset 1).
const STOPS = [
  [0, 0.24],
  [0.55, 0.12],
  [1, 0.03],
] as const;

export const areaDriver: TableDriver<AreaOptions, AreaState, AreaPoint> = {
  cssTheme: true,
  adoptSvg: adoptSeriesMarks,
  preservesOverlay: true,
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
    const plot = (state.plot = plotFor(svg, env, state.sink));
    if (!plot) return;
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
      undefined,
      true,
      renderGridFrame,
    );
    const ratio = env.dpr ?? (svg.ownerDocument.defaultView?.devicePixelRatio || 1);
    // Sparse unstacked areas fade toward the baseline under a crisp top line; stacked, dense and forced-colors
    // areas keep solid fills, where a fade would blur the boundaries between bands or vanish.
    const n = x.length;
    const fade = !options.stacked && !env.theme.forcedColors && n > 0 && n <= plot.width;
    const valueY = (v: number): number => project(v, yDomain, plot.top + plot.height, -plot.height);
    const base = valueY(Math.min(yDomain[1], Math.max(yDomain[0], 0)));
    // Both paths share the same top for a fully visible, unsimplified band. Reuse each projected x
    // for the flat return edge so resizing does not reproject the band to draw the top line.
    const flat =
      fade &&
      !state.positive &&
      n <= 2 * plot.width * ratio &&
      x[order?.[0] ?? 0]! >= xDomain[0] &&
      x[order?.[n - 1] ?? n - 1]! <= xDomain[1];
    if (groupedGrids.get(svg)?.(plotGroup, flat ? plot : null, state, dirty === 2)) return;
    const defs = retainSvg(svg.children[0]!, 1);
    const marks = retainSvg(plotGroup);
    const window = flat ? null : bandWindow(x, order, xDomain, yDomain, plot, ratio);
    // A complete nonnegative stack uses its unused negative total as the first, flat baseline.
    const shared = bands[0]?.start === state.negative && state.negative;
    // The prepared boundaries survive size changes. Index only views dense enough to reuse full blocks.
    const blocks =
      shared &&
      !order &&
      window?.stops &&
      window.end - window.start > Math.max(n / 2, plot.width * ratio * 512)
        ? (state.blocks ??= [])
        : undefined;
    bands.forEach(({ start, end }, i) => {
      const upperBlocks = blocks && (blocks[i] ??= indexBand(end));
      let d = window
        ? encodeBand(
            window,
            shared && !i ? null : start,
            end,
            !shared && state.positive ? state.ys[i] : undefined,
            upperBlocks,
            blocks?.[i - 1],
          )
        : "";
      if (!flat && !d) return;
      let top = "",
        lo = Infinity,
        hi = -Infinity;
      if (fade) {
        let run = "",
          firstX = 0,
          lastX = 0;
        const close = (): void => {
          if (!run) return;
          top += run;
          // Only the two endpoints affect a straight return along the zero baseline.
          if (flat) d += `${run}L${lastX},${base}${firstX === lastX ? "" : `L${firstX},${base}`}Z`;
          run = "";
        };
        for (let rank = 0; rank < n; rank++) {
          const k = sourceIndex(state, rank),
            v = end[k]!;
          if (v - v !== 0) {
            close();
            continue;
          }
          if (v < lo) lo = v;
          if (v > hi) hi = v;
          const p = project(x[k]!, xDomain, plot.left, plot.width);
          if (!run) firstX = p;
          lastX = p;
          run += `${run ? "L" : "M"}${p},${valueY(v)}`;
        }
        close();
        if (!d) return;
      }
      const color = colors[i]!;
      // The group owns the visibility of both paths across fade and solid modes.
      const g = marks.child(i, "g", { "data-series": i });
      const fill = g.children[0] ?? svgChild(g, "path", { class: "axylo-area" });
      if (!fade) {
        updateSvg(fill, {
          d,
          fill: color,
          "fill-opacity": 0.65,
          stroke: color,
          "stroke-width": 1,
        });
        g.children[1]?.remove();
        return;
      }
      // The strongest tint sits at the extreme farthest from zero, so negative areas mirror downward.
      const peak = valueY(Math.abs(lo) > Math.abs(hi) ? lo : hi);
      const grad = defs.child(i, "linearGradient", {
        class: "axylo-area-fade",
        gradientUnits: "userSpaceOnUse",
        x1: 0,
        x2: 0,
        y1: peak,
        y2: base === peak ? peak + 1 : base,
      });
      let id = grad.getAttribute("id");
      if (!id) grad.setAttribute("id", (id = `axylo-area-fade-${++gradients}`));
      for (let j = 0; j < STOPS.length; j++) {
        const [offset, opacity] = STOPS[j]!;
        const stop =
          grad.children[j] ?? svgChild(grad, "stop", { offset, "stop-opacity": opacity });
        updateSvg(stop, { "stop-color": color });
      }
      updateSvg(fill, {
        d,
        fill: `url(#${id})`,
        stroke: "none",
        "fill-opacity": null,
        "stroke-width": null,
      });
      const line =
        g.children[1] ??
        svgChild(g, "path", {
          class: "axylo-area-line",
          fill: "none",
          "stroke-width": 2,
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
        });
      updateSvg(line, { d: top, stroke: color });
    });
    defs.finish();
    marks.finish();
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
      describe: (index: number) => alignedColumn(state, index, numberText),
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
  geometry: alignedGeometry,
  focusCoords: (s, index) => alignedFocusCoords(s, index),
  hoverColor: (s, i) => s.colors[i % s.colors.length],
  hoverColumn(s, index, series) {
    const { plot } = s,
      c = s.ys.length;
    if (!plot || !c || !(index >= 0) || index >= s.x.length * c) return null;
    const i = sourceIndex(s, Math.floor(index / c)),
      x = project(s.x[i]!, s.xDomain, plot.left, plot.width);
    const dots = [];
    for (const k of series) {
      const v = s.bands[k]?.end[i];
      if (v !== undefined && v - v === 0)
        dots.push({
          x,
          y: project(v, s.yDomain, plot.top + plot.height, -plot.height),
          color: s.colors[k]!,
        });
    }
    return { x, top: plot.top, height: plot.height, dots };
  },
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
  const chart = area(element, { ...options, stacked: true, baseline: "wiggle" }, extra);
  if (__DEV__) explainPreset(chart, "themeRiver", { stacked: true, baseline: "wiggle" });
  return chart;
}
