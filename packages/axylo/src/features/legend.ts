// Shared legend controls. Each chart adapter supplies its swatches and mark traversal.
import { color, nameOf } from "../charts/basic-core.js";
import type { LineOptions } from "../charts/line.js";
import type { ChromeHost } from "./chrome.js";
import { internalsOf, setAttr, svgNode, svgOf, type MountInternals } from "../shell/runtime.js";
import {
  clearSeriesVisibility,
  hasHiddenSeries,
  isSeriesVisible,
  setSeriesVisible,
} from "../inspection/visibility.js";
import { adoptFeelCss, AXYLO_FEEL_LEGEND_CSS, feelRoot } from "../theme/feel-css.js";
import {
  emphasizeSeries,
  htmlEl,
  listen,
  matchSeries,
  seriesAt,
  type SeriesIdentity,
} from "./pointer-frame.js";

export const DASH = "stroke-dasharray";

export const resolveFigure = (host: ChromeHost, svg?: SVGSVGElement | null): HTMLElement =>
  (svg?.closest?.("figure") as HTMLElement | null) ?? host.element;

export function findChildByClass(parent: Element, cls: string): Element | null {
  for (const child of parent.children)
    if (child.getAttribute("class")?.split(/\s+/).includes(cls)) return child;
  return null;
}

export interface LegendItem {
  readonly name: string;
  readonly color?: string;
  /** Swatch shape; inferred from the chart kind (and cartesian layer kind) when omitted. */
  readonly swatch?: "line" | "area" | "chip" | "dot";
  /** Stroke dash for line/area swatches; read from the drawn series when omitted. */
  readonly dash?: string;
}

export interface LegendOptions {
  /** Explicit series entries; when omitted, inferred from the chart's series, layers, slices, or stages. */
  readonly items?: readonly LegendItem[];
  /** Minimum number of entries needed to show the legend (default 1). */
  readonly minItems?: number;
  /** Accessible group label (default "Legend"). */
  readonly label?: string;
  /** Placement inside the figure (default "bottom"). */
  readonly position?: "top" | "bottom" | "left" | "right";
  /** Item alignment (default "center" for top/bottom, "start" for left/right). */
  readonly align?: "center" | "start" | "end";
  /** Fired whenever a series visibility toggles. */
  readonly onToggle?: (index: number, visible: boolean) => void;
  /** Text of the recovery button shown while every series is hidden (default "All series hidden. Show all"). */
  readonly showAllLabel?: string;
}

export interface LegendCapability {
  visible(): readonly boolean[];
  toggle(index: number): void;
  setVisible(index: number, visible: boolean): void;
}

export interface Item {
  source: SeriesIdentity;
  readonly name: string;
  readonly color: string;
  readonly dash?: string;
  readonly index: number;
  readonly kind: number;
  visible: boolean;
  button?: HTMLButtonElement;
  shape?: SVGElement;
}

export function legendColor(i: number): string {
  const k = i % 8;
  const hex = "1f77b4d627282ca02c9467bdb65308087e8ba1518656602d".slice(k * 6, k * 6 + 6);
  return `var(--axylo-series-${k + 1}, var(--axylo-default-series-${k + 1}, #${hex}))`;
}

export function swatchSvg(doc: Document, width: number): SVGSVGElement {
  return svgNode(doc, "svg", {
    class: "axylo-legend-swatch",
    "aria-hidden": "true",
    width,
    height: 10,
    viewBox: `0 0 ${width} 10`,
  });
}

export function lineShape(doc: Document, ink: string): SVGLineElement {
  return svgNode(doc, "line", {
    x1: 1,
    y1: 5,
    x2: 17,
    y2: 5,
    stroke: ink,
    "stroke-width": 2,
  });
}

export function dashSwatch(item: Item, dash = item.dash): void {
  if (!item.shape || item.kind > 1) return;
  const pattern = dash && dash !== "none" ? dash : null;
  setAttr(item.shape, DASH, pattern);
  if (!item.kind) setAttr(item.shape, "stroke-linecap", pattern ? "butt" : "round");
}

export const paintVisible = (el: Element, item?: Item): void => {
  setAttr(el, "display", item?.visible === false ? "none" : null);
};

export function setupLegend(
  host: ChromeHost,
  minItems: number,
  readItems: (raw: unknown, inner: MountInternals | null) => Item[],
  makeSwatch: (doc: Document, item: Item, inner: MountInternals | null) => SVGElement,
  paintMarks: (svg: SVGSVGElement, items: Item[], changed: boolean) => void,
  options?: LegendOptions,
) {
  let inner = internalsOf(host.chart);
  let raw = host.options();
  let items = readItems(raw, inner);
  const { chart } = host;
  const pos = options?.position;
  const side = pos === "left" || pos === "right";
  let active = 0,
    reset: HTMLButtonElement | null = null,
    svg = host.svg ?? inner?.svg;
  const focused = () => feelRoot(container!).activeElement;
  let container: HTMLDivElement | undefined = htmlEl(
    host.element.ownerDocument,
    "div",
    "axylo-legend",
  );
  container.setAttribute("role", "group");
  container.setAttribute("aria-label", options?.label ?? "Legend");

  const seek = (index: number, back: boolean): number => {
    while (index >= 0 && !isSeriesVisible(chart, seriesAt(inner, index))) {
      const next = inner!.driver.navigate(inner!.state(), index, back ? "ArrowUp" : "ArrowDown");
      if (typeof next !== "number" || (back ? next >= index : next <= index)) return -1;
      index = next;
    }
    return index;
  };
  const filterFocus = (index: number, back: boolean) => {
    const next = seek(index, back);
    return next < 0 ? seek(index, !back) : next;
  };
  const refreshFocus = (): void => {
    if (!inner) return;
    inner.filterFocus = hasHiddenSeries(chart) ? filterFocus : undefined;
    if (inner.filterFocus) inner.point();
  };

  const buttonAt = (i: number) => container?.children[i] as HTMLButtonElement | undefined;
  const activate = (i: number, focus = false): void => {
    const btn = buttonAt(i);
    if (!btn) return;
    const old = buttonAt(active);
    if (old) old.tabIndex = -1;
    btn.tabIndex = 0;
    active = i;
    if (focus) btn.focus();
  };
  const keydown = (e: KeyboardEvent): void => {
    const n = container!.children.length,
      k = e.key,
      i =
        k === "Home"
          ? 0
          : k === "End"
            ? n - 1
            : k === "ArrowRight" || (side && k === "ArrowDown")
              ? (active + 1) % n
              : k === "ArrowLeft" || (side && k === "ArrowUp")
                ? (active + n - 1) % n
                : -1;
    if (i >= 0) {
      e.preventDefault();
      activate(i, true);
    }
  };
  const choice = (event: Event) =>
    Array.prototype.indexOf.call(
      container!.children,
      (event.target as Element).closest("button"),
    ) as number;
  const click = (e: Event): void => {
    const index = choice(e);
    if (index !== items.length) return setVisible(items[index]);
    for (const item of items) {
      if (item.visible) continue;
      apply(item, true);
      options?.onToggle?.(item.index, true);
    }
    sync();
    inner?.legendChanged?.();
  };
  const emphasize = (e: Event): void => {
    const index = choice(e);
    if (e.type === "focusin") activate(index);
    if (svg) emphasizeSeries(svg, items[index]?.index ?? null, false, host.stage);
  };
  const clearEmphasis = (): void => {
    if (svg) emphasizeSeries(svg, null, false, host.stage);
  };

  const button = (cls: string, text?: string): HTMLButtonElement => {
    const btn = htmlEl(container!.ownerDocument, "button", cls, text);
    btn.setAttribute("type", "button");
    btn.tabIndex = -1;
    return btn;
  };
  const syncReset = (): void => {
    if (container!.hidden) return;
    if (items.length && items.every((item) => !item.visible)) {
      if (!reset)
        container!.append(
          (reset = button(
            "axylo-legend-reset",
            options?.showAllLabel ?? "All series hidden. Show all",
          )),
        );
    } else if (reset) {
      if (active === items.length) activate(0, focused() === reset);
      reset.remove();
      reset = null;
    }
  };
  const populateButtons = (focused = false): void => {
    if ((container!.hidden = items.length < minItems)) return;
    const doc = container!.ownerDocument;
    for (const item of items) {
      const btn = (item.button = button("axylo-legend-item"));
      btn.setAttribute("aria-pressed", String(item.visible));
      const swatch = makeSwatch(doc, item, inner);
      btn.append(swatch, htmlEl(doc, "span", "axylo-legend-label", item.name));
      container!.append(btn);
    }
    syncReset();
    activate(Math.min(active, container!.children.length - 1), focused);
  };
  const refreshItems = (): boolean => {
    const incoming = host.options();
    if (incoming === raw) return false;
    raw = incoming;
    const next = readItems(raw, inner);
    const matches = matchSeries(
      items.map((item) => item.source),
      next.map((item) => item.source),
    );
    if (
      next.length === items.length &&
      next.every(({ name, index, color, kind, dash }, i) => {
        const old = items[i]!;
        return (
          matches[i] === i &&
          name === old.name &&
          index === old.index &&
          color === old.color &&
          kind === old.kind &&
          dash === old.dash
        );
      })
    ) {
      next.forEach((item, i) => {
        items[i]!.source = item.source;
      });
      return false;
    }
    const restore = focused() === buttonAt(active);
    const wasReset = active === items.length;
    const previous = items;
    reset = null;
    clearEmphasis();
    container!.replaceChildren();
    items = next;
    clearSeriesVisibility(chart);
    if (items.length >= minItems)
      for (let i = 0; i < next.length; i++)
        if (previous[matches[i]!]?.visible === false) apply(next[i]!, false);
    active =
      wasReset && items.every((item) => !item.visible)
        ? items.length
        : Math.max(0, matches.indexOf(active));
    refreshFocus();
    populateButtons(restore);
    if (restore && container?.hidden) svg?.focus();
    return true;
  };

  const at = (index: number) => items.find((item) => item.index === index);
  const apply = (item: Item, visible: boolean): void => {
    item.visible = visible;
    setSeriesVisible(chart, item.index, visible);
    item.button?.setAttribute("aria-pressed", String(visible));
  };
  const setVisible = (item: Item | undefined, visible = !item?.visible): void => {
    if (!item || item.visible === visible) return;
    apply(item, visible);
    if (!visible) clearEmphasis();
    sync();
    options?.onToggle?.(item.index, visible);
    inner?.legendChanged?.();
  };
  const sync = (): void => {
    syncReset();
    if (svg) paintMarks(svg, items, true);
    refreshFocus();
  };

  let offIntent: (() => void) | undefined = listen(container, {
    pointerover: emphasize,
    focusin: emphasize,
    pointerleave: clearEmphasis,
    focusout: clearEmphasis,
    keydown,
    click,
  });
  populateButtons();
  const render = (): void => {
    const changed = refreshItems();
    if (svg && (options || changed || hasHiddenSeries(chart))) paintMarks(svg, items, changed);
  };
  const offRender = chart.on?.("render", render);

  const mount = () => {
    if (!container) return;
    svg ??= host.svg ?? svgOf(chart) ?? undefined;
    const figure = host.figure ?? resolveFigure(host, svg);
    container.setAttribute("data-align", options?.align ?? (side ? "start" : "center"));
    if (side) figure.setAttribute("data-legend-side", pos);
    figure.insertBefore(
      container,
      pos === "top" || pos === "left" ? findChildByClass(figure, "axylo-stage") : null,
    );
    if (!host.figure) render();
  };
  if (host.figure) mount();
  else chart.ready.then(mount, () => {});

  return {
    capability: {
      visible: () => items.map((item) => item.visible),
      toggle: (index: number) => setVisible(at(index)),
      setVisible: (index: number, visible: boolean) => setVisible(at(index), visible),
    },
    cleanup() {
      if (!host) return;
      clearEmphasis();
      offRender?.();
      offIntent?.();
      offIntent = undefined;
      container?.replaceChildren();
      clearSeriesVisibility(chart);
      if (inner) inner.filterFocus = undefined;
      if (side) container?.parentElement?.removeAttribute("data-legend-side");
      container?.remove();
      items.length = 0;
      inner = reset = null;
      container = svg = undefined;
      raw = undefined;
      host = undefined as never;
    },
  };
}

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

export const lineLegend = {
  id: "legend",
  setup(host: ChromeHost) {
    adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_LEGEND_CSS);
    return setupLegend(host, 2, lineItems, lineSwatch, lineMarks);
  },
} as const;
