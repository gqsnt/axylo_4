// Shared legend controls. Each chart adapter supplies its swatches and mark traversal.
import { elementRoot } from "../theme/root.js";
import type { ChromeHost } from "./chrome-core.js";
import { mountOf, setAttr, svgNode, svgOf, type MountRecord } from "../shell/runtime.js";
import {
  clearSeriesVisibility,
  hasHiddenSeries,
  isSeriesVisible,
  setSeriesVisible,
} from "../inspection/visibility.js";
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

export function legendItemAt(items: Item[], index: number | undefined): Item | undefined {
  return items.find((item) => item.index === index);
}

export function setupLegend(
  host: ChromeHost,
  minItems: number,
  readItems: (raw: unknown, inner: MountRecord | null) => Item[],
  makeSwatch: (doc: Document, item: Item, inner: MountRecord | null) => SVGElement | null,
  paintMarks: (svg: SVGSVGElement, items: Item[], changed: boolean) => void,
  options?: LegendOptions,
) {
  let inner = mountOf(host.chart);
  let raw = host.options();
  let items: Item[] = [];
  const { chart } = host;
  const pos = options?.position;
  const side = pos === "left" || pos === "right";
  let active = 0,
    reset: HTMLButtonElement | null = null,
    svg = host.svg ?? inner?.svg;
  const focused = () => elementRoot(container!).activeElement;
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
    const old = buttonAt(active);
    const btn = buttonAt(i);
    if (old) old.tabIndex = -1;
    active = i;
    if (!btn) return;
    btn.tabIndex = 0;
    if (focus) btn.focus();
  };
  const keydown = (e: KeyboardEvent): void => {
    // Alt+Left is the browser's Back; modified keys are never legend moves.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const n = container!.children.length,
      key = e.key;
    const step =
      key === "ArrowRight" || (side && key === "ArrowDown")
        ? 1
        : key === "ArrowLeft" || (side && key === "ArrowUp")
          ? -1
          : 0;
    const i = step ? (active + n + step) % n : key === "Home" ? 0 : key === "End" ? n - 1 : -1;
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
    if (index !== items.length) return setVisible(items[index]?.index);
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
    if (index >= 0 && e.type === "focusin") activate(index);
    if (svg) emphasizeSeries(svg, items[index]?.index ?? null, false, host.stage);
  };
  const clearEmphasis = (): void => {
    if (svg) emphasizeSeries(svg, null, false, host.stage);
  };

  const button = (cls: string, text?: string): HTMLButtonElement => {
    const btn = htmlEl(container!.ownerDocument, "button", "axylo-legend-" + cls, text);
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
            "reset",
            options?.showAllLabel ?? "All series hidden. Show all",
          )),
        );
    } else if (reset) {
      if (active === items.length) activate(0, focused() === reset);
      reset.remove();
      reset = null;
    }
  };
  const refreshItems = (next: Item[]): boolean => {
    const previous = items;
    const matches = matchSeries(
      previous.map((item) => item.source),
      next.map((item) => item.source),
    );
    const show = next.length >= minItems;
    const restore = (focused() ?? null) === buttonAt(active);
    let changed = container!.hidden === show || previous.length !== next.length;
    next.forEach((item, i) => {
      const old = previous[matches[i]!];
      if (
        matches[i] === i &&
        old &&
        old.index === item.index &&
        old.name === item.name &&
        old.kind === item.kind &&
        old.color === item.color &&
        old.dash === item.dash
      ) {
        old.source = item.source;
        // Recreate focused controls to replay focus emphasis, and dot swatches because
        // their hollow fill is inferred from the current marks after the update.
        if (show && old.kind !== 2 && !restore) next[i] = old;
      } else changed = true;
      if (show && old) item.visible = old.visible;
    });
    if (!changed) return false;
    container!.hidden = !show;
    items = next;
    reset?.remove();
    reset = null;
    clearEmphasis();
    previous.forEach((item, i) => {
      if (item !== next[i]) item.button?.remove();
    });
    clearSeriesVisibility(chart);
    if (show) {
      next.forEach((item, i) => {
        if (!item.visible) setSeriesVisible(chart, item.index, false);
        if (item.button) return;
        const doc = container!.ownerDocument;
        const btn = (item.button = button("item"));
        btn.setAttribute("aria-pressed", String(item.visible));
        const swatch = makeSwatch(doc, item, inner);
        if (swatch) btn.append(swatch);
        btn.append(htmlEl(doc, "span", "axylo-legend-label", item.name));
        container!.insertBefore(btn, buttonAt(i) ?? null);
      });
      syncReset();
    }
    refreshFocus();
    activate(
      active === previous.length && reset ? next.length : Math.max(0, matches.indexOf(active)),
      restore,
    );
    if (restore && !show) svg?.focus();
    return true;
  };

  const apply = (item: Item, visible: boolean): void => {
    item.visible = visible;
    setSeriesVisible(chart, item.index, visible);
    item.button?.setAttribute("aria-pressed", String(visible));
  };
  const setVisible = (index: number | undefined, visible?: boolean): void => {
    const item = legendItemAt(items, index);
    if (!item) return;
    visible ??= !item.visible;
    if (item.visible === visible) return;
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
  refreshItems(readItems(raw, inner));
  const render = (): void => {
    const incoming = host.options();
    const changed = incoming !== raw && refreshItems(readItems((raw = incoming), inner));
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
      toggle: setVisible,
      setVisible,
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
