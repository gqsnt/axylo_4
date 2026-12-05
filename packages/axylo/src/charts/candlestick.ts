import type {
  AnyFeature,
  CapabilitiesOf,
  Diagnostic,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { svgNode, type NumberText, type TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { navigateIndex, noHit, pageOf, report } from "./basic-core.js";
import {
  axes,
  boxPath,
  inPlot,
  inRange,
  numberText,
  plotFor,
  plotGeometry,
  pointFocusCoords,
  resolveOrderedX,
  round,
  sortFiniteX,
  xReadout,
  validDomains,
  type CartesianOptions,
} from "./basic-cartesian.js";
import { domainOf, lowerBound, project, type Domain, type Plot } from "./cartesian-core.js";
import { beginMarks } from "./extension-core.js";

export interface CandlestickOptions extends CartesianOptions {
  /** Columns are borrowed, never copied. */
  readonly x: ArrayLike<number>;
  readonly open: ArrayLike<number>;
  readonly high: ArrayLike<number>;
  readonly low: ArrayLike<number>;
  readonly close: ArrayLike<number>;
  readonly volume?: ArrayLike<number>;
  readonly upColor?: string;
  readonly downColor?: string;
}
export interface CandlestickPoint {
  readonly index: number;
  readonly x: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
}
interface CandlestickState {
  readonly options: CandlestickOptions;
  readonly formatX: NumberText;
  readonly sink: DiagnosticSink;
  /** Source rows in x order (null when already sorted); drawable flags which are valid candles. */
  readonly order: Uint32Array | null;
  readonly drawable: Uint8Array;
  readonly finiteX: number;
  readonly shown: number;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly maxVolume: number;
  plot: Plot | null;
  pricePlot: Plot | null;
  first: number;
  end: number;
  /** Ranks of drawn candles in x order, built on the first hit test. */
  hits: Uint32Array | null;
}

const rowOf = (s: CandlestickState, rank: number): number => s.order?.[rank] ?? rank;

function paintBodies(
  marks: ReturnType<typeof beginMarks>,
  kind: "candle" | "volume",
  paths: readonly string[],
  colors: readonly string[],
): void {
  const opacity = kind === "volume" ? 0.5 : null;
  paths.forEach((d, i) => {
    if (d)
      marks.write("path", {
        class: `axylo-${kind}-${i ? "down" : "up"}`,
        d,
        fill: colors[i]!,
        "fill-opacity": opacity,
      });
  });
  marks.finish();
}

function pointOf(s: CandlestickState, rank: number): CandlestickPoint {
  const i = rowOf(s, rank),
    o = s.options,
    v = o.volume?.[i];
  return {
    index: i,
    x: o.x[i]!,
    open: o.open[i]!,
    high: o.high[i]!,
    low: o.low[i]!,
    close: o.close[i]!,
    volume: v === undefined ? null : v,
  };
}

export const candlestickDriver: TableDriver<
  CandlestickOptions,
  CandlestickState,
  CandlestickPoint
> = {
  cssTheme: true,
  adoptSvg: true,
  kind: "candlestick",
  defaultLookupMode: "x",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const { x, open, high, low, close, volume } = options,
      n = x.length,
      fin = Number.isFinite;
    if (
      open.length !== n ||
      high.length !== n ||
      low.length !== n ||
      close.length !== n ||
      (volume && volume.length !== n)
    ) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "open" },
        __DEV__ ? "The x, open, high, low, close and volume columns must have the same length." : "",
      );
      return { ok: false };
    }
    const drawable = new Uint8Array(n);
    let xmin = Infinity,
      xmax = -Infinity,
      ymin = Infinity,
      ymax = -Infinity,
      maxVolume = 0,
      finiteX = 0,
      bad = 0,
      firstBad = -1,
      ohlc = 0,
      firstOhlc = -1,
      neg = 0,
      firstNeg = -1,
      badVol = 0,
      firstBadVol = -1;
    for (let i = 0; i < n; i++) {
      const t = x[i]!,
        o = open[i]!,
        h = high[i]!,
        l = low[i]!,
        c = close[i]!;
      const hasX = fin(t);
      if (hasX) finiteX++;
      // Checked one by one: a sum of finite values can overflow, and Infinity - Infinity hides which column failed.
      if (!(hasX && fin(o) && fin(h) && fin(l) && fin(c))) {
        if (!bad++) firstBad = i;
        continue;
      }
      if (l > Math.min(o, c) || h < Math.max(o, c)) {
        if (!ohlc++) firstOhlc = i;
        continue;
      }
      drawable[i] = 1;
      if (t < xmin) xmin = t;
      if (t > xmax) xmax = t;
      if (l < ymin) ymin = l;
      if (h > ymax) ymax = h;
      if (volume) {
        const v = volume[i]!;
        if (!fin(v)) {
          if (!badVol++) firstBadVol = i;
        } else if (v < 0) {
          if (!neg++) firstNeg = i;
        } else if (v > maxVolume) maxVolume = v;
      }
    }
    const warn = (code: Diagnostic["code"], field: string, index: number, count: number, msg: string): void => {
      if (count) report(sink, { code, severity: "warning", field, index, count }, msg);
    };
    warn("AX103", "x", firstBad, bad, __DEV__ ? "Candles with a non-finite value are omitted." : "");
    warn(
      "AX180",
      "high",
      firstOhlc,
      ohlc,
      __DEV__
        ? `${ohlc} candles have a high below the larger of open and close, or a low above the smaller; they are left out and stay in the table.`
        : "",
    );
    warn("AX181", "volume", firstNeg, neg, __DEV__ ? "Negative volume bars are left out." : "");
    warn("AX103", "volume", firstBadVol, badVol, __DEV__ ? "Non-finite volume bars are left out." : "");
    if (options.strict && (bad || ohlc || neg || badVol)) return { ok: false };
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        formatX: xReadout(options, sink),
        sink,
        order: sortFiniteX(x),
        drawable,
        finiteX,
        shown: n - bad - ohlc,
        maxVolume,
        plot: null,
        pricePlot: null,
        first: 0,
        end: 0,
        hits: null,
        xDomain: options.xDomain ?? domainOf(xmin, xmax),
        yDomain: options.yDomain ?? domainOf(ymin, ymax),
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const full = (s.plot = plotFor(svg, env, s.sink));
    if (!full) {
      s.pricePlot = null;
      return;
    }
    const o = s.options,
      fin = Number.isFinite,
      // The volume pane takes the bottom fifth of the plot, below the price pane.
      pane = o.volume ? Math.max(0, Math.round(full.height * 0.2)) : 0,
      price: Plot = (s.pricePlot = {
        left: full.left,
        top: full.top,
        width: full.width,
        height: full.height - pane - (pane ? 4 : 0),
      }),
      group = axes(
        svg,
        env,
        price,
        o,
        s.sink,
        s.xDomain,
        s.yDomain,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      ),
      xg = svg.children[2];
    full.left = price.left;
    full.width = price.width;
    if (xg)
      if (pane) xg.setAttribute("transform", `translate(0,${full.height - price.height})`);
      else xg.removeAttribute("transform");
    s.hits = null;
    const n = o.x.length,
      [x0, x1] = s.xDomain,
      dense = n > full.width,
      body = Math.max(1, (n > 1 ? full.width / n : full.width) * 0.7),
      right = full.left + full.width,
      base = full.top + full.height,
      at = (rank: number): number => o.x[rowOf(s, rank)]!,
      px = (rank: number): number => project(at(rank), s.xDomain, full.left, full.width),
      py = (v: number): number => project(v, s.yDomain, price.top + price.height, -price.height),
      vol = o.volume,
      volumeAt = (i: number): number => {
        const v = vol ? vol[i]! : -1;
        return fin(v) && v >= 0 ? v : -1;
      };
    // Sparse glyphs can cross an edge even with their centre outside. Dense bars are already
    // confined to plot columns, so their envelopes only take samples whose centres are in view.
    const first = (s.first = dense
      ? lowerBound(s.finiteX, x0, at)
      : lowerBound(s.finiteX, full.left - body / 2, px, true));
    const end = (s.end = dense
      ? lowerBound(s.finiteX, x1, at, true, first)
      : lowerBound(s.finiteX, right + body / 2, px, false, first));
    const bodies = ["", ""],
      bars = ["", ""];
    let wicks = "",
      saturated = 0;
    const draw = (
      cx: number,
      left: number,
      bw: number,
      oo: number,
      cc: number,
      hi: number,
      lo: number,
      vh: number,
    ): void => {
      const direction = cc >= oo ? 0 : 1,
        top = py(Math.max(oo, cc)),
        height = Math.max(1, py(Math.min(oo, cc)) - top),
        rw = round(bw),
        rect = boxPath(round(left), round(top), rw, round(height));
      wicks += `M${round(cx)},${round(py(hi))}V${round(py(lo))}`;
      bodies[direction] += rect;
      if (vh >= 0) {
        // The volume layer sits outside the price clip. Trim the visible tip of an entering bar there.
        const entering = !dense && (cx < full.left || cx > right),
          vl = entering ? Math.max(full.left, left) : left,
          vw = entering ? round(Math.min(right, left + bw) - vl) : rw,
          bar = `M${round(vl)},${round(base - vh)}h${vw}V${base}h${-vw}Z`;
        bars[direction] += bar;
      }
    };
    if (!dense) {
      let maxVol = 0;
      if (pane)
        for (let rank = first; rank < end; rank++) {
          const i = rowOf(s, rank);
          if (s.drawable[i]) maxVol = Math.max(maxVol, volumeAt(i));
        }
      for (let rank = first; rank < end; rank++) {
        const i = rowOf(s, rank);
        if (!s.drawable[i]) continue;
        const cx = px(rank),
          v = volumeAt(i);
        draw(
          cx,
          cx - body / 2,
          body,
          o.open[i]!,
          o.close[i]!,
          o.high[i]!,
          o.low[i]!,
          v >= 0 && pane && maxVol > 0 ? (v / maxVol) * pane : -1,
        );
      }
    } else if (first < end) {
      // Ranks arrive in column order. Store only occupied columns so a sparse window in a dense
      // chart doesn't allocate and traverse arrays proportional to plot width.
      const w = Math.ceil(full.width),
        capacity = Math.min(w, end - first),
        columns = new Uint32Array(capacity),
        firstOf = new Uint32Array(capacity),
        lastOf = new Uint32Array(capacity),
        hiOf = new Float64Array(capacity),
        loOf = new Float64Array(capacity),
        volOf = new Float64Array(capacity);
      let k = -1;
      for (let rank = first; rank < end; rank++) {
        const i = rowOf(s, rank);
        if (!s.drawable[i]) continue;
        const c = Math.min(
            w - 1,
            Math.max(0, Math.floor(project(o.x[i]!, s.xDomain, 0, full.width))),
          ),
          v = volumeAt(i),
          h = o.high[i]!,
          l = o.low[i]!;
        if (columns[k] !== c) {
          columns[++k] = c;
          firstOf[k] = i;
          hiOf[k] = h;
          loOf[k] = l;
          volOf[k] = v;
        } else {
          hiOf[k] = Math.max(hiOf[k]!, h);
          loOf[k] = Math.min(loOf[k]!, l);
          if (v >= 0) volOf[k] = Math.max(0, volOf[k]!) + v;
        }
        lastOf[k] = i;
      }
      let maxVol = 0;
      for (let j = 0; j <= k; j++) {
        const v = volOf[j]!;
        if (!fin(v)) saturated++;
        else if (v > maxVol) maxVol = v;
      }
      for (let j = 0; j <= k; j++) {
        const left = full.left + columns[j]!,
          v = volOf[j]!;
        draw(
          left + 0.5,
          left,
          1,
          o.open[firstOf[j]!]!,
          o.close[lastOf[j]!]!,
          hiOf[j]!,
          loOf[j]!,
          pane && v >= 0 ? (fin(v) ? (maxVol > 0 ? (v / maxVol) * pane : 0) : pane) : -1,
        );
      }
    }
    if (saturated)
      report(
        s.sink,
        { code: "AX181", severity: "warning", field: "volume", count: saturated },
        __DEV__
          ? `${saturated} volume columns sum past the largest number and are drawn at the top of the volume scale.`
          : "",
      );
    const colors = [o.upColor ?? "#2a9d58", o.downColor ?? "#d1495b"];
    group.setAttribute("data-series", "0");
    const marks = beginMarks(group);
    if (wicks)
      marks.write("path", { class: "axylo-wick", d: wicks, stroke: "currentColor", fill: "none" });
    paintBodies(marks, "candle", bodies, colors);
    let volume: Element | undefined;
    let overlay: Element | null = null;
    for (const child of svg.children) {
      const cls = child.getAttribute("class");
      if (cls === "axylo-volume") volume = child;
      else if (cls === "axylo-overlay") overlay = child;
    }
    if (pane) {
      volume ??= svg.insertBefore(
        svgNode(svg.ownerDocument, "g", { class: "axylo-volume", "data-series": 0 }),
        overlay,
      );
      paintBodies(beginMarks(volume), "volume", bars, colors);
    } else volume?.remove();
  },
  summary(s) {
    const { shown } = s;
    const n = s.options.x.length;
    return `${s.options.label ?? "Candlestick chart"}: ${n} candles${shown < n ? `, ${shown} drawn` : ""}, x from ${numberText(s.xDomain[0])} to ${numberText(s.xDomain[1])}, prices from ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}${s.options.volume ? `, volume up to ${numberText(s.maxVolume)}` : ""}.`;
  },
  readPoint(s, index) {
    if (!inRange(index, s.options.x.length)) return null;
    const p = pointOf(s, index);
    return {
      index,
      point: p,
      text: `${s.formatX(p.x)}: open ${numberText(p.open)}, high ${numberText(p.high)}, low ${numberText(p.low)}, close ${numberText(p.close)}${p.volume === null ? "" : `, volume ${numberText(p.volume)}`}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.options.x.length, index, key),
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf(["X", "Open", "High", "Low", "Close", "Volume"], s.options.x.length, page, size, (i) => {
      const p = pointOf(s, i);
      return [raw(p.x), raw(p.open), raw(p.high), raw(p.low), raw(p.close), p.volume === null ? "" : raw(p.volume)];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    const x = s.options.x,
      [x0, x1] = s.xDomain;
    const drawn = (): Uint32Array => {
      if (s.hits) return s.hits;
      const ranks = new Uint32Array(s.end - s.first);
      let k = 0;
      for (let rank = s.first; rank < s.end; rank++)
        if (s.drawable[rowOf(s, rank)]) ranks[k++] = rank;
      return (s.hits = ranks.subarray(0, k));
    };
    return {
      hit(px, py) {
        if (!inPlot(plot, px, py)) return null;
        const ranks = drawn();
        if (!ranks.length) return null;
        const at = (k: number): number => x[rowOf(s, ranks[k]!)]!,
          target = x0 + ((px - plot.left) / plot.width) * (x1 - x0);
        let lo = lowerBound(ranks.length - 1, target, at);
        if (lo > 0 && Math.abs(at(lo - 1) - target) <= Math.abs(at(lo) - target)) lo--;
        return {
          index: ranks[lo]!,
          distance: Math.abs(project(at(lo), s.xDomain, plot.left, plot.width) - px),
        };
      },
    };
  },
  geometry: (s) => plotGeometry(s.pricePlot, s.xDomain, s.yDomain),
  focusCoords(s, index) {
    if (!inRange(index, s.options.x.length)) return null;
    const i = rowOf(s, index);
    return s.drawable[i]
      ? pointFocusCoords(s.pricePlot, s.options.x[i]!, s.options.close[i]!, s.xDomain, s.yDomain)
      : null;
  },
  keyOf(s, index) {
    if (!inRange(index, s.options.x.length)) return null;
    const xv = s.options.x[rowOf(s, index)]!;
    return Number.isFinite(xv) ? xv : null;
  },
  resolveKey: (s, key) => resolveOrderedX(s.options.x, s.order, s.finiteX, key),
};

export type CandlestickHost = ShellHost<CandlestickOptions, CandlestickPoint>;
type CandlestickFeature = AnyFeature<CandlestickHost>;

export function candlestick<const Features extends readonly CandlestickFeature[]>(
  element: HTMLElement,
  options: CandlestickOptions,
  extra: Omit<MountOptions<CandlestickOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<CandlestickOptions, CandlestickPoint, CapabilitiesOf<Features>>;
export function candlestick<
  const Features extends readonly CandlestickFeature[] | undefined = undefined,
>(
  element: HTMLElement,
  options: CandlestickOptions,
  extra?: Omit<
    MountOptions<CandlestickOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<CandlestickOptions, CandlestickPoint>;
export function candlestick(
  element: HTMLElement,
  options: CandlestickOptions,
  extra?: Omit<MountOptions<CandlestickOptions, readonly CandlestickFeature[] | undefined>, "options">,
): ShellChart<CandlestickOptions, CandlestickPoint> {
  return mount(element, candlestickDriver, { ...extra, options });
}
