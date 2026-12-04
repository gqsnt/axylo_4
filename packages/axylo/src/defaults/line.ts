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
    adoptFeelCss(elementRoot(host.element), AXYLO_FEEL_LEGEND_CSS);
    return setupLegend(host, 2, lineItems, lineSwatch, lineMarks);
  },
} as const;

const defaults = [lineReadout, snappedLineGuide, lineLegend] as const;

export const line = ((element, options, extras) =>
  leanLine(
    element,
    options,
    extras?.features !== undefined
      ? extras
      : {
          ...extras,
          features: defaults,
        },
  )) satisfies (
  ...args: Parameters<typeof leanLine>
) => ReturnType<typeof leanLine> as typeof leanLine;
