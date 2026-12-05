import { line as leanLine, type LineOptions } from "../charts/line.js";
import type { EditorialLine, EditorialLineOptions } from "../charts/line-bridge.js";
import { color, nameOf } from "../charts/basic-core.js";
import { mountOf } from "../shell/runtime.js";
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
import { readouts } from "../features/pointer-frame.js";
import { hoverCanvas } from "./hover-canvas.js";
import { bindReadout, snappedLineGuide } from "../features/readout.js";
import { calendarAxis, compactNumber, EDITORIAL_CSS, editorial } from "../features/editorial.js";
import {
  adoptFeelCss,
  adoptReadoutCss,
  hasLinkedFeelCss,
  AXYLO_LINE_LEGEND_CSS,
} from "../theme/feel-css.js";

const lineReadout = {
  id: "tooltip",
  setup(host: PointerHost) {
    adoptReadoutCss(host.element);
    const inner = mountOf(host.chart)!;
    const shared = { overlay: hoverCanvas(inner) };
    readouts.set(host, shared);
    const unbind = bindReadout(host, inner.svg, inner, "x", Infinity, undefined, shared);
    return () => {
      readouts.delete(host);
      unbind();
    };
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

function paletteSwatch(doc: Document, item: Item): SVGElement | null {
  const button = item.button!;
  // SVG preserves custom paint servers and arbitrary dash patterns.
  if (item.dash || item.color !== color(item.index) || !button.style?.setProperty)
    return lineSwatch(doc, item);
  button.setAttribute("data-axylo-swatch", "");
  button.style.setProperty("--axylo-swatch", item.color);
  return null;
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
    const root = elementRoot(host.element);
    const styled =
      adoptFeelCss(root, AXYLO_LINE_LEGEND_CSS + EDITORIAL_CSS) || hasLinkedFeelCss(root);
    return setupLegend(host, 2, lineItems, styled ? paletteSwatch : lineSwatch, lineMarks);
  },
} as const;

const defaults = [lineReadout, snappedLineGuide, lineLegend] as const;

function editorialOptions(o: EditorialLineOptions): LineOptions {
  const { title, subtitle, source, time, unit, ...rest } = o;
  if (!rest.yFormat && !rest.yAxis?.format)
    rest.yAxis = { ...rest.yAxis, format: (v) => compactNumber(v, unit) };
  if (time && !rest.xFormat && !rest.xAxis?.format && !rest.xAxis?.ticks) {
    const axis = calendarAxis(
      time === true ? undefined : time.timeZone,
      time === true ? undefined : time.locale,
    );
    rest.xAxis = { ...rest.xAxis, ...axis };
  }
  return rest;
}

export const line = ((
  element: HTMLElement,
  options: EditorialLineOptions,
  extras?: Parameters<typeof leanLine>[2],
) =>
  leanLine(
    element,
    editorialOptions(options),
    extras?.features !== undefined
      ? extras
      : {
          ...extras,
          features: [...defaults, editorial(options)],
        },
  )) as EditorialLine;
