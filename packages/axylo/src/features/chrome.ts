// axylo/features/chrome: composable legend, title bar, and exportable annotations (0 B when unused).
import type { ChartGeometry, FeaturePlugin, ShellEvent } from "../shell/contracts.js";
import { svgOf } from "../shell/runtime.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const REF_COLOR = "var(--axylo-reference, var(--axylo-default-reference, #6b7280))";

/** Structural host subset for composable chrome features; installs on any chart's ShellHost. */
export interface ChromeHost {
  readonly element: HTMLElement;
  readonly chart: {
    readonly ready: Promise<void>;
    readonly on?: (event: ShellEvent, listener: (detail: unknown) => void) => () => void;
  };
  options(): unknown;
  readonly svg?: SVGSVGElement;
  readonly figure?: HTMLElement;
  readonly overlay?: () => SVGGElement;
  readonly geometry?: () => ChartGeometry | null;
}

function defaultSeriesColor(index: number): string {
  const palette = ["#1f77b4", "#d62728", "#2ca02c", "#9467bd", "#b65308", "#087e8b", "#a15186", "#56602d"];
  const n = (index % palette.length) + 1;
  return `var(--axylo-series-${n}, var(--axylo-default-series-${n}, ${palette[index % palette.length]!}))`;
}

function hasClass(el: Element, cls: string): boolean {
  const raw = el.getAttribute("class") ?? (el as HTMLElement).className ?? "";
  return typeof raw === "string" && raw.split(/\s+/).includes(cls);
}

function findChildByClass(parent: Element, cls: string): Element | null {
  for (let i = 0; i < parent.children.length; i++) {
    const c = parent.children[i]!;
    if (hasClass(c, cls)) return c;
  }
  return null;
}

function resolveFigure(host: ChromeHost, svg: SVGSVGElement | null): HTMLElement {
  return host.figure ?? (svg?.closest?.("figure") as HTMLElement | null) ?? host.element;
}

// ---------------------------------------------------------------------------
// legend()
// ---------------------------------------------------------------------------

export interface LegendItem {
  readonly name: string;
  readonly color?: string;
}

export interface LegendOptions {
  /** Explicit series entries; when omitted, inferred from chart options (`data.series`, `series`, `layers`, or `data`). */
  readonly items?: readonly LegendItem[];
  /** Accessible group label (default "Legend"). */
  readonly label?: string;
  /** Placement inside the figure (default "bottom"). */
  readonly position?: "top" | "bottom";
  /** Fired whenever a series visibility toggles. */
  readonly onToggle?: (index: number, visible: boolean) => void;
}

export interface LegendCapability {
  visible(): readonly boolean[];
  toggle(index: number): void;
  setVisible(index: number, visible: boolean): void;
}

interface RawSeriesEntry {
  readonly name?: string;
  readonly label?: string;
  readonly color?: string;
}

function inferLegendItems(raw: unknown): readonly { readonly name: string; readonly color: string }[] {
  const o = raw as {
    readonly data?: readonly RawSeriesEntry[] | { readonly series?: readonly RawSeriesEntry[] };
    readonly series?: readonly RawSeriesEntry[];
    readonly layers?: readonly RawSeriesEntry[];
  } | null;
  if (!o) return [];
  const dataObj = o.data && !Array.isArray(o.data) ? (o.data as { readonly series?: readonly RawSeriesEntry[] }) : null;
  const src: readonly RawSeriesEntry[] | undefined =
    dataObj?.series ??
    o.series ??
    o.layers ??
    (Array.isArray(o.data) ? (o.data as readonly RawSeriesEntry[]) : undefined);
  if (!src) return [];
  return src.map((entry, i) => ({
    name: entry.name || entry.label || `Series ${i + 1}`,
    color: entry.color ?? defaultSeriesColor(i),
  }));
}

function collectByDataSeries(root: Element): Map<number, Element[]> {
  const map = new Map<number, Element[]>();
  const walk = (el: Element): void => {
    const attr = el.getAttribute("data-series");
    if (attr != null) {
      const idx = Number(attr);
      if (Number.isInteger(idx) && idx >= 0) {
        let list = map.get(idx);
        if (!list) map.set(idx, (list = []));
        list.push(el);
      }
    }
    for (let i = 0; i < el.children.length; i++) walk(el.children[i]!);
  };
  walk(root);
  return map;
}

function setNodeVisible(el: Element, vis: boolean): void {
  if (vis) el.removeAttribute("display");
  else el.setAttribute("display", "none");
  const styled = el as SVGElement;
  if (styled.style) styled.style.display = vis ? "" : "none";
}

export function legend(opts: LegendOptions = {}): FeaturePlugin<ChromeHost, LegendCapability, "legend"> {
  return {
    id: "legend",
    setup(host) {
      let items = opts.items
        ? opts.items.map((item, i) => ({ name: item.name, color: item.color ?? defaultSeriesColor(i) }))
        : inferLegendItems(host.options());
      const state: boolean[] = items.map(() => true);
      const buttons: HTMLButtonElement[] = [];
      const clickHandlers: (() => void)[] = [];
      let container: HTMLDivElement | null = null;
      let svg: SVGSVGElement | null = host.svg ?? null;
      let gone = false;

      const clearButtons = (): void => {
        for (let i = 0; i < buttons.length; i++) buttons[i]!.removeEventListener("click", clickHandlers[i]!);
        buttons.length = 0;
        clickHandlers.length = 0;
        if (container) while (container.lastElementChild) container.lastElementChild.remove();
      };

      const populateButtons = (): void => {
        if (!container) return;
        const doc = container.ownerDocument;
        clearButtons();
        for (let i = 0; i < items.length; i++) {
          const item = items[i]!;
          const btn = doc.createElement("button");
          btn.type = "button";
          btn.setAttribute("type", "button");
          btn.className = "axylo-legend-item";
          btn.setAttribute("aria-pressed", String(state[i]!));
          if (btn.style) {
            btn.style.display = "inline-flex";
            btn.style.alignItems = "center";
            btn.style.gap = "6px";
            btn.style.minHeight = "24px";
            if (!state[i]) btn.style.opacity = "0.45";
          }
          const swatch = doc.createElement("span");
          swatch.className = "axylo-legend-swatch";
          swatch.setAttribute("aria-hidden", "true");
          if (swatch.style) {
            swatch.style.display = "inline-block";
            swatch.style.width = "10px";
            swatch.style.height = "10px";
            swatch.style.borderRadius = "2px";
            swatch.style.backgroundColor = item.color;
          }
          const label = doc.createElement("span");
          label.className = "axylo-legend-label";
          label.textContent = item.name;
          btn.append(swatch, label);
          const onClick = (): void => toggle(i);
          btn.addEventListener("click", onClick);
          buttons.push(btn);
          clickHandlers.push(onClick);
          container.append(btn);
        }
      };

      const refreshItems = (): void => {
        if (opts.items) return;
        const next = inferLegendItems(host.options());
        if (next.length === items.length && next.every((n, i) => n.name === items[i]!.name && n.color === items[i]!.color)) return;
        const prevVis = new Map<string, boolean>();
        for (let i = 0; i < items.length; i++) prevVis.set(items[i]!.name, state[i]!);
        items = next;
        state.length = 0;
        for (let i = 0; i < items.length; i++) state.push(prevVis.get(items[i]!.name) ?? true);
        populateButtons();
      };

      const syncSvg = (): void => {
        const target = svg ?? host.svg ?? svgOf(host.chart);
        if (!target) return;
        svg = target;
        const tagged = collectByDataSeries(target);
        if (tagged.size > 0) {
          for (let i = 0; i < state.length; i++) {
            const list = tagged.get(i);
            if (list) for (const el of list) setNodeVisible(el, state[i]!);
          }
          return;
        }
        const seriesGroup = findChildByClass(target, "axylo-series");
        if (!seriesGroup) return;
        const marks: Element[] = [];
        for (let i = 0; i < seriesGroup.children.length; i++) {
          const c = seriesGroup.children[i]!;
          if (!hasClass(c, "axylo-zero")) marks.push(c);
        }
        for (let i = 0; i < state.length && i < marks.length; i++) {
          setNodeVisible(marks[i]!, state[i]!);
        }
      };

      const syncButton = (index: number): void => {
        const btn = buttons[index];
        if (!btn) return;
        const vis = state[index]!;
        btn.setAttribute("aria-pressed", String(vis));
        if (btn.style) btn.style.opacity = vis ? "" : "0.45";
      };

      const setVisible = (index: number, next: boolean): void => {
        if (gone || index < 0 || index >= state.length) return;
        const changed = state[index] !== next;
        state[index] = next;
        syncButton(index);
        syncSvg();
        if (changed) opts.onToggle?.(index, next);
      };

      const toggle = (index: number): void => {
        if (index < 0 || index >= state.length) return;
        setVisible(index, !state[index]);
      };

      const mountLegend = (figure: HTMLElement): void => {
        if (container || gone) return;
        const doc = figure.ownerDocument;
        container = doc.createElement("div");
        container.className = "axylo-legend";
        container.setAttribute("role", "group");
        container.setAttribute("aria-label", opts.label ?? "Legend");
        if (container.style) {
          container.style.display = "flex";
          container.style.flexWrap = "wrap";
          container.style.alignItems = "center";
          container.style.gap = "8px";
        }
        populateButtons();
        if (opts.position === "top") {
          const stage = findChildByClass(figure, "axylo-stage");
          figure.insertBefore(container, stage);
        } else {
          figure.append(container);
        }
      };

      if (host.figure) mountLegend(host.figure);

      const offRender = host.chart.on?.("render", () => {
        refreshItems();
        syncSvg();
      });
      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? svgOf(host.chart);
          if (!container) mountLegend(resolveFigure(host, svg));
          refreshItems();
          syncSvg();
        },
        () => {},
      );

      const capability: LegendCapability = {
        visible: () => state.slice(),
        toggle,
        setVisible,
      };

      return {
        capability,
        cleanup() {
          gone = true;
          offRender?.();
          clearButtons();
          container?.remove();
          container = svg = null;
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// title()
// ---------------------------------------------------------------------------

let titleCounter = 0;

export interface TitleOptions {
  readonly title: string;
  readonly subtitle?: string;
}

export interface TitleCapability {
  setTitle(title: string, subtitle?: string): void;
}

export function title(opts: TitleOptions): FeaturePlugin<ChromeHost, TitleCapability, "title"> {
  return {
    id: "title",
    setup(host) {
      let currentTitle = opts.title;
      let currentSubtitle = opts.subtitle;
      let bar: HTMLDivElement | null = null;
      let heading: HTMLDivElement | null = null;
      let subEl: HTMLDivElement | null = null;
      let figureEl: HTMLElement | null = null;
      let prevLabelledBy: string | null = null;
      let gone = false;

      const syncSubtitle = (doc: Document): void => {
        if (!bar) return;
        if (currentSubtitle) {
          if (!subEl) {
            subEl = doc.createElement("div");
            subEl.className = "axylo-subtitle";
            if (subEl.style) subEl.style.opacity = "0.75";
            bar.append(subEl);
          }
          subEl.hidden = false;
          subEl.textContent = currentSubtitle;
        } else if (subEl) {
          subEl.textContent = "";
          subEl.hidden = true;
        }
      };

      const mountTitle = (figure: HTMLElement): void => {
        if (bar || gone) return;
        figureEl = figure;
        const doc = figure.ownerDocument;
        bar = doc.createElement("div");
        bar.className = "axylo-title-bar";
        heading = doc.createElement("div");
        heading.className = "axylo-title";
        const id = `axylo-t-${++titleCounter}`;
        heading.id = id;
        heading.setAttribute("id", id);
        if (heading.style) heading.style.fontWeight = "600";
        heading.textContent = currentTitle;
        bar.append(heading);
        syncSubtitle(doc);
        const stage = findChildByClass(figure, "axylo-stage");
        figure.insertBefore(bar, stage);
        prevLabelledBy = figure.getAttribute("aria-labelledby");
        figure.setAttribute("aria-labelledby", prevLabelledBy ? `${id} ${prevLabelledBy}` : id);
      };

      if (host.figure) mountTitle(host.figure);

      host.chart.ready.then(
        () => {
          if (gone || bar) return;
          mountTitle(resolveFigure(host, host.svg ?? svgOf(host.chart)));
        },
        () => {},
      );

      const capability: TitleCapability = {
        setTitle(nextTitle, nextSubtitle) {
          currentTitle = nextTitle;
          if (heading) heading.textContent = nextTitle;
          if (nextSubtitle !== undefined) {
            currentSubtitle = nextSubtitle;
            if (bar) syncSubtitle(bar.ownerDocument);
          }
        },
      };

      return {
        capability,
        cleanup() {
          gone = true;
          if (figureEl) {
            if (prevLabelledBy != null) figureEl.setAttribute("aria-labelledby", prevLabelledBy);
            else figureEl.removeAttribute("aria-labelledby");
          }
          bar?.remove();
          bar = heading = subEl = figureEl = null;
        },
      };
    },
  };
}

// ---------------------------------------------------------------------------
// annotations()
// ---------------------------------------------------------------------------

export interface LineAnnotation {
  readonly kind: "line";
  readonly axis: "x" | "y";
  readonly value: number;
  readonly label?: string;
  readonly color?: string;
}

export interface BandAnnotation {
  readonly kind: "band";
  readonly axis: "x" | "y";
  readonly from: number;
  readonly to: number;
  readonly label?: string;
  readonly color?: string;
}

export interface PointAnnotation {
  readonly kind: "point";
  readonly x: number;
  readonly y: number;
  readonly label: string;
  readonly color?: string;
}

export type AnnotationItem = LineAnnotation | BandAnnotation | PointAnnotation;

export interface AnnotationsOptions {
  readonly items: readonly AnnotationItem[];
}

export interface AnnotationsCapability {
  set(items: readonly AnnotationItem[]): void;
}

function projectX(geom: ChartGeometry, value: number): number {
  if (geom.projectX) return geom.projectX(value);
  if (geom.xDomain) {
    const [x0, x1] = geom.xDomain;
    return geom.plot.left + ((value - x0) / (x1 - x0)) * geom.plot.width;
  }
  return NaN;
}

function projectY(geom: ChartGeometry, value: number): number {
  if (geom.projectY) return geom.projectY(value);
  if (geom.yDomain) {
    const [y0, y1] = geom.yDomain;
    return geom.plot.top + geom.plot.height - ((value - y0) / (y1 - y0)) * geom.plot.height;
  }
  return NaN;
}

function svgEl(doc: Document, tag: string, attrs: Record<string, string>, text?: string): SVGElement {
  const el = doc.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
}

export function annotations(
  opts: AnnotationsOptions = { items: [] },
): FeaturePlugin<ChromeHost, AnnotationsCapability, "annotations"> {
  return {
    id: "annotations",
    setup(host) {
      let items: readonly AnnotationItem[] = opts.items.slice();
      let group: SVGGElement | null = null;
      let gone = false;

      const ensureGroup = (): SVGGElement | null => {
        if (group) return group;
        const overlay = host.overlay?.();
        const doc = overlay?.ownerDocument ?? host.svg?.ownerDocument ?? host.element.ownerDocument;
        if (!overlay || !doc) return null;
        // Deliberately NO data-axylo-transient attribute so axylo/export preserves annotations in SVG/PNG.
        group = doc.createElementNS(SVG_NS, "g") as SVGGElement;
        group.setAttribute("class", "axylo-annotations");
        overlay.append(group);
        return group;
      };

      const render = (): void => {
        if (gone) return;
        const geom = host.geometry?.();
        if (!geom?.plot || !(geom.plot.width > 0 && geom.plot.height > 0)) {
          if (group) while (group.lastElementChild) group.lastElementChild.remove();
          return;
        }
        const g = ensureGroup();
        if (!g) return;
        while (g.lastElementChild) g.lastElementChild.remove();
        const doc = g.ownerDocument;
        const { plot } = geom;
        const pRight = plot.left + plot.width;
        const pBottom = plot.top + plot.height;
        const clampX = (v: number): number => Math.min(pRight, Math.max(plot.left, v));
        const clampY = (v: number): number => Math.min(pBottom, Math.max(plot.top, v));
        for (const item of items) {
          const col = item.color ?? REF_COLOR;
          if (item.kind === "line") {
            if (item.axis === "x") {
              const x = projectX(geom, item.value);
              if (!Number.isFinite(x) || x < plot.left || x > pRight) continue;
              g.append(
                svgEl(doc, "line", {
                  class: "axylo-annotation-line",
                  x1: String(x),
                  x2: String(x),
                  y1: String(plot.top),
                  y2: String(pBottom),
                  stroke: col,
                  "stroke-width": "1",
                  "stroke-dasharray": "4 3",
                }),
              );
              if (item.label) {
                g.append(
                  svgEl(
                    doc,
                    "text",
                    {
                      class: "axylo-annotation-label",
                      x: String(Math.min(pRight - 2, x + 4)),
                      y: String(plot.top + 12),
                      fill: col,
                      "font-size": "11",
                    },
                    item.label,
                  ),
                );
              }
            } else {
              const y = projectY(geom, item.value);
              if (!Number.isFinite(y) || y < plot.top || y > pBottom) continue;
              g.append(
                svgEl(doc, "line", {
                  class: "axylo-annotation-line",
                  x1: String(plot.left),
                  x2: String(pRight),
                  y1: String(y),
                  y2: String(y),
                  stroke: col,
                  "stroke-width": "1",
                  "stroke-dasharray": "4 3",
                }),
              );
              if (item.label) {
                g.append(
                  svgEl(
                    doc,
                    "text",
                    {
                      class: "axylo-annotation-label",
                      x: String(plot.left + 4),
                      y: String(Math.max(plot.top + 11, y - 4)),
                      fill: col,
                      "font-size": "11",
                    },
                    item.label,
                  ),
                );
              }
            }
          } else if (item.kind === "band") {
            if (item.axis === "x") {
              const a = projectX(geom, item.from);
              const b = projectX(geom, item.to);
              if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
              const x0 = clampX(Math.min(a, b));
              const x1 = clampX(Math.max(a, b));
              const w = x1 - x0;
              if (!(w > 0)) continue;
              g.append(
                svgEl(doc, "rect", {
                  class: "axylo-annotation-band",
                  x: String(x0),
                  y: String(plot.top),
                  width: String(w),
                  height: String(plot.height),
                  fill: col,
                  "fill-opacity": "0.12",
                }),
              );
              if (item.label) {
                g.append(
                  svgEl(
                    doc,
                    "text",
                    {
                      class: "axylo-annotation-label",
                      x: String(Math.min(pRight - 2, x0 + 4)),
                      y: String(plot.top + 12),
                      fill: col,
                      "font-size": "11",
                    },
                    item.label,
                  ),
                );
              }
            } else {
              const a = projectY(geom, item.from);
              const b = projectY(geom, item.to);
              if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
              const y0 = clampY(Math.min(a, b));
              const y1 = clampY(Math.max(a, b));
              const h = y1 - y0;
              if (!(h > 0)) continue;
              g.append(
                svgEl(doc, "rect", {
                  class: "axylo-annotation-band",
                  x: String(plot.left),
                  y: String(y0),
                  width: String(plot.width),
                  height: String(h),
                  fill: col,
                  "fill-opacity": "0.12",
                }),
              );
              if (item.label) {
                g.append(
                  svgEl(
                    doc,
                    "text",
                    {
                      class: "axylo-annotation-label",
                      x: String(plot.left + 4),
                      y: String(Math.min(pBottom - 2, y0 + 12)),
                      fill: col,
                      "font-size": "11",
                    },
                    item.label,
                  ),
                );
              }
            }
          } else if (item.kind === "point") {
            const x = projectX(geom, item.x);
            const y = projectY(geom, item.y);
            if (!Number.isFinite(x) || !Number.isFinite(y) || x < plot.left || x > pRight || y < plot.top || y > pBottom) continue;
            g.append(
              svgEl(doc, "circle", {
                class: "axylo-annotation-point",
                cx: String(x),
                cy: String(y),
                r: "4",
                fill: col,
              }),
            );
            if (item.label) {
              g.append(
                svgEl(
                  doc,
                  "text",
                  {
                    class: "axylo-annotation-label",
                    x: String(Math.min(pRight - 2, x + 6)),
                    y: String(Math.max(plot.top + 11, y - 6)),
                    fill: col,
                    "font-size": "11",
                  },
                  item.label,
                ),
              );
            }
          }
        }
      };

      const offRender = host.chart.on?.("render", render);
      host.chart.ready.then(render, () => {});

      const capability: AnnotationsCapability = {
        set(nextItems) {
          items = nextItems.slice();
          render();
        },
      };

      return {
        capability,
        cleanup() {
          gone = true;
          offRender?.();
          group?.remove();
          group = null;
        },
      };
    },
  };
}
