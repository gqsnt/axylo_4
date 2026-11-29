import type {
  AnyFeature,
  CapabilitiesOf,
  ChartDriver,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import { navigateIndex, noHit, pageOf, report, svgChild } from "./basic-core.js";
import {
  axes,
  numberText,
  plotFor,
  validDomains,
  type CartesianOptions,
} from "./basic-cartesian.js";
import { domainOf, project, type Domain, type Plot } from "./cartesian-core.js";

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
  readonly sink: DiagnosticSink;
  /** Source rows in x order; drawable flags which are valid candles. */
  readonly order: Uint32Array;
  readonly drawable: Uint8Array;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly maxVolume: number;
  plot: Plot | null;
  /** Ranks of drawn candles in x order, built on the first hit test. */
  hits: Uint32Array | null;
}

function prepare(
  options: CandlestickOptions,
  sink: DiagnosticSink,
): ReturnType<ChartDriver<CandlestickOptions, CandlestickState, CandlestickPoint>["prepare"]> {
  if (!validDomains(options, sink)) return { ok: false };
  const { x, open, high, low, close, volume } = options;
  const n = x.length;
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
    negative = 0,
    firstNegative = -1,
    badVolume = 0,
    firstBadVolume = -1;
  for (let i = 0; i < n; i++) {
    const t = x[i]!,
      o = open[i]!,
      h = high[i]!,
      l = low[i]!,
      c = close[i]!;
    // Checked one by one: a sum of finite values can overflow, and Infinity - Infinity hides which column failed.
    if (
      !(
        Number.isFinite(t) &&
        Number.isFinite(o) &&
        Number.isFinite(h) &&
        Number.isFinite(l) &&
        Number.isFinite(c)
      )
    ) {
      if (!bad) firstBad = i;
      bad++;
      continue;
    }
    if (l > Math.min(o, c) || h < Math.max(o, c)) {
      if (!ohlc) firstOhlc = i;
      ohlc++;
      continue;
    }
    drawable[i] = 1;
    if (t < xmin) xmin = t;
    if (t > xmax) xmax = t;
    if (l < ymin) ymin = l;
    if (h > ymax) ymax = h;
    if (volume) {
      const v = volume[i]!;
      if (!Number.isFinite(v)) {
        if (!badVolume) firstBadVolume = i;
        badVolume++;
      } else if (v < 0) {
        if (!negative) firstNegative = i;
        negative++;
      } else if (v > maxVolume) maxVolume = v;
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field: "x", index: firstBad, count: bad },
      __DEV__ ? "Candles with a non-finite value are omitted." : "",
    );
  if (ohlc)
    report(
      sink,
      { code: "AX180", severity: "warning", field: "high", index: firstOhlc, count: ohlc },
      __DEV__
        ? `${ohlc} candles have a high below the larger of open and close, or a low above the smaller; they are left out and stay in the table.`
        : "",
    );
  if (negative)
    report(
      sink,
      {
        code: "AX181",
        severity: "warning",
        field: "volume",
        index: firstNegative,
        count: negative,
      },
      __DEV__ ? "Negative volume bars are left out." : "",
    );
  if (badVolume)
    report(
      sink,
      {
        code: "AX103",
        severity: "warning",
        field: "volume",
        index: firstBadVolume,
        count: badVolume,
      },
      __DEV__ ? "Non-finite volume bars are left out." : "",
    );
  if (options.strict && (bad || ohlc || negative || badVolume)) return { ok: false };
  const order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  // One total order for the check and the sort: finite x ascending, non-finite rows after, both stable,
  // so lookup's binary search and dense first-open/last-close always see chronological drawable rows.
  const rank = (a: number, b: number): number => {
    const fa = Number.isFinite(x[a]!),
      fb = Number.isFinite(x[b]!);
    return fa && fb ? x[a]! - x[b]! || a - b : fa !== fb ? (fa ? -1 : 1) : a - b;
  };
  let sorted = true;
  for (let i = 1; i < n && sorted; i++) sorted = rank(i - 1, i) < 0;
  if (!sorted) order.sort(rank);
  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      sink,
      order,
      drawable,
      maxVolume,
      plot: null,
      hits: null,
      xDomain: options.xDomain ?? domainOf(xmin, xmax),
      yDomain: options.yDomain ?? domainOf(ymin, ymax),
    },
  };
}

function pointOf(s: CandlestickState, rank: number): CandlestickPoint {
  const i = s.order[rank]!,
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
const r = (v: number): number => Math.round(v * 100) / 100;

export const candlestickDriver: TableDriver<
  CandlestickOptions,
  CandlestickState,
  CandlestickPoint
> = {
  cssTheme: true,
  kind: "candlestick",
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const full = plotFor(svg, env);
    s.plot = full;
    if (!full) {
      report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
      return;
    }
    const o = s.options;
    // The volume pane takes the bottom fifth of the plot, below the price pane.
    const pane = o.volume ? Math.max(0, Math.round(full.height * 0.2)) : 0;
    const price: Plot = {
      left: full.left,
      top: full.top,
      width: full.width,
      height: full.height - pane - (pane ? 4 : 0),
    };
    const group = axes(svg, env, price, o, s.sink, s.xDomain, s.yDomain) as SVGGElement;
    // The shared helper places x labels under the price pane; shift them under the volume pane instead,
    // and clear the shift on every render without volume so a redraw never keeps a stale offset.
    const xg = svg.children[2];
    if (xg) {
      if (pane) xg.setAttribute("transform", `translate(0,${full.height - price.height})`);
      else xg.removeAttribute("transform");
    }
    s.hits = null;
    const n = s.order.length;
    const [x0, x1] = s.xDomain;
    const step = n > 1 ? full.width / n : full.width;
    const dense = n > full.width;
    const body = Math.max(1, step * 0.7);
    const base = full.top + full.height;
    const py = (v: number): number =>
      project(v, s.yDomain, price.top + price.height, -price.height);
    const vol = o.volume;
    // A bar is drawn only for a finite, non-negative volume on a drawn candle.
    const volumeAt = (i: number): number => {
      const v = vol ? vol[i]! : -1;
      return Number.isFinite(v) && v >= 0 ? v : -1;
    };
    let wicks = "",
      up = "",
      down = "",
      volUp = "",
      volDown = "",
      saturated = 0;
    const bar = (left: number, width: number, h: number, rising: boolean): void => {
      const d = `M${r(left)},${r(base - h)}h${r(width)}V${base}h${-r(width)}Z`;
      if (rising) volUp += d;
      else volDown += d;
    };
    if (!dense) {
      let maxVolume = 0;
      for (let rank = 0; rank < n; rank++) {
        const i = s.order[rank]!,
          t = o.x[i]!;
        if (s.drawable[i] && t >= x0 && t <= x1 && volumeAt(i) > maxVolume) maxVolume = volumeAt(i);
      }
      for (let rank = 0; rank < n; rank++) {
        const i = s.order[rank]!;
        if (!s.drawable[i]) continue;
        const t = o.x[i]!;
        // Off-domain candles are clipped in the price pane; the volume pane has no clip, so skip them here.
        if (t < x0 || t > x1) continue;
        const cx = project(t, s.xDomain, full.left, full.width);
        const oo = o.open[i]!,
          cc = o.close[i]!,
          rising = cc >= oo;
        wicks += `M${r(cx)},${r(py(o.high[i]!))}V${r(py(o.low[i]!))}`;
        const top = py(Math.max(oo, cc)),
          height = Math.max(1, py(Math.min(oo, cc)) - top);
        const rect = `M${r(cx - body / 2)},${r(top)}h${r(body)}v${r(height)}h${-r(body)}Z`;
        if (rising) up += rect;
        else down += rect;
        const v = volumeAt(i);
        if (v >= 0 && pane && maxVolume > 0)
          bar(cx - body / 2, body, (v / maxVolume) * pane, rising);
      }
    } else {
      // One envelope per pixel column: open is the column's first candle, close its last, high/low the extremes.
      // Columns are accumulated first so volume scales against the largest visible aggregate, not the largest bar.
      const w = Math.ceil(full.width);
      const firstOf = new Int32Array(w).fill(-1),
        lastOf = new Int32Array(w),
        hiOf = new Float64Array(w).fill(-Infinity),
        loOf = new Float64Array(w).fill(Infinity),
        volOf = new Float64Array(w),
        hasVol = new Uint8Array(w);
      for (let rank = 0; rank < n; rank++) {
        const i = s.order[rank]!;
        if (!s.drawable[i]) continue;
        const t = o.x[i]!;
        if (t < x0 || t > x1) continue;
        const c = Math.min(w - 1, Math.max(0, Math.floor(project(t, s.xDomain, 0, full.width))));
        if (firstOf[c]! < 0) firstOf[c] = i;
        lastOf[c] = i;
        if (o.high[i]! > hiOf[c]!) hiOf[c] = o.high[i]!;
        if (o.low[i]! < loOf[c]!) loOf[c] = o.low[i]!;
        const v = volumeAt(i);
        if (v >= 0) {
          volOf[c] = volOf[c]! + v;
          hasVol[c] = 1;
        }
      }
      let maxVolume = 0;
      for (let c = 0; c < w; c++) {
        const v = volOf[c]!;
        if (!Number.isFinite(v)) saturated++;
        else if (v > maxVolume) maxVolume = v;
      }
      for (let c = 0; c < w; c++) {
        const first = firstOf[c]!;
        if (first < 0) continue;
        const cx = full.left + c + 0.5;
        const oo = o.open[first]!,
          cc = o.close[lastOf[c]!]!,
          rising = cc >= oo;
        wicks += `M${cx},${r(py(hiOf[c]!))}V${r(py(loOf[c]!))}`;
        const top = py(Math.max(oo, cc)),
          height = Math.max(1, py(Math.min(oo, cc)) - top);
        const rect = `M${c + full.left},${r(top)}h1v${r(height)}h-1Z`;
        if (rising) up += rect;
        else down += rect;
        if (pane && hasVol[c]) {
          const v = volOf[c]!;
          // A column whose sum overflows is drawn at the top of the scale and reported below (AX181).
          const h = Number.isFinite(v) ? (maxVolume > 0 ? (v / maxVolume) * pane : 0) : pane;
          bar(c + full.left, 1, h, rising);
        }
      }
    }
    if (saturated)
      report(
        s.sink,
        { code: "AX181", severity: "warning", field: "volume", count: saturated },
        __DEV__ ? `${saturated} volume columns sum past the largest number and are drawn at the top of the volume scale.` : "",
      );
    if (wicks)
      svgChild(group, "path", {
        class: "axylo-wick",
        d: wicks,
        stroke: "currentColor",
        fill: "none",
      });
    if (up)
      svgChild(group, "path", { class: "axylo-candle-up", d: up, fill: o.upColor ?? "#2a9d58" });
    if (down)
      svgChild(group, "path", {
        class: "axylo-candle-down",
        d: down,
        fill: o.downColor ?? "#d1495b",
      });
    // Volume sits in its own layer after the frame: the price clip would hide it. The frame trims the svg to its
    // own five children on every render, so this layer is rebuilt each time and never accumulates stale bars.
    if (pane) {
      const layer = svgChild(svg, "g", { class: "axylo-volume" });
      if (volUp)
        svgChild(layer, "path", {
          class: "axylo-volume-up",
          d: volUp,
          fill: o.upColor ?? "#2a9d58",
          "fill-opacity": 0.5,
        });
      if (volDown)
        svgChild(layer, "path", {
          class: "axylo-volume-down",
          d: volDown,
          fill: o.downColor ?? "#d1495b",
          "fill-opacity": 0.5,
        });
    }
  },
  summary: (s) => {
    let shown = 0;
    for (let i = 0; i < s.drawable.length; i++) shown += s.drawable[i]!;
    return `${s.options.label ?? "Candlestick chart"}: ${s.order.length} candles${shown < s.order.length ? `, ${shown} drawn` : ""}, x from ${numberText(s.xDomain[0])} to ${numberText(s.xDomain[1])}, prices from ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}${s.options.volume ? `, volume up to ${numberText(s.maxVolume)}` : ""}.`;
  },
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.order.length) return null;
    const p = pointOf(s, index);
    return {
      index,
      point: p,
      text: `${numberText(p.x)}: open ${numberText(p.open)}, high ${numberText(p.high)}, low ${numberText(p.low)}, close ${numberText(p.close)}${p.volume === null ? "" : `, volume ${numberText(p.volume)}`}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.order.length, index, key),
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["X", "Open", "High", "Low", "Close", "Volume"], s.order.length, page, size, (i) => {
      const p = pointOf(s, i);
      return [
        (raw ?? numberText)(p.x),
        (raw ?? numberText)(p.open),
        (raw ?? numberText)(p.high),
        (raw ?? numberText)(p.low),
        (raw ?? numberText)(p.close),
        p.volume === null ? "" : (raw ?? numberText)(p.volume),
      ];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    const x = s.options.x,
      order = s.order,
      [x0, x1] = s.xDomain;
    // Lazy: the drawn ranks are filtered on the first hit, then each hit is a binary search over them. The
    // table keeps every source row; only drawn, in-domain candles can be hit.
    const drawn = (): Uint32Array => {
      if (s.hits) return s.hits;
      const ranks = new Uint32Array(order.length);
      let k = 0;
      for (let rank = 0; rank < order.length; rank++) {
        const i = order[rank]!;
        if (s.drawable[i] && x[i]! >= x0 && x[i]! <= x1) ranks[k++] = rank;
      }
      return (s.hits = ranks.subarray(0, k));
    };
    return {
      hit(px, py) {
        if (
          px < plot.left ||
          px > plot.left + plot.width ||
          py < plot.top ||
          py > plot.top + plot.height
        )
          return null;
        const ranks = drawn();
        if (!ranks.length) return null;
        const at = (k: number): number => x[order[ranks[k]!]!]!;
        const target = x0 + ((px - plot.left) / plot.width) * (x1 - x0);
        let lo = 0,
          hi = ranks.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (at(mid) < target) lo = mid + 1;
          else hi = mid;
        }
        if (lo > 0 && Math.abs(at(lo - 1) - target) <= Math.abs(at(lo) - target)) lo--;
        return {
          index: ranks[lo]!,
          distance: Math.abs(project(at(lo), s.xDomain, plot.left, plot.width) - px),
        };
      },
    };
  },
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
  extra?: Omit<
    MountOptions<CandlestickOptions, readonly CandlestickFeature[] | undefined>,
    "options"
  >,
): ShellChart<CandlestickOptions, CandlestickPoint> {
  return mount(element, candlestickDriver, { ...extra, options });
}
