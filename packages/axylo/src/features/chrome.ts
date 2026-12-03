// axylo/features/chrome: composable legend, title bar, and exportable annotations (0 B when unused).
import type { ChartGeometry, FeaturePlugin, ShellEvent } from "../shell/contracts.js";
import { setAttr, setAttrs, svgNode, svgOf, type MountInternals } from "../shell/runtime.js";
import type { PolarOptions, PolarState } from "../charts/donut.js";
import type { FunnelState } from "../charts/funnel.js";
import {
  adoptFeelCss,
  AXYLO_FEEL_TITLE_CSS,
  AXYLO_FEEL_LEGEND_LAYOUT_CSS,
  feelRoot,
} from "../theme/feel-css.js";
import {
  DASH,
  findChildByClass,
  htmlEl,
  setupLegend,
  swatchSvg,
  type Item,
  type LegendCapability,
  type LegendItem,
  type LegendOptions,
} from "./legend.js";

const REF_COLOR = "var(--axylo-reference, var(--axylo-default-reference, #6b7280))";
function defaultSeriesColor(i: number): string {
  const k = i % 8;
  const hex = "1f77b4d627282ca02c9467bdb65308087e8ba1518656602d".slice(k * 6, k * 6 + 6);
  return `var(--axylo-series-${k + 1}, var(--axylo-default-series-${k + 1}, #${hex}))`;
}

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

const resolveFigure = (host: ChromeHost, svg: SVGSVGElement | null): HTMLElement =>
  (svg?.closest?.("figure") as HTMLElement | null) ?? host.element;

// ---------------------------------------------------------------------------
// legend()
// ---------------------------------------------------------------------------

interface RawSeriesEntry {
  readonly name?: string;
  readonly label?: string;
  readonly color?: string;
  readonly kind?: string;
  readonly values?: unknown;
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

function inferLegendItems(
  raw: unknown,
  inner: MountInternals | null,
  explicit?: readonly LegendItem[],
): Item[] {
  const o = raw as
    | {
        readonly data?: readonly RawSeriesEntry[] & { readonly series?: readonly RawSeriesEntry[] };
        readonly series?: readonly RawSeriesEntry[];
        readonly layers?: readonly RawSeriesEntry[];
        readonly stages?: readonly RawSeriesEntry[];
      }
    | undefined;
  const kind = inner?.kind;
  const rows = o?.data;
  const item = (entry: RawSeriesEntry, i: number, hint?: LegendItem): Item => ({
    source: entry,
    name: entry.name || entry.label || `Series ${i + 1}`,
    color: entry.color ?? defaultSeriesColor(i),
    index: i,
    kind: swatchOf(hint?.swatch ?? (kind === "cartesian" ? o?.layers?.[i]?.kind : kind)),
    dash: hint?.dash,
    visible: true,
  });
  if (explicit) return explicit.map((entry, i) => item(entry, i, entry));
  if (kind === "pie" || kind === "donut") {
    const polar = inner!.state() as PolarState<PolarOptions>;
    return Array.from(polar.shown, (i) => item(polar.slices[i] ?? polar.other!, i));
  }
  const src =
    rows?.series ??
    o?.series ??
    o?.layers ??
    (kind === "funnel" ? (inner!.state() as FunnelState).stages : o?.stages) ??
    (Array.isArray(rows) ? rows : []);
  return src.map((entry, i) => item(entry, i));
}

const setNodeVisible = (el: Element, vis: boolean): void =>
  setAttr(el, "display", vis ? null : "none");

function dashSwatch(item: Item, dash = item.dash): void {
  if (!item.shape || item.kind > 1) return;
  const pattern = dash && dash !== "none" ? dash : null;
  setAttr(item.shape, DASH, pattern);
  if (!item.kind) setAttr(item.shape, "stroke-linecap", pattern ? "butt" : "round");
}

function syncSvg(svg: SVGSVGElement, items: Item[]): void {
  let tagged = false;
  const visit = (el: Element): void => {
    const index = el.getAttribute("data-series");
    if (index !== null) {
      tagged = true;
      const item = items.find((item) => item.index === +index);
      if (item) {
        setNodeVisible(el, item.visible);
        if (item.kind < 2 && !item.dash) {
          const dash = el.getAttribute(DASH) || el.children[0]?.getAttribute(DASH);
          if (dash) dashSwatch(item, dash);
        }
        if (item.shape && item.kind === 2 && el.getAttribute("fill") === "none")
          setAttrs(item.shape, { fill: "none", stroke: item.color, "stroke-width": 1.75 });
      }
    }
    for (const c of el.children) visit(c);
  };
  for (const item of items) dashSwatch(item);
  visit(svg);
  if (!tagged) {
    let i = 0;
    for (const el of findChildByClass(svg, "axylo-series")?.children ?? [])
      if (el.getAttribute("class") !== "axylo-zero" && items[i])
        setNodeVisible(el, items[i++]!.visible);
  }
}

export type { LegendCapability, LegendItem, LegendOptions } from "./legend.js";

function legendSwatch(doc: Document, item: Item, inner: MountInternals | null): SVGElement {
  const k = item.kind,
    ink = item.color;
  const swatch = swatchSvg(doc, [18, 16, 10, 12][k]!);
  const shape =
    k === 0
      ? svgNode(doc, "line", { x1: 1, y1: 5, x2: 17, y2: 5, stroke: ink, "stroke-width": 2 })
      : k === 2
        ? svgNode(doc, "circle", {
            cx: 5,
            cy: 5,
            r: 4,
            fill: ink,
            ...(inner?.kind === "bubble" && { "fill-opacity": 0.72 }),
          })
        : svgNode(doc, "rect", {
            x: k === 1 ? 1 : 0,
            y: 1,
            width: k === 1 ? 14 : 12,
            height: 8,
            rx: 2,
            fill: ink,
            ...(k === 1 && { "fill-opacity": 0.24, stroke: ink, "stroke-width": 1.5 }),
          });
  item.shape = shape;
  dashSwatch(item);
  swatch.append(shape);
  return swatch;
}

export function legend(
  opts: LegendOptions = {},
): FeaturePlugin<ChromeHost, LegendCapability, "legend"> {
  return {
    id: "legend",
    setup(host) {
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_LEGEND_LAYOUT_CSS);
      return setupLegend(
        host,
        opts,
        (raw, inner) => inferLegendItems(raw, inner, opts.items),
        legendSwatch,
        syncSvg,
        resolveFigure,
      );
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
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_TITLE_CSS);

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
          if (fig) setAttr(fig, "aria-labelledby", prev);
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

export function annotations(
  opts: AnnotationsOptions = { items: [] },
): FeaturePlugin<ChromeHost, AnnotationsCapability, "annotations"> {
  return {
    id: "annotations",
    setup(host) {
      let items: readonly AnnotationItem[] = opts.items.slice(),
        group: SVGGElement | null = null;

      const render = (): void => {
        if (!host) return;
        const geom = host.geometry?.(),
          plot = geom?.plot;
        if (!plot || !(plot.width > 0 && plot.height > 0)) {
          group?.replaceChildren();
          return;
        }
        if (!group) {
          const overlay = host.overlay?.();
          if (!overlay) return;
          group = svgNode(overlay.ownerDocument, "g", { class: "axylo-annotations" });
          overlay.append(group);
        }
        const g = group,
          doc = g.ownerDocument,
          { left, top, width, height } = plot,
          right = left + width,
          bottom = top + height;
        g.replaceChildren();
        const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
        const p = (v: number, x: boolean): number => {
            const project = x ? geom.projectX : geom.projectY;
            const d = x ? geom.xDomain : geom.yDomain;
            return project
              ? project.call(geom, v)
              : d
                ? (x ? left : bottom) + ((v - d[0]) / (d[1] - d[0])) * (x ? width : -height)
                : NaN;
          },
          add = (
            tag: "text" | "line" | "rect" | "circle",
            attrs: Record<string, string | number>,
            text?: string,
          ) => {
            const node = svgNode(doc, tag, attrs);
            if (text) node.textContent = text;
            g.append(node);
          };
        for (const item of items) {
          const col = item.color ?? REF_COLOR,
            cls = `axylo-annotation-${item.kind}`;
          let labelX = left + 4,
            labelY = top + 12;
          if (item.kind === "point") {
            const x = p(item.x, true),
              y = p(item.y, false);
            if (!(x >= left && x <= right && y >= top && y <= bottom)) continue;
            add("circle", { class: cls, cx: x, cy: y, r: 4, fill: col });
            labelX = x + 6;
            labelY = Math.max(top + 11, y - 6);
          } else {
            const isX = item.axis === "x",
              low = isX ? left : top,
              high = isX ? right : bottom;
            if (item.kind === "line") {
              const v = p(item.value, isX);
              if (!(v >= low && v <= high)) continue;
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
              if (isX) labelX = v + 4;
              else labelY = Math.max(top + 11, v - 4);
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
              if (isX) labelX = lo + 4;
              else labelY = Math.min(bottom - 2, lo + 12);
            }
          }
          const label = item.label;
          if (label) {
            const flip = labelX + label.length * 6.5 > right - 2;
            add(
              "text",
              {
                class: "axylo-annotation-label axylo-text-halo",
                x: clamp(flip ? right - 4 : labelX, left + 4, right - 4),
                y: labelY,
                fill: col,
                "font-size": 11,
                "text-anchor": flip ? "end" : "start",
              },
              label,
            );
          }
        }
      };

      const offRender = host.chart.on?.("render", render);
      host.chart.ready.then(render, () => {});
      return {
        capability: {
          set(nextItems) {
            if (!host) return;
            items = nextItems.slice();
            render();
          },
        },
        cleanup() {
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
