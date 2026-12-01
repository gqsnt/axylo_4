// axylo/features/chrome: composable legend, title bar, and exportable annotations (0 B when unused).
import type { ChartGeometry, FeaturePlugin, ShellEvent } from "../shell/contracts.js";
import { internalsOf, svgOf, type MountInternals } from "../shell/runtime.js";
import { color as defaultSeriesColor } from "../charts/basic-core.js";
import type { PolarOptions, PolarState } from "../charts/donut.js";
import type { FunnelState } from "../charts/funnel.js";
import { adoptFeelCss, AXYLO_FEEL_CHROME_CSS, feelRoot } from "../theme/feel-css.js";
import { clearSeriesVisibility, setSeriesVisible } from "../inspection/visibility.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const DASH = "stroke-dasharray";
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
  readonly stage?: HTMLElement;
  readonly overlay?: () => SVGGElement;
  readonly geometry?: () => ChartGeometry | null;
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
  /** Swatch shape; inferred from the chart kind (and cartesian layer kind) when omitted. */
  readonly swatch?: "line" | "area" | "chip" | "dot";
  /** Stroke dash for line/area swatches; read from the drawn series when omitted. */
  readonly dash?: string;
}

export interface LegendOptions {
  /** Explicit series entries; when omitted, inferred from the chart's series, layers, slices, or stages. */
  readonly items?: readonly LegendItem[];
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

interface RawSeriesEntry {
  readonly name?: string;
  readonly label?: string;
  readonly color?: string;
}

type Item = LegendItem & { readonly color: string };

// Swatch index (0 line, 1 area, 2 dot, 3 chip) from a swatch name or a chart / cartesian layer kind: names only,
// so the legend reads no layout and the frozen contracts need no swatch hint.
const swatchOf = (kind = ""): number => {
  const n = "line slope parallel|area radar band|dot scatter bubble lollipop dumbbell pie donut sunburst tree graph"
    .split("|")
    .findIndex((group) => group.split(" ").includes(kind));
  return n < 0 ? 3 : n;
};

// Compact per-kind widths (line 18, area 16, dot 10, chip 12) and shapes as "tag name=value ..."; empty value takes the colour.
const SWATCH_W = [18, 16, 10, 12];
const SHAPES = [
  "line x1=1 y1=5 x2=17 y2=5 stroke= stroke-width=2",
  "rect x=1 y=1 width=14 height=8 rx=2 fill= fill-opacity=0.24 stroke= stroke-width=1.5",
  "circle cx=5 cy=5 r=4 fill=",
  "rect x=0 y=1 width=12 height=8 rx=2 fill=",
];

function paint(el: Element, spec: string, color: string): void {
  for (const a of spec.split(" ")) {
    const [name, value] = a.split("=");
    el.setAttribute(name!, value || color);
  }
}

function inferLegendItems(raw: unknown, inner: MountInternals | null): readonly Item[] {
  const o = raw as {
    readonly data?: readonly RawSeriesEntry[] | { readonly series?: readonly RawSeriesEntry[] };
    readonly series?: readonly RawSeriesEntry[];
    readonly layers?: readonly RawSeriesEntry[];
    readonly stages?: readonly RawSeriesEntry[];
  } | null;
  if (!o) return [];
  const dataObj = o.data && !Array.isArray(o.data) ? (o.data as { readonly series?: readonly RawSeriesEntry[] }) : null;
  // Funnel marks use prepared stage indices, including when the input is sorted or supplied as columns.
  const stages =
    inner?.kind === "funnel" ? (inner.state() as FunnelState | null)?.stages : undefined;
  const src: readonly RawSeriesEntry[] | undefined =
    dataObj?.series ??
    o.series ??
    o.layers ??
    stages ??
    o.stages ??
    (Array.isArray(o.data) ? (o.data as readonly RawSeriesEntry[]) : undefined);
  if (!src) return [];
  const items = src.map((entry, i) => ({
    name: entry.name || entry.label || `Series ${i + 1}`,
    color: entry.color ?? defaultSeriesColor(i),
  }));
  if (inner?.kind === "pie" || inner?.kind === "donut") {
    // The aggregate slice has its own mark and index after the original data.
    const other = (inner.state() as PolarState<PolarOptions> | null)?.other;
    if (other) items.push({ name: other.label, color: defaultSeriesColor(other.index) });
  }
  return items;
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
}

export function legend(opts: LegendOptions = {}): FeaturePlugin<ChromeHost, LegendCapability, "legend"> {
  return {
    id: "legend",
    setup(host) {
      const inner = internalsOf(host.chart),
        kind = inner?.kind;
      let items: readonly Item[] = opts.items
        ? opts.items.map((item, i) => ({ ...item, color: item.color ?? defaultSeriesColor(i) }))
        : inferLegendItems(host.options(), inner);
      // The drawn shape inside each fixed 18x10 swatch and its index, kept so a dash read later is patched in place.
      const shapes: Element[] = [];
      const kinds: number[] = [];
      const state: boolean[] = items.map(() => true);
      const buttons: HTMLButtonElement[] = [];
      const clickHandlers: (() => void)[] = [];
      let container: HTMLDivElement | null = null;
      // Shown only while every series is hidden, so an emptied chart always offers a way back.
      let reset: HTMLButtonElement | null = null;
      let svg: SVGSVGElement | null = host.svg ?? null;
      let gone = false;
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_CHROME_CSS);
      // One SVG walk for the whole reset instead of one per series; onToggle still fires for each changed series.
      let batching = false;
      const showAll = (): void => {
        batching = true;
        for (let i = 0; i < state.length; i++) setVisible(i, true);
        batching = false;
        syncSvg();
      };
      // Legend hover/focus marks the stage; the feel sheet dims the other series from that one attribute.
      const emphasize = (e?: Event): void => {
        // The svg's parent is the stage, so no lookup is needed.
        const stage = host.stage ?? svg?.parentElement;
        const i = e ? buttons.indexOf((e.target as Element).closest(".axylo-legend-item") as HTMLButtonElement) : -1;
        if (stage) i < 0 ? stage.removeAttribute("data-axylo-emphasis") : stage.setAttribute("data-axylo-emphasis", String(i));
      };
      const clearEmphasis = (): void => emphasize();
      const syncReset = (): void => {
        if (!container) return;
        const none = state.length > 0 && !state.includes(true);
        if (none && !reset) {
          reset = container.ownerDocument.createElement("button");
          reset.type = "button";
          reset.setAttribute("type", "button");
          reset.className = "axylo-legend-reset";
          reset.textContent = opts.showAllLabel ?? "All series hidden. Show all";
          reset.addEventListener("click", showAll);
        }
        if (!reset) return;
        if (none) { if (reset.parentNode !== container) container.append(reset); }
        else reset.remove();
      };

      const clearButtons = (): void => {
        for (let i = 0; i < buttons.length; i++) buttons[i]!.removeEventListener("click", clickHandlers[i]!);
        buttons.length = 0;
        clickHandlers.length = 0;
        if (container) clearChildren(container);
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
          // The swatch colour is an SVG attribute: an inline background would need style=, which CSP forbids.
          // Fixed per-kind box, so a dash read after mount never rewraps the legend.
          const k = (kinds[i] = swatchOf(item.swatch ?? (kind === "cartesian" ? (host.options() as { layers?: { kind?: string }[] }).layers?.[i]?.kind : kind)));
          const w = SWATCH_W[k]!;
          const swatch = svgEl(doc, "svg", { class: "axylo-legend-swatch", "aria-hidden": "true", width: w, height: 10, viewBox: `0 0 ${w} 10` });
          const [tag, ...spec] = SHAPES[k]!.split(" ");
          const shape = (shapes[i] = doc.createElementNS(SVG_NS, tag!));
          paint(shape, spec.join(" ") + (k === 2 && kind === "bubble" ? " fill-opacity=0.72" : ""), item.color);
          dashSwatch(i, item.dash);
          swatch.append(shape);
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
        syncReset();
      };

      const refreshItems = (): void => {
        if (opts.items) return;
        const next = inferLegendItems(host.options(), inner);
        if (next.length === items.length && next.every((n, i) => n.name === items[i]!.name && n.color === items[i]!.color)) return;
        const prevVis = new Map<string, boolean>();
        for (let i = 0; i < items.length; i++) prevVis.set(items[i]!.name, state[i]!);
        items = next;
        const before = state.length;
        state.length = 0;
        for (let i = 0; i < items.length; i++) state.push(prevVis.get(items[i]!.name) ?? true);
        for (let i = 0; i < Math.max(before, state.length); i++) setSeriesVisible(host.chart, i, state[i] ?? true);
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
            if (!list) continue;
            for (const el of list) setNodeVisible(el, state[i]!);
            // A hollow mark gets a hollow dot.
            if (kinds[i] === 2 && list[0]!.getAttribute("fill") === "none") paint(shapes[i]!, "fill=none stroke= stroke-width=1.75", items[i]!.color);
            // Slope tags the group and dashes the path inside it.
            dashSwatch(i, items[i]!.dash ?? list.map((el) => el.getAttribute(DASH) || el.children[0]?.getAttribute(DASH)).find(Boolean));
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

      // Line and area swatches copy the series dash; a dashed line gets butt caps so short dots stay sharp.
      const dashSwatch = (i: number, dash?: string | null): void => {
        const shape = shapes[i];
        if (!shape || kinds[i]! > 1) return;
        const d = dash && dash !== "none" ? dash : null;
        d ? shape.setAttribute(DASH, d) : shape.removeAttribute(DASH);
        if (!kinds[i]) shape.setAttribute("stroke-linecap", d ? "butt" : "round");
      };

      const syncButton = (index: number): void => {
        const btn = buttons[index];
        if (!btn) return;
        const vis = state[index]!;
        // The dimmed look comes from the feel sheet's [aria-pressed="false"] rule.
        btn.setAttribute("aria-pressed", String(vis));
      };

      const setVisible = (index: number, next: boolean): void => {
        if (gone || index < 0 || index >= state.length) return;
        const changed = state[index] !== next;
        state[index] = next;
        // One mask per mount: pointer lookup, keyboard order and readout read it, not the legend's own state.
        setSeriesVisible(host.chart, index, next);
        syncButton(index);
        syncReset();
        if (!batching) syncSvg();
        // A series that just went away must not stay emphasised.
        if (!next) clearEmphasis();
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
        // Delegated, so entering, leaving or focusing any item (pointerenter/focus) needs no per-button listener.
        for (const t of ["pointerover", "focusin"]) container.addEventListener(t, emphasize);
        for (const t of ["pointerleave", "focusout"]) container.addEventListener(t, clearEmphasis);
        populateButtons();
        const pos = opts.position ?? "bottom", side = pos === "left" || pos === "right";
        // Attributes only, no style=: the feel sheet lays out side legends and alignment from them.
        container.setAttribute("data-align", opts.align ?? (side ? "start" : "center"));
        if (side) figure.setAttribute("data-legend-side", pos);
        figure.insertBefore(container, pos === "top" || pos === "left" ? findChildByClass(figure, "axylo-stage") : null);
      };

      if (host.figure) mountLegend(host.figure);

      const offRender = host.chart.on?.("render", () => {
        refreshItems();
        syncSvg();
      });
      // Keyboard order follows the mask: focus that lands on a hidden series moves to the same datum on the
      // nearest visible one (the driver's keyed sync hooks find it), so arrows never read what is not drawn.
      const offFocus = host.chart.on?.("focus", (detail) => {
        const r = detail as { readonly index?: unknown; readonly point?: { readonly seriesIndex?: unknown } | null } | null;
        const at = r?.point?.seriesIndex;
        if (gone || typeof at !== "number" || typeof r?.index !== "number" || state[at] !== false) return;
        const inner = internalsOf(host.chart);
        const key = inner?.keyOf(r.index);
        if (!inner || key == null) return;
        for (let d = 1; d < state.length; d++) {
          for (const s of [at + d, at - d]) {
            const index = state[s] ? inner.resolveKey(key, s) : -1;
            // After this event finishes, so every listener sees the hidden reading first and the visible one last.
            if (index >= 0) { queueMicrotask(() => { if (!gone) inner.point(index); }); return; }
          }
        }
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
          clearEmphasis();
          gone = true;
          offRender?.();
          offFocus?.();
          clearButtons();
          reset?.removeEventListener("click", showAll);
          clearSeriesVisibility(host.chart);
          container?.parentElement?.removeAttribute("data-legend-side");
          container?.remove();
          container = svg = reset = null;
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
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_CHROME_CSS);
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

/** Empties an Axylo-owned container in one DOM operation. */
function clearChildren(el: Element): void {
  el.replaceChildren();
}

// Numbers are written as String(n) here, so callers pass them as they are.
function svgEl(doc: Document, tag: string, attrs: Record<string, string | number>, text?: string): SVGElement {
  const el = doc.createElementNS(SVG_NS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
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
        group = svgEl(doc, "g", { class: "axylo-annotations" }) as SVGGElement;
        overlay.append(group);
        return group;
      };

      const render = (): void => {
        if (gone) return;
        const geom = host.geometry?.();
        if (!geom?.plot || !(geom.plot.width > 0 && geom.plot.height > 0)) {
          if (group) clearChildren(group);
          return;
        }
        const g = ensureGroup();
        if (!g) return;
        clearChildren(g);
        const doc = g.ownerDocument;
        const { plot } = geom;
        const pRight = plot.left + plot.width;
        const pBottom = plot.top + plot.height;
        const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
        const addLabel = (x: number, y: number, col: string, text?: string): void => {
          if (!text) return;
          // Flip to an end anchor when the label would run past the plot's right edge.
          const flip = x + text.length * 6.5 > pRight - 2;
          g.append(svgEl(doc, "text", { class: "axylo-annotation-label axylo-text-halo", x: clamp(flip ? pRight - 4 : x, plot.left + 4, pRight - 4), y, fill: col, "font-size": "11", "text-anchor": flip ? "end" : "start" }, text));
        };
        for (const item of items) {
          const col = item.color ?? REF_COLOR;
          if (item.kind === "line") {
            const isX = item.axis === "x";
            const v = isX ? projectX(geom, item.value) : projectY(geom, item.value);
            if (!Number.isFinite(v) || (isX ? v < plot.left || v > pRight : v < plot.top || v > pBottom)) continue;
            g.append(svgEl(doc, "line", {
              class: "axylo-annotation-line",
              x1: isX ? v : plot.left,
              x2: isX ? v : pRight,
              y1: isX ? plot.top : v,
              y2: isX ? pBottom : v,
              stroke: col,
              "stroke-width": "1",
              [DASH]: "4 3",
            }));
            addLabel(isX ? Math.min(pRight - 2, v + 4) : plot.left + 4, isX ? plot.top + 12 : Math.max(plot.top + 11, v - 4), col, item.label);
          } else if (item.kind === "band") {
            const isX = item.axis === "x";
            const a = isX ? projectX(geom, item.from) : projectY(geom, item.from);
            const b = isX ? projectX(geom, item.to) : projectY(geom, item.to);
            if (!Number.isFinite(a + b)) continue;
            const lo = isX ? clamp(Math.min(a, b), plot.left, pRight) : clamp(Math.min(a, b), plot.top, pBottom);
            const hi = isX ? clamp(Math.max(a, b), plot.left, pRight) : clamp(Math.max(a, b), plot.top, pBottom);
            const span = hi - lo;
            if (!(span > 0)) continue;
            g.append(svgEl(doc, "rect", {
              class: "axylo-annotation-band",
              x: isX ? lo : plot.left,
              y: isX ? plot.top : lo,
              width: isX ? span : plot.width,
              height: isX ? plot.height : span,
              fill: col,
              "fill-opacity": "0.12",
            }));
            addLabel(isX ? Math.min(pRight - 2, lo + 4) : plot.left + 4, isX ? plot.top + 12 : Math.min(pBottom - 2, lo + 12), col, item.label);
          } else if (item.kind === "point") {
            const x = projectX(geom, item.x);
            const y = projectY(geom, item.y);
            if (!Number.isFinite(x + y) || x < plot.left || x > pRight || y < plot.top || y > pBottom) continue;
            g.append(svgEl(doc, "circle", { class: "axylo-annotation-point", cx: x, cy: y, r: "4", fill: col }));
            addLabel(Math.min(pRight - 2, x + 6), Math.max(plot.top + 11, y - 6), col, item.label);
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
