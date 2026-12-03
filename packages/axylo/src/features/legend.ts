// Shared legend controls. Each chart adapter supplies its swatches and mark traversal.
import { color, nameOf } from "../charts/basic-core.js";
import type { LineOptions } from "../charts/line.js";
import type { ChromeHost } from "./chrome.js";
import {
  internalsOf,
  matchSeries,
  setAttr,
  svgNode,
  type MountInternals,
  type SeriesIdentity,
} from "../shell/runtime.js";
import {
  clearSeriesVisibility,
  hasHiddenSeries,
  isSeriesVisible,
  setSeriesVisible,
} from "../inspection/visibility.js";
import { adoptFeelCss, AXYLO_FEEL_LEGEND_CSS, feelRoot } from "../theme/feel-css.js";
import { emphasizeSeries, listen } from "./pointer-frame.js";

export const DASH = "stroke-dasharray";

export function findChildByClass(parent: Element, cls: string): Element | null {
  for (const child of parent.children)
    if (child.getAttribute("class")?.split(/\s+/).includes(cls)) return child;
  return null;
}

export const htmlEl = <K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const el = doc.createElement(tag);
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};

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

export function swatchSvg(doc: Document, width: number): SVGSVGElement {
  return svgNode(doc, "svg", {
    class: "axylo-legend-swatch",
    "aria-hidden": "true",
    width,
    height: 10,
    viewBox: `0 0 ${width} 10`,
  });
}

export function setupLegend(
  host: ChromeHost,
  opts: LegendOptions,
  readItems: (raw: unknown, inner: MountInternals | null) => Item[],
  makeSwatch: (doc: Document, item: Item, inner: MountInternals | null) => SVGElement,
  paintMarks: (svg: SVGSVGElement, items: Item[]) => void,
  fallback?: (host: ChromeHost, svg: SVGSVGElement | null) => HTMLElement,
): { capability: LegendCapability; cleanup(): void } {
  let inner = internalsOf(host.chart);
  let options = host.options();
  let items = readItems(options, inner);
  const pos = opts.position ?? "bottom",
    side = pos === "left" || pos === "right",
    minItems = opts.minItems ?? 1,
    retainedLine = inner?.kind === "line" && inner.driver.preservesOverlay;
  let active = 0,
    container: HTMLDivElement | null = null,
    reset: HTMLButtonElement | null = null,
    svg = host.svg ?? inner?.svg,
    marks: [Element, string | null][] | undefined;
  const root = feelRoot(host.element);
  adoptFeelCss(root, AXYLO_FEEL_LEGEND_CSS);

  const seek = (index: number, back: boolean): number => {
    while (
      index >= 0 &&
      !isSeriesVisible(
        host.chart,
        inner!.driver.seriesIndex?.(inner!.state(), index) ??
          (inner!.readPoint(index)?.point as { seriesIndex?: number } | null)?.seriesIndex ??
          -1,
      )
    ) {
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
    inner.filterFocus = hasHiddenSeries(host.chart) ? filterFocus : undefined;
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
    for (const item of items) if (!item.visible) apply(item, true, true);
    sync();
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
    if (!container || container.hidden) return;
    if (items.every((item) => !item.visible)) {
      if (!reset)
        container.append(
          (reset = button(
            "axylo-legend-reset",
            opts.showAllLabel ?? "All series hidden. Show all",
          )),
        );
    } else if (reset) {
      if (active === items.length) activate(0, root.activeElement === reset);
      reset.remove();
      reset = null;
    }
  };
  const populateButtons = (focused = false): void => {
    if (!container || (container.hidden = items.length < minItems)) return;
    const doc = container.ownerDocument;
    for (const item of items) {
      const btn = (item.button = button("axylo-legend-item"));
      btn.setAttribute("aria-pressed", String(item.visible));
      const swatch = makeSwatch(doc, item, inner);
      btn.append(swatch, htmlEl(doc, "span", "axylo-legend-label", item.name));
      container.append(btn);
    }
    syncReset();
    activate(Math.min(active, container.children.length - 1), focused);
  };
  const refreshItems = (): boolean => {
    const raw = host.options();
    if (raw === options) return false;
    options = raw;
    const next = readItems(raw, inner);
    const matches = matchSeries(
      items.map((item) => item.source),
      next.map((item) => item.source),
    );
    if (
      items.length === next.length &&
      next.every((item, i) => {
        const old = items[i]!;
        return (
          matches[i] === i &&
          item.name === old.name &&
          item.index === old.index &&
          item.color === old.color &&
          item.kind === old.kind &&
          item.dash === old.dash
        );
      })
    ) {
      next.forEach((item, i) => {
        items[i]!.source = item.source;
      });
      return false;
    }
    const focused = container && root.activeElement === buttonAt(active);
    const wasReset = active === items.length;
    const previous = items;
    reset = null;
    clearEmphasis();
    container?.replaceChildren();
    items = next;
    clearSeriesVisibility(host.chart);
    if (items.length >= minItems)
      for (let i = 0; i < next.length; i++)
        if (previous[matches[i]!]?.visible === false) apply(next[i]!, false);
    active =
      wasReset && items.every((item) => !item.visible)
        ? items.length
        : Math.max(0, matches.indexOf(active));
    refreshFocus();
    populateButtons(!!focused);
    if (focused && container?.hidden) svg?.focus();
    return true;
  };

  const at = (index: number) => items.find((item) => item.index === index);
  const syncSvg = (): void => {
    if (svg) paintMarks(svg, items);
  };

  const apply = (item: Item, visible: boolean, notify = false): void => {
    item.visible = visible;
    setSeriesVisible(host.chart, item.index, visible);
    item.button?.setAttribute("aria-pressed", String(visible));
    if (notify) opts.onToggle?.(item.index, visible);
  };
  const setVisible = (item: Item | undefined, visible = !item?.visible): void => {
    if (!item || item.visible === visible) return;
    apply(item, visible);
    if (!visible) clearEmphasis();
    sync();
    opts.onToggle?.(item.index, visible);
    inner?.legendChanged?.();
  };
  const sync = (): void => {
    syncReset();
    syncSvg();
    refreshFocus();
  };

  const events = {
    pointerover: emphasize,
    focusin: emphasize,
    pointerleave: clearEmphasis,
    focusout: clearEmphasis,
    keydown,
    click,
  };
  let offIntent: (() => void) | undefined;
  const mountLegend = (figure: HTMLElement): void => {
    container = htmlEl(figure.ownerDocument, "div", "axylo-legend");
    container.setAttribute("role", "group");
    container.setAttribute("aria-label", opts.label ?? "Legend");
    container.setAttribute("data-align", opts.align ?? (side ? "start" : "center"));
    offIntent = listen(container, events);
    populateButtons();
    if (side) figure.setAttribute("data-legend-side", pos);
    figure.insertBefore(
      container,
      pos === "top" || pos === "left" ? findChildByClass(figure, "axylo-stage") : null,
    );
  };

  if (host.figure) mountLegend(host.figure);
  const render = (): void => {
    const changed = refreshItems();
    const children = retainedLine ? svg?.children[4]?.children : undefined;
    if (
      !changed &&
      children &&
      marks?.length === children.length &&
      !hasHiddenSeries(host.chart) &&
      marks.every(([node, dash], i) => node === children[i] && node.getAttribute(DASH) === dash)
    )
      return;
    syncSvg();
    marks = children && Array.from(children, (node) => [node, node.getAttribute(DASH)]);
  };
  const offRender = host.chart.on?.("render", render);
  if (!host.figure && fallback)
    host.chart.ready.then(
      () => {
        if (!host) return;
        svg ??= host.svg;
        mountLegend(fallback(host, svg ?? null));
        render();
      },
      () => {},
    );

  return {
    capability: {
      visible: () => items.map((item) => item.visible),
      toggle: (index) => setVisible(at(index)),
      setVisible: (index, visible) => setVisible(at(index), visible),
    },
    cleanup() {
      if (!host) return;
      clearEmphasis();
      offRender?.();
      offIntent?.();
      offIntent = undefined;
      container?.replaceChildren();
      clearSeriesVisibility(host.chart);
      if (inner) inner.filterFocus = undefined;
      container?.parentElement?.removeAttribute("data-legend-side");
      container?.remove();
      items.length = 0;
      inner = container = reset = null;
      svg = marks = undefined;
      options = undefined;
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
  const shape = svgNode(doc, "line", {
    x1: 1,
    y1: 5,
    x2: 17,
    y2: 5,
    stroke: item.color,
    "stroke-width": 2,
    "stroke-linecap": item.dash ? "butt" : "round",
  });
  if (item.dash) shape.setAttribute(DASH, item.dash);
  svg.append(shape);
  return svg;
}

function lineMarks(svg: SVGSVGElement, items: Item[]): void {
  for (const mark of svg.children[4]?.children ?? []) {
    const index = mark.getAttribute("data-series");
    if (index !== null) setAttr(mark, "display", items[+index]?.visible === false ? "none" : null);
  }
}

export function lineLegend() {
  return {
    id: "legend",
    setup: (host: ChromeHost) =>
      setupLegend(host, { minItems: 2 }, lineItems, lineSwatch, lineMarks),
  } as const;
}
