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
import type { NumberText, TableDriver } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import { navigateIndex, noHit, pageOf, report, svgChild } from "./basic-core.js";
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
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly maxVolume: number;
  plot: Plot | null;
  pricePlot: Plot | null;
  /** Ranks of drawn candles in x order, built on the first hit test. */
  hits: Uint32Array | null;
}

const rowOf = (s: CandlestickState, rank: number): number => s.order?.[rank] ?? rank;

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
      // Checked one by one: a sum of finite values can overflow, and Infinity - Infinity hides which column failed.
      if (!(fin(t) && fin(o) && fin(h) && fin(l) && fin(c))) {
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
        maxVolume,
        plot: null,
        pricePlot: null,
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
      group = axes(svg, env, price, o, s.sink, s.xDomain, s.yDomain) as SVGGElement,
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
      base = full.top + full.height,
      py = (v: number): number => project(v, s.yDomain, price.top + price.height, -price.height),
      vol = o.volume,
      volumeAt = (i: number): number => {
        const v = vol ? vol[i]! : -1;
        return fin(v) && v >= 0 ? v : -1;
      };
    let wicks = "",
      up = "",
      down = "",
      volUp = "",
      volDown = "",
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
      const rising = cc >= oo,
        top = py(Math.max(oo, cc)),
        height = Math.max(1, py(Math.min(oo, cc)) - top),
        rw = round(bw),
        rect = boxPath(round(left), round(top), rw, round(height));
      wicks += `M${round(cx)},${round(py(hi))}V${round(py(lo))}`;
      if (rising) up += rect;
      else down += rect;
      if (vh >= 0) {
        const bar = `M${round(left)},${round(base - vh)}h${rw}V${base}h${-rw}Z`;
        if (rising) volUp += bar;
        else volDown += bar;
      }
    };
    if (!dense) {
      let maxVol = 0;
      for (let rank = 0; rank < n; rank++) {
        const i = rowOf(s, rank),
          t = o.x[i]!;
        if (s.drawable[i] && t >= x0 && t <= x1) maxVol = Math.max(maxVol, volumeAt(i));
      }
      for (let rank = 0; rank < n; rank++) {
        const i = rowOf(s, rank),
          t = o.x[i]!;
        if (!s.drawable[i] || t < x0 || t > x1) continue;
        const cx = project(t, s.xDomain, full.left, full.width),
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
    } else {
      // One envelope per pixel column: open is the column's first candle, close its last, high/low the extremes.
      const w = Math.ceil(full.width),
        firstOf = new Int32Array(w).fill(-1),
        lastOf = new Int32Array(w),
        hiOf = new Float64Array(w).fill(-Infinity),
        loOf = new Float64Array(w).fill(Infinity),
        volOf = new Float64Array(w),
        hasVol = new Uint8Array(w);
      for (let rank = 0; rank < n; rank++) {
        const i = rowOf(s, rank),
          t = o.x[i]!;
        if (!s.drawable[i] || t < x0 || t > x1) continue;
        const c = Math.min(w - 1, Math.max(0, Math.floor(project(t, s.xDomain, 0, full.width))));
        if (firstOf[c]! < 0) firstOf[c] = i;
        lastOf[c] = i;
        if (o.high[i]! > hiOf[c]!) hiOf[c] = o.high[i]!;
        if (o.low[i]! < loOf[c]!) loOf[c] = o.low[i]!;
        const v = volumeAt(i);
        if (v >= 0) {
          volOf[c]! += v;
          hasVol[c] = 1;
        }
      }
      let maxVol = 0;
      for (let c = 0; c < w; c++) {
        const v = volOf[c]!;
        if (!fin(v)) saturated++;
        else if (v > maxVol) maxVol = v;
      }
      for (let c = 0; c < w; c++) {
        const first = firstOf[c]!;
        if (first < 0) continue;
        const v = volOf[c]!;
        draw(
          full.left + c + 0.5,
          full.left + c,
          1,
          o.open[first]!,
          o.close[lastOf[c]!]!,
          hiOf[c]!,
          loOf[c]!,
          pane && hasVol[c] ? (fin(v) ? (maxVol > 0 ? (v / maxVol) * pane : 0) : pane) : -1,
        );
      }
    }
    if (saturated)
      report(
        s.sink,
        { code: "AX181", severity: "warning", field: "volume", count: saturated },
        __DEV__ ? `${saturated} volume columns sum past the largest number and are drawn at the top of the volume scale.` : "",
      );
    const upC = o.upColor ?? "#2a9d58",
      downC = o.downColor ?? "#d1495b";
    group.setAttribute("data-series", "0");
    if (wicks) svgChild(group, "path", { class: "axylo-wick", d: wicks, stroke: "currentColor", fill: "none" });
    if (up) svgChild(group, "path", { class: "axylo-candle-up", d: up, fill: upC });
    if (down) svgChild(group, "path", { class: "axylo-candle-down", d: down, fill: downC });
    if (pane) {
      const layer = svgChild(svg, "g", { class: "axylo-volume", "data-series": 0 });
      if (volUp) svgChild(layer, "path", { class: "axylo-volume-up", d: volUp, fill: upC, "fill-opacity": 0.5 });
      if (volDown) svgChild(layer, "path", { class: "axylo-volume-down", d: volDown, fill: downC, "fill-opacity": 0.5 });
    }
  },
  summary(s) {
    let shown = 0;
    for (let i = 0; i < s.drawable.length; i++) shown += s.drawable[i]!;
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
      n = x.length,
      [x0, x1] = s.xDomain;
    const drawn = (): Uint32Array => {
      if (s.hits) return s.hits;
      const ranks = new Uint32Array(n);
      let k = 0;
      for (let rank = 0; rank < n; rank++) {
        const i = rowOf(s, rank);
        if (s.drawable[i] && x[i]! >= x0 && x[i]! <= x1) ranks[k++] = rank;
      }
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
  resolveKey: (s, key) => resolveOrderedX(s.options.x, s.order, s.options.x.length, key),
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
