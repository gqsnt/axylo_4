// The root binds the lean charts to their default feature stacks.
import { graph as leanGraph } from "./charts/graph.js";
import {
  tree as leanTree,
  dendrogram as leanDendrogram,
  icicle as leanIcicle,
} from "./charts/tree.js";
import { sunburst as leanSunburst } from "./charts/sunburst.js";
import { treemap as leanTreemap } from "./charts/treemap.js";
import { parallel as leanParallel } from "./charts/parallel.js";
import { chordDriver, chord as leanChord } from "./charts/chord.js";
import { sankeyDriver, sankey as leanSankey } from "./charts/sankey.js";
import { funnelDriver, funnel as leanFunnel, pyramid as leanPyramid } from "./charts/funnel.js";
import { donutDriver, donut as leanDonut } from "./charts/donut.js";
import { pieDriver, pie as leanPie } from "./charts/pie.js";
import { gaugeDriver, gauge as leanGauge } from "./charts/gauge.js";
import { bulletDriver, bullet as leanBullet } from "./charts/bullet.js";
import { radarDriver, radar as leanRadar } from "./charts/radar.js";
import { polarBarDriver, polarBar as leanPolarBar, rose as leanRose } from "./charts/polar-bar.js";
import { calendarDriver, calendar as leanCalendar } from "./charts/calendar.js";
import { heatmapDriver, heatmap as leanHeatmap } from "./charts/heatmap.js";
import { cartesian as leanCartesian } from "./charts/cartesian.js";
import { scatterDriver, scatter as leanScatter } from "./charts/scatter.js";
import { bubbleDriver, bubble as leanBubble } from "./charts/bubble.js";
import { histogramDriver, histogram as leanHistogram } from "./charts/histogram.js";
import { candlestickDriver, candlestick as leanCandlestick } from "./charts/candlestick.js";
import { barDriver, bar as leanBar } from "./charts/bar.js";
import { area as leanArea, themeRiver as leanThemeRiver } from "./charts/area.js";
import { slope as leanSlope } from "./charts/slope.js";
import { dumbbellDriver, dumbbell as leanDumbbell } from "./charts/dumbbell.js";
import { lollipopDriver, lollipop as leanLollipop } from "./charts/lollipop.js";
import { waterfallDriver, waterfall as leanWaterfall } from "./charts/waterfall.js";
import { cloudHover } from "./defaults/cloud-hover.js";
import { groupGridRules } from "./charts/cartesian-core.js";
import { resizeCurves } from "./defaults/curves.js";
import { styledLegend, type LegendOptions } from "./features/chrome-core.js";
import { color, explainPreset, mountCssChart } from "./charts/basic-core.js";
import { tooltip } from "./features/tooltip.js";
import { crosshair } from "./features/crosshair.js";
import { line as defaultLine } from './defaults/line.js';
import type { ChartDriver } from "./shell/contracts.js";
import type { EditorialLine } from './charts/line-bridge.js';
export type { EditorialLineOptions } from './charts/line-bridge.js';
export { mount } from './shell/index.js';
export type * from './shell/contracts.js';
export { lineDriver } from './charts/line.js';
export type { LineOptions, LinePoint, LineSeries, LineStreamDelta, LineHost } from './charts/line.js';
export { areaDriver } from './charts/area.js';
export type { AreaOptions, AreaPoint, AreaHost } from './charts/area.js';
export { barDriver } from './charts/bar.js';
export type { BarOptions, BarPoint, BarHost } from './charts/bar.js';
export { histogramDriver } from './charts/histogram.js';
export type { HistogramOptions, HistogramBin, HistogramHost } from './charts/histogram.js';
export { scatterDriver } from './charts/scatter.js';
export type { ScatterOptions, ScatterPoint, ScatterSeries, ScatterHost } from './charts/scatter.js';
export { donutDriver } from './charts/donut.js';
export type { DonutOptions, DonutSlice, DonutHost, PolarOptions, PolarSliceInput } from './charts/donut.js';
export { pieDriver } from './charts/pie.js';
export type { PieOptions, PieSlice, PieHost } from './charts/pie.js';
export { treemapDriver } from './charts/treemap.js';
export type { TreemapOptions, TreemapPoint, TreemapHost } from './charts/treemap.js';
export { sunburstDriver } from './charts/sunburst.js';
export type { SunburstOptions, SunburstPoint, SunburstHost } from './charts/sunburst.js';
export { cartesianDriver } from './charts/cartesian.js';
export type { CartesianOptions, CartesianPoint, CartesianLayer, CartesianHost } from './charts/cartesian.js';
export { candlestickDriver } from './charts/candlestick.js';
export type { CandlestickOptions, CandlestickPoint, CandlestickHost } from './charts/candlestick.js';
export { heatmapDriver } from './charts/heatmap.js';
export type { HeatmapOptions, HeatmapCell, HeatmapColor, HeatmapHost } from './charts/heatmap.js';
export { waterfallDriver } from './charts/waterfall.js';
export type { WaterfallOptions, WaterfallPoint, WaterfallStep, WaterfallKind, WaterfallHost } from './charts/waterfall.js';
export { lollipopDriver } from './charts/lollipop.js';
export type { LollipopOptions, LollipopPoint, LollipopSeries, LollipopHost } from './charts/lollipop.js';
export { dumbbellDriver } from './charts/dumbbell.js';
export type { DumbbellOptions, DumbbellPoint, DumbbellHost } from './charts/dumbbell.js';
export { slopeDriver } from './charts/slope.js';
export type { SlopeOptions, SlopePoint, SlopeSeries, SlopeHost } from './charts/slope.js';
export { calendarDriver } from './charts/calendar.js';
export type { CalendarOptions, CalendarPoint, CalendarHost } from './charts/calendar.js';
export { bubbleDriver } from './charts/bubble.js';
export type { BubbleOptions, BubblePoint, BubbleSeries, BubbleHost } from './charts/bubble.js';
export * from './polar.js';
export * from './funnel.js';
export * from './flow.js';
export * from './network.js';
export * from './parallel.js';
export { compact, type CompactHandle, type CompactOptions } from './charts/compact.js';
export type { AnyChart } from './shell/index.js';
export { tooltip } from './features/tooltip.js';
export type { TooltipOptions } from './features/tooltip.js';
export { zoom } from './features/zoom.js';
export type { ZoomCapability, ZoomOptions } from './features/zoom.js';
export { stream } from './features/stream.js';
export type { StreamCapability, StreamOptions } from './features/stream.js';
export { time, timeAxis } from './features/time.js';
export type { TimeAxis, TimeAxisOptions } from './features/time.js';
export { fromRows } from './features/rows.js';
export type { RowColumns, RowFields } from './features/rows.js';
export { installStyles, styles } from './features/styles.js';

export const line: EditorialLine = defaultLine;
export * from './charts/boxplot.js';
export * from './charts/violin.js';
export * from './charts/ridgeline.js';
export * from './charts/horizon.js';

type ChartCall<Chart extends (...args: never[]) => unknown> = (
  ...args: Parameters<Chart>
) => ReturnType<Chart>;

// Root stacks share the same tooltip factory as an explicitly requested tooltip.
const pointerDefaults = () => [tooltip(), crosshair({ snap: true })] as const;

type Defaults = () => readonly (
  | ReturnType<typeof pointerDefaults>[number]
  | ReturnType<typeof legend>
  | typeof grid
  | typeof areaGrid
  | typeof cloudHover
)[];

function withDefaults<Extras extends { readonly features?: unknown }>(
  extras: Extras | undefined,
  defaults: Defaults = pointerDefaults,
) {
  return extras?.features !== undefined ? extras : { ...extras, features: defaults() };
}

// A plain CSS driver can mount with its defaults in one call. Constructors that configure
// the driver or chart handle keep that setup in their chart module.
function mountDefault<O, S, P>(
  element: HTMLElement,
  driver: ChartDriver<O, S, P>,
  options: NoInfer<O>,
  extras: Omit<Parameters<typeof mountCssChart<O, S, P>>[2], "options"> | undefined,
  defaults: Defaults = pointerDefaults,
) {
  const mountOptions = extras?.features !== undefined
    ? { ...extras, options }
    : { ...extras, features: defaults(), options };
  return mountCssChart(element, driver, mountOptions);
}

const legend = (options?: LegendOptions) => styledLegend(color, options);
const legendDefaults = () => [...pointerDefaults(), legend()];
const multiLegendDefaults = () => [...pointerDefaults(), legend({ minItems: 2 })];
const cloudDefaults = () => [...pointerDefaults(), cloudHover, legend({ minItems: 2 })];

const grid = {
  id: "grid",
  setup(host: { svg?: SVGSVGElement }) {
    if (host.svg) groupGridRules(host.svg);
  },
} as const;

const areaGrid = {
  id: "grid",
  setup({ svg }: { svg?: SVGSVGElement }) {
    if (svg) return resizeCurves(svg, false);
  },
} as const;

const areaDefaults = () => [...multiLegendDefaults(), areaGrid];
const barDefaults = () => [...multiLegendDefaults(), grid];

export const area = ((element, options, extras) =>
  leanArea(element, options, withDefaults(extras, areaDefaults))) satisfies ChartCall<
  typeof leanArea
> as typeof leanArea;
export const themeRiver = ((element, options, extras) =>
  leanThemeRiver(element, options, withDefaults(extras, multiLegendDefaults))) satisfies ChartCall<
  typeof leanThemeRiver
> as typeof leanThemeRiver;
export const bar = ((element, options, extras) =>
  mountDefault(element, barDriver, options, extras, barDefaults)) satisfies ChartCall<
  typeof leanBar
> as typeof leanBar;
export const histogram = ((element, options, extras) =>
  mountDefault(element, histogramDriver, options, extras)) satisfies ChartCall<
  typeof leanHistogram
> as typeof leanHistogram;
export const donut = ((element, options, extras) =>
  mountDefault(element, donutDriver, options, extras, legendDefaults)) satisfies ChartCall<
  typeof leanDonut
> as typeof leanDonut;
export const pie = ((element, options, extras) =>
  mountDefault(element, pieDriver, options, extras, legendDefaults)) satisfies ChartCall<
  typeof leanPie
> as typeof leanPie;
export const treemap = ((element, options, extras) =>
  leanTreemap(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanTreemap
> as typeof leanTreemap;
export const sunburst = ((element, options, extras) =>
  leanSunburst(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanSunburst
> as typeof leanSunburst;
export const cartesian = ((element, options, extras) =>
  leanCartesian(element, options, withDefaults(extras, multiLegendDefaults))) satisfies ChartCall<
  typeof leanCartesian
> as typeof leanCartesian;
export const candlestick = ((element, options, extras) =>
  mountDefault(element, candlestickDriver, options, extras)) satisfies ChartCall<
  typeof leanCandlestick
> as typeof leanCandlestick;
export const heatmap = ((element, options, extras) =>
  mountDefault(element, heatmapDriver, options, extras)) satisfies ChartCall<
  typeof leanHeatmap
> as typeof leanHeatmap;
export const waterfall = ((element, options, extras) =>
  mountDefault(element, waterfallDriver, options, extras)) satisfies ChartCall<
  typeof leanWaterfall
> as typeof leanWaterfall;
export const lollipop = ((element, options, extras) =>
  mountDefault(element, lollipopDriver, options, extras, multiLegendDefaults)) satisfies ChartCall<
  typeof leanLollipop
> as typeof leanLollipop;
export const dumbbell = ((element, options, extras) =>
  mountDefault(element, dumbbellDriver, options, extras)) satisfies ChartCall<
  typeof leanDumbbell
> as typeof leanDumbbell;
export const slope = ((element, options, extras) =>
  leanSlope(element, options, withDefaults(extras, multiLegendDefaults))) satisfies ChartCall<
  typeof leanSlope
> as typeof leanSlope;
export const calendar = ((element, options, extras) =>
  mountDefault(element, calendarDriver, options, extras)) satisfies ChartCall<
  typeof leanCalendar
> as typeof leanCalendar;
export const radar = ((element, options, extras) =>
  mountDefault(element, radarDriver, options, extras, legendDefaults)) satisfies ChartCall<
  typeof leanRadar
> as typeof leanRadar;
export const polarBar = ((element, options, extras) =>
  mountDefault(element, polarBarDriver, options, extras)) satisfies ChartCall<
  typeof leanPolarBar
> as typeof leanPolarBar;
export const rose = ((element, options, extras) => {
  const chart = polarBar(element, { mode: "rose", ...options }, extras);
  if (__DEV__) explainPreset(chart, "rose", { mode: "rose" });
  return chart;
}) satisfies ChartCall<
  typeof leanRose
> as typeof leanRose;
export const gauge = ((element, options, extras) =>
  mountDefault(element, gaugeDriver, options, extras)) satisfies ChartCall<
  typeof leanGauge
> as typeof leanGauge;
export const bullet = ((element, options, extras) =>
  mountDefault(element, bulletDriver, options, extras)) satisfies ChartCall<
  typeof leanBullet
> as typeof leanBullet;
export const funnel = ((element, options, extras) =>
  mountDefault(element, funnelDriver, options, extras, legendDefaults)) satisfies ChartCall<
  typeof leanFunnel
> as typeof leanFunnel;
export const pyramid = ((element, options, extras) => {
  const chart = funnel(element, { ...options, mode: "pyramid" }, extras);
  if (__DEV__) explainPreset(chart, "pyramid", { mode: "pyramid" });
  return chart;
}) satisfies ChartCall<
  typeof leanPyramid
> as typeof leanPyramid;
export const sankey = ((element, options, extras) =>
  mountDefault(element, sankeyDriver, options, extras)) satisfies ChartCall<
  typeof leanSankey
> as typeof leanSankey;
export const chord = ((element, options, extras) =>
  mountDefault(element, chordDriver, options, extras)) satisfies ChartCall<
  typeof leanChord
> as typeof leanChord;
export const tree = ((element, options, extras) =>
  leanTree(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanTree
> as typeof leanTree;
export const dendrogram = ((element, options, extras) => {
  const chart = tree(element, { ...options, layout: "dendrogram" }, extras);
  if (__DEV__) explainPreset(chart, "dendrogram", { layout: "dendrogram" });
  return chart;
}) satisfies ChartCall<
  typeof leanDendrogram
> as typeof leanDendrogram;
export const icicle = ((element, options, extras) => {
  const chart = tree(element, { ...options, layout: "icicle" }, extras);
  if (__DEV__) explainPreset(chart, "icicle", { layout: "icicle" });
  return chart;
}) satisfies ChartCall<
  typeof leanIcicle
> as typeof leanIcicle;
export const graph = ((element, options, extras) =>
  leanGraph(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanGraph
> as typeof leanGraph;
export const parallel = ((element, options, extras) =>
  leanParallel(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanParallel
> as typeof leanParallel;
export const scatter = ((element, options, extras) =>
  mountDefault(element, scatterDriver, options, extras, cloudDefaults)) satisfies ChartCall<
  typeof leanScatter
> as typeof leanScatter;
export const bubble = ((element, options, extras) =>
  mountDefault(element, bubbleDriver, options, extras, cloudDefaults)) satisfies ChartCall<
  typeof leanBubble
> as typeof leanBubble;
