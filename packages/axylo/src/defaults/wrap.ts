import { line as leanLine } from "../charts/line.js";
import { area as leanArea, themeRiver as leanThemeRiver } from "../charts/area.js";
import { bar as leanBar } from "../charts/bar.js";
import { histogram as leanHistogram } from "../charts/histogram.js";
import { scatter as leanScatter } from "../charts/scatter.js";
import { donut as leanDonut } from "../charts/donut.js";
import { pie as leanPie } from "../charts/pie.js";
import { treemap as leanTreemap } from "../charts/treemap.js";
import { sunburst as leanSunburst } from "../charts/sunburst.js";
import { cartesian as leanCartesian } from "../charts/cartesian.js";
import { candlestick as leanCandlestick } from "../charts/candlestick.js";
import { heatmap as leanHeatmap } from "../charts/heatmap.js";
import { waterfall as leanWaterfall } from "../charts/waterfall.js";
import { lollipop as leanLollipop } from "../charts/lollipop.js";
import { dumbbell as leanDumbbell } from "../charts/dumbbell.js";
import { slope as leanSlope } from "../charts/slope.js";
import { calendar as leanCalendar } from "../charts/calendar.js";
import { bubble as leanBubble } from "../charts/bubble.js";
import { radar as leanRadar } from "../charts/radar.js";
import { polarBar as leanPolarBar, rose as leanRose } from "../charts/polar-bar.js";
import { gauge as leanGauge } from "../charts/gauge.js";
import { bullet as leanBullet } from "../charts/bullet.js";
import { funnel as leanFunnel, pyramid as leanPyramid } from "../charts/funnel.js";
import { sankey as leanSankey } from "../charts/sankey.js";
import { chord as leanChord } from "../charts/chord.js";
import {
  tree as leanTree,
  dendrogram as leanDendrogram,
  icicle as leanIcicle,
} from "../charts/tree.js";
import { graph as leanGraph } from "../charts/graph.js";
import { parallel as leanParallel } from "../charts/parallel.js";
import { legend } from "../features/chrome.js";
import { interactive } from "../features/interactive.js";

type ChartCall<Chart extends (...args: never[]) => unknown> = (
  ...args: Parameters<Chart>
) => ReturnType<Chart>;

function withDefaultFeatures<Extras extends { readonly features?: unknown }>(
  extras: Extras | undefined,
) {
  // A supplied list owns the interaction, including an empty list.
  return extras?.features !== undefined ? extras : { ...extras, features: interactive() };
}

function withLegendDefaults<Extras extends { readonly features?: unknown }>(
  extras: Extras | undefined,
) {
  return extras?.features !== undefined
    ? extras
    : { ...extras, features: [...interactive(), legend()] };
}

function hasMultiSeries(options: unknown): boolean {
  const o = options as {
    readonly data?: { readonly series?: readonly unknown[] };
    readonly series?: readonly unknown[];
    readonly layers?: readonly unknown[];
  } | null;
  const list = o?.data?.series ?? o?.series ?? o?.layers;
  return Array.isArray(list) && list.length > 1;
}

function withMultiLegendDefaults<Extras extends { readonly features?: unknown }>(
  options: unknown,
  extras: Extras | undefined,
) {
  return extras?.features !== undefined
    ? extras
    : { ...extras, features: hasMultiSeries(options) ? [...interactive(), legend()] : interactive() };
}

// Keep the original overloads, including feature IDs and capabilities for fixed tuples.
// Creating arrows here instead of calling a factory keeps unused exports removable even without annotations.
export const line = ((element, options, extras) =>
  leanLine(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanLine
> as typeof leanLine;
export const area = ((element, options, extras) =>
  leanArea(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanArea
> as typeof leanArea;
export const themeRiver = ((element, options, extras) =>
  leanThemeRiver(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanThemeRiver
> as typeof leanThemeRiver;
export const bar = ((element, options, extras) =>
  leanBar(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanBar
> as typeof leanBar;
export const histogram = ((element, options, extras) =>
  leanHistogram(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanHistogram
> as typeof leanHistogram;
export const scatter = ((element, options, extras) =>
  leanScatter(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanScatter
> as typeof leanScatter;
export const donut = ((element, options, extras) =>
  leanDonut(element, options, withLegendDefaults(extras))) satisfies ChartCall<
  typeof leanDonut
> as typeof leanDonut;
export const pie = ((element, options, extras) =>
  leanPie(element, options, withLegendDefaults(extras))) satisfies ChartCall<
  typeof leanPie
> as typeof leanPie;
export const treemap = ((element, options, extras) =>
  leanTreemap(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanTreemap
> as typeof leanTreemap;
export const sunburst = ((element, options, extras) =>
  leanSunburst(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanSunburst
> as typeof leanSunburst;
export const cartesian = ((element, options, extras) =>
  leanCartesian(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanCartesian
> as typeof leanCartesian;
export const candlestick = ((element, options, extras) =>
  leanCandlestick(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanCandlestick
> as typeof leanCandlestick;
export const heatmap = ((element, options, extras) =>
  leanHeatmap(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanHeatmap
> as typeof leanHeatmap;
export const waterfall = ((element, options, extras) =>
  leanWaterfall(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanWaterfall
> as typeof leanWaterfall;
export const lollipop = ((element, options, extras) =>
  leanLollipop(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanLollipop
> as typeof leanLollipop;
export const dumbbell = ((element, options, extras) =>
  leanDumbbell(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanDumbbell
> as typeof leanDumbbell;
export const slope = ((element, options, extras) =>
  leanSlope(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanSlope
> as typeof leanSlope;
export const calendar = ((element, options, extras) =>
  leanCalendar(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanCalendar
> as typeof leanCalendar;
export const bubble = ((element, options, extras) =>
  leanBubble(element, options, withMultiLegendDefaults(options, extras))) satisfies ChartCall<
  typeof leanBubble
> as typeof leanBubble;
export const radar = ((element, options, extras) =>
  leanRadar(element, options, withLegendDefaults(extras))) satisfies ChartCall<
  typeof leanRadar
> as typeof leanRadar;
export const polarBar = ((element, options, extras) =>
  leanPolarBar(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanPolarBar
> as typeof leanPolarBar;
export const rose = ((element, options, extras) =>
  leanRose(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanRose
> as typeof leanRose;
export const gauge = ((element, options, extras) =>
  leanGauge(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanGauge
> as typeof leanGauge;
export const bullet = ((element, options, extras) =>
  leanBullet(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanBullet
> as typeof leanBullet;
export const funnel = ((element, options, extras) =>
  leanFunnel(element, options, withLegendDefaults(extras))) satisfies ChartCall<
  typeof leanFunnel
> as typeof leanFunnel;
export const pyramid = ((element, options, extras) =>
  leanPyramid(element, options, withLegendDefaults(extras))) satisfies ChartCall<
  typeof leanPyramid
> as typeof leanPyramid;
export const sankey = ((element, options, extras) =>
  leanSankey(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanSankey
> as typeof leanSankey;
export const chord = ((element, options, extras) =>
  leanChord(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanChord
> as typeof leanChord;
export const tree = ((element, options, extras) =>
  leanTree(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanTree
> as typeof leanTree;
export const dendrogram = ((element, options, extras) =>
  leanDendrogram(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanDendrogram
> as typeof leanDendrogram;
export const icicle = ((element, options, extras) =>
  leanIcicle(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanIcicle
> as typeof leanIcicle;
export const graph = ((element, options, extras) =>
  leanGraph(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanGraph
> as typeof leanGraph;
export const parallel = ((element, options, extras) =>
  leanParallel(element, options, withDefaultFeatures(extras))) satisfies ChartCall<
  typeof leanParallel
> as typeof leanParallel;
