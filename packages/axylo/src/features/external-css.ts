/**
 * Features for charts whose host links `axylo/style.css` (also available as `axylo/axylo.css`).
 * Link or adopt that stylesheet inside each isolated ShadowRoot that contains a chart.
 * These factories leave stylesheet loading to the host.
 * @packageDocumentation
 */
import type { FeaturePlugin } from "../shell/contracts.js";
import { createLegend, createTitle, type ChromeHost } from "./chrome-core.js";
import { legendColor, resolveFigure } from "./legend.js";
import { createInteractive, createTooltip } from "./readout.js";
import { syncCharts } from "./sync-core.js";

export { annotations } from "./chrome-core.js";
export type {
  AnnotationItem,
  AnnotationsCapability,
  AnnotationsOptions,
  BandAnnotation,
  ChromeHost,
  LegendCapability,
  LegendItem,
  LegendOptions,
  LineAnnotation,
  PointAnnotation,
  TitleCapability,
  TitleOptions,
} from "./chrome-core.js";
export type { CrosshairOptions } from "./crosshair.js";
export type { InteractiveOptions } from "./readout.js";
export type { SyncGroup, SyncKey, SyncMember, SyncOptions } from "./sync-core.js";
export type { HoverDetail, PointerHost, TooltipOptions } from "./tooltip.js";

// Wrappers forward only the public arguments, so `.map(tooltip)` cannot pass an index into the
// internal stylesheet-adoption parameter.
export const tooltip: typeof import("./tooltip.js").tooltip = (options) => createTooltip(options);
export const interactive: typeof import("./interactive.js").interactive = (options) =>
  createInteractive(options);
export const legend: typeof import("./chrome.js").legend = (options) =>
  createLegend(legendColor, options);
export const title: typeof import("./chrome.js").title = (options) => createTitle(options);
export const sync: typeof import("../sync.js").syncCharts = (charts, options) =>
  syncCharts(charts, options);

/** Adds a visible figure caption with plain text. */
export function caption(text: string): FeaturePlugin<ChromeHost, void, "caption"> {
  return {
    id: "caption",
    setup(host) {
      const node = host.element.ownerDocument.createElement("figcaption");
      node.textContent = text;
      let active = true;
      const attach = () => {
        if (active) (host.figure ?? resolveFigure(host, host.svg)).append(node);
      };
      if (host.figure) attach();
      else host.chart.ready.then(attach, () => {});
      return () => {
        active = false;
        node.remove();
      };
    },
  };
}
