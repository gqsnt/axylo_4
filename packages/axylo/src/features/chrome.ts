// axylo/features/chrome: composable legend, title bar, and exportable annotations (0 B when unused).
import type { ChartGeometry, FeaturePlugin, ShellEvent } from "../shell/contracts.js";
import { internalsOf, svgAttr, svgOf, type MountInternals } from "../shell/runtime.js";
import type { PolarOptions, PolarState } from "../charts/donut.js";
import type { FunnelState } from "../charts/funnel.js";
import { adoptFeelCss, AXYLO_FEEL_CHROME_CSS, feelRoot } from "../theme/feel-css.js";
import {
  clearSeriesVisibility,
  hasHiddenSeries,
  readingVisible,
  setSeriesVisible,
} from "../inspection/visibility.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const DASH = "stroke-dasharray";
const REF_COLOR = "var(--axylo-reference, var(--axylo-default-reference, #6b7280))";
const SERIES_HEX = "1f77b4d627282ca02c9467bdb65308087e8ba1518656602d";
const defaultSeriesColor = (i: number): string => {
  const n = i % 8;
  return `var(--axylo-series-${n + 1}, var(--axylo-default-series-${n + 1}, #${SERIES_HEX.slice(n * 6, n * 6 + 6)}))`;
};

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

const hasClass = (el: Element, cls: string) => el.getAttribute("class")?.split(/\s+/).includes(cls);

function findChildByClass(parent: Element, cls: string): Element | null {
  for (const child of parent.children) if (hasClass(child, cls)) return child;
  return null;
}

const resolveFigure = (host: ChromeHost, svg: SVGSVGElement | null): HTMLElement =>
  host.figure ?? (svg?.closest?.("figure") as HTMLElement | null) ?? host.element;

const afterReady = (host: ChromeHost, ready: () => void): void => {
  void host.chart.ready.then(ready, () => {});
};

const htmlEl = <K extends keyof HTMLElementTagNameMap>(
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

interface RawSeriesEntry {
  readonly name?: string;
  readonly label?: string;
  readonly color?: string;
  readonly kind?: string;
}

interface Item {
  readonly name: string;
  readonly color: string;
  readonly dash?: string;
  readonly index: number;
  readonly kind: number;
  visible: boolean;
  button?: HTMLButtonElement;
  shape?: SVGElement;
}

// Swatch index (0 line, 1 area, 2 dot, 3 chip) from a swatch name or a chart / cartesian layer kind: names only,
// so the legend reads no layout and the frozen contracts need no swatch hint.
const swatchOf = (kind = ""): number =>
  /^(line|slope|parallel)$/.test(kind)
    ? 0
    : /^(area|radar|band)$/.test(kind)
      ? 1
      : /^(dot|scatter|bubble|lollipop|dumbbell|pie|donut|sunburst|tree|graph)$/.test(kind)
        ? 2
        : 3;

const css = (el: HTMLElement) => adoptFeelCss(feelRoot(el), AXYLO_FEEL_CHROME_CSS);

// Compact per-kind [width, tag, attrs]; empty value takes the colour.
const SHAPES: readonly (readonly [number, string, string])[] = [
  [18, "line", "x1=1 y1=5 x2=17 y2=5 stroke= stroke-width=2"],
  [16, "rect", "x=1 y=1 width=14 height=8 rx=2 fill= fill-opacity=0.24 stroke= stroke-width=1.5"],
  [10, "circle", "cx=5 cy=5 r=4 fill="],
  [12, "rect", "x=0 y=1 width=12 height=8 rx=2 fill="],
];

function paint(el: Element, spec: string, color: string): void {
  for (const a of spec.split(" ")) {
    const [name, value] = a.split("=");
    el.setAttribute(name!, value || color);
  }
}

function inferLegendItems(
  raw: unknown,
  inner: MountInternals | null,
  explicit?: readonly LegendItem[],
): Item[] {
  const o = raw as
    | {
        readonly data?: readonly RawSeriesEntry[] | { readonly series?: readonly RawSeriesEntry[] };
        readonly series?: readonly RawSeriesEntry[];
        readonly layers?: readonly RawSeriesEntry[];
        readonly stages?: readonly RawSeriesEntry[];
      }
    | null
    | undefined;
  const kind = inner?.kind,
    data = o?.data,
    item = (entry: RawSeriesEntry, i: number, hint?: LegendItem): Item => ({
      name: entry.name || entry.label || `Series ${i + 1}`,
      color: entry.color ?? defaultSeriesColor(i),
      index: i,
      kind: swatchOf(hint?.swatch ?? (kind === "cartesian" ? o?.layers?.[i]?.kind : kind)),
      dash: hint?.dash,
      visible: true,
    });
  if (explicit) return explicit.map((entry, i) => item(entry, i, entry));
  if (inner && (kind === "pie" || kind === "donut")) {
    const polar = inner.state() as PolarState<PolarOptions>;
    return Array.from(polar.shown, (i) => item(polar.slices[i] ?? polar.other!, i));
  }
  const src: readonly RawSeriesEntry[] | undefined =
    (Array.isArray(data)
      ? undefined
      : (data as { readonly series?: readonly RawSeriesEntry[] } | undefined)?.series) ??
    o?.series ??
    o?.layers ??
    (kind === "funnel" ? (inner?.state() as FunnelState).stages : o?.stages) ??
    (Array.isArray(data) ? data : undefined);
  return src?.map((entry, i) => item(entry, i)) ?? [];
}

const setNodeVisible = (el: Element, vis: boolean): void =>
  vis ? el.removeAttribute("display") : el.setAttribute("display", "none");

export function legend(
  opts: LegendOptions = {},
): FeaturePlugin<ChromeHost, LegendCapability, "legend"> {
  return {
    id: "legend",
    setup(host) {
      let inner = internalsOf(host.chart);
      const readItems = () => inferLegendItems(host.options(), inner, opts.items);
      let items = readItems();
      const pos = opts.position ?? "bottom",
        side = pos === "left" || pos === "right",
        minItems = opts.minItems ?? 1,
        retainedLine = inner?.kind === "line" && inner.driver.preservesOverlay;
      let active = 0,
        container: HTMLDivElement | null = null,
        reset: HTMLButtonElement | null = null,
        svg = host.svg ?? inner?.svg,
        synced = false,
        marks: [Element, string | null][] | undefined;
      css(host.element);

      const seek = (index: number, back: boolean): number => {
        while (!readingVisible(inner!, index)) {
          const next = inner!.driver.navigate(
            inner!.state(),
            index,
            back ? "ArrowUp" : "ArrowDown",
          );
          if (typeof next !== "number" || (back ? next >= index : next <= index)) return -1;
          index = next;
        }
        return index;
      };
      const syncFocus = (): void => {
        if (!inner) return;
        inner.filterFocus = hasHiddenSeries(host.chart)
          ? (i, back) => {
              const n = seek(i, back);
              return n < 0 ? seek(i, !back) : n;
            }
          : undefined;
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
      const itemFor = (btn: Element | null | undefined) =>
        btn && items.find((item) => item.button === btn);
      const toggle = (item: Item | null | undefined): void => {
        if (item) setVisible(item, !item.visible);
      };
      const click = (e: Event): void => {
        const btn = (e.target as Element).closest("button");
        if (btn && btn === reset) {
          for (const item of items)
            if (!item.visible) {
              apply(item, true);
              opts.onToggle?.(item.index, true);
            }
          sync();
        } else toggle(itemFor(btn));
      };
      const emphasize = (e: Event): void => {
        const stage = host.stage ?? svg?.parentElement,
          btn = (e.target as Element).closest("button"),
          item = itemFor(btn);
        if (e.type === "focusin")
          activate(btn === reset ? items.length : item ? items.indexOf(item) : -1);
        if (item) stage?.setAttribute("data-axylo-emphasis", String(item.index));
        else stage?.removeAttribute("data-axylo-emphasis");
      };
      const clearEmphasis = (): void =>
        (host.stage ?? svg?.parentElement)?.removeAttribute("data-axylo-emphasis");

      const button = (cls: string, text?: string): HTMLButtonElement => {
        const btn = htmlEl(container!.ownerDocument, "button", cls, text);
        btn.setAttribute("type", "button");
        btn.tabIndex = -1;
        return btn;
      };
      const syncReset = (): void => {
        if (!container || container.hidden) return;
        if (items.length && items.every((item) => !item.visible)) {
          if (!reset)
            container.append(
              (reset = button(
                "axylo-legend-reset",
                opts.showAllLabel ?? "All series hidden. Show all",
              )),
            );
        } else if (reset) {
          if (active === items.length) activate(0, reset.ownerDocument.activeElement === reset);
          reset.remove();
          reset = null;
        }
      };
      const dashSwatch = ({ shape, kind }: Item, dash?: string | null): void => {
        if (!shape || kind > 1) return;
        const d = dash === "none" ? null : dash;
        d ? shape.setAttribute(DASH, d) : shape.removeAttribute(DASH);
        if (!kind) shape.setAttribute("stroke-linecap", d ? "butt" : "round");
      };
      const populateButtons = (focused = false): void => {
        if (!container || (container.hidden = items.length < minItems)) return;
        const doc = container.ownerDocument;
        for (const item of items) {
          const btn = (item.button = button("axylo-legend-item")),
            k = item.kind,
            [w, tag, spec] = SHAPES[k]!;
          btn.setAttribute("aria-pressed", String(item.visible));
          const swatch = svgEl(doc, "svg", {
            class: "axylo-legend-swatch",
            "aria-hidden": "true",
            width: w,
            height: 10,
            viewBox: `0 0 ${w} 10`,
          });
          const shape = (item.shape = doc.createElementNS(SVG_NS, tag));
          paint(
            shape,
            spec + (inner?.kind === "bubble" && k === 2 ? " fill-opacity=0.72" : ""),
            item.color,
          );
          dashSwatch(item, item.dash);
          swatch.append(shape);
          btn.append(swatch, htmlEl(doc, "span", "axylo-legend-label", item.name));
          container.append(btn);
        }
        activate(Math.min(active, items.length - 1), focused);
        syncReset();
      };
      const refreshItems = (): boolean => {
        const next = readItems();
        if (
          next.length === items.length &&
          next.every((n, i) => {
            const o = items[i]!;
            return (
              n.index === o.index &&
              n.name === o.name &&
              n.color === o.color &&
              n.kind === o.kind &&
              n.dash === o.dash
            );
          })
        )
          return false;
        const hidden = new Set<string>(),
          focused = container?.ownerDocument.activeElement === buttonAt(active);
        for (const item of items) if (!item.visible) hidden.add(item.name);
        reset = null;
        container?.replaceChildren();
        items = next;
        clearSeriesVisibility(host.chart);
        if (items.length >= minItems)
          for (const item of items) if (hidden.has(item.name)) apply(item, false);
        syncFocus();
        populateButtons(focused);
        return true;
      };

      const at = (index: number) => items.find((item) => item.index === index);
      const syncSvg = (): void => {
        if (!svg) return;
        let tagged = false;
        const walk = (el: Element): void => {
          const index = el.getAttribute("data-series");
          if (index && /^\d+$/.test(index)) {
            tagged = true;
            const item = at(+index);
            if (item) {
              setNodeVisible(el, item.visible);
              if (item.shape && item.kind === 2 && el.getAttribute("fill") === "none")
                paint(item.shape, "fill=none stroke= stroke-width=1.75", item.color);
              if (item.kind < 2 && !item.dash) {
                const dash = el.getAttribute(DASH) || el.children[0]?.getAttribute(DASH);
                if (dash) dashSwatch(item, dash);
              }
            }
          }
          for (const c of el.children) walk(c);
        };
        for (const item of items) {
          if (item.kind < 2 && !item.dash) dashSwatch(item);
        }
        walk(svg);
        if (!tagged) {
          let i = 0;
          for (const el of findChildByClass(svg, "axylo-series")?.children ?? [])
            if (!hasClass(el, "axylo-zero") && items[i]) setNodeVisible(el, items[i++]!.visible);
        }
      };

      const apply = (item: Item, visible: boolean): void => {
        item.visible = visible;
        setSeriesVisible(host.chart, item.index, visible);
        item.button?.setAttribute("aria-pressed", String(visible));
      };
      const setVisible = (item: Item | undefined, visible: boolean): void => {
        if (!item || item.visible === visible) return;
        apply(item, visible);
        if (!visible) clearEmphasis();
        sync();
        opts.onToggle?.(item.index, visible);
      };
      const sync = (): void => {
        syncReset();
        syncSvg();
        marks = undefined;
        syncFocus();
      };

      const events = {
        pointerover: emphasize,
        focusin: emphasize,
        pointerleave: clearEmphasis,
        focusout: clearEmphasis,
        keydown,
        click,
      };
      const listen = (add: boolean): void => {
        const method = add ? "addEventListener" : "removeEventListener";
        for (const [type, handler] of Object.entries(events))
          container?.[method](type, handler as EventListener);
      };
      const mountLegend = (figure: HTMLElement): void => {
        container = htmlEl(figure.ownerDocument, "div", "axylo-legend");
        container.setAttribute("role", "group");
        container.setAttribute("aria-label", opts.label ?? "Legend");
        container.setAttribute("data-align", opts.align ?? (side ? "start" : "center"));
        listen(true);
        populateButtons();
        if (side) figure.setAttribute("data-legend-side", pos);
        figure.insertBefore(
          container,
          pos === "top" || pos === "left" ? findChildByClass(figure, "axylo-stage") : null,
        );
      };

      if (host.figure) mountLegend(host.figure);
      const render = (): void => {
        if (!host) return;
        const changed = refreshItems(),
          children = retainedLine ? svg?.children[4]?.children : undefined;
        // Chunk groups may replace descendants without replacing the group itself.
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
        if (marks?.some(([node]) => node.localName !== "path")) marks = undefined;
        synced = !!(svg && container);
      };
      const offRender = host.chart.on?.("render", render);
      if (!(inner && container && svg))
        afterReady(host, () => {
          if (!host || synced) return;
          svg ??= svgOf(host.chart) ?? undefined;
          if (!container) mountLegend(resolveFigure(host, svg ?? null));
          render();
        });

      return {
        capability: {
          visible: () => items.map((item) => item.visible),
          toggle: (index) => toggle(at(index)),
          setVisible: (index, visible) => setVisible(at(index), visible),
        },
        cleanup() {
          if (!host) return;
          clearEmphasis();
          offRender?.();
          listen(false);
          container?.replaceChildren();
          clearSeriesVisibility(host.chart);
          if (inner) inner.filterFocus = undefined;
          container?.parentElement?.removeAttribute("data-legend-side");
          container?.remove();
          items.length = 0;
          inner = container = reset = null;
          svg = marks = undefined;
          host = undefined as never;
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
      const doc = host.element.ownerDocument;
      let bar: HTMLDivElement | null = htmlEl(doc, "div", "axylo-title-bar"),
        heading: HTMLDivElement | null = htmlEl(doc, "div", "axylo-title", opts.title),
        subEl: HTMLDivElement | null = null,
        fig: HTMLElement | null = null,
        prev: string | null = null;
      css(host.element);

      const setSubtitle = (text?: string): void => {
        if (text && !subEl && bar)
          bar.append((subEl = htmlEl(bar.ownerDocument, "div", "axylo-subtitle")));
        if (subEl) {
          subEl.hidden = !text;
          subEl.textContent = text ?? "";
        }
      };
      bar.append(heading);
      setSubtitle(opts.subtitle);

      const mountTitle = (figure: HTMLElement): void => {
        if (!heading || !bar) return;
        const id = `axylo-t-${++titleCounter}`;
        fig = figure;
        heading.id = id;
        figure.insertBefore(bar, findChildByClass(figure, "axylo-stage"));
        prev = figure.getAttribute("aria-labelledby");
        figure.setAttribute("aria-labelledby", prev ? `${id} ${prev}` : id);
      };

      if (host.figure) mountTitle(host.figure);
      else
        host.chart.ready.then(
          () => {
            if (bar) mountTitle(resolveFigure(host, host.svg ?? svgOf(host.chart)));
          },
          () => {},
        );

      return {
        capability: {
          setTitle(nextTitle, nextSubtitle) {
            if (!heading) return;
            heading.textContent = nextTitle;
            if (nextSubtitle !== undefined) setSubtitle(nextSubtitle);
          },
        },
        cleanup() {
          if (fig)
            prev == null
              ? fig.removeAttribute("aria-labelledby")
              : fig.setAttribute("aria-labelledby", prev);
          bar?.remove();
          bar = heading = subEl = fig = prev = null;
          host = undefined as never;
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

// Numbers are written as String(n) here, so callers pass them as they are.
function svgEl(
  doc: Document,
  tag: string,
  attrs: Record<string, string | number>,
  text?: string,
): SVGElement {
  const el = doc.createElementNS(SVG_NS, tag) as SVGElement;
  for (const k in attrs) el.setAttribute(k, String(attrs[k]));
  if (text !== undefined) el.textContent = text;
  return el;
}

export function annotations(
  opts: AnnotationsOptions = { items: [] },
): FeaturePlugin<ChromeHost, AnnotationsCapability, "annotations"> {
  return {
    id: "annotations",
    setup(host) {
      let items: readonly AnnotationItem[] = opts.items.slice(),
        group: SVGGElement | null = null,
        gone = false;

      const render = (): void => {
        if (gone) return;
        const geom = host.geometry?.(),
          plot = geom?.plot;
        if (!plot || !(plot.width > 0 && plot.height > 0)) {
          group?.replaceChildren();
          return;
        }
        if (!group) {
          const overlay = host.overlay?.();
          if (!overlay) return;
          // Export preserves annotations, so the group has no data-axylo-transient attribute.
          overlay.append(
            (group = svgEl(overlay.ownerDocument, "g", {
              class: "axylo-annotations",
            }) as SVGGElement),
          );
        }
        const g = group,
          doc = g.ownerDocument,
          { left, top, width, height } = plot,
          right = left + width,
          bottom = top + height;
        g.replaceChildren();
        const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
        const inside = (v: number, lo: number, hi: number) => v >= lo && v <= hi;
        const p = (v: number, x: boolean): number => {
            const s = x ? geom.projectX : geom.projectY;
            if (s) return s.call(geom, v);
            const d = x ? geom.xDomain : geom.yDomain;
            if (!d) return NaN;
            const r = (v - d[0]) / (d[1] - d[0]);
            return x ? left + r * width : bottom - r * height;
          },
          add = (tag: string, a: Record<string, string | number>, text?: string) =>
            g.append(svgEl(doc, tag, a, text)),
          addLabel = (x: number, y: number, col: string, text?: string): void => {
            if (!text) return;
            const flip = x + text.length * 6.5 > right - 2;
            add(
              "text",
              {
                class: "axylo-annotation-label axylo-text-halo",
                x: clamp(flip ? right - 4 : x, left + 4, right - 4),
                y,
                fill: col,
                "font-size": 11,
                "text-anchor": flip ? "end" : "start",
              },
              text,
            );
          };
        for (const item of items) {
          const col = item.color ?? REF_COLOR,
            cls = `axylo-annotation-${item.kind}`;
          if (item.kind === "point") {
            const x = p(item.x, true),
              y = p(item.y, false);
            if (!inside(x, left, right) || !inside(y, top, bottom)) continue;
            add("circle", { class: cls, cx: x, cy: y, r: 4, fill: col });
            addLabel(x + 6, Math.max(top + 11, y - 6), col, item.label);
          } else {
            const isX = item.axis === "x",
              low = isX ? left : top,
              high = isX ? right : bottom;
            if (item.kind === "line") {
              const v = p(item.value, isX);
              if (!inside(v, low, high)) continue;
              add("line", {
                class: cls,
                x1: isX ? v : left,
                x2: isX ? v : right,
                y1: isX ? top : v,
                y2: isX ? bottom : v,
                stroke: col,
                "stroke-width": 1,
                [DASH]: "4 3",
              });
              addLabel(
                isX ? v + 4 : left + 4,
                isX ? top + 12 : Math.max(top + 11, v - 4),
                col,
                item.label,
              );
            } else {
              const a = p(item.from, isX),
                b = p(item.to, isX);
              if (!Number.isFinite(a + b)) continue;
              const lo = clamp(Math.min(a, b), low, high),
                span = clamp(Math.max(a, b), low, high) - lo;
              if (!(span > 0)) continue;
              add("rect", {
                class: cls,
                x: isX ? lo : left,
                y: isX ? top : lo,
                width: isX ? span : width,
                height: isX ? height : span,
                fill: col,
                "fill-opacity": 0.12,
              });
              addLabel(
                isX ? lo + 4 : left + 4,
                isX ? top + 12 : Math.min(bottom - 2, lo + 12),
                col,
                item.label,
              );
            }
          }
        }
      };

      const offRender = host.chart.on?.("render", render);
      host.chart.ready.then(render, () => {});
      return {
        capability: {
          set(nextItems) {
            if (gone) return;
            items = nextItems.slice();
            render();
          },
        },
        cleanup() {
          gone = true;
          offRender?.();
          group?.remove();
          group = null;
          items = [];
          host = undefined as never;
        },
      };
    },
  };
}
