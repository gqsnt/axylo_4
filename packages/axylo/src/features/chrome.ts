// axylo/features/chrome: composable legend, title bar, and exportable annotations (0 B when unused).
import type { ChartGeometry, FeaturePlugin, ShellEvent } from "../shell/contracts.js";
import {
  internalsOf,
  setAttr,
  setAttrs,
  svgNode,
  svgOf,
  type MountInternals,
} from "../shell/runtime.js";
import type { PolarOptions, PolarState } from "../charts/donut.js";
import type { FunnelState } from "../charts/funnel.js";
import { htmlEl } from "./pointer-frame.js";
import { hasHiddenSeries } from "../inspection/visibility.js";
import {
  adoptFeelCss,
  AXYLO_FEEL_TITLE_CSS,
  AXYLO_FEEL_FULL_LEGEND_CSS,
  feelRoot,
} from "../theme/feel-css.js";
import {
  DASH,
  legendColor,
  dashSwatch,
  findChildByClass,
  lineShape,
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
    color: entry.color ?? legendColor(i),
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

function syncSvg(svg: SVGSVGElement, items: Item[]): void {
  let tagged = false;
  const visit = (el: Element): void => {
    const index = el.getAttribute("data-series");
    if (index !== null) {
      tagged = true;
      const item = items.find((item) => item.index === +index);
      if (item) {
        paintVisible(el, item);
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
      if (el.getAttribute("class") !== "axylo-zero" && items[i]) paintVisible(el, items[i++]);
  }
}

export type { LegendCapability, LegendItem, LegendOptions } from "./legend.js";

function legendSwatch(doc: Document, item: Item, inner: MountInternals | null): SVGElement {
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
    });
    if (area) setAttrs(shape, { stroke: color, "fill-opacity": 0.24, "stroke-width": 1.5 });
  }
  item.shape = shape;
  dashSwatch(item);
  swatch.append(shape);
  return swatch;
}

const paintedMarks = new WeakMap<SVGSVGElement, [Element, string | null][]>();

export function legend(
  opts: LegendOptions = {},
): FeaturePlugin<ChromeHost, LegendCapability, "legend"> {
  return {
    id: "legend",
    setup(host) {
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_FULL_LEGEND_CSS);
      const { chart } = host;
      const inner = internalsOf(chart);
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
        (raw, inner) => inferLegendItems(raw, inner, opts.items),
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

export function title(opts: TitleOptions): FeaturePlugin<ChromeHost, TitleCapability, "title"> {
  return {
    id: "title",
    setup(host) {
      const doc = host.element.ownerDocument;
      let bar: HTMLDivElement | undefined = htmlEl(doc, "div", "axylo-title-bar");
      let previous: string | null = null;
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_TITLE_CSS);
      let heading = htmlEl(doc, "div", "axylo-title");
      bar.append(heading);
      const setTitle = (text: string, subtitle?: string): void => {
        if (!bar) return;
        heading.textContent = text;
        if (subtitle === undefined) return;
        let sub = bar.children[1] as HTMLElement | undefined;
        if (subtitle && !sub) bar.append((sub = htmlEl(doc, "div", "axylo-subtitle")));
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
        figure.setAttribute("aria-labelledby", previous ? heading.id + " " + previous : heading.id);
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
            const line = item.kind === "line";
            const a = p(line ? item.value : item.from, isX);
            let start = a;
            let span = 0;
            if (line) {
              if (!(a >= low && a <= high)) continue;
            } else {
              const b = p(item.to, isX);
              if (!Number.isFinite(a + b)) continue;
              start = clamp(Math.min(a, b), low, high);
              span = clamp(Math.max(a, b), low, high) - start;
              if (!(span > 0)) continue;
            }
            const x = isX ? start : left;
            const y = isX ? top : start;
            if (line) {
              add("line", {
                class: cls,
                x1: x,
                y1: y,
                x2: isX ? x : right,
                y2: isX ? bottom : y,
                stroke: col,
                "stroke-width": 1,
                [DASH]: "4 3",
              });
            } else {
              add("rect", {
                class: cls,
                x,
                y,
                width: isX ? span : width,
                height: isX ? height : span,
                fill: col,
                "fill-opacity": 0.12,
              });
            }
            labelX = x + 4;
            if (!isX) labelY = line ? Math.max(top + 11, y - 4) : Math.min(bottom - 2, y + 12);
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
