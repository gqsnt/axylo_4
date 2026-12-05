// axylo/features/editorial: C20 editorial defaults for the batteries root only; lean leaves never import this.
import type { LineHost } from "../charts/line.js";
import { timeTicks } from "./time.js";
import { dateFormatter } from "../format/date.js";
import { emphasizeSeries, htmlEl, listen } from "./pointer-frame.js";
import { color, nameOf } from "../charts/basic-core.js";
import { foregrounds, mountOf, setAttr, svgNode, updateSvg } from "../shell/runtime.js";
import { resizeCurves } from "../defaults/curves.js";
import { AXYLO_EDITORIAL_CHART_CSS } from "../theme/feel-css.js";

/**
 * Compact number text that stays exact: the unit absorbs magnitude, the mantissa keeps every significant digit
 * (12 max), so nice ticks read "1.25M" while a readout of 1234567.89 is "1.23456789M", never a rounded lie.
 */
export function compactNumber(v: number, unit = ""): string {
  if (!Number.isFinite(v)) return "No data";
  let e = 0,
    a = Math.abs(v);
  while (a >= 1e3 && e < 4) ((a /= 1e3), e++);
  const sign = v < 0 ? "-" : "";
  const text = +a.toPrecision(12) + "KMBT".charAt(e - 1);
  if (!unit) return sign + text;
  return /^[$€£¥]$/.test(unit)
    ? sign + unit + text
    : sign + text + (unit === "%" ? unit : " " + unit);
}

const calendarFields = [
  { year: "numeric" },
  { month: "short" },
  { month: "short", year: "numeric" },
  { day: "numeric" },
  { month: "short", day: "numeric" },
  { timeStyle: "short", hourCycle: "h23" },
  { dateStyle: "medium", timeStyle: "short", hourCycle: "h23" },
] satisfies Intl.DateTimeFormatOptions[];

export interface CalendarAxis {
  readonly ticks: (min: number, max: number, count: number) => number[];
  readonly format: (v: number) => string;
}

/**
 * Explicit time semantics: ticks and readout share one zone. Ticks carry context only where it changes (first tick,
 * month/year boundary) and are handed to the very next render; any other call is a reading and gets the full date.
 */
export function calendarAxis(timeZone = "UTC", locale?: string): CalendarAxis {
  const [year, month, monthYear, day, monthDay, hour, full] = calendarFields.map((options) =>
    dateFormatter(locale, timeZone, options),
  );
  let pending: Map<number, string> | null;
  return {
    ticks(min, max, count) {
      // Thin until each label fits its slot: fewer ticks, never a "…" from the leaf's fitter.
      let ticks = timeTicks(min, max, count);
      const keep = Math.ceil(ticks.length / (count + 1));
      if (keep > 1) ticks = ticks.filter((_, i) => i % keep === 0);
      const map = new Map<number, string>();
      const step = ticks.length > 1 ? ticks[1]! - ticks[0]! : 864e5;
      // Context appears where the coarser calendar unit changes from the previous tick, and on the first tick.
      // Ticks are less than one coarse unit apart, so the bare month (or day of month) changes exactly when it does.
      const [coarse, short, ctx] =
        step >= 28 * 864e5
          ? [year, month, monthYear]
          : step >= 864e5
            ? [month, day, monthYear]
            : [day, hour, monthDay];
      let prev = "";
      for (const t of ticks) {
        const c = coarse!(t);
        map.set(t, (c !== prev ? ctx : short)!(t));
        prev = c;
      }
      pending = map;
      // The leaf formats ticks synchronously after asking for them; a later reading must not see a short label.
      queueMicrotask(() => {
        if (pending === map) pending = null;
      });
      return ticks;
    },
    format: (v) => (!Number.isFinite(v) ? "No data" : (pending?.get(v) ?? full!(v))),
  };
}

/** Container size bucket at the 240 / 480 / 960 / 1600 px breakpoints; it restyles text, never removes an axis. */
export const sizeOf = (w: number): "xs" | "s" | "m" | "l" =>
  w < 480 ? "xs" : w < 960 ? "s" : w < 1600 ? "m" : "l";

/**
 * 1D relaxation: sort by wanted y, push each label below its neighbour by `gap`, then shift the stack up if it runs
 * past `bottom`. Returns null when the labels cannot fit at all, so the caller keeps the legend instead.
 */
export function relaxLabels(
  want: Float64Array,
  gap: number,
  top: number,
  bottom: number,
): Float64Array | null {
  const positions = want.slice();
  return positionLabels(positions, gap, top, bottom) ? positions : null;
}

function positionLabels(ys: number[] | Float64Array, gap: number, top: number, bottom: number) {
  const n = ys.length;
  if (n * gap > bottom - top) return false;
  if (n === 1) {
    ys[0] = Math.min(bottom, Math.max(top, ys[0]!));
  } else if (n > 1) {
    const order = [...ys.keys()].sort((a, b) => ys[a]! - ys[b]!);
    let y = -Infinity;
    for (const i of order) ys[i] = y = Math.max(ys[i]!, y + gap, top);
    let over = y - bottom;
    for (let k = n; over > 0;) {
      const i = order[--k]!;
      ys[i]! -= over;
      if (!k) break;
      over = ys[order[k - 1]!]! + gap - ys[i]!;
    }
  }
  return true;
}

// The frame and label rules live in the feel sheet so dist/axylo.css carries them for pages that link the
// stylesheet. The grid rule stays out of it: line() draws its grid as one <path>, so `.axylo-grid line` never
// matches the editorial chart, and its bytes would push the linked sheet past its cap.
export const EDITORIAL_CSS: string = AXYLO_EDITORIAL_CHART_CSS;

interface EditorialText {
  readonly title?: string;
  readonly subtitle?: string;
  readonly source?: string;
}

/** End-of-line labels, hover focus-dimming, size bucket and the title/subtitle/source frame. */
export function editorial(text: EditorialText) {
  return {
    id: "editorial",
    setup(host: LineHost) {
      const el = host.element,
        svg = host.svg,
        doc = el.ownerDocument;
      if (!svg) return;
      const stop = resizeCurves(svg, true);
      let frame: Element[] | undefined;
      const figure = host.figure;
      if (figure && (text.title || text.subtitle || text.source)) {
        frame = [];
        for (const key of ["subtitle", "title", "source"] as const) {
          const value = text[key];
          if (!value) continue;
          const p = htmlEl(doc, "p", "axylo-ed-" + (key === "subtitle" ? "sub" : key), value);
          figure.insertBefore(p, key === "source" ? null : figure.firstChild);
          frame.push(p);
        }
      }
      const inner = mountOf(host.chart)!;
      let size: ReturnType<typeof sizeOf>;
      let paintedSize: typeof size | undefined;
      let g: SVGGElement | undefined;
      // The host can be wider than the stage or the caller's fixed viewport.
      inner.measure = () => {
        size = sizeOf(el.clientWidth);
      };
      // Reuses the legend's emphasis marker so CSS dims every other series; labels carry data-ed, not data-series.
      let off: (() => void) | undefined;
      const removeGroup = () => {
        if (!g) return;
        foregrounds.delete(svg);
        off?.();
        off = undefined;
        g.remove();
        g = undefined;
      };
      const draw = () => {
        if (size !== paintedSize) setAttr(el, "data-axylo-size", (paintedSize = size));
        const geo = size === "xs" ? undefined : host.geometry?.();
        if (!geo?.yDomain) {
          removeGroup();
          return;
        }
        const { series } = host.options().data;
        const { plot } = geo,
          [y0, y1] = geo.yDomain;
        const marks = svg.children[4]?.children;
        const shown: number[] = [];
        const ys: number[] = [];
        for (let i = 0; i < series.length; i++) {
          if (marks?.[i]?.getAttribute("display") === "none") continue;
          const s = series[i]!;
          let k = s.values.length - 1;
          while (k >= 0 && !Number.isFinite(s.values[k]!)) k--;
          if (k < 0) continue;
          ys.push(
            plot.top + plot.height - ((s.values[k]! - y0) / (y1 - y0 || 1)) * plot.height - 4,
          );
          shown.push(i);
        }
        // The large bucket needs more room for its 13 px labels and their halos.
        const gap = size === "l" ? 16 : 13;
        if (!shown.length || !positionLabels(ys, gap, plot.top + gap - 3, plot.top + plot.height)) {
          removeGroup();
          return;
        }
        if (!g) {
          g = svgNode(doc, "g", { "aria-hidden": "true" });
          foregrounds.set(svg, g);
          const focus = (e: Event) => {
            const s = (e.target as Element).getAttribute?.("data-ed");
            emphasizeSeries(svg, e.type === "pointerover" && s != null ? +s : null);
          };
          off = listen(g, { pointerover: focus, pointerout: focus });
        }
        for (let j = 0; j < shown.length; j++) {
          const i = shown[j]!;
          const t =
            g.children[j] ??
            svgNode(doc, "text", {
              class: "axylo-ed-label",
              "text-anchor": "end",
            });
          updateSvg(
            t,
            {
              "data-ed": i,
              x: plot.left + plot.width - 2,
              y: ys[j]!,
              fill: series[i]!.color ?? color(i),
            },
            nameOf(series[i]!.name, i),
          );
          if (!t.parentNode) g.append(t);
        }
        for (let j = g.children.length - 1; j >= shown.length; j--) g.children[j]!.remove();
        if (g !== svg.lastElementChild) svg.append(g);
      };
      const offRender = host.chart.on("render", draw);
      return () => {
        inner.measure = undefined;
        stop();
        offRender();
        removeGroup();
        frame?.forEach((p) => p.remove());
        el.removeAttribute("data-axylo-size");
      };
    },
  } as const;
}
