// Shared chrome implementations for both stylesheet choices.
import type { ChartGeometry, FeaturePlugin, ShellEvent } from "../shell/contracts.js";
import { mountOf, setAttr, setAttrs, svgNode, svgOf, type MountRecord } from "../shell/runtime.js";
import type { PolarOptions, PolarState } from "../charts/donut.js";
import type { FunnelState } from "../charts/funnel.js";
import { htmlEl } from "./pointer-frame.js";
import { elementRoot } from "../theme/root.js";
import { adoptFeelCss, AXYLO_FEEL_FULL_LEGEND_CSS } from "../theme/feel-css.js";
import { hasHiddenSeries } from "../inspection/visibility.js";
import {
  DASH,
  dashSwatch,
  findChildByClass,
  lineShape,
  legendItemAt,
  paintVisible,
  resolveFigure,
  setupLegend,
  swatchSvg,
  type Item,
  type LegendCapability,
  type LegendItem,
  type LegendOptions,
} from "./legend.js";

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
  inner: MountRecord | null,
  palette: (index: number) => string,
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
  const item = (entry: RawSeriesEntry, i: number): Item => ({
    source: entry,
    name: entry.name || entry.label || `Series ${i + 1}`,
    color: entry.color ?? palette(i),
    index: i,
    kind: swatchOf(explicit?.[i]?.swatch ?? (kind === "cartesian" ? o?.layers?.[i]?.kind : kind)),
    dash: explicit?.[i]?.dash,
    visible: true,
  });
  if (!explicit && (kind === "pie" || kind === "donut")) {
    const polar = inner!.state() as PolarState<PolarOptions>;
    return Array.from(polar.shown, (i) => item(polar.slices[i] ?? polar.other!, i));
  }
  const src =
    explicit ||
    (rows?.series ??
      o?.series ??
      o?.layers ??
      (kind === "funnel" ? (inner!.state() as FunnelState).stages : o?.stages) ??
      (Array.isArray(rows) ? rows : []));
  return src.map(item);
}

function syncSvg(svg: SVGSVGElement, items: Item[]): void {
  let tagged = false;
  const visit = (el: Element): void => {
    const index = el.getAttribute("data-series");
    if (index !== null) {
      tagged = true;
      const item = legendItemAt(items, +index);
      if (item) {
        paintVisible(el, item);
        if (item.kind < 2 && !item.dash) {
          const dash = el.getAttribute(DASH) || el.children[0]?.getAttribute(DASH);
          if (dash) dashSwatch(item, dash);
        }
        if (item.shape && item.kind === 2 && el.getAttribute("fill") === "none") {
          setAttrs(item.shape, { fill: "none", stroke: item.color, "stroke-width": 1.75 });
        }
      }
    }
    for (const c of el.children) visit(c);
  };
  for (const item of items) dashSwatch(item);
  visit(svg);
  if (tagged) return;
  let i = 0;
  for (const el of findChildByClass(svg, "axylo-series")?.children ?? [])
    if (el.getAttribute("class") !== "axylo-zero" && items[i]) paintVisible(el, items[i++]);
}

export type { LegendCapability, LegendItem, LegendOptions } from "./legend.js";

function legendSwatch(doc: Document, item: Item, inner: MountRecord | null): SVGElement {
  const { kind, color } = item;
  const swatch = swatchSvg(doc, [18, 16, 10, 12][kind]!);
  const area = kind === 1;
  let shape: SVGElement;
  if (!kind) shape = lineShape(doc, color);
  else if (kind === 2) {
    shape = svgNode(doc, "circle", { cx: 5, cy: 5, r: 4, fill: color });
    if (inner?.kind === "bubble") setAttr(shape, "fill-opacity", 0.72);
  } else {
    shape = svgNode(doc, "rect", {
      x: +area,
      y: 1,
      width: area ? 14 : 12,
      height: 8,
      rx: 2,
      fill: color,
      ...(area && { stroke: color, "fill-opacity": 0.24, "stroke-width": 1.5 }),
    });
  }
  item.shape = shape;
  dashSwatch(item);
  swatch.append(shape);
  return swatch;
}

export function styledLegend(palette: (index: number) => string, opts?: LegendOptions) {
  return createLegend(palette, opts, (element) => {
    adoptFeelCss(elementRoot(element), AXYLO_FEEL_FULL_LEGEND_CSS);
  });
}

const paintedMarks = new WeakMap<SVGSVGElement, [Element, string | null][]>();

export function createLegend(
  palette: (index: number) => string,
  opts: LegendOptions = {},
  adoptCss?: (element: HTMLElement) => void,
): FeaturePlugin<ChromeHost, LegendCapability, "legend"> {
  return {
    id: "legend",
    setup(host) {
      adoptCss?.(host.element);
      const { chart } = host;
      const inner = mountOf(chart);
      const retainedLine = inner?.kind === "line" && inner.driver.preservesOverlay;
      const paint = (svg: SVGSVGElement, items: Item[], changed: boolean) => {
        const children = retainedLine ? svg.children[4]?.children : undefined;
        const marks = paintedMarks.get(svg);
        if (
          !changed &&
          children &&
          !hasHiddenSeries(chart) &&
          marks?.length === children.length &&
          marks.every(([node, dash], i) => node === children[i] && node.getAttribute(DASH) === dash)
        )
          return;
        syncSvg(svg, items);
        if (children)
          paintedMarks.set(
            svg,
            Array.from(children, (node) => [node, node.getAttribute(DASH)]),
          );
      };
      return setupLegend(
        host,
        opts.minItems ?? 1,
        (raw, inner) => inferLegendItems(raw, inner, palette, opts.items),
        legendSwatch,
        paint,
        opts,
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

export function createTitle(
  opts: TitleOptions,
  adoptCss?: (element: HTMLElement) => void,
): FeaturePlugin<ChromeHost, TitleCapability, "title"> {
  return {
    id: "title",
    setup(host) {
      const part = (name: string) => htmlEl(host.element.ownerDocument, "div", `axylo-${name}`);
      let bar: HTMLDivElement | undefined = part("title-bar");
      let previous: string | null = null;
      adoptCss?.(host.element);
      let heading = part("title");
      bar.append(heading);
      const setTitle = (text: string, subtitle?: string): void => {
        if (!bar) return;
        heading.textContent = text;
        if (subtitle === undefined) return;
        let sub = bar.children[1] as HTMLElement | undefined;
        if (subtitle && !sub) bar.append((sub = part("subtitle")));
        if (sub) {
          sub.hidden = !subtitle;
          sub.textContent = subtitle;
        }
      };
      setTitle(opts.title, opts.subtitle);
      let figure: HTMLElement | undefined;
      const attach = (): void => {
        if (!bar) return;
        figure = host.figure ?? resolveFigure(host, host.svg ?? svgOf(host.chart));
        heading.id = `axylo-t-${++titleCounter}`;
        figure.insertBefore(bar, findChildByClass(figure, "axylo-stage"));
        previous = figure.getAttribute("aria-labelledby");
        setAttr(figure, "aria-labelledby", heading.id + (previous ? " " + previous : ""));
      };
      if (host.figure) attach();
      else host.chart.ready.then(attach, () => {});
      return {
        capability: { setTitle },
        cleanup() {
          if (figure) setAttr(figure, "aria-labelledby", previous);
          bar?.remove();
          figure = bar = undefined;
          heading = undefined as never;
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

function appendSvg<K extends keyof SVGElementTagNameMap>(
  parent: Element,
  tag: K,
  attrs: Record<string, string | number>,
) {
  const node = svgNode(parent.ownerDocument, tag, attrs);
  parent.append(node);
  return node;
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
          group = appendSvg(overlay, "g", { class: "axylo-annotations" });
        }
        const g = group,
          { left, top, width, height } = plot,
          right = left + width,
          bottom = top + height;
        g.replaceChildren();
        const placed: [left: number, right: number, baseline: number][] = [];
        const project = (v: number, x: boolean): number => {
          const fn = x ? geom.projectX : geom.projectY;
          if (fn) return fn.call(geom, v);
          const [lo, hi] = (x ? geom.xDomain : geom.yDomain) ?? [NaN, NaN];
          return (x ? left : bottom) + ((v - lo) / (hi - lo)) * (x ? width : -height);
        };
        itemsLoop: for (const item of items) {
          const { kind, label, color = REF_COLOR } = item;
          const cls = `axylo-annotation-${kind}`;
          let x: number, y: number;
          if (kind === "point") {
            x = project(item.x, true);
            y = project(item.y, false);
            if (!(x >= left && x <= right && y >= top && y <= bottom)) continue;
            appendSvg(g, "circle", { class: cls, cx: x, cy: y, r: 4, fill: color });
            x += 6;
            y -= 6;
          } else {
            const isX = item.axis === "x";
            const low = isX ? left : top,
              high = isX ? right : bottom;
            const line = kind === "line";
            const a = project(line ? item.value : item.from, isX);
            const b = line ? a : project(item.to, isX);
            const start = Math.max(low, Math.min(a, b));
            const span = Math.min(high, Math.max(a, b)) - start;
            if (!(line ? span === 0 : Number.isFinite(a + b) && span > 0)) continue;
            x = isX ? start : left;
            y = isX ? top : start;
            if (line)
              appendSvg(g, "line", {
                class: cls,
                x1: x,
                y1: y,
                x2: isX ? x : right,
                y2: isX ? bottom : y,
                stroke: color,
                "stroke-width": 1,
                [DASH]: "4 3",
              });
            else
              appendSvg(g, "rect", {
                class: cls,
                x,
                y,
                width: isX ? span : width,
                height: isX ? height : span,
                fill: color,
                "fill-opacity": 0.12,
              });
            x += 4;
            y += isX || !line ? 12 : -4;
          }
          if (!label) continue;
          const labelWidth = label.length * 7;
          const flip = x + labelWidth > right - 2;
          if (flip) x = right - 4;
          const start = flip ? x - labelWidth : x;
          const end = start + labelWidth;
          y = Math.max(top + 11, Math.min(bottom - 2, y));
          // Try baselines in increasing distance from the mark, alternating below and above it.
          let offset = 0;
          while (Math.abs(offset) <= height) {
            const base = y + offset;
            if (
              base >= top + 11 &&
              base <= bottom - 2 &&
              !placed.some(([l, r, py]) => start < r + 2 && end > l - 2 && Math.abs(py - base) < 14)
            ) {
              placed.push([start, end, base]);
              appendSvg(g, "text", {
                class: "axylo-annotation-label axylo-text-halo",
                x,
                y: base,
                fill: color,
                "font-size": 11,
                "text-anchor": flip ? "end" : "start",
              }).textContent = label;
              continue itemsLoop;
            }
            offset = offset > 0 ? -offset : 14 - offset;
          }
          // No baseline fits. The mark still carries its label in a native SVG title.
          appendSvg(g.lastElementChild!, "title", {}).textContent = label;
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
