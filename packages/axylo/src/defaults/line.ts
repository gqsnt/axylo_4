import { line as leanLine, type LineOptions } from "../charts/line.js";
import { color, nameOf } from "../charts/basic-core.js";
import { internalsOf } from "../shell/runtime.js";
import { elementRoot } from "../theme/root.js";
import {
  dashSwatch,
  lineShape,
  paintVisible,
  setupLegend,
  swatchSvg,
  type Item,
} from "../features/legend.js";
import type { ChromeHost } from "../features/chrome.js";
import type { PointerHost } from "../features/tooltip.js";
import { bindReadout, snappedLineGuide } from "../features/readout.js";
import { calendarAxis, compactNumber, EDITORIAL_CSS, editorial } from "../features/editorial.js";
import { adoptFeelCss, adoptReadoutCss, AXYLO_FEEL_LEGEND_CSS } from "../theme/feel-css.js";

const lineReadout = {
  id: "tooltip",
  setup(host: PointerHost) {
    adoptReadoutCss(host.element);
    return bindReadout(host, host.svg!, internalsOf(host.chart), "x", Infinity);
  },
} as const;

function lineItems(raw: unknown): Item[] {
  return (raw as LineOptions).data.series.map((s, index) => ({
    source: s,
    name: nameOf(s.name, index),
    index,
    kind: 0,
    visible: true,
    color: s.color ?? color(index),
    dash: s.dash,
  }));
}

function lineSwatch(doc: Document, item: Item): SVGElement {
  const svg = swatchSvg(doc, 18);
  item.shape = lineShape(doc, item.color);
  dashSwatch(item);
  svg.append(item.shape);
  return svg;
}

function lineMarks(svg: SVGSVGElement, items: Item[]): void {
  for (const mark of svg.children[4]?.children ?? []) {
    const index = mark.getAttribute("data-series");
    if (index !== null) paintVisible(mark, items[+index]);
  }
}

const lineLegend = {
  id: "legend",
  setup(host: ChromeHost) {
    adoptFeelCss(elementRoot(host.element), AXYLO_FEEL_LEGEND_CSS + EDITORIAL_CSS);
    return setupLegend(host, 2, lineItems, lineSwatch, lineMarks);
  },
} as const;

const defaults = [lineReadout, snappedLineGuide, lineLegend] as const;

/** Root-only editorial options; stripped before the lean leaf sees them. */
export interface EditorialLineOptions extends LineOptions {
  readonly title?: string;
  readonly subtitle?: string;
  readonly source?: string;
  /** Explicit time semantics: the x column is epoch ms, shown in this zone on the axis and in every reading. */
  readonly time?: boolean | { readonly timeZone?: string; readonly locale?: string };
  /** Shorthand for y text: "$" prefixes, "%" suffixes, anything else follows after a space. */
  readonly unit?: string;
}

function editorialOptions(o: EditorialLineOptions): LineOptions {
  const { title, subtitle, source, time, unit, ...rest } = o;
  let out: LineOptions = rest;
  if (!rest.yFormat && !rest.yAxis?.format)
    out = { ...out, yAxis: { ...rest.yAxis, format: (v) => compactNumber(v, unit) } };
  if (time && !rest.xFormat && !rest.xAxis?.format && !rest.xAxis?.ticks) {
    const axis = calendarAxis(
      time === true ? undefined : time.timeZone,
      time === true ? undefined : time.locale,
    );
    out = { ...out, xAxis: { ...rest.xAxis, ...axis } };
  }
  return out;
}

export const line = ((element, options: EditorialLineOptions, extras) =>
  leanLine(
    element,
    editorialOptions(options),
    extras?.features !== undefined
      ? extras
      : {
          ...extras,
          features: [...defaults, editorial(options)],
        },
  )) as (
  element: Parameters<typeof leanLine>[0],
  options: EditorialLineOptions,
  extras?: Parameters<typeof leanLine>[2],
) => ReturnType<typeof leanLine>;
