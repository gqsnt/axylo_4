export { line } from "./line.js";
import { graph as leanGraph } from "../charts/graph.js";
import {
  tree as leanTree,
  dendrogram as leanDendrogram,
  icicle as leanIcicle,
} from "../charts/tree.js";
import { sunburst as leanSunburst } from "../charts/sunburst.js";
import { treemap as leanTreemap } from "../charts/treemap.js";
import { parallel as leanParallel } from "../charts/parallel.js";
import { chord as leanChord } from "../charts/chord.js";
import { sankey as leanSankey } from "../charts/sankey.js";
import { funnel as leanFunnel, pyramid as leanPyramid } from "../charts/funnel.js";
import { donut as leanDonut } from "../charts/donut.js";
import { pie as leanPie } from "../charts/pie.js";
import { gauge as leanGauge } from "../charts/gauge.js";
import { bullet as leanBullet } from "../charts/bullet.js";
import { radar as leanRadar } from "../charts/radar.js";
import { polarBar as leanPolarBar, rose as leanRose } from "../charts/polar-bar.js";
import { calendar as leanCalendar } from "../charts/calendar.js";
import { heatmap as leanHeatmap } from "../charts/heatmap.js";
import { cartesian as leanCartesian } from "../charts/cartesian.js";
import { scatter as leanScatter } from "../charts/scatter.js";
import { bubble as leanBubble } from "../charts/bubble.js";
import { histogram as leanHistogram } from "../charts/histogram.js";
import { candlestick as leanCandlestick } from "../charts/candlestick.js";
import { bar as leanBar } from "../charts/bar.js";
import { area as leanArea, themeRiver as leanThemeRiver } from "../charts/area.js";
import { slope as leanSlope } from "../charts/slope.js";
import { dumbbell as leanDumbbell } from "../charts/dumbbell.js";
import { lollipop as leanLollipop } from "../charts/lollipop.js";
import { waterfall as leanWaterfall } from "../charts/waterfall.js";
import { cloudHover } from "./cloud-hover.js";
import { groupGridRules } from "../charts/cartesian-core.js";
import { resizeCurves } from "./curves.js";
import { styledLegend, type LegendOptions } from "../features/chrome-core.js";
import { color, explainPreset } from "../charts/basic-core.js";
import { interactive } from "../features/interactive.js";

type ChartCall<Chart extends (...args: never[]) => unknown> = (
  ...args: Parameters<Chart>
) => ReturnType<Chart>;

function withDefaults<Extras extends { readonly features?: unknown }>(
  extras: Extras | undefined,
  defaults: () => readonly (
    | ReturnType<typeof interactive>[number]
    | ReturnType<typeof legend>
    | typeof grid
    | typeof areaGrid
    | typeof cloudHover
  )[] = interactive,
) {
  return extras?.features !== undefined ? extras : { ...extras, features: defaults() };
}

const legend = (options?: LegendOptions) => styledLegend(color, options);
const legendDefaults = () => [...interactive(), legend()];
const multiLegendDefaults = () => [...interactive(), legend({ minItems: 2 })];
const cloudDefaults = () => [...interactive(), cloudHover, legend({ minItems: 2 })];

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
  leanBar(element, options, withDefaults(extras, barDefaults))) satisfies ChartCall<
  typeof leanBar
> as typeof leanBar;
export const histogram = ((element, options, extras) =>
  leanHistogram(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanHistogram
> as typeof leanHistogram;
export const donut = ((element, options, extras) =>
  leanDonut(element, options, withDefaults(extras, legendDefaults))) satisfies ChartCall<
  typeof leanDonut
> as typeof leanDonut;
export const pie = ((element, options, extras) =>
  leanPie(element, options, withDefaults(extras, legendDefaults))) satisfies ChartCall<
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
  leanCandlestick(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanCandlestick
> as typeof leanCandlestick;
export const heatmap = ((element, options, extras) =>
  leanHeatmap(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanHeatmap
> as typeof leanHeatmap;
export const waterfall = ((element, options, extras) =>
  leanWaterfall(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanWaterfall
> as typeof leanWaterfall;
export const lollipop = ((element, options, extras) =>
  leanLollipop(element, options, withDefaults(extras, multiLegendDefaults))) satisfies ChartCall<
  typeof leanLollipop
> as typeof leanLollipop;
export const dumbbell = ((element, options, extras) =>
  leanDumbbell(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanDumbbell
> as typeof leanDumbbell;
export const slope = ((element, options, extras) =>
  leanSlope(element, options, withDefaults(extras, multiLegendDefaults))) satisfies ChartCall<
  typeof leanSlope
> as typeof leanSlope;
export const calendar = ((element, options, extras) =>
  leanCalendar(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanCalendar
> as typeof leanCalendar;
export const radar = ((element, options, extras) =>
  leanRadar(element, options, withDefaults(extras, legendDefaults))) satisfies ChartCall<
  typeof leanRadar
> as typeof leanRadar;
export const polarBar = ((element, options, extras) =>
  leanPolarBar(element, options, withDefaults(extras))) satisfies ChartCall<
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
  leanGauge(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanGauge
> as typeof leanGauge;
export const bullet = ((element, options, extras) =>
  leanBullet(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanBullet
> as typeof leanBullet;
export const funnel = ((element, options, extras) =>
  leanFunnel(element, options, withDefaults(extras, legendDefaults))) satisfies ChartCall<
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
  leanSankey(element, options, withDefaults(extras))) satisfies ChartCall<
  typeof leanSankey
> as typeof leanSankey;
export const chord = ((element, options, extras) =>
  leanChord(element, options, withDefaults(extras))) satisfies ChartCall<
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
  leanScatter(element, options, withDefaults(extras, cloudDefaults))) satisfies ChartCall<
  typeof leanScatter
> as typeof leanScatter;
export const bubble = ((element, options, extras) =>
  leanBubble(element, options, withDefaults(extras, cloudDefaults))) satisfies ChartCall<
  typeof leanBubble
> as typeof leanBubble;
