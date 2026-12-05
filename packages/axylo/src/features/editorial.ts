// axylo/features/editorial: C20 editorial defaults for the batteries root only; lean leaves never import this.
import type { ChromeHost } from "./chrome-core.js";
import { timeTicks } from "./time.js";
import { emphasizeSeries } from "./pointer-frame.js";
import { color, nameOf } from "../charts/basic-core.js";

/**
 * Compact number text that stays exact: the unit absorbs magnitude, the mantissa keeps every significant digit
 * (12 max), so nice ticks read "1.25M" while a readout of 1234567.89 is "1.23456789M", never a rounded lie.
 */
export function compactNumber(v: number, unit = ""): string {
  if (!Number.isFinite(v)) return "No data";
  let e = 0,
    a = Math.abs(v);
  while (a >= 1e3 && e < 4) ((a /= 1e3), e++);
  const sign = v < 0 ? "-" : "",
    text = +a.toPrecision(12) + ["", "K", "M", "B", "T"][e]!;
  return /^[$€£¥]$/.test(unit)
    ? sign + unit + text
    : sign + text + (unit === "%" ? unit : unit && " " + unit);
}

export interface CalendarAxis {
  readonly ticks: (min: number, max: number, count: number) => number[];
  readonly format: (v: number) => string;
}

/**
 * Explicit time semantics: ticks and readout share one zone. Ticks carry context only where it changes (first tick,
 * month/year boundary) and are handed to the very next render; any other call is a reading and gets the full date.
 */
export function calendarAxis(timeZone = "UTC", locale?: string): CalendarAxis {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone, ...o });
  const year = f({ year: "numeric" }),
    month = f({ month: "short" }),
    monthYear = f({ month: "short", year: "numeric" }),
    day = f({ day: "numeric" }),
    monthDay = f({ month: "short", day: "numeric" }),
    hour = f({ timeStyle: "short", hourCycle: "h23" }),
    full = f({ dateStyle: "medium", timeStyle: "short", hourCycle: "h23" });
  let pending: Map<number, string> | null = null;
  return {
    ticks(min, max, count) {
      // Thin until each label fits its slot: fewer ticks, never a "…" from the leaf's fitter.
      // keep is 1 whenever the ticks already fit, so the filter is then a plain copy.
      let ticks = timeTicks(min, max, count);
      const keep = Math.ceil(ticks.length / (count + 1));
      ticks = ticks.filter((_, i) => i % keep === 0);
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
        const c = coarse.format(t);
        map.set(t, c !== prev ? ctx.format(t) : short.format(t));
        prev = c;
      }
      pending = map;
      // The leaf formats ticks synchronously after asking for them; a later reading must not see a short label.
      queueMicrotask(() => {
        if (pending === map) pending = null;
      });
      return ticks;
    },
    format(v) {
      return !Number.isFinite(v) ? "No data" : (pending?.get(v) ?? full.format(v));
    },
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
  const n = want.length;
  if (n * gap > bottom - top) return null;
  const order = [...want.keys()].sort((a, b) => want[a]! - want[b]!);
  const out = new Float64Array(n);
  let y = -Infinity;
  for (const i of order) out[i] = y = Math.max(want[i]!, y + gap, top);
  let over = y - bottom;
  for (let k = n - 1; k >= 0 && over > 0; k--) {
    const i = order[k]!;
    out[i]! -= over;
    const next = order[k - 1];
    over = next === undefined ? 0 : out[next]! + gap - out[i]!;
  }
  return out;
}

const NS = "http://www.w3.org/2000/svg";

export const EDITORIAL_CSS =
  ".axylo-grid line{vector-effect:non-scaling-stroke;shape-rendering:crispEdges}" +
  ".axylo-ed-title{font-weight:700;margin:0}.axylo-ed-sub,.axylo-ed-source{opacity:.75;margin:0 0 .4em}" +
  ".axylo-ed-source{font-size:.8em;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent)}" +
  // Tabular digits already come from .axylo-tooltip; only the weight is new here.
  ".axylo-tooltip b,.axylo-ed-label{font-weight:700}" +
  ".axylo-ed-label{paint-order:stroke;stroke:var(--axylo-background,#fff);stroke-width:3px;font-size:11px}" +
  "[data-axylo-size=l] .axylo-ed-label{font-size:13px}";

interface EditorialText {
  readonly title?: string;
  readonly subtitle?: string;
  readonly source?: string;
}

/** End-of-line labels, hover focus-dimming, size bucket and the title/subtitle/source frame. */
export function editorial(text: EditorialText) {
  return {
    id: "editorial",
    setup(host: ChromeHost) {
      const el = host.element,
        svg = host.svg,
        doc = el.ownerDocument;
      const frame: Element[] = [];
      const add = (cls: string, s: string | undefined, before: boolean) => {
        if (!s || !host.figure) return;
        const p = doc.createElement("p");
        p.className = cls;
        p.textContent = s;
        if (before) host.figure.insertBefore(p, host.figure.firstChild);
        else host.figure.append(p);
        frame.push(p);
      };
      add("axylo-ed-sub", text.subtitle, true);
      add("axylo-ed-title", text.title, true);
      add("axylo-ed-source", text.source, false);
      const g = doc.createElementNS(NS, "g") as SVGGElement;
      g.setAttribute("aria-hidden", "true");
      // Reuses the legend's emphasis marker so CSS dims every other series; labels carry data-ed, not data-series.
      const focus = (e: Event) => {
        const s = (e.target as Element).getAttribute?.("data-ed");
        if (svg) emphasizeSeries(svg, e.type === "pointerover" && s != null ? +s : null);
      };
      g.addEventListener("pointerover", focus);
      g.addEventListener("pointerout", focus);
      const draw = () => {
        el.setAttribute("data-axylo-size", sizeOf(el.clientWidth));
        g.replaceChildren();
        const geo = host.geometry?.(),
          series = (
            host.options() as {
              data?: { series?: { name?: string; values: ArrayLike<number>; color?: string }[] };
            }
          ).data?.series;
        if (!svg || !geo?.yDomain || !series || el.clientWidth < 480) return;
        const { plot } = geo,
          [y0, y1] = geo.yDomain,
          hidden: boolean[] = [];
        for (const m of svg.children[4]?.children ?? [])
          hidden[+m.getAttribute("data-series")!] = m.getAttribute("display") === "none";
        const want = new Float64Array(series.length),
          shown: number[] = [];
        series.forEach((s, i) => {
          let k = s.values.length - 1;
          while (k >= 0 && !Number.isFinite(s.values[k]!)) k--;
          if (k < 0 || hidden[i]) return;
          want[shown.length] =
            plot.top + plot.height - ((s.values[k]! - y0) / (y1 - y0 || 1)) * plot.height - 4;
          shown.push(i);
        });
        const ys = relaxLabels(
          want.subarray(0, shown.length),
          13,
          plot.top + 10,
          plot.top + plot.height,
        );
        if (!ys) return;
        shown.forEach((i, j) => {
          const t = doc.createElementNS(NS, "text");
          t.setAttribute("class", "axylo-ed-label");
          t.setAttribute("data-ed", String(i));
          t.setAttribute("x", String(plot.left + plot.width - 2));
          t.setAttribute("y", String(ys[j]));
          t.setAttribute("text-anchor", "end");
          t.setAttribute("fill", series[i]!.color ?? color(i));
          t.textContent = nameOf(series[i]!.name, i);
          g.append(t);
        });
        svg.append(g);
      };
      const off = [host.chart.on?.("render", draw), host.chart.on?.("resize", draw)];
      void host.chart.ready.then(draw);
      return () => {
        for (const f of off) f?.();
        g.removeEventListener("pointerover", focus);
        g.removeEventListener("pointerout", focus);
        g.remove();
        for (const p of frame) p.remove();
        el.removeAttribute("data-axylo-size");
      };
    },
  } as const;
}
